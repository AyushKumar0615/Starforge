import { doorSegment } from "../domain/egress";
import { overlapArea } from "../domain/geometry";
import type { HabitatZone, Rect, Side, ZoneType } from "../domain/types";

// FURNISHING (advanced 3D). Pure and deterministic: each room type has an ordered catalogue of items;
// items go against the inside of the walls (the wall opposite the door first), never into the door
// keep-clear area, never overlapping each other, and with a walking aisle between facing walls.
// An item that does not fit is skipped, never squeezed. Illustrative only: no sizes here are requirements.

export type FurnitureMat = "metal" | "fabric" | "plastic" | "plant" | "light" | "glass" | "emergency";
export type FurniturePart = { layer: "furniture"; mat: FurnitureMat; rect: Rect; y0: number; height: number; color: string; zoneId: string; itemId: string; label: string; collide: boolean };
type Piece = [u: number, v: number, du: number, dv: number, y0: number, h: number, mat: FurnitureMat, color: string];
// w = length along the wall, d = depth out from the wall. Pieces are in the item's local frame (u along, v out).
type Item = { name: string; w: number; d: number; pieces: Piece[] };

const M = "#9aa6b8", DARK = "#4a5568", WHITE = "#e8edf3", SCREEN = "#7dd3fc", LEAF = "#4ade80";
const item = (name: string, w: number, d: number, pieces: Piece[]): Item => ({ name, w, d, pieces });

