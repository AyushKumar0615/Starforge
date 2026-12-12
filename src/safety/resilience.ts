import { advanceMission, applyAction, createMission, netOf, opsStart } from "../mission/mission";
import { nodeValues } from "../sim/atmosphere";
import { LS, SYSTEMS, SYSTEM_LABEL, advance, batteryCapacity, isRunning, type Environment } from "../sim/lifeSupport";
import { pressureLoss, pressureSafety } from "../sim/pressureSafety";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { overallStatus } from "../domain/audit";
import { allZones, floorOfZone, floorScenario, GROUND_ID, withFloorScenario } from "../domain/building";
import { auditBuilding } from "./buildingAudit";
import { exitClearance } from "../domain/egress";
import { emergencyExit } from "../domain/envelope";
import { overlaps } from "../domain/geometry";
import { CORE, moduleFloorId, moduleGraph, modulesOf, moduleScenario, withModuleScenario } from "../domain/modules";
import type { AuditResult, Finding, HabitatScenario, SafetyCategory } from "../domain/types";

export const EVENTS = {
  primary: "Primary exit blocked", doors: "Internal doors failed", passage: "Module passage closed", isolation: "Module isolated",
  exit: "Emergency exit unavailable", pressure: "Module pressure loss", fire: "Room fire and evacuation", power: "Power failure",
} as const;
export type SafetyEvent = keyof typeof EVENTS;
export type Emergency = {
  kind: SafetyEvent;
  moduleId: string;
  zoneIds?: string[];
  doors?: { zoneId: string; index: number }[];
  passageId?: string;
  exitId?: string;
};

export function categoryOf(f: Finding): SafetyCategory | undefined {
  if (f.safetyCategory) return f.safetyCategory;
  if (f.ruleId === "MOD-01" || f.ruleId === "MOD-02") return "Module Connectivity";
  if (f.category === "structure" || f.category === "geometry") return "Structural Integrity";
  if (f.category === "egress") return "Emergency Evacuation";
}

const advice: Record<SafetyEvent, string> = {
  primary: "Clear the primary opening and keep an independent emergency exit available.",
  doors: "Repair failed doors and provide an independent room opening.",
  passage: "Restore the passage or provide a second connection or local emergency exit.",
  isolation: "Keep an independent emergency exit in the isolated module. Reconnect only after the hazard clears.",
  exit: "Restore access to an emergency opening and verify a second route.",
  pressure: "Close controllable junctions and inner hatches, verify pressure on both sides, then repair the breach.",
  fire: "Use alternate exits, isolate smoke if possible and suppress the fire before returning.",
  power: "Restore generation or transfer to backup power. Prioritize ventilation, oxygen and CO₂ removal.",
};

