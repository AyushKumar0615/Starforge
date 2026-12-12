import { allZones, floorScenario, floorsOf, GROUND_ID, servedFloors } from "../domain/building";
import { doorSegment, exitWall } from "../domain/egress";
import { overlaps } from "../domain/geometry";
import type { HabitatScenario, Rect, Side, VerticalConnection } from "../domain/types";
import type { Activity, Role } from "../mission/crew";
import { AIRLOCK, buildNetwork } from "../sim/atmosphere";
import { isRunning, type LsState, type SystemKey } from "../sim/lifeSupport";
import { toScene } from "./coords";
import { stairPlan } from "./stairs";
import { SKY } from "./terrain";
import type { Surroundings } from "./environment";
import { placeFurniture } from "./furniture";
import { ColliderIndex, type NavWorld } from "./navigation";
import { HULL, type Collider } from "./structure";

// IMMERSIVE 3D (M16, pure). Describes everything the immersive layer draws, from the SAME habitat data the 2D
// editor edits and the SAME simulation state the dashboards show; immersiveScene.ts only turns it into meshes.
// Nothing here changes a check, an audit or the simulation. Sizes and colours are illustrative.

// EQUIPMENT: one physical unit per life-support system, in the room the simulation uses for it (the M15 room
// network's rule, which also defines where the sandbox's equipment is), plus the exterior power system.
export type UnitKind = SystemKey | "solar" | "battery" | "radiator";
export const UNIT_LABEL: Record<UnitKind, string> = { o2Generator: "O₂ generator", scrubber: "CO₂ scrubber", recycler: "Water recycler", thermal: "Thermal control unit", fans: "Ventilation unit", solar: "Solar array", battery: "Battery bank", radiator: "Heat radiator" };
const SIZE: Record<SystemKey, [number, number, number]> = { o2Generator: [0.8, 0.5, 1.8], scrubber: [0.8, 0.5, 1.8], recycler: [0.7, 0.5, 1.5], thermal: [0.7, 0.45, 1.6], fans: [0.9, 0.5, 1.2] }; // width, depth, height (m)
// rect: plan footprint (m, habitat frame); side: the wall it stands against (it faces into the room).
export type Unit = { id: string; kind: UnitKind; label: string; floorId: string; zoneId: string | null; rect: Rect; height: number; side: Side | null; exterior: boolean; cramped?: boolean };
const WALL_T = 0.12, DOOR_CLEAR = 1.0;

// A free spot against a wall of the room (inside its wall thickness), clear of `avoid`; walls in a fixed order.
export function wallSlot(r: Rect, w: number, d: number, avoid: Rect[], t = WALL_T): { rect: Rect; side: Side } | null {
  const ix = r.x + t, iy = r.y + t, iw = r.width - 2 * t, il = r.length - 2 * t;
  for (const side of ["north", "east", "south", "west"] as Side[]) {
    const len = side === "north" || side === "south" ? iw : il;
    for (let u = 0.05; u + w <= len - 0.05 + 1e-9; u += 0.1) {
      const rect = side === "north" ? { x: ix + u, y: iy, width: w, length: d } : side === "south" ? { x: ix + u, y: iy + il - d, width: w, length: d } : side === "west" ? { x: ix, y: iy + u, width: d, length: w } : { x: ix + iw - d, y: iy + u, width: d, length: w };
      if (!avoid.some((a) => overlaps(a, rect))) return { rect, side };
    }
  }
  return null;
}
// The keep-clear area inside a door (the furniture's own rule), so a unit never blocks a doorway.
function doorKeepClear(z: { rect: Rect; door?: import("../domain/types").Door }): Rect[] {
  if (!z.door) return [];
  const [a, b] = doorSegment(z.rect, z.door), r = z.rect;
  const minX = Math.min(a.x, b.x) - 0.1, maxX = Math.max(a.x, b.x) + 0.1, minY = Math.min(a.y, b.y) - 0.1, maxY = Math.max(a.y, b.y) + 0.1;
  switch (z.door.side) {
    case "north": return [{ x: minX, y: r.y, width: maxX - minX, length: DOOR_CLEAR }];
    case "south": return [{ x: minX, y: r.y + r.length - DOOR_CLEAR, width: maxX - minX, length: DOOR_CLEAR }];
    case "west": return [{ x: r.x, y: minY, width: DOOR_CLEAR, length: maxY - minY }];
    case "east": return [{ x: r.x + r.width - DOOR_CLEAR, y: minY, width: DOOR_CLEAR, length: maxY - minY }];
  }
}

