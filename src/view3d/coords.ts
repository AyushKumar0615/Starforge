import type { HabitatScenario, Point, Rect } from "../domain/types";

// 2D → 3D MAPPING (ORBITAL M8). The only place 2D plan coordinates become 3D scene coordinates.
// 2D: metres, origin at the habitat's top-left, x right, y down (screen).
// 3D: metres (1 unit = 1 m), origin at the habitat centre on the floor, X right, Y up, Z = 2D "down".
type Habitat = HabitatScenario["habitat"];
export type Vec3 = { x: number; y: number; z: number };

export const toScene = (h: Habitat, p: Point, y = 0): Vec3 => ({ x: p.x - h.width / 2, y, z: p.y - h.length / 2 });
export const fromScene = (h: Habitat, v: Vec3): Point => ({ x: v.x + h.width / 2, y: v.z + h.length / 2 });

// A box standing on the plan rect r, from height y0 up by `height`: centre and size in scene units.
export type Box = { centre: Vec3; size: Vec3 };
export function rectToBox(h: Habitat, r: Rect, y0: number, height: number): Box {
  const c = toScene(h, { x: r.x + r.width / 2, y: r.y + r.length / 2 }, y0 + height / 2);
  return { centre: c, size: { x: r.width, y: height, z: r.length } };
}

// Overlay lifts above the floor (avoid z-fighting with the room floor finish at 0.012 m). Wall, door and
// hull dimensions live in structure.ts (WallSettings, HULL) and are illustrative only.
export const VIEW3D = {
  routeLift: 0.05, // m, routes sit above every floor tint
  cellLift: 0.01, // m, floor tints (each tint kind stacks a multiple of this)
};
