import { doorSegment, exitWall } from "../domain/egress";
import type { HabitatScenario, Rect, Side } from "../domain/types";
import { ZONE_META } from "../zoneMeta";
import { rectToBox, toScene, type Box } from "./coords";
import { placeFurniture } from "./furniture";

// ARCHITECTURE (advanced 3D). Pure: the 2D layout → architectural parts (slab, walls with real openings,
// lintels, hull with windows, roof, ceilings, lights, columns, furniture) plus 2D colliders for the
// walkthrough. Depends only on the layout and the view settings, never on selection or audit state, so
// it is rebuilt only when the layout or the wall settings change. Everything is schematic.

export type Layer = "floor" | "shell" | "roof" | "walls" | "doors" | "windows" | "ceilings" | "lighting" | "structure" | "furniture";
export const LAYERS: Layer[] = ["floor", "shell", "roof", "walls", "doors", "windows", "ceilings", "lighting", "structure", "furniture"];
export type Mat = "slab" | "floor" | "hull" | "wall" | "trim" | "glass" | "metal" | "fabric" | "plastic" | "plant" | "light" | "exit" | "emergency";
export type Part = { layer: Layer; mat: Mat; box: Box; color: string; zoneId?: string; itemId?: string; label?: string; side?: Side; collide?: boolean };
// Axis-aligned rectangle on the floor in scene coordinates (X, Z), for walkthrough collisions.
export type Collider = { minX: number; maxX: number; minZ: number; maxZ: number };
export type Structure = { parts: Part[]; colliders: Collider[]; spawn: { x: number; z: number; yaw: number }; bounds: Collider; wallHeight: number };

export type WallSettings = { wallHeight: number; wallThickness: number; doorHeight: number; windows: boolean };
// shortcut: view settings are per session (not saved with the layout), so the layout schema stays unchanged.
export const defaultWallSettings = (s: HabitatScenario): WallSettings => ({ wallHeight: s.habitat.clearHeight, wallThickness: 0.12, doorHeight: 2.0, windows: true });

export const HULL = { thickness: 0.25, slab: 0.2, roof: 0.2, column: 0.4, windowWidth: 1.2, windowSpacing: 4, sill: 0.9, windowHead: 2.0, glass: 0.03, frame: 0.05 };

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