const BED = item("Bed", 2.0, 0.9, [[0, 0, 2.0, 0.9, 0, 0.42, "metal", M], [0.05, 0.05, 1.9, 0.8, 0.42, 0.14, "fabric", "#93a8d8"], [0.08, 0.15, 0.4, 0.6, 0.56, 0.08, "fabric", WHITE]]);
const LOCKER = item("Personal locker", 0.6, 0.5, [[0, 0, 0.6, 0.5, 0, 1.8, "metal", "#b7c2d0"]]);
const CATALOGUE: Record<ZoneType, Item[]> = {
  sleep: [BED, LOCKER, BED, LOCKER, BED, LOCKER, BED, LOCKER],
  exercise: [
    item("Treadmill", 1.8, 0.8, [[0, 0, 1.8, 0.8, 0, 0.2, "metal", DARK], [0.05, 0.1, 1.5, 0.6, 0.2, 0.03, "fabric", "#1f2937"], [1.65, 0.05, 0.1, 0.7, 0.2, 1.1, "metal", M], [1.55, 0.2, 0.15, 0.4, 1.1, 0.25, "plastic", SCREEN]]),
    item("Cycle ergometer", 1.0, 0.6, [[0.1, 0.15, 0.8, 0.3, 0, 0.12, "metal", DARK], [0.15, 0.25, 0.1, 0.1, 0.12, 0.8, "metal", M], [0.1, 0.2, 0.3, 0.2, 0.9, 0.06, "fabric", "#1f2937"], [0.75, 0.25, 0.1, 0.1, 0.12, 0.95, "metal", M]]),
    item("Resistance rack", 1.2, 0.45, [[0, 0, 0.08, 0.45, 0, 1.9, "metal", M], [1.12, 0, 0.08, 0.45, 0, 1.9, "metal", M], [0, 0, 1.2, 0.45, 1.82, 0.08, "metal", M], [0.15, 0.1, 0.9, 0.25, 0.4, 0.3, "metal", DARK]]),
  ],
  hygiene: [
    item("Shower cubicle", 0.9, 0.9, [[0, 0, 0.9, 0.9, 0, 0.08, "plastic", WHITE], [0, 0.86, 0.9, 0.04, 0.08, 1.95, "glass", "#bfe3ff"], [0.86, 0, 0.04, 0.86, 0.08, 1.95, "glass", "#bfe3ff"], [0.35, 0.02, 0.2, 0.1, 1.8, 0.1, "metal", M]]),
    item("Wash basin", 0.8, 0.5, [[0, 0, 0.8, 0.5, 0, 0.8, "plastic", WHITE], [0.15, 0.08, 0.5, 0.34, 0.8, 0.08, "metal", M], [0.1, 0, 0.6, 0.04, 1.1, 0.6, "glass", "#cfe8ff"]]),
    item("Waste collection unit", 0.6, 0.7, [[0, 0, 0.6, 0.35, 0, 1.0, "metal", M], [0.08, 0.3, 0.44, 0.4, 0, 0.45, "plastic", WHITE]]),
  ],
  food: [
    item("Galley counter", 2.0, 0.6, [[0, 0, 2.0, 0.6, 0, 0.9, "metal", "#cbd5e1"], [0, 0, 2.0, 0.6, 0.9, 0.04, "plastic", "#e5e7eb"], [0, 0, 2.0, 0.35, 1.5, 0.6, "metal", "#cbd5e1"], [0.3, 0.05, 0.5, 0.4, 0.94, 0.3, "metal", DARK]]),
    item("Dining table", 1.4, 1.3, [[0.2, 0.25, 1.0, 0.8, 0.72, 0.04, "plastic", WHITE], [0.65, 0.6, 0.1, 0.1, 0, 0.72, "metal", M], [0.25, 0, 0.4, 0.2, 0, 0.45, "fabric", "#64748b"], [0.75, 0, 0.4, 0.2, 0, 0.45, "fabric", "#64748b"], [0.25, 1.1, 0.4, 0.2, 0, 0.45, "fabric", "#64748b"], [0.75, 1.1, 0.4, 0.2, 0, 0.45, "fabric", "#64748b"]]),
    item("Hydroponic rack", 1.2, 0.5, [[0, 0, 1.2, 0.5, 0, 0.05, "metal", M], [0, 0, 0.05, 0.5, 0, 1.9, "metal", M], [1.15, 0, 0.05, 0.5, 0, 1.9, "metal", M], [0.05, 0.05, 1.1, 0.4, 0.4, 0.18, "plant", LEAF], [0.05, 0.05, 1.1, 0.4, 1.0, 0.18, "plant", LEAF], [0.05, 0.05, 1.1, 0.4, 0.75, 0.03, "light", "#f0abfc"], [0.05, 0.05, 1.1, 0.4, 1.35, 0.03, "light", "#f0abfc"]]),
  ],
  work: [
    item("Workstation", 1.4, 1.1, [[0, 0, 1.4, 0.7, 0.72, 0.04, "plastic", WHITE], [0.05, 0.05, 0.08, 0.6, 0, 0.72, "metal", M], [1.27, 0.05, 0.08, 0.6, 0, 0.72, "metal", M], [0.3, 0.05, 0.8, 0.05, 0.8, 0.45, "plastic", SCREEN], [0.45, 0.75, 0.5, 0.35, 0, 0.48, "fabric", "#475569"], [0.45, 1.02, 0.5, 0.08, 0.48, 0.5, "fabric", "#475569"]]),
    item("Lab bench", 1.6, 0.7, [[0, 0, 1.6, 0.7, 0, 0.9, "metal", "#cbd5e1"], [0, 0, 1.6, 0.7, 0.9, 0.04, "plastic", "#e5e7eb"], [0.15, 0.1, 0.4, 0.4, 0.94, 0.35, "metal", DARK], [0.8, 0.1, 0.6, 0.3, 0.94, 0.2, "glass", "#bfe3ff"]]),
    item("Technical rack", 0.6, 0.6, [[0, 0, 0.6, 0.6, 0, 2.0, "metal", DARK], [0.05, 0.58, 0.5, 0.02, 0.4, 1.2, "light", "#38bdf8"]]),
  ],
  medical: [
    item("Medical bed", 2.0, 0.9, [[0, 0, 2.0, 0.9, 0, 0.6, "metal", M], [0.05, 0.05, 1.9, 0.8, 0.6, 0.12, "fabric", WHITE], [0.05, 0.05, 0.5, 0.8, 0.72, 0.25, "fabric", WHITE]]),
    item("Medical cabinet", 1.0, 0.45, [[0, 0, 1.0, 0.45, 0, 1.8, "metal", "#f1f5f9"], [0.4, 0.44, 0.2, 0.02, 1.4, 0.2, "light", "#ef4444"]]),
    item("Patient monitor", 0.5, 0.5, [[0.2, 0.2, 0.1, 0.1, 0, 1.3, "metal", M], [0.05, 0.15, 0.4, 0.2, 1.3, 0.3, "plastic", SCREEN]]),
  ],
  storage: [
    item("Storage cabinet", 1.2, 0.6, [[0, 0, 1.2, 0.6, 0, 2.0, "metal", "#a8b4c4"], [0.59, 0.58, 0.02, 0.02, 0.1, 1.8, "metal", DARK]]),
    item("Life-support unit", 1.2, 0.8, [[0, 0, 1.2, 0.8, 0, 1.6, "metal", "#6b7a90"], [0.1, 0.78, 0.4, 0.02, 1.1, 0.25, "light", "#34d399"], [0.8, 0.1, 0.15, 0.6, 1.6, 0.3, "metal", M]]),
    item("Storage cabinet", 1.2, 0.6, [[0, 0, 1.2, 0.6, 0, 2.0, "metal", "#a8b4c4"], [0.59, 0.58, 0.02, 0.02, 0.1, 1.8, "metal", DARK]]),
    item("Storage cabinet", 1.2, 0.6, [[0, 0, 1.2, 0.6, 0, 2.0, "metal", "#a8b4c4"], [0.59, 0.58, 0.02, 0.02, 0.1, 1.8, "metal", DARK]]),
  ],
};
const KIT = item("Emergency kit", 0.4, 0.25, [[0, 0, 0.4, 0.25, 0.9, 0.5, "emergency", "#ef4444"], [0.1, 0.24, 0.2, 0.02, 1.25, 0.1, "light", "#fca5a5"]]);

export const FURNISH = { gap: 0.05, aisle: 0.8, doorClear: 1.0, doorMargin: 0.15 };
const OPPOSITE: Record<Side, Side> = { north: "south", south: "north", west: "east", east: "west" };
const horiz = (s: Side) => s === "north" || s === "south";