const unitCache = new WeakMap<HabitatScenario, Unit[]>();
export function equipmentUnits(s: HabitatScenario): Unit[] {
  const hit = unitCache.get(s);
  if (hit) return hit;
  const net = buildNetwork(s), out: Unit[] = [], zones = allZones(s);
  const byNode = new Map<number, SystemKey[]>();
  (Object.keys(net.equipment) as SystemKey[]).forEach((k) => byNode.set(net.equipment[k], [...(byNode.get(net.equipment[k]) ?? []), k]));
  for (const [node, systems] of byNode) {
    const n = net.nodes[node], f = floorsOf(s).find((x) => x.id === n.floorId)!;
    const z = n.zoneId ? zones.find((q) => q.id === n.zoneId)! : null;
    // Room: furniture and the door's keep-clear area are obstacles. Circulation (no equipment room): free floor.
    const avoid: Rect[] = z ? [...placeFurniture(z, { wallThickness: WALL_T, wallHeight: f.clearHeight, doorHeight: 2 }).map((p) => p.rect), ...doorKeepClear(z)] : [...floorScenario(s, f.id).zones.map((q) => q.rect), ...(s.building?.connections ?? []).filter((c) => c.floorIds.includes(f.id)).map((c) => c.rect)];
    for (const k of systems) {
      const [w, d, h] = SIZE[k];
      let slot = z ? wallSlot(z.rect, w, d, avoid) : null, cramped = false;
      if (!slot && !z) slot = freeSpot(f.width, f.length, w, d, avoid);
      if (!slot) { const base = z ? z.rect : { x: 0, y: 0, width: f.width, length: f.length }; slot = { rect: { x: base.x + base.width / 2 - w / 2, y: base.y + base.length / 2 - d / 2, width: w, length: d }, side: "north" }; cramped = true; }
      avoid.push(slot.rect);
      out.push({ id: `unit:${k}`, kind: k, label: UNIT_LABEL[k], floorId: f.id, zoneId: z?.id ?? null, rect: slot.rect, height: h, side: slot.side, exterior: false, ...(cramped ? { cramped } : {}) });
    }
  }
  // Exterior power system on the ground floor's frame, 3.5 m off the hull (clear of any airlock, 2.2 m deep).
  const W = s.habitat.width, L = s.habitat.length, off = 3.5, pv = Math.min(4, Math.max(2, L * 0.5));
  out.push({ id: "unit:solar:w", kind: "solar", label: `${UNIT_LABEL.solar} (west)`, floorId: GROUND_ID, zoneId: null, rect: { x: -off - pv, y: L / 2 - pv / 2, width: pv, length: pv }, height: 2.2, side: null, exterior: true });
  out.push({ id: "unit:solar:e", kind: "solar", label: `${UNIT_LABEL.solar} (east)`, floorId: GROUND_ID, zoneId: null, rect: { x: W + off, y: L / 2 - pv / 2, width: pv, length: pv }, height: 2.2, side: null, exterior: true });
  out.push({ id: "unit:battery", kind: "battery", label: UNIT_LABEL.battery, floorId: GROUND_ID, zoneId: null, rect: { x: -2.6, y: L + 1.2, width: 1.4, length: 1.0 }, height: 1.2, side: null, exterior: true });
  out.push({ id: "unit:radiator", kind: "radiator", label: UNIT_LABEL.radiator, floorId: GROUND_ID, zoneId: null, rect: { x: W / 2 - 2, y: -off - 0.1, width: 4, length: 0.1 }, height: 2.6, side: null, exterior: true });
  unitCache.set(s, out);
  return out;
}
function freeSpot(W: number, L: number, w: number, d: number, avoid: Rect[]): { rect: Rect; side: Side } | null {
  let best: Rect | null = null, bd = Infinity;
  for (let x = 0.3; x + w <= W - 0.3; x += 0.25) for (let y = 0.3; y + d <= L - 0.3; y += 0.25) {
    const r = { x, y, width: w, length: d }, c = Math.hypot(x + w / 2 - W / 2, y + d / 2 - L / 2);
    if (c < bd && !avoid.some((a) => overlaps(a, { x: r.x - 0.4, y: r.y - 0.4, width: r.width + 0.8, length: r.length + 0.8 }))) { best = r; bd = c; }
  }
  return best ? { rect: best, side: "north" } : null;
}