export function emergencyLayout(s: HabitatScenario, event: Emergency, a: Assumptions = ASSUMPTIONS) {
  const modules = modulesOf(s);
  const module = modules.find((m) => m.id === event.moduleId) ?? modules[0];
  const existingZones = new Set(allZones(s).map((z) => z.id));
  const targetedZones = new Set([...(event.zoneIds ?? []), ...(event.doors ?? []).map((d) => d.zoneId)].filter((id) => existingZones.has(id)));
  const affected = new Set<string>();
  let layout = s;
  if (event.kind === "primary" || event.kind === "exit" || event.kind === "fire") {
    const all = event.kind === "exit" && event.exitId === "*";
    const fireRoom = event.kind === "fire" ? allZones(s).find((z) => targetedZones.has(z.id)) : undefined;
    const target = event.kind === "primary" ? module.exits.find(emergencyExit)?.id : event.kind === "exit" ? event.exitId : undefined;
    for (const m of all ? modules : [module]) {
      const view = moduleScenario(layout, m);
      const exits = view.exits.map((e) => {
        const threatened = !!fireRoom && floorOfZone(s, fireRoom.id) === moduleFloorId(m.id, GROUND_ID) &&
          overlaps(fireRoom.rect, exitClearance(e, view.habitat.width, view.habitat.length, a, view.habitat.shape));
        return emergencyExit(e) && (all || e.id === target || threatened) ? { ...e, state: "disabled" as const } : e;
      });
      layout = withModuleScenario(layout, m.id, { ...view, exits });
      if (exits.some((e, i) => e !== view.exits[i])) affected.add(m.id);
    }
  }
  if (event.kind === "doors") for (const m of modules) {
    let view = moduleScenario(layout, m);
    for (const floorId of [GROUND_ID, ...(view.building?.floors.map((floor) => floor.id) ?? [])]) {
      const floor = floorScenario(view, floorId);
      const zones = floor.zones.map((z) => {
        if (!targetedZones.has(z.id)) return z;
        affected.add(m.id);
        const failed = (index: number) => !event.doors || event.doors.some((door) => door.zoneId === z.id && door.index === index);
        const door = z.door ?? (!z.additionalDoors?.length ? { side: "north" as const, offset: z.rect.width / 2 } : undefined);
        return { ...z, door: door && failed(0) ? { ...door, state: "failed" as const } : door,
          additionalDoors: z.additionalDoors?.map((d, i) => failed(i + (door ? 1 : 0)) ? { ...d, state: "failed" as const } : d) };
      });
      view = withFloorScenario(view, floorId, { ...floor, zones });
    }
    layout = withModuleScenario(layout, m.id, view);
  }
  if (event.kind === "passage") {
    layout = { ...s, moduleConnections: s.moduleConnections?.map((c) => {
      if (c.id !== event.passageId) return c;
      affected.add(c.from); affected.add(c.to);
      return { ...c, state: "closed" };
    }) };
  }
  if (event.kind === "isolation") {
    layout = module.id === CORE ? { ...s, coreIsolated: true } : { ...s, modules: s.modules?.map((m) => m.id === module.id ? { ...m, isolated: true } : m) };
    affected.add(module.id);
  }

  return { layout, targetedZones, affected, module };
}

