import { floorScenario, servedFloors } from "../domain/building";
import { cellCentre, type EgressAnalysis } from "../domain/egress";
import type { HabitatScenario, Point, Rect } from "../domain/types";
import { fromScene, toScene, type Vec3 } from "./coords";
import { stairPlan } from "./stairs";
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

// `climb` (stairs): the walking line up one flight segment, from the stair plan (landings included), in scene X/Z
// with heights above the lower storey; the same for every segment (all segments of one stair share a footprint).
export type Link = { connId: string; name: string; kind: "stair" | "ladder" | "elevator"; area: Collider; axis: "x" | "z"; floors: { id: string; elevation: number }[]; rect: Rect; frame: HabitatScenario["habitat"] };
export type NavFloor = { id: string; name: string; elevation: number; colliders: Collider[]; bounds: Collider; index: ColliderIndex };

// COLLISION INDEX (M11): colliders bucketed in a uniform 2 m grid, so a step tests only nearby boxes instead of
// every wall and furniture piece on the storey (~2,100 on a 200-room storey).
export class ColliderIndex {
  private cells = new Map<string, number[]>();
  constructor(readonly items: Collider[], readonly cell = 2) {
    items.forEach((c, i) => {
      for (let x = Math.floor(c.minX / cell); x <= Math.floor(c.maxX / cell); x++)
        for (let z = Math.floor(c.minZ / cell); z <= Math.floor(c.maxZ / cell); z++) {
          const k = `${x},${z}`;
          (this.cells.get(k) ?? this.cells.set(k, []).get(k)!).push(i);
        }
    });
  }
  // Colliders whose cells touch the box (a superset of those that intersect it).
  query(minX: number, maxX: number, minZ: number, maxZ: number): Collider[] {
    const seen = new Set<number>(), out: Collider[] = [];
    for (let x = Math.floor(minX / this.cell); x <= Math.floor(maxX / this.cell); x++)
      for (let z = Math.floor(minZ / this.cell); z <= Math.floor(maxZ / this.cell); z++)
        for (const i of this.cells.get(`${x},${z}`) ?? []) if (!seen.has(i)) { seen.add(i); out.push(this.items[i]); }
    return out;
  }
}

// GAIT (M11, illustrative, not biomechanics): reduced gravity gives a slower, bouncier stride. Orbit means an
// artificially loaded (1 g) habitat for walking purposes.
export type Gravity = "earth" | "mars" | "moon";
export const GAIT: Record<Gravity, { label: string; speed: number; bob: number; stride: number }> = {
  earth: { label: "1 g", speed: 1, bob: 0.025, stride: 1.8 },
  mars: { label: "0.38 g (Mars)", speed: 0.9, bob: 0.05, stride: 1.2 },
  moon: { label: "0.17 g (Moon)", speed: 0.75, bob: 0.08, stride: 0.8 },
};
export const CROUCH = { eye: 1.1, speed: 0.5 };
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
  const obstacles = new Map<string, Collider[]>(storeys.map((st) => [st.floor.id, []]));
  const links: Link[] = [];
  for (const c of s.building?.connections ?? []) {
    const served = servedFloors(s, c);
    if (served.length < 2) continue;
    const area = areaOf(frame, c.rect);
    for (const f of served) obstacles.get(f.id)?.push(area);
    if (c.kind !== "shaft") links.push({ connId: c.id, name: c.name, kind: c.kind, area, axis: c.rect.length >= c.rect.width ? "z" : "x", floors: served.map((f) => ({ id: f.id, elevation: f.elevation })), rect: c.rect, frame });
  }
  // Each storey's index holds its walls/furniture and the connection footprints (shafts are solid).
  const floors = new Map(storeys.map((st) => [st.floor.id, { id: st.floor.id, name: st.floor.name, elevation: st.floor.elevation, colliders: st.structure.colliders, bounds: st.structure.bounds, index: new ColliderIndex([...st.structure.colliders, ...(obstacles.get(st.floor.id) ?? [])]) }]));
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
  // Only colliders near the swept step (plus `extra`) are tested.
  const mx = vx * dt, mz = vz * dt, R = 0.3;
  const near = fl.index.query(Math.min(a.x, a.x + mx) - R, Math.max(a.x, a.x + mx) + R, Math.min(a.z, a.z + mz) - R, Math.max(a.z, a.z + mz) + R);
  const moved = moveBy(a, mx, mz, extra.length ? [...near, ...extra] : near, fl.bounds);
  return { ...moved, vx, vz, walked: a.walked + Math.hypot(moved.x - a.x, moved.z - a.z), y: fl.elevation };
}

