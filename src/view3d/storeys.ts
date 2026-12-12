import { modulesOf, moduleScenario } from "../domain/modules";
import { CONNECTION_LABEL, floorScenario, floorsOf, servedFloors, UTILITY_LABEL, type FloorInfo } from "../domain/building";
import type { Leg } from "../domain/buildingEgress";
import type { HabitatScenario, Rect, VerticalConnection } from "../domain/types";
import { rectToBox, toScene, VIEW3D, type Vec3 } from "./coords";
import { flightSteps, stairPlan } from "./stairs";
import { buildStructure, HULL, type Part, type Structure, type StoreyOptions, type WallSettings } from "./structure";

// STOREYS (M9, pure). One architecture per storey, built in the storey's own vertical frame (floor surface at
// y = 0) and in the ground floor's horizontal frame, so the view places each storey with a group offset
// (elevation, plus the explode gap) without rebuilding. Vertical connections are added to the lower storey
// of each segment they span. Unchanged storeys come from a cache, so editing one storey rebuilds only it.

export type Storey = { floor: FloorInfo; rank: number; structure: Structure };
type Habitat = HabitatScenario["habitat"];
export const UTILITY_COLOR = { power: "#facc15", water: "#38bdf8", air: "#e5e7eb", comms: "#4ade80" } as const;

// Parts of connection c for the segment from storey lo (local y = 0) up by `rise` metres; `top` adds the part
// above the highest storey (shafts and lift walls up to that storey's clear height).
export function connectionParts(frame: Habitat, c: VerticalConnection, rise: number, opts: { bottom: boolean; top: boolean; topHeight: number }): Part[] {
  const out: Part[] = [];
  const r = c.rect;
  const label = `${CONNECTION_LABEL[c.kind]} “${c.name}”${c.utilities?.length ? ` · ${c.utilities.map((u) => UTILITY_LABEL[u]).join(", ")}` : ""}`;
  const add = (layer: Part["layer"], mat: Part["mat"], rect: Rect, y0: number, height: number, color: string) => out.push({ layer, mat, box: rectToBox(frame, rect, y0, height), color, connId: c.id, label });
  const along = r.length >= r.width; // stairs climb along the longer side
  const walls = (h: number, y0: number, mat: Part["mat"], color: string) => {
    const t = 0.05;
    for (const w of [{ x: r.x, y: r.y, width: r.width, length: t }, { x: r.x, y: r.y + r.length - t, width: r.width, length: t }, { x: r.x, y: r.y, width: t, length: r.length }, { x: r.x + r.width - t, y: r.y, width: t, length: r.length }])
      add("vertical", mat, w, y0, h, color);
  };
  if (c.kind === "stair" && rise > 0) {
    // Flights, landings, stringers and handrail posts from the stair plan (stairs.ts).
    const plan = stairPlan(r, rise);
    for (const seg of plan.segments) {
      if (seg.kind === "landing") { add("vertical", "trim", seg.rect, seg.y0 - 0.15, 0.15, "#aab5c5"); continue; }
      const steps = flightSteps(seg, plan.along);
      steps.forEach((st, i) => {
        add("vertical", "trim", st.rect, Math.max(0, st.top - 0.2), Math.min(0.2, st.top), "#9aa6b8");
        if (i % 3 === 0) for (const side of [0, 1]) {
          const q = st.rect;
          const post: Rect = plan.along === "y" ? { x: side ? q.x + q.width - 0.05 : q.x, y: q.y, width: 0.05, length: 0.05 } : { x: q.x, y: side ? q.y + q.length - 0.05 : q.y, width: 0.05, length: 0.05 };
          add("vertical", "metal", post, st.top, 0.9, "#cbd5e1");
        }
      });
      // Stringers along both sides of the flight.
      const q = seg.rect;
      for (const side of [0, 1]) add("vertical", "metal", plan.along === "y" ? { x: side ? q.x + q.width - 0.05 : q.x, y: q.y, width: 0.05, length: q.length } : { x: q.x, y: side ? q.y + q.length - 0.05 : q.y, width: q.width, length: 0.05 }, seg.y0, seg.y1 - seg.y0, "#6b7a90");
    }
  }
  if (c.kind === "ladder" && rise > 0) {
    const cx = r.x + r.width / 2, cy = r.y + r.length / 2, half = 0.225;
    const rail = (o: number): Rect => (along ? { x: cx - 0.025, y: cy + o - 0.025, width: 0.05, length: 0.05 } : { x: cx + o - 0.025, y: cy - 0.025, width: 0.05, length: 0.05 });
    add("vertical", "metal", rail(-half), 0, rise + 1, "#f59e0b");
    add("vertical", "metal", rail(half), 0, rise + 1, "#f59e0b");
    for (let y = 0.3; y < rise + 0.95; y += 0.3) add("vertical", "metal", along ? { x: cx - 0.02, y: cy - half, width: 0.04, length: 2 * half } : { x: cx - half, y: cy - 0.02, width: 2 * half, length: 0.04 }, y, 0.03, "#fbbf24");
  }
  if (c.kind === "elevator") {
    if (rise > 0) walls(rise, 0, "glass", "#9fd8ff");
    if (opts.bottom) add("vertical", "metal", { x: r.x + 0.1, y: r.y + 0.1, width: r.width - 0.2, length: r.length - 0.2 }, 0.02, 2.2, "#94a3b8");
    if (opts.top) walls(opts.topHeight, rise, "glass", "#9fd8ff");
  }
  if (c.kind === "shaft") {
    if (rise > 0) walls(rise, 0, "glass", "#cbd5e1");
    if (opts.top) walls(opts.topHeight, rise, "glass", "#cbd5e1");
    const us = c.utilities ?? [];
    const h = rise + (opts.top ? opts.topHeight : 0);
    us.forEach((u, i) => {
      const fx = (i + 1) / (us.length + 1);
      add("utilities", "plastic", { x: r.x + r.width * fx - 0.05, y: r.y + r.length / 2 - 0.05, width: 0.1, length: 0.1 }, 0, h, UTILITY_COLOR[u]);
    });
  }
  return out;
}

