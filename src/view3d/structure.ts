import { blocksDoor, radialAngle } from "../domain/envelope";
import { doorSegment, exitWall, roomDoors } from "../domain/egress";
import { bulkheads, ceilingAt, isRound, type Hull } from "../domain/hull";
import type { HabitatScenario, Rect, Side } from "../domain/types";
import { ZONE_META } from "../zoneMeta";
import { rectToBox, toScene, type Box } from "./coords";
import { placeFurniture } from "./furniture";

// ARCHITECTURE (advanced 3D). Pure: the 2D layout → architectural parts (slab, walls with real openings,
// lintels, hull with windows, roof, ceilings, lights, columns, furniture) plus 2D colliders for the
// walkthrough. Depends only on the layout and the view settings, never on selection or audit state, so
// it is rebuilt only when the layout or the wall settings change. Everything is schematic.

export type Layer = "floor" | "shell" | "roof" | "walls" | "doors" | "windows" | "ceilings" | "lighting" | "structure" | "furniture" | "vertical" | "utilities";
export const LAYERS: Layer[] = ["floor", "shell", "roof", "walls", "doors", "windows", "ceilings", "lighting", "structure", "furniture", "vertical", "utilities"];
export type Mat = "slab" | "floor" | "hull" | "wall" | "trim" | "glass" | "metal" | "fabric" | "plastic" | "plant" | "light" | "exit" | "emergency";
export type Part = { layer: Layer; mat: Mat; box: Box; color: string; zoneId?: string; itemId?: string; connId?: string; exitId?: string; label?: string; side?: Side; collide?: boolean; yaw?: number; disk?: boolean; holes?: Rect[] };
// Axis-aligned rectangle on the floor in scene coordinates (X, Z), for walkthrough collisions.
export type Collider = { minX: number; maxX: number; minZ: number; maxZ: number; circle?: { x: number; z: number; radius: number } };
// A sliding door leaf (M10), in its closed position; it slides along `slide` (unit, scene X/Z) by `travel`.
// Leaves are animated by the view (doors.ts), so they are not static parts.
export type DoorLeaf = { id?: string; zoneId: string; box: Box; slide: { x: number; z: number }; travel: number; locked?: boolean }; // locked (M11): door state "locked"
export type Structure = { parts: Part[]; colliders: Collider[]; spawn: { x: number; z: number; yaw: number }; bounds: Collider; wallHeight: number; doors: DoorLeaf[] };

export type WallSettings = { wallHeight: number; wallThickness: number; doorHeight: number; windows: boolean };
// shortcut: view settings are per session (not saved with the layout), so the layout schema stays unchanged.
export const defaultWallSettings = (s: HabitatScenario): WallSettings => ({ wallHeight: s.habitat.clearHeight, wallThickness: 0.12, doorHeight: 2.0, windows: true });

export const HULL = { thickness: 0.25, slab: 0.2, roof: 0.2, column: 0.4, windowWidth: 1.2, windowSpacing: 4, sill: 0.9, windowHead: 2.0, glass: 0.03, frame: 0.05, rib: 0.14, ribDepth: 0.1, ring: 0.2, beamSpacing: 3, beam: 0.15, beamDepth: 0.25 };

// Pieces [a, b] of [start, end] with the given gaps removed (gaps sorted, clipped, zero pieces dropped).
export function cut(start: number, end: number, gaps: [number, number][]): [number, number][] {
  const out: [number, number][] = [];
  let at = start;
  for (const [g0, g1] of [...gaps].sort((p, q) => p[0] - q[0])) {
    const a = Math.max(g0, start), b = Math.min(g1, end);
    if (b <= a) continue;
    if (a - at > 1e-6) out.push([at, a]);
    at = Math.max(at, b);
  }
  if (end - at > 1e-6) out.push([at, end]);
  return out;
}

// A strip along one side of rect r, between `from` and `to` along that side, `t` thick, inside r
// (offset = 0) or outside r (offset = -t), as a plan rect.
export function sideStrip(r: Rect, side: Side, from: number, to: number, t: number, outside = false): Rect {
  const o = outside ? -t : 0;
  if (side === "north") return { x: from, y: r.y + o, width: to - from, length: t };
  if (side === "south") return { x: from, y: r.y + r.length - (outside ? 0 : t), width: to - from, length: t };
  if (side === "west") return { x: r.x + o, y: from, width: t, length: to - from };
  return { x: r.x + r.width - (outside ? 0 : t), y: from, width: t, length: to - from };
}