// The nearest stair, ladder or elevator within reach that continues in direction `dir` (+1 up, −1 down).
// `liftsWork` false (power failure, fire drill) leaves elevators out of service.
export function linkInReach(world: NavWorld, a: Astronaut, dir: 1 | -1, liftsWork = true): Link | null {
  let best: Link | null = null, bd = NAV.reach;
  for (const l of world.links) {
    if (!liftsWork && l.kind === "elevator") continue;
    const i = l.floors.findIndex((f) => f.id === a.floorId);
    const d = distTo(l.area, a.x, a.z);
    if (i !== -1 && l.floors[i + dir] && d <= bd) { bd = d; best = l; }
  }
  return best;
}

// Guided storey change: the path the camera follows (world positions of the feet), the duration, and where
// the astronaut ends up. Null when nothing in reach goes that way, or there is no free spot to step off.
export function transfer(world: NavWorld, a: Astronaut, dir: 1 | -1, liftsWork = true): Transfer | null {
  const link = linkInReach(world, a, dir, liftsWork);
  if (!link) return null;
  const i = link.floors.findIndex((f) => f.id === a.floorId), from = link.floors[i], next = link.floors[i + dir];
  const target = world.floors.get(next.id);
  if (!target) return null;
  const A = link.area, cx = (A.minX + A.maxX) / 2, cz = (A.minZ + A.maxZ) / 2, hw = (A.maxX - A.minX) / 2, hl = (A.maxZ - A.minZ) / 2;
  const blocking = [...target.colliders, ...(world.obstacles.get(next.id) ?? [])];
  const clear = (q: { x: number; z: number }) => blocking.every((c) => q.x + 0.3 <= c.minX || q.x - 0.3 >= c.maxX || q.z + 0.3 <= c.minZ || q.z - 0.3 >= c.maxZ)
    && q.x > target.bounds.minX + 0.3 && q.x < target.bounds.maxX - 0.3 && q.z > target.bounds.minZ + 0.3 && q.z < target.bounds.maxZ - 0.3;
  // Stairs: the walking line of the stair plan (flights and landings), going up or down.
  const y0 = from.elevation, y1 = next.elevation;
  const lowY = Math.min(y0, y1), rise = Math.abs(y1 - y0);
  const line = link.kind === "stair" ? stairPlan(link.rect, rise).path.map((q) => ({ ...toScene(link.frame, q), y: lowY + q.h })) : [];
  const climb = dir > 0 ? line : [...line].reverse();
  // Step off: straight ahead off the end of the walking line (stairs) or where you stood (ladder/lift),
  // else the first free spot around the footprint.
  const beyond = (p: Vec3, q: Vec3) => { const l = Math.hypot(q.x - p.x, q.z - p.z) || 1; return { x: q.x + ((q.x - p.x) / l) * 0.45, z: q.z + ((q.z - p.z) / l) * 0.45 }; };
  const first = link.kind === "stair" ? beyond(climb[climb.length - 2], climb[climb.length - 1]) : { x: a.x, z: a.z };
  let spot: { x: number; z: number } | null = clear(first) ? first : null;
  for (const d of [0.5, 0.9, 1.4, 2]) for (const [ux, uz] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
    const q = { x: cx + ux * (hw + d), z: cz + uz * (hl + d) };
    if (!spot && clear(q)) spot = q;
  }
  if (!spot) return null;
  const p = (q: { x: number; z: number }, y: number): Vec3 => ({ x: q.x, y, z: q.z });
  const path: Vec3[] = link.kind === "stair"
    ? [p(a, y0), ...climb, p(spot, y1)]
    : [p(a, y0), p({ x: cx, z: cz }, y0), p({ x: cx, z: cz }, y1), p(spot, y1)];
  const L = pathLength(path);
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

export const headBob = (walked: number, g: Gravity = "earth") => GAIT[g].bob * Math.sin(walked * Math.PI * GAIT[g].stride);