// What each storey needs from its neighbours: openings, roof covered by the storey above, hull height.
export function storeyOptions(s: HabitatScenario, i: number, fs: FloorInfo[]): StoreyOptions {
  const f = fs[i], up = fs[i + 1], down = fs[i - 1];
  const conns = s.building?.connections ?? [];
  const serves = (c: VerticalConnection, a?: FloorInfo, b?: FloorInfo) => !!a && !!b && c.floorIds.includes(a.id) && c.floorIds.includes(b.id);
  const T = HULL.thickness;
  const hullHeight = up ? Math.max(f.clearHeight, up.elevation - HULL.slab - f.elevation) : f.clearHeight;
  const landing = conns.find((c) => (c.kind === "stair" || c.kind === "ladder") && c.floorIds.includes(f.id));
  return {
    frame: { shape: "rectangle", width: s.habitat.width, length: s.habitat.length, clearHeight: s.habitat.clearHeight },
    slabHoles: conns.filter((c) => serves(c, f, down)).map((c) => c.rect),
    roofHoles: conns.filter((c) => serves(c, f, up)).map((c) => c.rect),
    // The roof is not drawn where the next storey's slab sits directly on it.
    roofCover: up && Math.abs(up.elevation - HULL.slab - (f.elevation + hullHeight)) < 1e-6 ? [{ x: -T, y: -T, width: up.width + 2 * T, length: up.length + 2 * T }] : [],
    hullHeight,
    spawnNear: landing?.rect,
    ...(s.hull ? { hull: s.hull, elevation: f.elevation } : {}),
  };
}

const cache = new Map<string, Structure>();
// shortcut: a plain bounded map (cleared when full) is enough for ≤ 10 storeys; an LRU is not needed.
export function buildStoreys(s: HabitatScenario, ws: WallSettings): Storey[] {
  const fs = floorsOf(s);
  const frame: Habitat = { shape: "rectangle", width: s.habitat.width, length: s.habitat.length, clearHeight: s.habitat.clearHeight };
  const conns = s.building?.connections ?? [];
  return fs.map((f, i) => {
    const v = floorScenario(s, f.id);
    const opts = storeyOptions(s, i, fs);
    // Connection segments starting on this storey (towards the next storey up that the connection serves).
    const segs = conns.flatMap((c) => {
      const served = servedFloors(s, c), k = served.findIndex((x) => x.id === f.id);
      if (k === -1 || served.length < 2) return [];
      const next = served[k + 1];
      if (!next) return c.kind === "elevator" || c.kind === "shaft" ? [{ c, rise: 0, bottom: false, top: true }] : [];
      return [{ c, rise: next.elevation - f.elevation, bottom: k === 0, top: false }];
    });
    const key = JSON.stringify([v.habitat, v.exits, v.zones, ws, opts, segs.map((x) => [x.c, x.rise, x.bottom, x.top])]);
    let st = cache.get(key);
    if (!st) {
      st = buildStructure(v, ws, opts);
      st = { ...st, parts: [...st.parts, ...segs.flatMap((x) => connectionParts(frame, x.c, x.rise, { bottom: x.bottom, top: x.top, topHeight: f.clearHeight }))] };
      if (cache.size > 64) cache.clear();
      cache.set(key, st);
    }
    return { floor: f, rank: i, structure: st };
  });
}

// A cross-storey route as one 3D polyline (scene coordinates); `y(floorId)` gives each storey's world height.
// Consecutive legs join with a straight segment, which runs along the stair or ladder between storeys.
export function chainPoints(s: HabitatScenario, legs: Leg[], y: (floorId: string) => number, project?: HabitatScenario, activeModuleId?: string): Vec3[] {
  const modules = project ? modulesOf(project) : [];
  const active = modules.find((m) => m.id === activeModuleId);
  const frames = new Map(modules.map((m) => [m.id, { position: m.position, floors: new Map(floorsOf(moduleScenario(project!, m)).map((f) => [f.id, f.elevation])) }]));
  return legs.flatMap((leg) => {
    const other = leg.moduleId && leg.moduleId !== activeModuleId ? frames.get(leg.moduleId) : undefined;
    const dx = other && active ? other.position.x - active.position.x : 0;
    const dz = other && active ? other.position.y - active.position.y : 0;
    const elevation = other?.floors.get(leg.floorId) ?? y(leg.floorId);
    return leg.points.map((point) => toScene(s.habitat, { x: point.x + dx, y: point.y + dz }, elevation + VIEW3D.routeLift));
  });
}

// FURNITURE DETAIL (M10). "auto" shows furniture on every storey unless the building has more than
// FURNITURE_LIMIT furniture boxes in total; then only the edited storey is furnished (large buildings stay
// smooth; walls, doors, routes and findings are always drawn on every storey).
export type Detail = "auto" | "all" | "edited";
export const FURNITURE_LIMIT = 12_000;
export function furnitureEverywhere(storeys: Storey[], detail: Detail): boolean {
  if (detail !== "auto") return detail === "all";
  return storeys.reduce((n, st) => n + st.structure.parts.filter((p) => p.layer === "furniture").length, 0) <= FURNITURE_LIMIT;
}