// `env` (P0-3): the habitat's surroundings; outside pressure, hull heat sink and daylight follow it (was always "orbit").
export function compareEmergency(s: HabitatScenario, event: Emergency, a: Assumptions = ASSUMPTIONS, baseline?: AuditResult, env: Environment = "orbit") {
  const original = baseline ?? auditBuilding(s, a, new Date(0));
  const { layout, targetedZones, affected, module } = emergencyLayout(s, event, a);
  const modules = modulesOf(s);
  const zoneModule = (zone: string) => {
    const floor = floorOfZone(s, zone);
    return modules.find((m) => m.id !== CORE && floor?.startsWith(moduleFloorId(m.id, "")))?.id ?? CORE;
  };
  const pressure = event.kind === "pressure" ? pressureLoss(layout, module.id, a, env) : null;
  const network = pressureSafety(layout);
  const affectedPressureZones = new Set<number>();
  const unavailableSystems = new Set<string>();
  let evacuated: { sheltered: number; stranded: number } | undefined;
  const findings: Finding[] = [];
  const finding = (ruleId: string, category: SafetyCategory, severity: Finding["severity"], message: string, evidence: Finding["evidence"]) =>
    findings.push({ id: ruleId, ruleId, category: "structure", safetyCategory: category, severity, title: EVENTS[event.kind], message, evidence,
      location: { moduleId: module.id }, affectedZoneIds: [...targetedZones], recommendation: advice[event.kind] });
  if (pressure) {
    affected.add(module.id);
    const exposed = pressure.current.filter((row) => row.lossKPa >= pressure.exposureKPa);
    exposed.forEach((row) => { affected.add(row.moduleId); affectedPressureZones.add(row.pressureZone); });
    const isolatedCount = pressure.isolated.filter((row) => row.lossKPa >= pressure.exposureKPa).length;
    finding("RES-01", "Pressure Integrity", "error", "The simulated breach exposes part of the habitat to pressure loss.",
      { exposedCompartments: exposed.length, afterIsolation: isolatedCount, exposureKPa: pressure.exposureKPa, minutes: a.safety.eventMinutes });
  }
  if (event.kind === "fire" && targetedZones.size) {
    const m = createMission({ id: "safety", name: "Safety drill", layout, crew: s.crewSize, durationDays: 2, now: new Date(0).toISOString(),
      destination: env, seed: 0, emergency: { kind: "fire", atHour: 0, zoneId: [...targetedZones][0] },
      ops: { spatial: true, physics: true, shifts: "single", resupplyDays: 0, failures: false, spares: 0 } });
    const fire = advanceMission(m, { ...m.state, t: opsStart(m) }, a.safety.eventMinutes * 60);
    const net = netOf(m);
    if (fire.ls?.air) net.nodes.forEach((n, i) => {
      if (n.kind === "airlock" || nodeValues(fire.ls!.air!, net, i).tox < a.safety.smokeExposureMgM3) return;
      affected.add(network.nodeModules[i]);
      const zone = network.zoneOf.get(i);
      if (zone !== undefined) affectedPressureZones.add(zone);
    });
    const response = applyAction(m, fire, { type: "evacuate" });
    const stranded = Object.keys(response.stranded ?? {}).length;
    evacuated = { sheltered: response.evacuated ? s.crewSize - stranded : 0, stranded };
    (fire.ls?.failed ?? []).forEach((key) => unavailableSystems.add(SYSTEM_LABEL[key]));
    affected.add(zoneModule([...targetedZones][0]));
    finding("RES-02", "Emergency Evacuation", "error", "The mission engine simulated a fire and issued an evacuation order.",
      { minutes: a.safety.eventMinutes, smokeThresholdMgM3: a.safety.smokeExposureMgM3, ...evacuated });
  }
  if (event.kind === "power") {
    const initial = { ...network.ls, batteryKWh: batteryCapacity(network.habitat, env) * LS.initialBattery, air: network.air, events: { ...network.ls.events, powerFailure: true } };
    const end = advance(initial, network.habitat, env, a.safety.powerHours * 3600);
    unavailableSystems.add("Primary power generation");
    SYSTEMS.filter((key) => !isRunning(end, key)).forEach((key) => unavailableSystems.add(SYSTEM_LABEL[key]));
    modules.forEach((m) => affected.add(m.id));
    finding("RES-03", "Life Support", "error", "Primary generation is offline. The existing power model estimates battery depletion and load shedding.",
      { hours: a.safety.powerHours, batteryKWh: Math.round(end.batteryKWh * 100) / 100, unavailableSystems: unavailableSystems.size });
  }

  const audit = layout === s ? original : auditBuilding(layout, a, new Date(0));
  const prior = new Map(original.findings.map((f) => [f.id, f.severity]));
  const routes = new Map(audit.routes.map((r) => [r.zoneId, r]));
  const inaccessible = allZones(s).filter((z) => !routes.has(z.id)).map((z) => z.id);
  const lostRoutes = original.routes.filter((r) => !routes.has(r.zoneId)).map((r) => r.zoneId);
  lostRoutes.forEach((id) => affected.add(zoneModule(id)));
  const alternatives = audit.routes.filter((route) => {
    if (!affected.has(zoneModule(route.zoneId))) return false;
    const old = original.routes.find((r) => r.zoneId === route.zoneId);
    return old && (old.via !== route.via || JSON.stringify(old.points) !== JSON.stringify(route.points) || old.distanceM !== route.distanceM);
  }).map((r) => r.zoneId);
  for (const zone of network.zones) if ((event.kind === "isolation" || event.kind === "passage" || event.kind === "doors") && zone.moduleIds.some((id) => affected.has(id)))
    affectedPressureZones.add(zone.id);
  return { baseline: original, status: overallStatus([...audit.findings, ...findings]), layout,
    findings: [...audit.findings.filter((f) => prior.get(f.id) !== f.severity), ...findings], routes: audit.routes, lostRoutes, inaccessible, alternatives,
    affectedModules: [...affected], disconnected: moduleGraph(layout).disconnected, isolated: modulesOf(layout).filter((m) => m.isolated).map((m) => m.id),
    affectedPressureZones: [...affectedPressureZones], unavailableSystems: [...unavailableSystems], recovery: advice[event.kind], pressure, evacuated };
}