const SIDES: Side[] = ["north", "south", "west", "east"];
const horiz = (side: Side) => side === "north" || side === "south";

// Rect minus holes, as non-overlapping rects (for slabs and roofs with stair/shaft openings).
export function subtract(r: Rect, holes: Rect[]): Rect[] {
  let pieces = [r];
  for (const o of holes) {
    pieces = pieces.flatMap((p) => {
      const x0 = Math.max(p.x, o.x), x1 = Math.min(p.x + p.width, o.x + o.width), y0 = Math.max(p.y, o.y), y1 = Math.min(p.y + p.length, o.y + o.length);
      if (x1 - x0 <= 1e-9 || y1 - y0 <= 1e-9) return [p];
      return [
        { x: p.x, y: p.y, width: p.width, length: y0 - p.y },
        { x: p.x, y: y1, width: p.width, length: p.y + p.length - y1 },
        { x: p.x, y: y0, width: x0 - p.x, length: y1 - y0 },
        { x: x1, y: y0, width: p.x + p.width - x1, length: y1 - y0 },
      ].filter((q) => q.width > 1e-9 && q.length > 1e-9);
    });
  }
  return pieces;
}

// M9 storey options. frame: the habitat whose centre is the scene origin (the ground floor, so all storeys
// line up); slabHoles / roofHoles: openings for vertical connections; roofCover: roof areas covered by the
// storey above (no roof drawn there); hullHeight: hull walls up to the next storey's slab; spawnNear: start
// point for the walkthrough on a storey without an exterior exit (a stair landing).
type Habitat = HabitatScenario["habitat"];
// hull / elevation: a curved pressure shell (drawn by hullScene.ts) replaces the box hull, roof and columns;
// room walls are lowered where the shell comes down. elevation = this storey's floor above the ground floor.
export type StoreyOptions = { frame?: Habitat; slabHoles?: Rect[]; roofHoles?: Rect[]; roofCover?: Rect[]; hullHeight?: number; spawnNear?: Rect; hull?: Hull; elevation?: number };