// Local (u along the wall, v out from it) → plan rect, for a room interior `i`.
function toPlan(i: Rect, side: Side, u: number, v: number, du: number, dv: number): Rect {
  if (side === "north") return { x: i.x + u, y: i.y + v, width: du, length: dv };
  if (side === "south") return { x: i.x + u, y: i.y + i.length - v - dv, width: du, length: dv };
  if (side === "west") return { x: i.x + v, y: i.y + u, width: dv, length: du };
  return { x: i.x + i.width - v - dv, y: i.y + u, width: dv, length: du };
}
const grow = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, width: r.width + 2 * m, length: r.length + 2 * m });

export type Placed = { item: string; side: Side; rect: Rect };

// Footprints only (plan rects), for tests and the parts builder.
export function layoutFurniture(z: HabitatZone, wallThickness: number): Placed[] {
  const r = z.rect, t = wallThickness;
  const i: Rect = { x: r.x + t + 0.02, y: r.y + t + 0.02, width: r.width - 2 * t - 0.04, length: r.length - 2 * t - 0.04 };
  if (i.width < 0.6 || i.length < 0.6) return [];
  const blocked: Rect[] = [];
  const doorSide = z.door?.side;
  if (z.door) {
    const [a, b] = doorSegment(r, z.door), m = FURNISH.doorMargin, d = FURNISH.doorClear + t;
    const span = horiz(z.door.side) ? { lo: Math.min(a.x, b.x) - m, hi: Math.max(a.x, b.x) + m } : { lo: Math.min(a.y, b.y) - m, hi: Math.max(a.y, b.y) + m };
    blocked.push(z.door.side === "north" ? { x: span.lo, y: r.y, width: span.hi - span.lo, length: d }
      : z.door.side === "south" ? { x: span.lo, y: r.y + r.length - d, width: span.hi - span.lo, length: d }
      : z.door.side === "west" ? { x: r.x, y: span.lo, width: d, length: span.hi - span.lo }
      : { x: r.x + r.width - d, y: span.lo, width: d, length: span.hi - span.lo });
  }
  const order: Side[] = doorSide ? [OPPOSITE[doorSide], ...(horiz(doorSide) ? ["west", "east"] : ["north", "south"]) as Side[], doorSide] : ["north", "south", "west", "east"];
  const placed: Placed[] = [];
  const fits = (p: Rect, side: Side) =>
    p.x >= i.x - 1e-9 && p.y >= i.y - 1e-9 && p.x + p.width <= i.x + i.width + 1e-9 && p.y + p.length <= i.y + i.length + 1e-9 &&
    blocked.every((b) => overlapArea(p, b) <= 1e-9) &&
    // Same wall: just a small gap. Any other wall: keep a walking aisle between the items.
    placed.every((q) => overlapArea(grow(p, q.side === side ? FURNISH.gap / 2 : FURNISH.aisle / 2), grow(q.rect, q.side === side ? FURNISH.gap / 2 : FURNISH.aisle / 2)) <= 1e-9);

  const tryPlace = (it: Item, sides: Side[]) => {
    for (const side of sides) {
      const len = horiz(side) ? i.width : i.length;
      if (it.d > (horiz(side) ? i.length : i.width) - FURNISH.aisle) continue; // always leave an aisle in front
      for (let u = 0; u + it.w <= len + 1e-9; u += 0.1) {
        const rect = toPlan(i, side, u, 0, it.w, it.d);
        if (fits(rect, side)) { placed.push({ item: it.name, side, rect }); return true; }
      }
    }
    return false;
  };
  // Emergency kit: on the door wall when there is a door (right beside the keep-clear area), else any wall.
  for (const it of CATALOGUE[z.type]) tryPlace(it, order);
  tryPlace(KIT, doorSide ? [doorSide, ...order] : order);
  return placed;
}

const ITEMS: Record<string, Item> = Object.fromEntries([...Object.values(CATALOGUE).flat(), KIT].map((it) => [it.name, it]));

export function placeFurniture(z: HabitatZone, ws: { wallThickness: number; wallHeight: number; doorHeight: number }): FurniturePart[] {
  const r = z.rect, t = ws.wallThickness;
  const i: Rect = { x: r.x + t + 0.02, y: r.y + t + 0.02, width: r.width - 2 * t - 0.04, length: r.length - 2 * t - 0.04 };
  const out: FurniturePart[] = [];
  layoutFurniture(z, t).forEach((p, n) => {
    const it = ITEMS[p.item];
    // Offset of the item along its wall, recovered from its plan rect.
    const u = p.side === "north" || p.side === "south" ? p.rect.x - i.x : p.rect.y - i.y;
    for (const [pu, pv, du, dv, y0, h, mat, color] of it.pieces) {
      if (y0 + h > ws.wallHeight - 0.05) continue; // never pokes through a low ceiling
      out.push({ layer: "furniture", mat, rect: toPlan(i, p.side, u + pu, pv, du, dv), y0, height: h, color, zoneId: z.id, itemId: `${z.id}:${n}`, label: it.name, collide: y0 < 1.2 && mat !== "light" });
    }
  });
  return out;
}
