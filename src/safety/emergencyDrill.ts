import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { allZones, GROUND_ID } from "../domain/building";
import { CORE, moduleFloorId, modulesOf } from "../domain/modules";
import { emergencyLayout, type Emergency } from "./resilience";
import { auditBuilding } from "./buildingAudit";
import type { HabitatScenario } from "../domain/types";
import { FIRE, fireO2KgPerH } from "../domain/hazards";
import { addFireProducts, copyAir, nodeValues, zonalFor } from "../sim/atmosphere";
import { evacuationAt, planEvacuation } from "../sim/crewEvacuation";
import { batteryCapacity, isRunning, LS, step, SYSTEMS, type Environment, type LsState } from "../sim/lifeSupport";
import { pressureSafety } from "../sim/pressureSafety";

// `environment` (P0-3): the habitat's surroundings (default "orbit", the only one before P0).
type Options = { event: Emergency; minutes: number; assignments: string[]; batteryPercent?: number; environment?: Environment };
type Run = { ls: LsState; reference: LsState; seconds: number; burning: boolean; exposedAt: Map<string, number>; contained: string[] };
type Drill = ReturnType<typeof prepareDrill>;

export function prepareDrill(project: HabitatScenario, options: Options, a: Assumptions = ASSUMPTIONS) {
  const { layout, module } = emergencyLayout(project, options.event, a);
  const env: Environment = options.environment ?? "orbit";
  const reference = pressureSafety(project), model = pressureSafety(layout);
  const links = model.net.links.map((link, i) => model.boundaries[i].state === "failed" ? { ...link, failedExchangeM3s: a.drill.failedDoorExchangeM3s } : link);
  const net = { ...model.net, links };
  const habitat = { ...model.habitat, zonal: zonalFor(net) };
  const fireRoom = options.event.kind === "fire" ? options.event.zoneIds?.[0] : undefined;
  const fireNode = fireRoom ? net.room.get(fireRoom) : undefined;
  const breachAt = options.event.kind === "pressure" ? net.hall.get(moduleFloorId(module.id, GROUND_ID)) ?? null : null;
  const batteryFraction = options.batteryPercent === undefined ? LS.initialBattery : Math.max(0, Math.min(100, options.batteryPercent)) / 100;
  const ls = { ...model.ls, startHour: a.drill.startHour, batteryKWh: batteryCapacity(habitat, env) * batteryFraction, air: { ...model.air, breachAt }, events: {
    ...model.ls.events, breach: breachAt !== null, powerFailure: options.event.kind === "power",
  } };
  const initial: Run = { ls, reference: { ...reference.ls, startHour: a.drill.startHour, batteryKWh: batteryCapacity(reference.habitat, env) * batteryFraction, air: reference.air }, seconds: 0, burning: fireNode !== undefined, exposedAt: new Map(), contained: [] };
  const baselinePlan = planEvacuation(project, options.assignments, a);
  const evacuation = layout === project ? baselinePlan : planEvacuation(layout, options.assignments, a);
  const changed = [...evacuation.paths].filter(([id, path]) => {
    const before = baselinePlan.paths.get(id);
    return before && JSON.stringify(before.legs) !== JSON.stringify(path.legs);
  }).map(([id, path]) => ({ roomId: id, legs: path.legs }));
  const blocked = [...baselinePlan.paths].filter(([id]) => !evacuation.paths.has(id)).map(([id, path]) => ({ roomId: id, legs: path.legs }));
  return { project, layout, options, a, env, net, habitat, model, reference, initial, fireRoom, fireNode, evacuation, baselinePlan, changed, blocked,
    structural: auditBuilding(project, a, new Date(0)).findings.filter((f) => f.ruleId.startsWith("STR-") || f.ruleId === "MOD-03"), isolatedModules: modulesOf(layout).filter((m) => m.isolated).map((m) => m.id),
    durationS: Math.min(a.drill.maxMinutes, Math.max(1, options.minutes)) * 60 };
}

