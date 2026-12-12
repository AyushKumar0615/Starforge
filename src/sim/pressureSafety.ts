import { roomDoors } from "../domain/egress";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { allZones, GROUND_ID } from "../domain/building";
import { CORE, moduleFloorId, modulesOf } from "../domain/modules";
import type { Finding, HabitatScenario } from "../domain/types";
import { buildNetwork, hatchOpen, initialAir, linkFlow, nodeValues, zonalFor } from "./atmosphere";
import { advance, habitatOf, initialState, type Environment } from "./lifeSupport";

export type BoundaryState = "open" | "closed" | "isolated" | "failed" | "leaking";
export function pressureSafety(s: HabitatScenario) {
  const modules = modulesOf(s);
  const connections = new Map((s.moduleConnections ?? []).map((c) => [c.id, c]));
  // Build real atmospheric links for configured junctions, then apply safety-only boundary conditions.
  // Mission and sandbox network construction retain their existing behaviour.
  const base = buildNetwork({ ...s, coreIsolated: false, modules: s.modules?.map((m) => ({ ...m, isolated: false })),
    moduleConnections: s.moduleConnections?.map((c) => ({ ...c, state: "open" })) }, true);
  const moduleOf = (floor: string) => modules.find((m) => m.id !== CORE && floor.startsWith(moduleFloorId(m.id, "")))?.id ?? CORE;
  const nodeModules = base.nodes.map((n) => moduleOf(n.floorId));
  const findings: Finding[] = [];
  const rooms = new Map(allZones(s).map((z) => [z.id, z]));
  const hatches = Object.fromEntries(modules.flatMap((m) => m.exits.filter((e) => e.hatches).map((e) => [moduleFloorId(m.id, e.id), e.hatches!] as const)));
  const add = (ruleId: string, key: string, moduleId: string, severity: Finding["severity"], title: string, message: string, recommendation: string, evidence: Finding["evidence"], affectedModuleIds = [moduleId]) =>
    findings.push({ id: `${ruleId}:${key}`, ruleId, severity, category: "structure", safetyCategory: "Pressure Integrity", title, message,
      recommendation, evidence, location: { moduleId, floorId: GROUND_ID }, affectedModuleIds, affectedZoneIds: [] });
  const boundaries = base.links.map((link) => {
    const from = nodeModules[link.a], to = nodeModules[link.b];
    const c = from !== to ? connections.get(link.ref) : undefined;
    let state: BoundaryState;
    if (c) {
      const isolated = modules.some((m) => (m.id === from || m.id === to) && m.isolated);
      state = c.state === "failed" ? "failed" : isolated ? "isolated" : c.state === "open" ? "open" : "closed";
      if (state === "failed") add("PRE-01", c.id, from, "error", "Failed module pressure boundary",
        "The failed junction retains the prototype leakage path, even when its module is isolated.",
        "Repair the pressure boundary or provide independent isolation on both sides.", { connection: c.kind, widthM: c.width, state }, [from, to]);
    } else if (link.kind === "airlock") {
      const lock = hatches[base.nodes[link.a].exitId!];
      state = lock?.inner ? "open" : "closed";
      if (lock?.inner && lock.outer) add("PRE-02", link.ref, from, "error", "Both airlock hatches are open",
        "The pressure network has a direct path to the exterior through this airlock.", "Close the inner or outer hatch before cycling the airlock.",
        { innerOpen: true, outerOpen: true });
    } else {
      const room = rooms.get(link.ref);
      const doors = room ? roomDoors(room) : [];
      if (doors.some((d) => d.state === "failed")) state = "failed";
      else state = link.doorOpen ? "open" : "leaking";
    }
    return { from, to, link, state };
  });
  const net = { ...base, links: boundaries.map(({ link, from, to, state }) => from !== to
    ? { ...link, doorOpen: state === "open", sealed: state === "closed" || state === "isolated" } : link) };
  const habitat = { ...habitatOf(s), zonal: zonalFor(net) };
  const ls = initialState(habitat);
  const air = { ...initialAir(net, ls, net.volumeM3), locks: hatches };
  const adjacent = net.nodes.map(() => [] as number[]);
  net.links.forEach(({ a, b }, k) => {
    if ((boundaries[k].state !== "open" && !net.links[k].duct) || linkFlow(air, net, k, true).q <= 0) return;
    adjacent[a].push(b);
    adjacent[b].push(a);
  });
  const zoneOf = new Map<number, number>();
  const zones: { id: number; nodes: number[]; moduleIds: string[]; roomIds: string[]; leakToExterior: boolean }[] = [];
  net.nodes.forEach((_, start) => {
    if (zoneOf.has(start)) return;
    const id = zones.length + 1, nodes = [start];
    zoneOf.set(start, id);
    for (const n of nodes) for (const next of adjacent[n]) if (!zoneOf.has(next)) { zoneOf.set(next, id); nodes.push(next); }
    zones.push({ id, nodes, moduleIds: [...new Set(nodes.map((n) => nodeModules[n]))],
      roomIds: nodes.flatMap((n) => net.nodes[n].zoneId ? [net.nodes[n].zoneId!] : []),
      leakToExterior: nodes.some((n) => net.nodes[n].exitId && hatchOpen(air, net.nodes[n].exitId!, "outer")) });
  });
  for (const zone of zones) {
    const junctions = boundaries.filter((b) => b.from !== b.to && b.state === "open" && zoneOf.get(b.link.a) === zone.id);
    if (junctions.length > 1) add("PRE-03", String(zone.id), zone.moduleIds[0], "info", "Several open junctions share pressure",
      "A pressure loss can propagate along multiple open paths in this network.", "Close every controllable junction at the isolation boundary.",
      { openJunctions: junctions.length, modules: zone.moduleIds.length }, zone.moduleIds);
  }
  return { findings, boundaries, zones, net, habitat, ls, air, nodeModules, zoneOf };
}