// STATUS of a unit from the live simulation state (mission or sandbox).
export type UnitState = "running" | "off" | "shed" | "failed" | "repair" | "overheat" | "idle";
export const STATE_COLOR: Record<UnitState, string> = { running: "#34d399", off: "#4b5563", shed: "#fbbf24", failed: "#ef4444", repair: "#38bdf8", overheat: "#f97316", idle: "#64748b" };
export type UnitCtx = { repairs?: { target: string; progress: number }[]; roomTempC?: number | null; generationKW?: number; batteryFrac?: number };
export function unitStatus(kind: UnitKind, ls: LsState, ctx: UnitCtx = {}): { state: UnitState; progress: number | null; level: number | null; note: string } {
  const rep = (t: string) => ctx.repairs?.find((r) => r.target === t);
  if (kind === "solar") {
    if (ls.events.powerFailure) { const r = rep("power"); return { state: r ? "repair" : "failed", progress: r?.progress ?? null, level: 0, note: r ? "power system under repair" : "power system failed: no generation" }; }
    const g = ctx.generationKW ?? 0;
    return g > 0.05 ? { state: "running", progress: null, level: null, note: `generating ${g.toFixed(1)} kW` } : { state: "idle", progress: null, level: null, note: "no sunlight" };
  }
  if (kind === "battery") { const f = ctx.batteryFrac ?? 0; return { state: f < 0.05 ? "failed" : f < 0.2 ? "shed" : "running", progress: null, level: f, note: `charge ${Math.round(f * 100)} %` }; }
  const k: SystemKey = kind === "radiator" ? "thermal" : kind;
  if (ls.failed?.includes(k)) { const r = rep(k); return { state: r ? "repair" : "failed", progress: r?.progress ?? null, level: null, note: r ? `under repair ${Math.round((r.progress ?? 0) * 100)} %` : "failed" }; }
  if (ls.shed.includes(k)) return { state: "shed", progress: null, level: null, note: "switched off by load shedding (battery empty)" };
  if (!ls.systems[k]) return { state: "off", progress: null, level: null, note: "switched off" };
  if (kind !== "radiator" && ctx.roomTempC != null && ctx.roomTempC > 45) return { state: "overheat", progress: null, level: null, note: `room at ${ctx.roomTempC.toFixed(0)} °C: overheating` };
  return { state: "running", progress: null, level: null, note: "running" };
}
// What V does at a unit: repair a failed system (or the power system), else switch it on/off; null = nothing.
export type UnitCommand = { type: "toggle"; system: SystemKey } | { type: "repair"; target: SystemKey | "power" };
export function unitCommand(kind: UnitKind, ls: LsState, repairs: { target: string }[] = []): { cmd: UnitCommand | null; verb: string } {
  if (kind === "battery") return { cmd: null, verb: "battery status" };
  if (kind === "solar") return ls.events.powerFailure ? (repairs.some((r) => r.target === "power") ? { cmd: null, verb: "power repair in progress" } : { cmd: { type: "repair", target: "power" }, verb: "repair the power system" }) : { cmd: null, verb: "solar array status" };
  const k: SystemKey = kind === "radiator" ? "thermal" : kind;
  if (ls.failed?.includes(k)) return repairs.some((r) => r.target === k) ? { cmd: null, verb: `${UNIT_LABEL[kind]} repair in progress` } : { cmd: { type: "repair", target: k }, verb: `repair the ${UNIT_LABEL[kind]}` };
  return { cmd: { type: "toggle", system: k }, verb: `switch the ${UNIT_LABEL[kind]} ${ls.systems[k] ? "off" : "on"}` };
}
export const spinning = (kind: UnitKind, ls: LsState) => (kind === "fans" || kind === "scrubber" || kind === "thermal") && isRunning(ls, kind);
// Solar array tilt towards the sun (radians about the panel's axis): flat at noon, steep at dawn and dusk.
export const solarTilt = (sunDirX: number, sunDirY: number) => Math.atan2(sunDirX, Math.max(0.05, sunDirY));

