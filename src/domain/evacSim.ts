import { ASSUMPTIONS, type Assumptions } from "./assumptions";
import { floorsOf, GROUND_ID, allZones, floorOfZone } from "./building";
import { analyseBuildingEgress, type BuildingEgress, type Leg } from "./buildingEgress";
import { round } from "./geometry";
import type { Exit, HabitatScenario, HabitatZone, Point, Side } from "./types";

// EMERGENCY EVACUATION DRILL (P0, pure). An animated walk-out of the crew built on the existing evacuation
// engine (egress.ts grid Dijkstra + buildingEgress.ts storey graph); nothing here finds paths on its own.
// - Scenario changes for the drill (never saved to the layout): blocked exterior exits are removed, blocked
//   stairs/ladders become obstacles (kind "shaft", so they still take floor space), and an optional
//   what-if exit is added at the centre of one hull wall. The engine is then re-run on that copy, so the
//   alternative routes follow the real room, corridor and stair geometry.
// - Crew start positions are ILLUSTRATIVE: crewSize people are dealt round-robin to the occupied rooms
//   (storage only if there is nothing else), each standing ~1 m inside the room's door.
// - Timing uses the same assumptions as the audit: alarm response time, walking speed (the route's own
//   time, which includes door delays and stair/ladder equivalents), and a first-come queue at each exit
//   with exitHeadway seconds per person. No congestion in corridors, smoke, panic or crew mobility.

export type DrillConfig = { blockedExits: string[]; blockedConnections: string[]; extraExit: Side | null };
export const NO_HAZARDS: DrillConfig = { blockedExits: [], blockedConnections: [], extraExit: null };
export const EXTRA_EXIT_ID = "what-if-exit";
export const START_INSET = 1.0; // m inside the room from the door
export const CREW_STAGGER = 1.0; // s between crew members leaving the same room

export type Agent = {
  id: string; name: string; zoneId: string; zoneName: string; floorId: string;
  start: Point; // plan position on floorId
  legs: Leg[]; // full path in plan coordinates, storey by storey (starts at `start`); [] if stranded
  exitId: string | null; // null = no route under this drill
  startS: number; walkS: number; arriveS: number; outS: number; // drill clock (s after the alarm)
  diverted: boolean; // the room's exit or route differs from the normal (no hazard) analysis
};
export type DrillPlan = {
  scenario: HabitatScenario; // the drill copy the engine was run on
  egress: BuildingEgress;
  agents: Agent[];
  completionS: number | null; // last crew member out; null if anyone is stranded
  stranded: number;
  exitUse: { id: string; label: string; count: number; blocked: boolean; whatIf: boolean }[];
  divertedZones: string[]; // rooms whose route changed because of the hazards
  strandedZones: string[];
  engineEstimateS: number | null; // the audit's conservative group estimate for the same drill copy
};

const WALL_LABEL: Record<Side, string> = { north: "north", south: "south", east: "east", west: "west" };
export const exitLabel = (s: HabitatScenario, e: Exit) => (e.id === EXTRA_EXIT_ID ? "What-if exit" : `Exit ${s.exits.findIndex((x) => x.id === e.id) + 1}`);

export function whatIfExit(s: HabitatScenario, side: Side): Exit {
  const { width, length } = s.habitat;
  const position = side === "north" ? { x: width / 2, y: 0 } : side === "south" ? { x: width / 2, y: length } : side === "west" ? { x: 0, y: length / 2 } : { x: width, y: length / 2 };
  return { id: EXTRA_EXIT_ID, position, width: 1 };
}

export function drillScenario(s: HabitatScenario, c: DrillConfig): HabitatScenario {
  const exits = s.exits.filter((e) => !c.blockedExits.includes(e.id));
  if (c.extraExit) exits.push(whatIfExit(s, c.extraExit));
  const building = s.building && c.blockedConnections.length
    ? { ...s.building, connections: s.building.connections.map((k) => (c.blockedConnections.includes(k.id) ? { ...k, kind: "shaft" as const } : k)) }
    : s.building;
  return { ...s, exits, ...(building ? { building } : {}) };
}

// Occupied rooms in a stable order: storeys interleaved (ground, next storey, …, then each storey's second room…)
// so a small crew is spread over the whole building; within a storey by plan position.
export function crewRooms(s: HabitatScenario): HabitatZone[] {
  const zs = allZones(s);
  const occ = zs.filter((z) => z.type !== "storage");
  const pool = occ.length ? occ : zs;
  const byFloor = floorsOf(s).map((f) => pool.filter((z) => floorOfZone(s, z.id) === f.id).sort((a, b) => a.rect.y - b.rect.y || a.rect.x - b.rect.x));
  const out: HabitatZone[] = [];
  for (let i = 0; out.length < pool.length; i++) for (const rooms of byFloor) if (rooms[i]) out.push(rooms[i]);
  return out;
}

const len = (pts: Point[]) => pts.reduce((n, p, i) => (i ? n + Math.hypot(p.x - pts[i - 1].x, p.y - pts[i - 1].y) : 0), 0);
const centre = (z: HabitatZone): Point => ({ x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 });

function startPoint(z: HabitatZone, door: Point | null, slot: number, of: number): Point {
  const c = centre(z);
  if (!door) return c;
  const dx = c.x - door.x, dy = c.y - door.y, d = Math.hypot(dx, dy);
  const t = d > 1e-9 ? Math.min(1, START_INSET / d) : 0;
  const base = { x: door.x + dx * t, y: door.y + dy * t };
  if (of <= 1 || d < 1e-9) return base;
  // Several crew in one room stand side by side across the walking direction (0.45 m apart).
  const off = (slot - (of - 1) / 2) * 0.45, nx = -dy / d, ny = dx / d;
  const clamp = (v: number, lo: number, hi: number) => Math.min(hi - 0.3, Math.max(lo + 0.3, v));
  return { x: clamp(base.x + nx * off, z.rect.x, z.rect.x + z.rect.width), y: clamp(base.y + ny * off, z.rect.y, z.rect.y + z.rect.length) };
}