// `env` (P0-3): outside pressure (Mars 0.6 kPa) and hull sink of the chosen surroundings (was always "orbit").
export function pressureLoss(s: HabitatScenario, moduleId: string, a: Assumptions = ASSUMPTIONS, env: Environment = "orbit") {
  const p = pressureSafety(s);
  const breachAt = p.net.hall.get(moduleFloorId(moduleId, GROUND_ID));
  if (breachAt === undefined) return null;
  const seconds = a.safety.eventMinutes * 60;
  const run = (isolate: boolean) => {
    const links = p.net.links.map((link, k) => {
      const b = p.boundaries[k];
      return isolate && b.from !== b.to && (b.from === moduleId || b.to === moduleId) && b.state === "open" ? { ...link, sealed: true } : link;
    });
    const net = { ...p.net, links }, habitat = { ...p.habitat, zonal: zonalFor(net) };
    const locks = isolate ? Object.fromEntries(Object.entries(p.air.locks ?? {}).map(([id, value]) => {
      const node = net.nodes.findIndex((n) => n.exitId === id);
      return [id, p.nodeModules[node] === moduleId ? { inner: false, outer: value.outer } : value];
    })) : p.air.locks;
    const reference = advance({ ...p.ls, air: { ...p.air, locks } }, habitat, env, seconds);
    const result = advance({ ...p.ls, air: { ...p.air, locks, breachAt }, events: { ...p.ls.events, breach: true } }, habitat, env, seconds);
    return net.nodes.flatMap((n, i) => n.kind === "airlock" ? [] : [{
      name: n.name, moduleId: p.nodeModules[i], pressureZone: p.zoneOf.get(i)!, roomId: n.zoneId,
      pressureKPa: nodeValues(result.air!, net, i).total,
      lossKPa: nodeValues(reference.air!, net, i).total - nodeValues(result.air!, net, i).total,
    }]);
  };
  return { current: run(false), isolated: run(true), seconds, exposureKPa: a.safety.pressureExposureKPa };
}