export function containRoom(run: Run, roomId: string): Run {
  const contained = run.contained.includes(roomId) ? run.contained.filter((id) => id !== roomId) : [...run.contained, roomId];
  return { ...run, contained };
}

export function advanceDrill(drill: Drill, run: Run): Run {
  const { a, env, net, habitat, fireNode } = drill;
  const dt = Math.min(drill.durationS - run.seconds, a.drill.stepS);
  if (dt <= 0) return run;
  const seconds = run.seconds + dt;
  const air = copyAir(run.ls.air!);
  air.closed = run.contained;
  const burning = run.burning && fireNode !== undefined && nodeValues(air, net, fireNode).o2 >= a.drill.extinguishO2KPa;
  if (burning && fireNode !== undefined) {
    const scale = Math.min(1, (run.seconds + dt / 2) / a.drill.fireGrowthS);
    addFireProducts(air, net, fireNode, dt, { heatW: a.drill.fireHeatW * scale, smokeMgS: a.drill.smokeMgS * scale,
      o2KgH: fireO2KgPerH(a.drill.fireHeatW) * scale, co2KgPerKgO2: FIRE.co2KgPerKgO2 });
  }
  const ls = step({ ...run.ls, air }, habitat, env, dt);
  const reference = step(run.reference, drill.reference.habitat, env, dt);
  const exposedAt = new Map(run.exposedAt);
  net.room.forEach((i, id) => {
    if (!exposedAt.has(id) && nodeValues(ls.air!, net, i).tox >= a.safety.smokeExposureMgM3) exposedAt.set(id, seconds);
  });
  return { ...run, seconds, ls, reference, burning, exposedAt };
}

export function drillFrame(drill: Drill, run: Run) {
  const rooms = [...drill.net.room].map(([id, i]) => {
    const values = nodeValues(run.ls.air!, drill.net, i);
    const j = drill.reference.net.room.get(id);
    const baseline = j === undefined ? undefined : nodeValues(run.reference.air!, drill.reference.net, j);
    return { id, floorId: drill.net.nodes[i].floorId, moduleId: drill.model.nodeModules[i] ?? CORE, name: drill.net.nodes[i].name, values, baseline,
      pressureLoss: Math.max(0, (baseline?.total ?? LS.initialPressureKPa) - values.total),
      exposed: values.tox >= drill.a.safety.smokeExposureMgM3, exposedAt: run.exposedAt.get(id),
      containment: drill.model.boundaries.some((b) => b.link.ref === id && b.state === "failed") ? "Failed boundary" : run.contained.includes(id) ? "Isolated" : "As configured" };
  });
  const modulePressure = modulesOf(drill.layout).map(({ id }) => {
    const floor = moduleFloorId(id, GROUND_ID);
    const node = drill.net.hall.get(floor), reference = drill.reference.net.hall.get(floor);
    const pressureLoss = node !== undefined && reference !== undefined ? Math.max(0,
      nodeValues(run.reference.air!, drill.reference.net, reference).total - nodeValues(run.ls.air!, drill.net, node).total) : 0;
    return { id, pressureLoss };
  });
  return { seconds: run.seconds, rooms, modulePressure, burning: run.burning, fireRoom: drill.fireRoom, battery: run.ls.batteryKWh, baselineBattery: run.reference.batteryKWh,
    running: SYSTEMS.filter((k) => isRunning(run.ls, k)), baselineRunning: SYSTEMS.filter((k) => isRunning(run.reference, k)),
    evacuation: evacuationAt(drill.evacuation, run.seconds), baselineEvacuation: evacuationAt(drill.baselinePlan, run.seconds) };
}

export const drillRooms = (s: HabitatScenario) => allZones(s).map(({ id, name }) => ({ id, name }));
export type DrillFrame = ReturnType<typeof drillFrame>;
export type DrillSetup = ReturnType<typeof prepareDrill>;
