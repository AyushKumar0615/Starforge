import { blocksDoor, openingsOverlap } from "./envelope";
import { overlapArea, overlaps } from "./geometry";
import type { Exit, HabitatModule, HabitatScenario, ModuleConnection, Point, Rect } from "./types";

export const CORE = "core";
export const moduleFloorId = (moduleId: string, floorId: string) => moduleId === CORE ? floorId : `module:${encodeURIComponent(moduleId)}:${floorId}`;
export const MAX_MODULES = 12;
export const modulesOf = (s: HabitatScenario): HabitatModule[] => [
  { id: CORE, name: s.name, habitat: s.habitat, exits: s.exits, zones: s.zones, building: s.building, kind: "habitation", position: { x: 0, y: 0 }, isolated: s.coreIsolated },
  ...(s.modules ?? []),
];

export function moduleScenario(s: HabitatScenario, module: HabitatModule): HabitatScenario {
  const { modules: _m, moduleConnections: _c, coreIsolated: _i, ...base } = s;
  return { ...base, name: module.name, habitat: module.habitat, zones: module.zones, exits: module.exits, building: module.building };
}

export function withModuleScenario(s: HabitatScenario, id: string, view: HabitatScenario): HabitatScenario {
  if (id === CORE) return { ...s, ...view };
  const { name, habitat, zones, exits, building, crewSize, missionDurationDays, dailyTrips } = view;
  return { ...s, crewSize, missionDurationDays, dailyTrips, modules: s.modules?.map((m) => m.id === id ? { ...m, name, habitat, zones, exits, building } : m) };
}

export function removeModule(s: HabitatScenario, id: string): HabitatScenario {
  if (id === CORE) return s;
  return { ...s, modules: s.modules?.filter((m) => m.id !== id), moduleConnections: s.moduleConnections?.filter((c) => c.from !== id && c.to !== id) };
}

export function footprint(m: HabitatModule): Rect {
  const floors = m.habitat.shape === "cylinder" ? [] : m.building?.floors ?? [];
  return { ...m.position, width: Math.max(m.habitat.width, ...floors.map((f) => f.width)),
    length: Math.max(m.habitat.length, ...floors.map((f) => f.length)) };
}

type Port = { point: Point; landing: Rect };
const DEPTH = 0.9;

export function connectionGeometry(modules: HabitatModule[], c: ModuleConnection) {
  const a = modules.find((m) => m.id === c.from), b = modules.find((m) => m.id === c.to);
  if (!a || !b || a === b || !(c.width > 0 && c.height > 0) || c.height > Math.min(a.habitat.clearHeight, b.habitat.clearHeight)) return null;
  const centre = (m: HabitatModule) => ({ x: m.position.x + m.habitat.width / 2, y: m.position.y + m.habitat.length / 2 });
  const ca = centre(a), cb = centre(b);
  const horizontal = Math.abs(ca.y - cb.y) < 1e-6;
  if (!horizontal && Math.abs(ca.x - cb.x) >= 1e-6) return null;
  const axis = horizontal ? "x" : "y", cross = horizontal ? "y" : "x";
  const span = horizontal ? "width" : "length", breadth = horizontal ? "length" : "width";
  const direction = Math.sign(cb[axis] - ca[axis]);
  if (!direction || c.width > Math.min(a.habitat[breadth], b.habitat[breadth]) || Math.min(a.habitat[span], b.habitat[span]) < DEPTH * 2) return null;
  const makePort = (m: HabitatModule, center: Point, dir: number): Port => {
    const point = { ...center, [axis]: center[axis] + dir * m.habitat[span] / 2 };
    const landing = { x: point.x - m.position.x, y: point.y - m.position.y, width: c.width, length: c.width };
    landing[axis] -= dir > 0 ? DEPTH : 0;
    landing[cross] -= c.width / 2;
    landing[span] = DEPTH;
    return { point, landing };
  };
  const from = makePort(a, ca, direction), to = makePort(b, cb, -direction);
  const sharesEntrance = (module: HabitatModule, port: Port) => module.exits.some((exit) => openingsOverlap(module.habitat, exit,
    { id: c.id, width: c.width, position: { x: port.point.x - module.position.x, y: port.point.y - module.position.y } }));
  if (sharesEntrance(a, from) || sharesEntrance(b, to)) return null;
  const length = direction * (to.point[axis] - from.point[axis]);
  if (length < (c.kind === "door" ? 0 : 0.1) || (c.kind === "door" && length > 0.5)) return null;
  const rect: Rect = { x: from.point.x, y: from.point.y, width: c.width, length: c.width };
  rect[axis] = Math.min(from.point[axis], to.point[axis]);
  rect[cross] -= c.width / 2;
  rect[span] = length;
  if (modules.some((m) => m !== a && m !== b && overlaps(footprint(m), rect))) return null;
  return { from, to, length, rect };
}