export function buildStructure(s: HabitatScenario, ws: WallSettings = defaultWallSettings(s), opt: StoreyOptions = {}): Structure {
  const h = s.habitat, { width: W, length: L, clearHeight: H } = h;
  const frame = opt.frame ?? h;
  const hullH = Math.max(opt.hullHeight ?? H, H);
  const parts: Part[] = [];
  const doors: DoorLeaf[] = [];
  const box = (r: Rect, y0: number, height: number) => rectToBox(frame, r, y0, height);
  const add = (p: Part) => parts.push(p);
  const T = h.wallThickness ?? HULL.thickness;
  const wallH = Math.min(Math.max(ws.wallHeight, 1), H);
  const doorH = Math.min(ws.doorHeight, wallH);
  const t = Math.min(Math.max(ws.wallThickness, 0.04), 0.3);
  const hull = opt.hull ?? s.hull, elev = opt.elevation ?? 0;
  // Headroom under a curved shell along a line on this storey (min of samples); Infinity without a hull.
  const headAlong = (a: { x: number; y: number }, b: { x: number; y: number }) => {
    if (!hull) return Infinity;
    const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / 0.25));
    let m = Infinity;
    for (let i = 0; i <= n; i++) m = Math.min(m, ceilingAt(hull, frame.width, frame.length, { x: a.x + ((b.x - a.x) * i) / n, y: a.y + ((b.y - a.y) * i) / n }) - elev);
    return m;
  };

  if (h.shape === "cylinder") {
    const radius = W / 2;
    const outer = { x: -T, y: -T, width: W + 2 * T, length: L + 2 * T };
    // A dome or inflatable shell over the circular footprint (hullScene.ts) draws its own deck, wall and roof.
    const shell = !!hull;
    if (!shell) add({ layer: "floor", mat: "slab", box: box(outer, -HULL.slab, HULL.slab), color: "#3b4558", disk: true, holes: opt.slabHoles });
    if (!shell && !opt.roofCover?.length) add({ layer: "roof", mat: "hull", box: box(outer, hullH, HULL.roof), color: "#aeb9cc", disk: true, holes: opt.roofHoles });
    const openings = s.exits.map((e) => {
      const angle = (radialAngle(h, e.position) + Math.PI * 2) % (Math.PI * 2);
      const half = Math.asin(Math.min(1, e.width / W));
      return { angle, half, e };
    });
    const delta = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));
    const edges = [...Array.from({ length: 65 }, (_, i) => i * Math.PI / 32), ...openings.flatMap(({ angle, half }) =>
      [angle - half, angle + half].map((v) => (v + Math.PI * 2) % (Math.PI * 2)))].sort((a, b) => a - b);
    const segment = (layer: Part["layer"], mat: Mat, angle: number, width: number, y: number, height: number, color: string, exitId?: string) => {
      if (height < 0.001 || width < 0.001) return;
      const mid = radius + T / 2;
      add({ layer, mat, color, side: exitWall({ id: "", width: 0, position: { x: radius + radius * Math.cos(angle), y: radius + radius * Math.sin(angle) } }, W, L), yaw: Math.PI / 2 - angle, box: box({ x: radius + mid * Math.cos(angle) - width / 2, y: radius + mid * Math.sin(angle) - Math.max(0.04, T) / 2, width, length: Math.max(0.04, T) }, y, height), ...(exitId ? { exitId } : {}) });
    };
    for (let i = 1; i < edges.length; i++) {
      const from = edges[i - 1], to = edges[i], mid = (from + to) / 2;
      const opening = openings.find((o) => Math.abs(delta(mid, o.angle)) < o.half);
      const sill = opening ? Math.min(H, opening.e.height ?? doorH) : 0;
      if (!shell) segment("shell", "hull", mid, (radius + T) * (to - from) + 0.002, sill, hullH - sill, "#c4cede");
    }
    for (const { angle, e } of openings) {
      const height = Math.min(H, e.height ?? doorH);
      const color = blocksDoor(e.state) ? "#fb7185" : e.kind === "airlock" ? "#c084fc" : "#34d399";
      segment("doors", "exit", angle, e.width, 0, blocksDoor(e.state) ? height : 0.04, color, e.id);
      segment("lighting", "exit", angle, Math.min(0.6, e.width), Math.min(height + 0.05, H - 0.15), 0.13, color, e.id);
    }
  } else {
  // Floor slab (with thickness) under the habitat and its hull, top at y = 0.
  // A round hull's deck is a disc drawn by hullScene.ts.
  if (hull && isRound(hull)) {
    /* no box slab */
  } else for (const r of subtract({ x: -T, y: -T, width: W + 2 * T, length: L + 2 * T }, opt.slabHoles ?? [])) add({ layer: "floor", mat: "slab", box: box(r, -HULL.slab, HULL.slab), color: "#3b4558" });

  // Hull walls (outside the floor), with the exit opening (and a lintel above it) and window openings.
  const whole: Rect = { x: 0, y: 0, width: W, length: L };
  for (const side of SIDES) {
    const len = horiz(side) ? W : L;
    const exits = s.exits.filter((e) => exitWall(e, W, L) === side).map((e) => {
      const offset = horiz(side) ? e.position.x : e.position.y;
      return { e, gap: [offset - e.width / 2, offset + e.width / 2] as [number, number] };
    });
    if (hull) {
      // Curved hull: only the exit thresholds and their signs here; the shell itself is drawn by hullScene.ts.
      for (const { e, gap: exitGap } of exits) {
        const color = blocksDoor(e.state) ? "#fb7185" : e.kind === "airlock" ? "#c084fc" : "#34d399";
        add({ layer: "doors", mat: "exit", box: box(sideStrip(whole, side, exitGap[0], exitGap[1], T, true), 0, 0.04), color, side });
        const sign = sideStrip(whole, side, (exitGap[0] + exitGap[1]) / 2 - 0.3, (exitGap[0] + exitGap[1]) / 2 + 0.3, 0.04);
        add({ layer: "lighting", mat: "exit", box: box(sign, Math.min(Math.min(H, e.height ?? doorH) + 0.08, H - 0.2), 0.16), color, side, label: e.emergency === false ? "Entrance" : "Emergency exit" });
      }
      continue;
    }
    const windows: [number, number][] = [];
    const head = Math.min(HULL.windowHead, H - 0.3);
    if (ws.windows && head - HULL.sill >= 0.7)
      for (let c = HULL.windowSpacing / 2; c + HULL.windowWidth / 2 <= len - 0.5; c += HULL.windowSpacing) {
        const w: [number, number] = [c - HULL.windowWidth / 2, c + HULL.windowWidth / 2];
        if (w[0] < 0.5 || exits.some(({ gap }) => w[1] > gap[0] - 0.6 && w[0] < gap[1] + 0.6)) continue;
        windows.push(w);
      }
    // Full-height pieces between openings (corners extended by T so the shell closes).
    const gaps = [...windows, ...exits.map(({ gap }) => gap)];
    for (const [a, b] of cut(-T, len + T, gaps)) add({ layer: "shell", mat: "hull", box: box(sideStrip(whole, side, a, b, T, true), 0, hullH), color: "#c4cede", side, collide: true });
    for (const [a, b] of windows) {
      add({ layer: "shell", mat: "hull", box: box(sideStrip(whole, side, a, b, T, true), 0, HULL.sill), color: "#c4cede", side, collide: true });
      add({ layer: "shell", mat: "hull", box: box(sideStrip(whole, side, a, b, T, true), head, hullH - head), color: "#c4cede", side });
      const pane = sideStrip(whole, side, a, b, T, true);
      const mid = horiz(side) ? { ...pane, y: pane.y + T / 2 - HULL.glass / 2, length: HULL.glass } : { ...pane, x: pane.x + T / 2 - HULL.glass / 2, width: HULL.glass };
      add({ layer: "windows", mat: "glass", box: box(mid, HULL.sill, head - HULL.sill), color: "#9fd8ff", side, collide: true });
    }
    // STRUCTURAL FRAME (M10, illustrative): external ribs at the window piers and a ring beam at the top.
    for (let c = HULL.windowSpacing; c < len; c += HULL.windowSpacing) {
      if (exits.some(({ gap }) => c > gap[0] - 0.3 && c < gap[1] + 0.3)) continue;
      add({ layer: "structure", mat: "metal", box: box(sideStrip(whole, side, c - HULL.rib / 2, c + HULL.rib / 2, T + HULL.ribDepth, true), 0, hullH), color: "#7d8ba1", side, label: "Hull rib" });
    }
    add({ layer: "structure", mat: "metal", box: box(sideStrip(whole, side, -T, len + T, T + HULL.ribDepth, true), hullH - HULL.ring, HULL.ring), color: "#7d8ba1", side, label: "Ring beam" });
    for (const { e, gap: exitGap } of exits) {
      const doorH = Math.min(H, e.height ?? ws.doorHeight);
      const closed = blocksDoor(e.state);
      const color = closed ? "#fb7185" : e.kind === "airlock" ? "#c084fc" : "#34d399";
      if (hullH - doorH > 0.01) add({ layer: "shell", mat: "hull", box: box(sideStrip(whole, side, exitGap[0], exitGap[1], T, true), doorH, hullH - doorH), color: "#c4cede", side });
      add({ layer: "doors", mat: "exit", box: box(sideStrip(whole, side, exitGap[0], exitGap[1], T, true), 0, closed ? doorH : 0.04), color, side, collide: closed, exitId: e.id });
      // Illuminated exit sign above the opening, inside the hull.
      const sign = sideStrip(whole, side, (exitGap[0] + exitGap[1]) / 2 - 0.3, (exitGap[0] + exitGap[1]) / 2 + 0.3, 0.04);
      add({ layer: "lighting", mat: "exit", box: box(sign, Math.min(doorH + 0.08, H - 0.2), 0.16), color, side, label: e.emergency === false ? "Entrance" : "Emergency exit", exitId: e.id });
    }
  }
  // Roof and corner columns (box hull only).
  if (!hull) for (const r of subtract({ x: -T, y: -T, width: W + 2 * T, length: L + 2 * T }, [...(opt.roofHoles ?? []), ...(opt.roofCover ?? [])])) add({ layer: "roof", mat: "hull", box: box(r, hullH, HULL.roof), color: "#aeb9cc" });
  const c = HULL.column;
  if (!hull) for (const [x, y] of [[-T, -T], [W + T - c, -T], [-T, L + T - c], [W + T - c, L + T - c]]) add({ layer: "structure", mat: "metal", box: box({ x: x - 0.05, y: y - 0.05, width: c, length: c }, -HULL.slab, hullH + HULL.slab + HULL.roof), color: "#8c9ab0", collide: true, label: "Corner column" });
  // Floor beams under the slab every 3 m (not under openings).
  if (!hull) for (let x = HULL.beamSpacing; x < W; x += HULL.beamSpacing)
    for (const r of subtract({ x: x - HULL.beam / 2, y: -T, width: HULL.beam, length: L + 2 * T }, opt.slabHoles ?? []))
      add({ layer: "structure", mat: "metal", box: box(r, -HULL.slab - HULL.beamDepth, HULL.beamDepth), color: "#6b7a90", label: "Floor beam" });

  }

  // Rooms: floor finish, inset walls with real door openings (lintel above), door frame, ceiling and light.
  for (const z of s.zones) {
    const r = z.rect, tint = ZONE_META[z.type].color;
    add({ layer: "floor", mat: "floor", box: box(r, 0, 0.012), color: tint, zoneId: z.id });
    // Under a curved hull each wall is only as tall as the headroom along it (never below 0.6 m).
    const sideH = (side: Side) => {
      const a = side === "east" ? { x: r.x + r.width, y: r.y } : { x: r.x, y: side === "south" ? r.y + r.length : r.y };
      const b = side === "west" ? { x: r.x, y: r.y + r.length } : side === "north" ? { x: r.x + r.width, y: r.y } : { x: r.x + r.width, y: r.y + r.length };
      return Math.min(wallH, Math.max(0.6, headAlong(a, b) - 0.05));
    };
    const roomH = Math.min(...SIDES.map(sideH));
    for (const side of SIDES) {
      const wallH = sideH(side);
      const start = horiz(side) ? r.x : r.y, end = horiz(side) ? r.x + r.width : r.y + r.length;
      const openings = roomDoors(z).filter((door) => door.side === side).map((door) => {
        const seg = doorSegment(r, door);
        return { door, gap: (horiz(side) ? [seg[0].x, seg[1].x] : [seg[0].y, seg[1].y]) as [number, number] };
      });
      for (const [a, b] of cut(start, end, openings.map(({ gap }) => gap))) add({ layer: "walls", mat: "wall", box: box(sideStrip(r, side, a, b, t), 0, wallH), color: "#dfe5ee", zoneId: z.id, side, collide: true });
      // Colour band along the top of each room wall in the room type's colour (matches the 2D plan at a glance).
      add({ layer: "structure", mat: "trim", box: box(sideStrip(r, side, start, end, t + 0.01), wallH - 0.08, 0.06), color: tint, zoneId: z.id, side, label: "Room colour band" });
      for (const { door, gap } of openings) {
        const doorH = Math.min(wallH, door.height ?? ws.doorHeight);
        if (wallH - doorH > 0.01) add({ layer: "walls", mat: "wall", box: box(sideStrip(r, side, gap[0], gap[1], t), doorH, wallH - doorH), color: "#dfe5ee", zoneId: z.id, side });
        // Door frame: two thin jambs and a head, and a threshold strip; the opening itself stays open.
        const f = HULL.frame;
        add({ layer: "doors", mat: "trim", box: box(sideStrip(r, side, gap[0], gap[0] + f, t + 0.02), 0, doorH), color: tint, zoneId: z.id, side, collide: true });
        add({ layer: "doors", mat: "trim", box: box(sideStrip(r, side, gap[1] - f, gap[1], t + 0.02), 0, doorH), color: tint, zoneId: z.id, side, collide: true });
        add({ layer: "doors", mat: "trim", box: box(sideStrip(r, side, gap[0], gap[1], t + 0.02), doorH - f, f), color: tint, zoneId: z.id, side });
        add({ layer: "doors", mat: "trim", box: box(sideStrip(r, side, gap[0], gap[1], t), 0, 0.02), color: "#e9f6ff", zoneId: z.id, side });
        // Sliding leaf between the jambs, half the wall thick, sliding towards the first jamb into the wall.
        const travel = gap[1] - gap[0] - 2 * f;
        if (travel > 0.2) {
          const strip = sideStrip(r, side, gap[0] + f, gap[1] - f, t);
          const leaf = horiz(side) ? { ...strip, y: strip.y + t / 4, length: t / 2 } : { ...strip, x: strip.x + t / 4, width: t / 2 };
          doors.push({ ...(door.id ? { id: door.id } : {}), zoneId: z.id, box: box(leaf, 0.02, doorH - f - 0.02), slide: horiz(side) ? { x: -1, z: 0 } : { x: 0, z: -1 }, travel, ...(blocksDoor(door.state) ? { locked: true } : {}) });
        }
      }
    }
    add({ layer: "ceilings", mat: "wall", box: box({ x: r.x + t, y: r.y + t, width: r.width - 2 * t, length: r.length - 2 * t }, roomH - 0.04, 0.04), color: "#eef2f7", zoneId: z.id });
    const lw = Math.min(1.2, r.width * 0.4), ll = Math.min(1.2, r.length * 0.4);
    add({ layer: "ceilings", mat: "light", box: box({ x: r.x + r.width / 2 - lw / 2, y: r.y + r.length / 2 - ll / 2, width: lw, length: ll }, roomH - 0.07, 0.03), color: "#fff6e6", zoneId: z.id });
    parts.push(...placeFurniture(z, { wallThickness: t, wallHeight: roomH, doorHeight: Math.min(doorH, roomH) }).map((p) => ({ ...p, box: box(p.rect, p.y0, p.height) })) as Part[]);
  }

  // Colliders: footprints of everything solid at walking height (walls, hull below windows, glass, frames, furniture).
  const colliders: Collider[] = parts.filter((p) => p.collide).map((p) => ({ minX: p.box.centre.x - p.box.size.x / 2, maxX: p.box.centre.x + p.box.size.x / 2, minZ: p.box.centre.z - p.box.size.z / 2, maxZ: p.box.centre.z + p.box.size.z / 2 }));
  if (hull) colliders.push(...hullColliders(s, hull, frame, opt.elevation === undefined || opt.elevation === 0));

  // Walkthrough start: just inside the exit, facing into the habitat, at the first spot clear of every
  // collider (the exit area may be obstructed); the habitat centre if there is no exit.
  const e = s.exits[0];
  let spawn = { ...toScene(frame, { x: W / 2, y: L / 2 }), yaw: 0 };
  if (e) {
    const wall = exitWall(e, W, L);
    const angle = radialAngle(h, e.position);
    const inward = h.shape === "cylinder" ? [-Math.cos(angle), -Math.sin(angle)] : { west: [1, 0], east: [-1, 0], north: [0, 1], south: [0, -1] }[wall];
    // yaw 0 looks towards −Z (2D "up"); yaw turns anticlockwise seen from above.
    const yaw = h.shape === "cylinder" ? Math.atan2(-inward[0], -inward[1]) : wall === "west" ? -Math.PI / 2 : wall === "east" ? Math.PI / 2 : wall === "north" ? Math.PI : 0;
    const free = (x: number, z: number) => colliders.every((c) => x + 0.3 <= c.minX || x - 0.3 >= c.maxX || z + 0.3 <= c.minZ || z - 0.3 >= c.maxZ);
    let best = toScene(frame, { x: e.position.x + inward[0] * 1.2, y: e.position.y + inward[1] * 1.2 });
    search: for (const d of [1.2, 0.8, 1.6, 2, 2.5, 3]) for (const lat of [0, 0.3, -0.3, 0.6, -0.6]) {
      const p = toScene(frame, { x: e.position.x + inward[0] * d + inward[1] * lat, y: e.position.y + inward[1] * d + inward[0] * lat });
      if (free(p.x, p.z)) { best = p; break search; }
    }
    if (h.shape === "rectangle" || Math.hypot(best.x - spawn.x, best.z - spawn.z) < W / 2) spawn = { ...best, yaw };
  } else if (opt.spawnNear) {
    // No exterior exit on this storey: start beside the stair/ladder landing, facing into the storey.
    const n = opt.spawnNear, cx = n.x + n.width / 2, cy = n.y + n.length / 2;
    const free = (x: number, z: number) => colliders.every((c) => x + 0.3 <= c.minX || x - 0.3 >= c.maxX || z + 0.3 <= c.minZ || z - 0.3 >= c.maxZ);
    search: for (const d of [0.8, 1.2, 1.6, 2.2, 3]) for (const [dx, dy] of [[-1, 0], [1, 0], [0, 1], [0, -1]]) {
      const q = { x: cx + dx * (n.width / 2 + d), y: cy + dy * (n.length / 2 + d) };
      if (q.x < 0.3 || q.y < 0.3 || q.x > W - 0.3 || q.y > L - 0.3) continue;
      const p = toScene(frame, q);
      // Candidates are outside the footprint by construction; face away from the landing (yaw 0 looks to −Z).
      if (free(p.x, p.z)) {
        spawn = { ...p, yaw: Math.atan2(-dx, -dy) };
        break search;
      }
    }
  }
  return { parts, doors, colliders, spawn: { x: spawn.x, z: spawn.z, yaw: spawn.yaw }, bounds: { ...(h.shape === "cylinder" ? { circle: { x: (W - frame.width) / 2, z: (L - frame.length) / 2, radius: W / 2 } } : {}), minX: toScene(frame, { x: -T, y: 0 }).x, maxX: toScene(frame, { x: W + T, y: 0 }).x, minZ: toScene(frame, { x: 0, y: -T }).z, maxZ: toScene(frame, { x: 0, y: L + T }).z }, wallHeight: wallH };
}

