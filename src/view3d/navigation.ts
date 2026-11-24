import { floorScenario, servedFloors } from "../domain/building";
import { cellCentre, type EgressAnalysis } from "../domain/egress";
import type { HabitatScenario, Point, Rect } from "../domain/types";
import { fromScene, toScene, type Vec3 } from "./coords";
import type { Storey } from "./storeys";
import type { Collider } from "./structure";
import { forwardVector, moveBy, type WalkInput } from "./walker";

// ASTRONAUT NAVIGATION ACROSS STOREYS (M10, pure).
// - Walking accelerates and decelerates smoothly; every vertical connection's footprint is solid on each storey
//   it serves (stairwell, ladder cage, lift shaft, utility shaft).
// - Changing storey is a guided transfer from within reach of a stair, ladder or elevator (E = up, Q = down).
//   The camera follows the connection's real geometry: up the stair flight (it climbs along the longer side,
//   from the low end, as drawn), straight up a ladder or lift shaft, then steps off at a free spot.
//   Stacked flights of one stair share a footprint, so free walking on the flights would be ambiguous between
//   "up" and "down"; a guided transfer is unambiguous and cannot leave the astronaut inside a wall.
// Heights are world heights of floor surfaces without the exploded-view gap (walking uses the real model).

export type Link = { connId: string; name: string; kind: "stair" | "ladder" | "elevator"; area: Collider; axis: "x" | "z"; floors: { id: string; elevation: number }[] };
export type NavFloor = { id: string; name: string; elevation: number; colliders: Collider[]; bounds: Collider };
export type NavWorld = { floors: Map<string, NavFloor>; links: Link[]; obstacles: Map<string, Collider[]> };
export type Astronaut = { x: number; z: number; yaw: number; pitch: number; floorId: string; y: number; vx: number; vz: number; walked: number };
export type Transfer = { to: Astronaut; seconds: number; link: Link; path: Vec3[] };

export const NAV = { accel: 8, reach: 0.9, stairSpeed: 0.7, ladderSpeed: 0.5, liftSpeed: 1.0, liftDoors: 2 }; // 1/s, m, m/s (along the path), m/s, m/s, s

const areaOf = (frame: HabitatScenario["habitat"], r: Rect): Collider => {
  const a = toScene(frame, { x: r.x, y: r.y }), b = toScene(frame, { x: r.x + r.width, y: r.y + r.length });
  return { minX: a.x, maxX: b.x, minZ: a.z, maxZ: b.z };
};
const distTo = (c: Collider, x: number, z: number) => Math.hypot(x - Math.min(Math.max(x, c.minX), c.maxX), z - Math.min(Math.max(z, c.minZ), c.maxZ));
const pathLength = (p: Vec3[]) => p.slice(1).reduce((t, q, i) => t + Math.hypot(q.x - p[i].x, q.y - p[i].y, q.z - p[i].z), 0);

export function navWorld(s: HabitatScenario, storeys: Storey[]): NavWorld {
  const frame = s.habitat;
  const floors = new Map(storeys.map((st) => [st.floor.id, { id: st.floor.id, name: st.floor.name, elevation: st.floor.elevation, colliders: st.structure.colliders, bounds: st.structure.bounds }]));
  const obstacles = new Map<string, Collider[]>(storeys.map((st) => [st.floor.id, []]));
  const links: Link[] = [];
  for (const c of s.building?.connections ?? []) {
    const served = servedFloors(s, c);
    if (served.length < 2) continue;
    const area = areaOf(frame, c.rect);
    for (const f of served) obstacles.get(f.id)?.push(area);
    if (c.kind !== "shaft") links.push({ connId: c.id, name: c.name, kind: c.kind, area, axis: c.rect.length >= c.rect.width ? "z" : "x", floors: served.map((f) => ({ id: f.id, elevation: f.elevation })) });
  }
  return { floors, links, obstacles };
}

export function spawnAstronaut(world: NavWorld, floorId: string, spawn: { x: number; z: number; yaw: number }): Astronaut {
  return { ...spawn, pitch: 0, floorId, y: world.floors.get(floorId)?.elevation ?? 0, vx: 0, vz: 0, walked: 0 };
}

// One frame of walking on the current storey: smooth velocity, collision with walls, furniture, connection
// footprints and `extra` (e.g. closed doors).
export function stepAstronaut(a: Astronaut, input: WalkInput, dt: number, speed: number, world: NavWorld, extra: Collider[] = []): Astronaut {
  const fl = world.floors.get(a.floorId);
  if (!fl || dt <= 0) return a;
  const f = forwardVector(a.yaw), r = { x: Math.cos(a.yaw), z: -Math.sin(a.yaw) };
  let dx = f.x * input.forward + r.x * input.right, dz = f.z * input.forward + r.z * input.right;
  const len = Math.hypot(dx, dz);
  if (len > 1e-9) { dx = (dx / len) * speed; dz = (dz / len) * speed; }
  const k = Math.min(1, dt * NAV.accel);
  const vx = a.vx + (dx - a.vx) * k, vz = a.vz + (dz - a.vz) * k;
  const moved = moveBy(a, vx * dt, vz * dt, [...fl.colliders, ...(world.obstacles.get(a.floorId) ?? []), ...extra], fl.bounds);
  return { ...moved, vx, vz, walked: a.walked + Math.hypot(moved.x - a.x, moved.z - a.z), y: fl.elevation };
}