const routeKey = (legs: Leg[] | undefined) => JSON.stringify(legs ?? null);

export function planDrill(s: HabitatScenario, c: DrillConfig = NO_HAZARDS, base?: BuildingEgress, a: Assumptions = ASSUMPTIONS): DrillPlan {
  const ds = drillScenario(s, c);
  const eg = analyseBuildingEgress(ds, a);
  const normal = base ?? analyseBuildingEgress(s, a);
  const rooms = crewRooms(s);
  const n = Math.max(0, Math.floor(s.crewSize));
  const perRoom = new Map<string, number>();
  const assigned = Array.from({ length: n }, (_, i) => rooms.length ? rooms[i % rooms.length] : null).filter(Boolean) as HabitatZone[];
  for (const z of assigned) perRoom.set(z.id, (perRoom.get(z.id) ?? 0) + 1);
  const slotOf = new Map<string, number>();
  const nearestExit = (p: Point) => ds.exits.reduce<Exit | null>((m, e) => (!m || Math.hypot(e.position.x - p.x, e.position.y - p.y) < Math.hypot(m.position.x - p.x, m.position.y - p.y) ? e : m), null);

  const agents: Agent[] = assigned.map((z, i) => {
    const floorId = floorOfZone(s, z.id) ?? GROUND_ID;
    const slot = slotOf.get(z.id) ?? 0; slotOf.set(z.id, slot + 1);
    const route = eg.floors.get(floorId)?.routes.find((r) => r.zoneId === z.id) ?? null;
    const chain = eg.chains.get(z.id);
    const startS = a.responseTime + slot * CREW_STAGGER;
    const base = { id: `crew-${i + 1}`, name: `Crew ${i + 1}`, zoneId: z.id, zoneName: z.name, floorId, startS };
    if (!route || !chain?.length) {
      const p = startPoint(z, null, slot, perRoom.get(z.id) ?? 1);
      return { ...base, start: p, legs: [], exitId: null, walkS: 0, arriveS: Infinity, outS: Infinity, diverted: false };
    }
    const door = chain[0].points[0];
    const start = startPoint(z, door, slot, perRoom.get(z.id) ?? 1);
    const legs: Leg[] = chain.map((l, k) => ({ floorId: l.floorId, points: k === 0 ? [start, ...l.points] : [...l.points] }));
    const last = legs[legs.length - 1].points[legs[legs.length - 1].points.length - 1];
    const exit = nearestExit(last);
    const walkS = route.timeS + Math.hypot(door.x - start.x, door.y - start.y) / a.walkingSpeed;
    const diverted = routeKey(normal.chains.get(z.id)) !== routeKey(chain);
    return { ...base, start, legs, exitId: exit?.id ?? null, walkS: round(walkS), arriveS: round(startS + walkS), outS: 0, diverted };
  });

  // First come, first out at each exit: one person per exitHeadway seconds.
  for (const e of ds.exits) {
    let free = -Infinity;
    for (const ag of agents.filter((x) => x.exitId === e.id).sort((p, q) => p.arriveS - q.arriveS || p.id.localeCompare(q.id))) {
      ag.outS = round(Math.max(ag.arriveS, free + a.exitHeadway));
      free = ag.outS;
    }
  }
  const stranded = agents.filter((x) => x.exitId === null).length;
  const out = agents.filter((x) => x.exitId !== null).map((x) => x.outS);
  const allExits = [...s.exits, ...(c.extraExit ? [whatIfExit(s, c.extraExit)] : [])];
  const strandedZones = [...new Set(eg.unreachable.map((u) => u.zoneId))];
  return {
    scenario: ds, egress: eg, agents,
    completionS: stranded || !agents.length ? null : Math.max(...out),
    stranded,
    exitUse: allExits.map((e) => ({ id: e.id, label: exitLabel({ ...s, exits: allExits }, e), count: agents.filter((x) => x.exitId === e.id).length, blocked: c.blockedExits.includes(e.id), whatIf: e.id === EXTRA_EXIT_ID })),
    divertedZones: [...new Set(agents.filter((x) => x.diverted).map((x) => x.zoneId))],
    strandedZones,
    engineEstimateS: eg.evacuation.groupEstimateS,
  };
}

// Where an agent is at drill time t: phase and the fraction (0–1) of its path walked.
export type AgentPhase = "waiting" | "moving" | "queueing" | "out" | "stranded";
export function agentAt(ag: Agent, t: number): { phase: AgentPhase; frac: number } {
  if (ag.exitId === null) return { phase: "stranded", frac: 0 };
  if (t < ag.startS) return { phase: "waiting", frac: 0 };
  if (t < ag.arriveS) return { phase: "moving", frac: ag.walkS > 0 ? Math.min(1, (t - ag.startS) / ag.walkS) : 1 };
  if (t < ag.outS) return { phase: "queueing", frac: 1 };
  return { phase: "out", frac: 1 };
}

export function drillProgress(p: DrillPlan, t: number) {
  const phases = p.agents.map((ag) => agentAt(ag, t).phase);
  const out = phases.filter((x) => x === "out").length;
  return { out, moving: phases.filter((x) => x === "moving" || x === "queueing").length, waiting: phases.filter((x) => x === "waiting").length, stranded: p.stranded, total: p.agents.length, frac: p.agents.length ? out / p.agents.length : 0 };
}

export const pathLength = (legs: Leg[]) => legs.reduce((n, l) => n + len(l.points), 0);
export { WALL_LABEL };