// Bounding box of one furniture item (the union of its parts), for the selection outline.
export function itemBounds(st: Structure, itemId: string): Box | null {
  return partBounds(st, (p) => p.itemId === itemId);
}
/** Bounds of the parts that match (a room's architecture, an entrance, a connection), or null when none do. */
export function partBounds(st: Structure, match: (p: Part) => boolean): Box | null {
  const ps = st.parts.filter(match);
  if (!ps.length) return null;
  const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const { box: b } of ps) for (const k of ["x", "y", "z"] as const) {
    lo[k] = Math.min(lo[k], b.centre[k] - b.size[k] / 2); hi[k] = Math.max(hi[k], b.centre[k] + b.size[k] / 2);
  }
  return { centre: { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: (lo.z + hi.z) / 2 }, size: { x: hi.x - lo.x, y: hi.y - lo.y, z: hi.z - lo.z } };
}

// Walkthrough colliders for a curved hull: the deck edge (with the exit opening), the floor outside a round
// shell (strips), and module bulkheads (with their hatch). Scene coordinates of the ground frame.
function hullColliders(s: HabitatScenario, hull: Hull, frame: Habitat, ground: boolean): Collider[] {
  const { width: W, length: L } = s.habitat, T = HULL.thickness;
  const out: Collider[] = [];
  const rc = (r: Rect) => { const b = rectToBox(frame, r, 0, 1); out.push({ minX: b.centre.x - b.size.x / 2, maxX: b.centre.x + b.size.x / 2, minZ: b.centre.z - b.size.z / 2, maxZ: b.centre.z + b.size.z / 2 }); };
  const whole: Rect = { x: 0, y: 0, width: W, length: L };
  for (const side of SIDES) {
    const len = horiz(side) ? W : L;
    const e = s.exits.find((x) => exitWall(x, W, L) === side);
    const gap: [number, number][] = e ? [[(horiz(side) ? e.position.x : e.position.y) - e.width / 2, (horiz(side) ? e.position.x : e.position.y) + e.width / 2]] : [];
    for (const [a, b] of cut(-T, len + T, gap)) rc(sideStrip(whole, side, a, b, T, true));
  }
  if (isRound(hull)) {
    const n = Math.max(8, Math.ceil(L / 0.25));
    for (let i = 0; i < n; i++) {
      const y0 = (L * i) / n, y1 = (L * (i + 1)) / n;
      // Keep the strip open where it is inside the deck ellipse at both of its edges.
      // The strip is open only where it is inside the deck ellipse at both of its edges.
      const half = Math.min(...[y0, y1].map((y) => (W / 2) * Math.sqrt(Math.max(0, 1 - ((y - L / 2) / (L / 2)) ** 2))));
      const inner = W / 2 - half;
      const keepE = s.exits.some((e) => e.position.y > y0 - 0.5 && e.position.y < y1 + 0.5 && e.position.x <= 0.01);
      if (inner > 0.02 && !keepE) rc({ x: 0, y: y0, width: inner, length: y1 - y0 });
      if (inner > 0.02) rc({ x: W - inner, y: y0, width: inner, length: y1 - y0 });
    }
  }
  if (ground) {
    const b = bulkheads(hull, W, L);
    for (const x of b.xs) for (const [a, c] of cut(0, L, [b.hatch])) rc({ x: x - 0.05, y: a, width: 0.1, length: c - a });
  }
  return out;
}