// AIRLOCKS: a vestibule outside the hull at every exterior exit (ground floor), with an outer hatch.
export { AIRLOCK }; // M18: shared with the airlock volume in the simulation
export type Airlock = { exitId: string; side: Side; rect: Rect; walls: Rect[]; hatch: Rect };
export function airlocks(s: HabitatScenario): Airlock[] {
  const W = s.habitat.width, L = s.habitat.length, T = HULL.thickness, D = AIRLOCK.depth, t = AIRLOCK.wall;
  // The attached vestibule model is axis-aligned. The cylindrical hull still renders every radial hatch.
  return s.exits.filter((e) => e.kind !== "entrance" && (s.habitat.shape === "rectangle" || [0, W].some((x) => Math.abs(x - e.position.x) < 1e-6) || [0, L].some((y) => Math.abs(y - e.position.y) < 1e-6))).map((e) => {
    const side = exitWall(e, W, L), span = Math.max(2, e.width + 1);
    const along = side === "north" || side === "south" ? e.position.x : e.position.y, a0 = along - span / 2;
    const rect = side === "west" ? { x: -T - D, y: a0, width: D, length: span } : side === "east" ? { x: W + T, y: a0, width: D, length: span } : side === "north" ? { x: a0, y: -T - D, width: span, length: D } : { x: a0, y: L + T, width: span, length: D };
    const horiz = side === "north" || side === "south";
    const sideWalls = horiz ? [{ x: rect.x, y: rect.y, width: t, length: D }, { x: rect.x + span - t, y: rect.y, width: t, length: D }] : [{ x: rect.x, y: rect.y, width: D, length: t }, { x: rect.x, y: rect.y + span - t, width: D, length: t }];
    const outer = side === "west" ? { x: rect.x, y: rect.y, width: t, length: span } : side === "east" ? { x: rect.x + D - t, y: rect.y, width: t, length: span } : side === "north" ? { x: rect.x, y: rect.y, width: span, length: t } : { x: rect.x, y: rect.y + D - t, width: span, length: t };
    const hatch = horiz ? { x: along - e.width / 2, y: outer.y, width: e.width, length: t } : { x: outer.x, y: along - e.width / 2, width: t, length: e.width };
    return { exitId: e.id, side, rect, walls: [...sideWalls, outer], hatch };
  });
}
// Where evacuated crew stand: spread inside the airlock of the first exit.
export function airlockSpot(s: HabitatScenario, i: number): { x: number; y: number } | null {
  const a = airlocks(s)[0];
  if (!a) return null;
  const c = i % 3, r = Math.floor(i / 3) % 2;
  return { x: a.rect.x + a.rect.width * (0.3 + 0.2 * c), y: a.rect.y + a.rect.length * (0.3 + 0.4 * r) };
}
const toCollider = (frame: HabitatScenario["habitat"], r: Rect): Collider => { const a = toScene(frame, { x: r.x, y: r.y }), b = toScene(frame, { x: r.x + r.width, y: r.y + r.length }); return { minX: a.x, maxX: b.x, minZ: a.z, maxZ: b.z }; };
// The walk world with M16 additions: airlocks become walkable (bounds grow, the vacuum around them is fenced),
// and equipment units are solid.
export function extendWorld(world: NavWorld, s: HabitatScenario, units: Unit[]): NavWorld {
  const frame = s.habitat, W = frame.width, L = frame.length, T = HULL.thickness;
  const floors = new Map(world.floors);
  for (const [id, fl] of world.floors) {
    const extra: Collider[] = units.filter((u) => u.floorId === id && !u.exterior).map((u) => toCollider(frame, u.rect));
    let bounds = fl.bounds;
    if (id === GROUND_ID && s.habitat.shape === "rectangle") {
      const al = airlocks(s);
      if (al.length) {
        const all = [{ x: -T, y: -T, width: W + 2 * T, length: L + 2 * T }, ...al.map((a) => a.rect)];
        const minX = Math.min(...all.map((r) => r.x)), minY = Math.min(...all.map((r) => r.y)), maxX = Math.max(...all.map((r) => r.x + r.width)), maxY = Math.max(...all.map((r) => r.y + r.length));
        bounds = toCollider(frame, { x: minX, y: minY, width: maxX - minX, length: maxY - minY });
        // Fence: everything in the new bounds outside the hull and outside an airlock is vacuum (blocked).
        const step = 0.5;
        for (let x = minX; x < maxX - 1e-9; x += step) for (let y = minY; y < maxY - 1e-9; y += step) {
          const cell = { x, y, width: Math.min(step, maxX - x), length: Math.min(step, maxY - y) };
          if (overlaps(cell, all[0]) || al.some((a) => overlaps(cell, a.rect))) continue;
          extra.push(toCollider(frame, cell));
        }
        for (const a of al) extra.push(...[...a.walls].map((r) => toCollider(frame, r)));
      }
    }
    floors.set(id, { ...fl, bounds, colliders: [...fl.colliders, ...extra], index: new ColliderIndex([...fl.colliders, ...(world.obstacles.get(id) ?? []), ...extra]) });
  }
  return { ...world, floors };
}