export function buildStructure(s: HabitatScenario, ws: WallSettings = defaultWallSettings(s)): Structure {
  const h = s.habitat, { width: W, length: L, clearHeight: H } = h;
  const parts: Part[] = [];
  const box = (r: Rect, y0: number, height: number) => rectToBox(h, r, y0, height);
  const add = (p: Part) => parts.push(p);
  const T = HULL.thickness;
  const wallH = Math.min(Math.max(ws.wallHeight, 1), H);
  const doorH = Math.min(ws.doorHeight, wallH);
  const t = Math.min(Math.max(ws.wallThickness, 0.04), 0.3);

  // Floor slab (with thickness) under the habitat and its hull, top at y = 0.
  add({ layer: "floor", mat: "slab", box: box({ x: -T, y: -T, width: W + 2 * T, length: L + 2 * T }, -HULL.slab, HULL.slab), color: "#3b4558" });

  // Hull walls (outside the floor), with the exit opening (and a lintel above it) and window openings.
  const whole: Rect = { x: 0, y: 0, width: W, length: L };
  for (const side of SIDES) {
    const len = horiz(side) ? W : L;
    const exit = s.exits.find((e) => exitWall(e, W, L) === side);
    const exitGap: [number, number] | null = exit ? [(horiz(side) ? exit.position.x : exit.position.y) - exit.width / 2, (horiz(side) ? exit.position.x : exit.position.y) + exit.width / 2] : null;
    const windows: [number, number][] = [];
    const head = Math.min(HULL.windowHead, H - 0.3);
    if (ws.windows && head - HULL.sill >= 0.7)
      for (let c = HULL.windowSpacing / 2; c + HULL.windowWidth / 2 <= len - 0.5; c += HULL.windowSpacing) {
        const w: [number, number] = [c - HULL.windowWidth / 2, c + HULL.windowWidth / 2];
        if (w[0] < 0.5 || (exitGap && w[1] > exitGap[0] - 0.6 && w[0] < exitGap[1] + 0.6)) continue;
        windows.push(w);
      }
    // Full-height pieces between openings (corners extended by T so the shell closes).
    const gaps = [...windows, ...(exitGap ? [exitGap] : [])];
    for (const [a, b] of cut(-T, len + T, gaps)) add({ layer: "shell", mat: "hull", box: box(sideStrip(whole, side, a, b, T, true), 0, H), color: "#c4cede", side, collide: true });
    for (const [a, b] of windows) {
      add({ layer: "shell", mat: "hull", box: box(sideStrip(whole, side, a, b, T, true), 0, HULL.sill), color: "#c4cede", side, collide: true });
      add({ layer: "shell", mat: "hull", box: box(sideStrip(whole, side, a, b, T, true), head, H - head), color: "#c4cede", side });
      const pane = sideStrip(whole, side, a, b, T, true);
      const mid = horiz(side) ? { ...pane, y: pane.y + T / 2 - HULL.glass / 2, length: HULL.glass } : { ...pane, x: pane.x + T / 2 - HULL.glass / 2, width: HULL.glass };
      add({ layer: "windows", mat: "glass", box: box(mid, HULL.sill, head - HULL.sill), color: "#9fd8ff", side, collide: true });
    }
    if (exitGap) {
      if (H - doorH > 0.01) add({ layer: "shell", mat: "hull", box: box(sideStrip(whole, side, exitGap[0], exitGap[1], T, true), doorH, H - doorH), color: "#c4cede", side });
      add({ layer: "doors", mat: "exit", box: box(sideStrip(whole, side, exitGap[0], exitGap[1], T, true), 0, 0.04), color: "#34d399", side });
      // Illuminated exit sign above the opening, inside the hull.
      const sign = sideStrip(whole, side, (exitGap[0] + exitGap[1]) / 2 - 0.3, (exitGap[0] + exitGap[1]) / 2 + 0.3, 0.04);
      add({ layer: "lighting", mat: "exit", box: box(sign, Math.min(doorH + 0.08, H - 0.2), 0.16), color: "#34d399", side, label: "Emergency exit" });
    }
  }
  // Roof and corner columns.
  add({ layer: "roof", mat: "hull", box: box({ x: -T, y: -T, width: W + 2 * T, length: L + 2 * T }, H, HULL.roof), color: "#aeb9cc" });
  const c = HULL.column;
  for (const [x, y] of [[-T, -T], [W + T - c, -T], [-T, L + T - c], [W + T - c, L + T - c]]) add({ layer: "structure", mat: "metal", box: box({ x: x - 0.05, y: y - 0.05, width: c, length: c }, -HULL.slab, H + HULL.slab + HULL.roof), color: "#8c9ab0", collide: true });

  // Rooms: floor finish, inset walls with real door openings (lintel above), door frame, ceiling and light.
  for (const z of s.zones) {
    const r = z.rect, tint = ZONE_META[z.type].color;
    add({ layer: "floor", mat: "floor", box: box(r, 0, 0.012), color: tint, zoneId: z.id });
    const seg = z.door ? doorSegment(r, z.door) : null;
    for (const side of SIDES) {
      const start = horiz(side) ? r.x : r.y, end = horiz(side) ? r.x + r.width : r.y + r.length;
      const gap: [number, number] | null = seg && z.door!.side === side ? (horiz(side) ? [seg[0].x, seg[1].x] : [seg[0].y, seg[1].y]) : null;
      for (const [a, b] of cut(start, end, gap ? [gap] : [])) add({ layer: "walls", mat: "wall", box: box(sideStrip(r, side, a, b, t), 0, wallH), color: "#dfe5ee", zoneId: z.id, side, collide: true });
      if (gap) {
        if (wallH - doorH > 0.01) add({ layer: "walls", mat: "wall", box: box(sideStrip(r, side, gap[0], gap[1], t), doorH, wallH - doorH), color: "#dfe5ee", zoneId: z.id, side });
        // Door frame: two thin jambs and a head, and a threshold strip; the opening itself stays open.
        const f = HULL.frame;
        add({ layer: "doors", mat: "trim", box: box(sideStrip(r, side, gap[0], gap[0] + f, t + 0.02), 0, doorH), color: tint, zoneId: z.id, side, collide: true });
        add({ layer: "doors", mat: "trim", box: box(sideStrip(r, side, gap[1] - f, gap[1], t + 0.02), 0, doorH), color: tint, zoneId: z.id, side, collide: true });
        add({ layer: "doors", mat: "trim", box: box(sideStrip(r, side, gap[0], gap[1], t + 0.02), doorH - f, f), color: tint, zoneId: z.id, side });
        add({ layer: "doors", mat: "trim", box: box(sideStrip(r, side, gap[0], gap[1], t), 0, 0.02), color: "#e9f6ff", zoneId: z.id, side });
      }
    }
    add({ layer: "ceilings", mat: "wall", box: box({ x: r.x + t, y: r.y + t, width: r.width - 2 * t, length: r.length - 2 * t }, wallH - 0.04, 0.04), color: "#eef2f7", zoneId: z.id });
    const lw = Math.min(1.2, r.width * 0.4), ll = Math.min(1.2, r.length * 0.4);
    add({ layer: "ceilings", mat: "light", box: box({ x: r.x + r.width / 2 - lw / 2, y: r.y + r.length / 2 - ll / 2, width: lw, length: ll }, wallH - 0.07, 0.03), color: "#fff6e6", zoneId: z.id });
    parts.push(...placeFurniture(z, { wallThickness: t, wallHeight: wallH, doorHeight: doorH }).map((p) => ({ ...p, box: box(p.rect, p.y0, p.height) })) as Part[]);
  }

  // Colliders: footprints of everything solid at walking height (walls, hull below windows, glass, frames, furniture).
  const colliders: Collider[] = parts.filter((p) => p.collide).map((p) => ({ minX: p.box.centre.x - p.box.size.x / 2, maxX: p.box.centre.x + p.box.size.x / 2, minZ: p.box.centre.z - p.box.size.z / 2, maxZ: p.box.centre.z + p.box.size.z / 2 }));

  // Walkthrough start: just inside the exit, facing into the habitat, at the first spot clear of every
  // collider (the exit area may be obstructed); the habitat centre if there is no exit.
  const e = s.exits[0];
  let spawn = { ...toScene(h, { x: W / 2, y: L / 2 }), yaw: 0 };
  if (e) {
    const wall = exitWall(e, W, L);
    const inward = { west: [1, 0], east: [-1, 0], north: [0, 1], south: [0, -1] }[wall];
    // yaw 0 looks towards −Z (2D "up"); yaw turns anticlockwise seen from above.
    const yaw = wall === "west" ? -Math.PI / 2 : wall === "east" ? Math.PI / 2 : wall === "north" ? Math.PI : 0;
    const free = (x: number, z: number) => colliders.every((c) => x + 0.3 <= c.minX || x - 0.3 >= c.maxX || z + 0.3 <= c.minZ || z - 0.3 >= c.maxZ);
    let best = toScene(h, { x: e.position.x + inward[0] * 1.2, y: e.position.y + inward[1] * 1.2 });
    search: for (const d of [1.2, 0.8, 1.6, 2, 2.5, 3]) for (const lat of [0, 0.3, -0.3, 0.6, -0.6]) {
      const p = toScene(h, { x: e.position.x + inward[0] * d + inward[1] * lat, y: e.position.y + inward[1] * d + inward[0] * lat });
      if (free(p.x, p.z)) { best = p; break search; }
    }
    spawn = { ...best, yaw };
  }
  return { parts, colliders, spawn: { x: spawn.x, z: spawn.z, yaw: spawn.yaw }, bounds: { minX: -W / 2 - T, maxX: W / 2 + T, minZ: -L / 2 - T, maxZ: L / 2 + T }, wallHeight: wallH };
}

// Bounding box of one furniture item (the union of its parts), for the selection outline.
export function itemBounds(st: Structure, itemId: string): Box | null {
  const ps = st.parts.filter((p) => p.itemId === itemId);
  if (!ps.length) return null;
  const lo = { x: Infinity, y: Infinity, z: Infinity }, hi = { x: -Infinity, y: -Infinity, z: -Infinity };
  for (const { box: b } of ps) for (const k of ["x", "y", "z"] as const) {
    lo[k] = Math.min(lo[k], b.centre[k] - b.size[k] / 2); hi[k] = Math.max(hi[k], b.centre[k] + b.size[k] / 2);
  }
  return { centre: { x: (lo.x + hi.x) / 2, y: (lo.y + hi.y) / 2, z: (lo.z + hi.z) / 2 }, size: { x: hi.x - lo.x, y: hi.y - lo.y, z: hi.z - lo.z } };
}