// The nearest stair, ladder or elevator within reach that continues in direction `dir` (+1 up, −1 down).
export function linkInReach(world: NavWorld, a: Astronaut, dir: 1 | -1): Link | null {
  let best: Link | null = null, bd = NAV.reach;
  for (const l of world.links) {
    const i = l.floors.findIndex((f) => f.id === a.floorId);
    const d = distTo(l.area, a.x, a.z);
    if (i !== -1 && l.floors[i + dir] && d <= bd) { bd = d; best = l; }
  }
  return best;
}

// Guided storey change: the path the camera follows (world positions of the feet), the duration, and where
// the astronaut ends up. Null when nothing in reach goes that way, or there is no free spot to step off.
export function transfer(world: NavWorld, a: Astronaut, dir: 1 | -1): Transfer | null {
  const link = linkInReach(world, a, dir);
  if (!link) return null;
  const i = link.floors.findIndex((f) => f.id === a.floorId), from = link.floors[i], next = link.floors[i + dir];
  const target = world.floors.get(next.id);
  if (!target) return null;
  const A = link.area, cx = (A.minX + A.maxX) / 2, cz = (A.minZ + A.maxZ) / 2, hw = (A.maxX - A.minX) / 2, hl = (A.maxZ - A.minZ) / 2;
  const blocking = [...target.colliders, ...(world.obstacles.get(next.id) ?? [])];
  const clear = (q: { x: number; z: number }) => blocking.every((c) => q.x + 0.3 <= c.minX || q.x - 0.3 >= c.maxX || q.z + 0.3 <= c.minZ || q.z - 0.3 >= c.maxZ)
    && q.x > target.bounds.minX + 0.3 && q.x < target.bounds.maxX - 0.3 && q.z > target.bounds.minZ + 0.3 && q.z < target.bounds.maxZ - 0.3;
  // Low and high ends of the flight (stairs climb from the low end, as drawn).
  const lowEnd = link.axis === "z" ? { x: cx, z: A.minZ } : { x: A.minX, z: cz };
  const highEnd = link.axis === "z" ? { x: cx, z: A.maxZ } : { x: A.maxX, z: cz };
  const beyond = (e: { x: number; z: number }) => ({ x: e.x + (link.axis === "x" ? Math.sign(e.x - cx) * 0.35 : 0), z: e.z + (link.axis === "z" ? Math.sign(e.z - cz) * 0.35 : 0) });
  // Step off: straight ahead off the flight (stairs) or where you stood (ladder/lift), else the first free spot around.
  const first = link.kind === "stair" ? beyond(dir > 0 ? highEnd : lowEnd) : { x: a.x, z: a.z };
  let spot: { x: number; z: number } | null = clear(first) ? first : null;
  for (const d of [0.5, 0.9, 1.4, 2]) for (const [ux, uz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const q = { x: cx + ux * (hw + d), z: cz + uz * (hl + d) };
    if (!spot && clear(q)) spot = q;
  }
  if (!spot) return null;
  const y0 = from.elevation, y1 = next.elevation;
  const p = (q: { x: number; z: number }, y: number): Vec3 => ({ x: q.x, y, z: q.z });
  const path: Vec3[] = link.kind === "stair"
    ? (dir > 0 ? [p(a, y0), p(lowEnd, y0), p(highEnd, y1), p(spot, y1)] : [p(a, y0), p(highEnd, y0), p(lowEnd, y1), p(spot, y1)])
    : [p(a, y0), p({ x: cx, z: cz }, y0), p({ x: cx, z: cz }, y1), p(spot, y1)];
  const L = pathLength(path), rise = Math.abs(y1 - y0);
  const seconds = link.kind === "stair" ? L / NAV.stairSpeed : link.kind === "ladder" ? rise / NAV.ladderSpeed + (L - rise) : rise / NAV.liftSpeed + NAV.liftDoors + (L - rise);
  const last = path[path.length - 2], moved = Math.hypot(spot.x - last.x, spot.z - last.z) > 1e-6;
  const yaw = moved ? Math.atan2(-(spot.x - last.x), -(spot.z - last.z)) : a.yaw;
  return { to: { ...a, ...spot, yaw, floorId: next.id, y: y1, vx: 0, vz: 0 }, seconds, link, path };
}

// Interactive readout: distance to the exterior exit from this spot along the evacuation model (stairs and
// ladders included as their equivalent distance), or null where the floor is blocked or cut off.
export function exitDistanceAt(s: HabitatScenario, eg: EgressAnalysis, floorId: string, x: number, z: number): number | null {
  const p: Point = fromScene(s.habitat, { x, y: 0, z });
  const g = eg.grid, v = floorScenario(s, floorId).habitat;
  if (p.x < 0 || p.y < 0 || p.x >= v.width || p.y >= v.length) return null;
  const k = Math.floor(p.y / g.st) * g.nx + Math.floor(p.x / g.st);
  const d = eg.anyDist[k];
  if (!Number.isFinite(d)) return null;
  const c = cellCentre(g, k);
  return Math.round((d + Math.hypot(c.x - p.x, c.y - p.y)) * 10) / 10;
}

export const headBob = (walked: number) => 0.025 * Math.sin(walked * Math.PI * 1.8);