// CREW FIGURES: posture by activity, suit colour by role (spacesuit when evacuated).
export type Posture = "stand" | "lie" | "sit" | "kneel" | "run" | "crouch" | "work";
export const POSTURE: Record<Activity, Posture> = { sleep: "lie", hygiene: "stand", meals: "sit", work: "work", exercise: "run", personal: "sit", repair: "kneel", sheltering: "crouch" };
export const ROLE_COLOR: Record<Role, string> = { commander: "#2563eb", engineer: "#d97706", medical: "#e11d48", scientist: "#059669" };
export const healthColor = (h: number) => (h >= 70 ? "#3fb68b" : h >= 30 ? "#e0a030" : "#e04040");

// A walking path between two plan positions (possibly on different storeys): out through the room's door,
// across the circulation, through a stair/ladder/lift serving both storeys, in through the target room's door.
// h (M17): height above the point's own storey floor, for points on a stair, ladder or lift (else 0).
export type PlanPoint = { floorId: string; x: number; y: number; h?: number };
export function crewPath(s: HabitatScenario, a: PlanPoint, b: PlanPoint): PlanPoint[] {
  const roomAt = (p: PlanPoint) => floorScenario(s, p.floorId).zones.find((z) => p.x > z.rect.x && p.x < z.rect.x + z.rect.width && p.y > z.rect.y && p.y < z.rect.y + z.rect.length) ?? null;
  const through = (p: PlanPoint, inward: boolean): PlanPoint[] => {
    const z = roomAt(p);
    if (!z?.door) return [];
    const [d0, d1] = doorSegment(z.rect, z.door), m = { x: (d0.x + d1.x) / 2, y: (d0.y + d1.y) / 2 };
    const n = { north: [0, -1], south: [0, 1], west: [-1, 0], east: [1, 0] }[z.door.side];
    const inside = { floorId: p.floorId, x: m.x - n[0] * 0.5, y: m.y - n[1] * 0.5 }, outside = { floorId: p.floorId, x: m.x + n[0] * 0.6, y: m.y + n[1] * 0.6 };
    return inward ? [outside, inside] : [inside, outside];
  };
  // Outside the hull (the airlock): walk to the nearest exterior exit first (or come back in through it).
  const outside = (p: PlanPoint) => p.floorId === GROUND_ID && (p.x < 0 || p.y < 0 || p.x > s.habitat.width || p.y > s.habitat.length);
  const exitNear = (p: PlanPoint): PlanPoint | null => {
    const e = [...s.exits].sort((u, v) => Math.hypot(u.position.x - p.x, u.position.y - p.y) - Math.hypot(v.position.x - p.x, v.position.y - p.y))[0];
    if (!e) return null;
    const W = s.habitat.width, L = s.habitat.length, w = exitWall(e, W, L), k = 0.6;
    return { floorId: GROUND_ID, x: Math.min(Math.max(e.position.x + (w === "west" ? k : w === "east" ? -k : 0), 0), W), y: Math.min(Math.max(e.position.y + (w === "north" ? k : w === "south" ? -k : 0), 0), L) };
  };
  if (outside(b) && !outside(a)) { const e = exitNear(b); if (e) return [...crewPath(s, a, e), b]; }
  if (outside(a) && !outside(b)) { const e = exitNear(a); if (e) return [a, ...crewPath(s, e, b)]; }
  const za = roomAt(a), zb = roomAt(b);
  if (a.floorId === b.floorId && za && za.id === zb?.id) return [a, b];
  if (a.floorId === b.floorId) return [a, ...through(a, false), ...through(b, true), b];
  const c = (s.building?.connections ?? []).find((q) => q.kind !== "shaft" && servedFloors(s, q).some((f) => f.id === a.floorId) && servedFloors(s, q).some((f) => f.id === b.floorId));
  if (!c) return [a, b];
  return [a, ...through(a, false), ...climb(s, c, a.floorId, b.floorId), ...through(b, true), b];
}
// M17: the points of a storey change, on the leaving storey with heights (h) along the real stair flights and
// landings (stairs.ts, the same plan as the 3D steps), or straight up/down a ladder or lift; then the arrival
// point on the other storey at the same spot (h 0), so the figure climbs instead of jumping.
function climb(s: HabitatScenario, c: VerticalConnection, from: string, to: string): PlanPoint[] {
  const fs = floorsOf(s), ea = fs.find((f) => f.id === from)?.elevation ?? 0, eb = fs.find((f) => f.id === to)?.elevation ?? 0, rise = Math.abs(eb - ea), up = eb >= ea;
  const mid = { x: c.rect.x + c.rect.width / 2, y: c.rect.y + c.rect.length / 2 };
  const path = c.kind === "stair" ? stairPlan(c.rect, rise).path : [{ ...mid, h: 0 }, { ...mid, h: rise }];
  const pts = (up ? path : [...path].reverse()).map((p) => ({ floorId: from, x: p.x, y: p.y, h: up ? p.h : p.h - rise }));
  const last = pts[pts.length - 1];
  return [...pts, { floorId: to, x: last.x, y: last.y, h: 0 }];
}
export const FLOOR_CHANGE_M = 3; // a storey change without a climb path counts as 3 m of walking for timing
// Length of one leg: 3D on a storey (h is height); a storey switch at the same spot after a climb costs nothing.
const legLength = (a: PlanPoint, b: PlanPoint) => (a.floorId !== b.floorId ? (a.h !== undefined && Math.hypot(b.x - a.x, b.y - a.y) < 1e-6 ? 0 : FLOOR_CHANGE_M) : Math.hypot(b.x - a.x, b.y - a.y, (b.h ?? 0) - (a.h ?? 0)));
export function pathLength(p: PlanPoint[]): number {
  let d = 0;
  for (let i = 1; i < p.length; i++) d += legLength(p[i - 1], p[i]);
  return d;
}
export function along(p: PlanPoint[], d: number): PlanPoint & { heading: number; done: boolean } {
  let left = Math.max(0, d), heading = 0;
  for (let i = 1; i < p.length; i++) {
    const a = p[i - 1], b = p[i], seg = legLength(a, b);
    if (a.floorId === b.floorId && Math.hypot(b.x - a.x, b.y - a.y) > 1e-9) heading = Math.atan2(-(b.x - a.x), -(b.y - a.y));
    if (left <= seg && seg > 0) {
      const f = left / seg;
      return a.floorId !== b.floorId ? { ...(f < 0.5 ? a : b), heading, done: false } : { floorId: a.floorId, x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f, h: (a.h ?? 0) + ((b.h ?? 0) - (a.h ?? 0)) * f, heading, done: false };
    }
    left -= seg;
  }
  const last = p[p.length - 1] ?? { floorId: GROUND_ID, x: 0, y: 0 };
  return { ...last, heading, done: true };
}
export const smokeOpacity = (toxMgM3: number) => (toxMgM3 < 1 ? 0 : Math.min(0.6, 0.12 + 0.15 * Math.log10(toxMgM3)));
export const hazeOpacity = (kPa: number) => Math.min(0.45, Math.max(0, (95 - kPa) / 60)); // condensation haze as pressure drops
export const quantise = (v: number, step = 0.05) => Math.round(v / step) * step;
// Airflow particles along a ventilation link: none below 0.002 m³/s; more and faster with more flow.
export const streamDensity = (q: number) => (q < 0.002 ? 0 : Math.max(1, Math.min(8, Math.round(q * 30))));
export const streamSpeed = (q: number) => 0.3 + Math.min(2.5, q * 2);
// Breach venting: the hull point of the breached room's storey nearest to the room, and the outward direction.
export function ventPoint(s: HabitatScenario, floorId: string, x: number, y: number): { x: number; y: number; dx: number; dy: number } {
  const f = floorsOf(s).find((q) => q.id === floorId) ?? floorsOf(s)[0];
  const d = [{ v: x, p: { x: 0, y, dx: -1, dy: 0 } }, { v: f.width - x, p: { x: f.width, y, dx: 1, dy: 0 } }, { v: y, p: { x, y: 0, dx: 0, dy: -1 } }, { v: f.length - y, p: { x, y: f.length, dx: 0, dy: 1 } }];
  return d.reduce((a, b) => (b.v < a.v ? b : a)).p;
}