export function passageOpenings(s: HabitatScenario, moduleId: string): Exit[] {
  const modules = modulesOf(s);
  const module = modules.find((m) => m.id === moduleId);
  if (!module) return [];
  return (s.moduleConnections ?? []).flatMap((c) => {
    if (c.from !== moduleId && c.to !== moduleId) return [];
    const geometry = connectionGeometry(modules, c);
    const port = c.from === moduleId ? geometry?.from : geometry?.to;
    return port ? [{ id: c.id, width: c.width, position: { x: port.point.x - module.position.x, y: port.point.y - module.position.y } }] : [];
  });
}

export function moduleGeometryIssues(s: HabitatScenario) {
  const modules = modulesOf(s), connections = s.moduleConnections ?? [];
  const problems: { id: string; message: string; moduleIds: string[]; evidence: Record<string, string | number> }[] = [];
  for (let i = 0; i < modules.length; i++) for (const other of modules.slice(i + 1)) {
    const module = modules[i];
    const overlap = overlapArea(footprint(module), footprint(other));
    if (overlaps(footprint(module), footprint(other))) problems.push({ id: `overlap:${module.id}:${other.id}`,
      message: `${module.name || "Core"} overlaps ${other.name}.`, moduleIds: [module.id, other.id], evidence: { overlapM2: overlap } });
  }
  const pairs = new Set<string>();
  const passages: Rect[] = [];
  for (const c of connections) {
    const pair = JSON.stringify([c.from, c.to].sort());
    const geometry = connectionGeometry(modules, c);
    const add = (type: string, message: string) => problems.push({ id: `${c.id}:${type}`, message, moduleIds: [c.from, c.to],
      evidence: { passageId: c.id, widthM: c.width, heightM: c.height, kind: c.kind } });
    if (pairs.has(pair)) add("duplicate", "A pair of modules may have one connection.");
    if (!geometry) add("geometry", "Connection needs aligned module centres, facing hulls and a clear passage that fits both modules without overlapping an exterior entrance.");
    else {
      if (passages.some((rect) => overlaps(rect, geometry.rect))) add("overlap", "Connecting passages overlap.");
      passages.push(geometry.rect);
    }
    pairs.add(pair);
  }
  return problems;
}
export const moduleProblems = (s: HabitatScenario) => moduleGeometryIssues(s).map((issue) => issue.message);

export function moduleGraph(s: HabitatScenario) {
  const modules = modulesOf(s);
  const edges = (s.moduleConnections ?? []).filter((c) => !blocksDoor(c.state) && connectionGeometry(modules, c)
    && modules.some((m) => m.id === c.from && !m.isolated) && modules.some((m) => m.id === c.to && !m.isolated));
  const walk = (start: string, skip?: string) => {
    const visited = new Set([start]);
    const queue = [start];
    for (const id of queue) for (const c of edges) {
      const neighbor = c.from === id ? c.to : c.to === id ? c.from : undefined;
      if (neighbor !== undefined && c.id !== skip && !visited.has(neighbor)) { visited.add(neighbor); queue.push(neighbor); }
    }
    return visited;
  };
  return {
    edges,
    disconnected: modules.filter((m) => !walk(CORE).has(m.id)).map((m) => m.id),
    singleConnection: modules.filter((m) => edges.filter((e) => e.from === m.id || e.to === m.id).length === 1).map((m) => m.id),
    bridges: edges.filter((e) => !walk(e.from, e.id).has(e.to)).map((e) => e.id),
  };
}