// ROOM CONTROL PANELS (M17): one per room with a door, on the inside face of the door wall beside the door
// (whichever side is clear of furniture at panel height), its screen showing that room's live status.
export const PANEL = { width: 0.28, y: 1.45, half: 0.11, gap: 0.25 };
export type RoomPanel = { zoneId: string; floorId: string; x: number; y: number; side: Side }; // plan point on the inner wall face; side: the wall
const panelCache = new WeakMap<HabitatScenario, RoomPanel[]>(); // the layer asks on every simulation tick
export function roomPanels(s: HabitatScenario, wallT = WALL_T): RoomPanel[] {
  const hit = wallT === WALL_T ? panelCache.get(s) : undefined;
  if (hit) return hit;
  const out: RoomPanel[] = [];
  if (wallT === WALL_T) panelCache.set(s, out);
  for (const f of floorsOf(s)) for (const z of floorScenario(s, f.id).zones) {
    if (!z.door) continue;
    const [a, b] = doorSegment(z.rect, z.door), r = z.rect, side = z.door.side, horiz = side === "north" || side === "south";
    const lo = horiz ? Math.min(a.x, b.x) : Math.min(a.y, b.y), hi = horiz ? Math.max(a.x, b.x) : Math.max(a.y, b.y);
    const span = horiz ? [r.x + wallT, r.x + r.width - wallT] : [r.y + wallT, r.y + r.length - wallT];
    const face = side === "north" ? r.y + wallT : side === "south" ? r.y + r.length - wallT : side === "west" ? r.x + wallT : r.x + r.width - wallT;
    const parts = placeFurniture(z, { wallThickness: wallT, wallHeight: f.clearHeight, doorHeight: 2 }).filter((p) => p.y0 < PANEL.y + PANEL.half && p.y0 + p.height > PANEL.y - PANEL.half);
    for (const c of [hi + PANEL.gap + PANEL.width / 2, lo - PANEL.gap - PANEL.width / 2]) {
      if (c - PANEL.width / 2 < span[0] || c + PANEL.width / 2 > span[1]) continue;
      const foot: Rect = horiz ? { x: c - PANEL.width / 2, y: side === "north" ? face : face - 0.1, width: PANEL.width, length: 0.1 } : { x: side === "west" ? face : face - 0.1, y: c - PANEL.width / 2, width: 0.1, length: PANEL.width };
      if (parts.some((p) => overlaps(p.rect, foot))) continue;
      out.push({ zoneId: z.id, floorId: f.id, x: horiz ? c : face, y: horiz ? face : c, side });
      break;
    }
  }
  return out;
}

// COMMUNICATIONS ANTENNA (M17): beyond the north-east hull corner (clear of airlocks and the power system),
// aimed at Earth where Earth is in the sky (from the Moon; below in orbit); elsewhere at an illustrative relay.
// M17.3: where Earth is drawn in the sky (terrain.ts SKY) is the single source, so the dish follows it.
const RELAY: Record<"mars" | "earth", [number, number, number]> = { mars: [0.3, 0.5, -0.8], earth: [0.2, 0.8, -0.55] };
export const antennaAim = (k: Surroundings): [number, number, number] => SKY[k].earth?.dir ?? RELAY[k as "mars" | "earth"] ?? [0, 1, 0];
export const antennaSpot = (s: HabitatScenario) => ({ x: s.habitat.width + HULL.thickness + 3, y: -HULL.thickness - 3 });
