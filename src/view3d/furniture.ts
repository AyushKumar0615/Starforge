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

const M = "#9aa6b8", DARK = "#4a5568", WHITE = "#e8edf3", SCREEN = "#7dd3fc", LEAF = "#4ade80", BLACK = "#1f2937", STEEL = "#c3ccd8";
const item = (name: string, w: number, d: number, pieces: Piece[]): Item => ({ name, w, d, pieces });

// M17 DETAIL HELPERS. Every piece stays inside the item's footprint (u 0…w, v 0…d), so layout, aisles and the
// door keep-clear area are unchanged. Fronts are layered (body, recessed by 3 cm; door panels; handles in
// front), never coplanar, so there is no z-fighting.
// A cabinet: body, `n` door (or drawer) panels across it with 1 cm gaps, a handle per panel, a dark kick plate.
function cabinet(u: number, w: number, d: number, y0: number, h: number, color: string, n: number, drawers = false): Piece[] {
  const out: Piece[] = [[u, 0, w, d - 0.03, y0, h, "metal", color]];
  const kick = y0 === 0 ? 0.08 : 0;
  if (kick) out.push([u + 0.03, d - 0.05, w - 0.06, 0.02, 0, kick, "plastic", BLACK]);
  const fh = h - kick - 0.02;
  for (let k = 0; k < n; k++) {
    const pw = drawers ? w - 0.02 : (w - 0.01 * (n + 1)) / n, pu = drawers ? u + 0.01 : u + 0.01 + k * (pw + 0.01);
    const ph = drawers ? (fh - 0.01 * (n - 1)) / n : fh, py = drawers ? y0 + kick + 0.01 + k * (ph + 0.01) : y0 + kick + 0.01;
    out.push([pu, d - 0.03, pw, 0.015, py, ph, "metal", color]);
    // Handle: a horizontal bar on drawers; a vertical bar near the inner edge of doors.
    out.push(drawers ? [pu + pw / 2 - 0.1, d - 0.015, 0.2, 0.015, py + ph - 0.06, 0.02, "metal", STEEL]
      : [n > 1 && k % 2 === 0 ? pu + pw - 0.05 : pu + 0.03, d - 0.015, 0.02, 0.015, py + Math.min(0.9, ph / 2) - 0.12, 0.24, "metal", STEEL]);
  }
  return out;
}
// A screen with a dark bezel, facing out from the wall (or up, if `flat`).
const screen = (u: number, v: number, w: number, y0: number, h: number): Piece[] => [[u, v, w, 0.03, y0, h, "plastic", BLACK], [u + 0.02, v + 0.03, w - 0.04, 0.005, y0 + 0.02, h - 0.04, "light", SCREEN]];
// A chair (seat, back, column, base) facing the wall; `v` is its front edge distance from the wall.
const chair = (u: number, v: number, color: string): Piece[] => [[u + 0.21, v + 0.16, 0.08, 0.08, 0.06, 0.38, "metal", M], [u + 0.05, v + 0.05, 0.4, 0.3, 0, 0.06, "metal", DARK], [u, v, 0.5, 0.4, 0.44, 0.08, "fabric", color], [u + 0.02, v + 0.36, 0.46, 0.06, 0.52, 0.48, "fabric", color]];

const BED = item("Bed", 2.0, 0.9, [
  [0, 0, 2.0, 0.9, 0, 0.12, "metal", DARK], // plinth
  [0.02, 0.02, 1.96, 0.86, 0.12, 0.22, "metal", M], // frame with drawers below
  [0.1, 0.86, 0.85, 0.04, 0.15, 0.16, "metal", STEEL], [1.05, 0.86, 0.85, 0.04, 0.15, 0.16, "metal", STEEL], // drawer fronts
  [0.45, 0.89, 0.16, 0.01, 0.27, 0.02, "metal", BLACK], [1.4, 0.89, 0.16, 0.01, 0.27, 0.02, "metal", BLACK], // pulls
  [0.06, 0.06, 1.88, 0.78, 0.34, 0.16, "fabric", "#dbe3ee"], // mattress
  [0.7, 0.04, 1.26, 0.82, 0.5, 0.04, "fabric", "#93a8d8"], // blanket
  [0.1, 0.15, 0.42, 0.6, 0.5, 0.09, "fabric", WHITE], // pillow
  [0, 0, 0.05, 0.9, 0.34, 0.6, "plastic", WHITE], // headboard
  [0.06, 0.02, 0.3, 0.03, 0.82, 0.08, "light", "#fff1c9"], // reading light
]);
const LOCKER = item("Personal locker", 0.6, 0.5, [
  ...cabinet(0, 0.6, 0.5, 0, 1.8, "#b7c2d0", 1),
  [0.1, 0.48, 0.4, 0.02, 1.6, 0.012, "plastic", BLACK], [0.1, 0.48, 0.4, 0.02, 1.64, 0.012, "plastic", BLACK], [0.1, 0.48, 0.4, 0.02, 1.68, 0.012, "plastic", BLACK], // vent slots
  [0.2, 0.48, 0.2, 0.02, 1.45, 0.06, "plastic", WHITE], // name plate
]);
const CATALOGUE: Record<ZoneType, Item[]> = {
  sleep: [BED, LOCKER, BED, LOCKER, BED, LOCKER, BED, LOCKER],
  exercise: [
    // Treadmill with a harness frame (subject loading in reduced gravity) and a console.
    item("Treadmill", 1.8, 0.8, [[0, 0.05, 1.8, 0.7, 0, 0.18, "metal", DARK], [0.08, 0.12, 1.45, 0.56, 0.18, 0.025, "fabric", BLACK], [0, 0.05, 1.8, 0.05, 0.18, 0.06, "metal", STEEL], [0, 0.7, 1.8, 0.05, 0.18, 0.06, "metal", STEEL],
      [1.62, 0.05, 0.06, 0.06, 0.18, 1.0, "metal", M], [1.62, 0.69, 0.06, 0.06, 0.18, 1.0, "metal", M], [1.6, 0.05, 0.1, 0.7, 1.1, 0.05, "metal", M], ...screen(1.48, 0.2, 0.3, 1.15, 0.22),
      [0.55, 0.0, 0.05, 0.05, 0.18, 1.85, "metal", M], [0.55, 0.75, 0.05, 0.05, 0.18, 1.85, "metal", M], [0.55, 0, 0.05, 0.8, 1.98, 0.05, "metal", M], [0.6, 0.38, 0.03, 0.04, 1.4, 0.58, "fabric", "#f97316"]]),
    item("Cycle ergometer", 1.0, 0.6, [[0.05, 0.12, 0.9, 0.36, 0, 0.08, "metal", DARK], [0.62, 0.22, 0.28, 0.16, 0.08, 0.42, "plastic", WHITE], [0.66, 0.2, 0.2, 0.2, 0.18, 0.2, "metal", BLACK], [0.18, 0.26, 0.08, 0.08, 0.08, 0.78, "metal", M],
      [0.08, 0.2, 0.3, 0.2, 0.86, 0.07, "fabric", BLACK], [0.82, 0.26, 0.06, 0.08, 0.5, 0.55, "metal", M], [0.72, 0.1, 0.22, 0.4, 1.02, 0.04, "metal", STEEL], [0.74, 0.25, 0.18, 0.1, 1.08, 0.12, "light", SCREEN]]),
    item("Resistance rack", 1.2, 0.45, [[0, 0, 1.2, 0.45, 0, 0.06, "metal", DARK], [0, 0, 0.08, 0.45, 0.06, 1.84, "metal", M], [1.12, 0, 0.08, 0.45, 0.06, 1.84, "metal", M], [0, 0, 1.2, 0.45, 1.82, 0.08, "metal", M],
      [0.2, 0.05, 0.16, 0.2, 0.4, 0.9, "metal", STEEL], [0.84, 0.05, 0.16, 0.2, 0.4, 0.9, "metal", STEEL], [0.15, 0.05, 0.9, 0.2, 0.3, 0.1, "metal", DARK], // vacuum cylinders and arm
      [0.08, 0.3, 1.04, 0.05, 1.3, 0.04, "metal", STEEL], [0.25, 0.25, 0.7, 0.18, 0.06, 0.04, "fabric", BLACK]]),
  ],
  hygiene: [
    item("Shower cubicle", 0.9, 0.9, [[0, 0, 0.9, 0.9, 0, 0.08, "plastic", WHITE], [0.4, 0.4, 0.1, 0.1, 0.081, 0.004, "metal", DARK], [0, 0, 0.9, 0.04, 0.08, 2.0, "plastic", WHITE], [0, 0.86, 0.9, 0.04, 0.08, 1.95, "glass", "#bfe3ff"], [0.86, 0, 0.04, 0.86, 0.08, 1.95, "glass", "#bfe3ff"],
      [0, 0.85, 0.9, 0.05, 2.03, 0.03, "metal", STEEL], [0.35, 0.04, 0.2, 0.12, 1.85, 0.05, "metal", STEEL], [0.15, 0.04, 0.12, 0.03, 1.1, 0.2, "plastic", BLACK], [0.17, 0.07, 0.08, 0.005, 1.15, 0.08, "light", SCREEN], [0.6, 0.04, 0.2, 0.1, 1.95, 0.08, "metal", DARK]]),
    item("Wash basin", 0.8, 0.5, [...cabinet(0, 0.8, 0.5, 0, 0.78, WHITE, 2), [0, 0, 0.8, 0.5, 0.78, 0.04, "plastic", "#f1f5f9"], [0.18, 0.12, 0.44, 0.3, 0.8, 0.03, "metal", STEEL], [0.38, 0.03, 0.04, 0.12, 0.82, 0.2, "metal", STEEL],
      [0.05, 0, 0.7, 0.03, 1.05, 0.65, "plastic", BLACK], [0.08, 0.03, 0.64, 0.005, 1.08, 0.59, "glass", "#dff1ff"], [0.1, 0.03, 0.6, 0.02, 1.72, 0.03, "light", "#fff6e6"]]),
    item("Waste collection unit", 0.6, 0.7, [[0, 0, 0.6, 0.35, 0, 1.05, "metal", M], [0.04, 0.33, 0.52, 0.02, 0.6, 0.35, "plastic", WHITE], [0.08, 0.3, 0.44, 0.4, 0, 0.42, "plastic", WHITE], [0.12, 0.34, 0.36, 0.32, 0.42, 0.03, "plastic", BLACK],
      [0.45, 0.3, 0.08, 0.08, 0.5, 0.45, "fabric", "#facc15"], [0.08, 0.33, 0.2, 0.02, 0.8, 0.1, "light", SCREEN]]),
  ],
  food: [
    item("Galley counter", 2.0, 0.6, [...cabinet(0, 2.0, 0.6, 0, 0.88, "#cbd5e1", 4), [0, 0, 2.0, 0.6, 0.88, 0.04, "plastic", "#e5e7eb"], [0, 0, 2.0, 0.02, 0.92, 0.55, "plastic", WHITE],
      ...cabinet(0, 2.0, 0.35, 1.5, 0.6, "#cbd5e1", 4), [0.3, 0.05, 0.5, 0.4, 0.92, 0.3, "metal", DARK], [0.32, 0.44, 0.46, 0.01, 0.95, 0.24, "glass", "#94a3b8"], [1.2, 0.06, 0.5, 0.36, 0.92, 0.25, "metal", STEEL], [1.25, 0.41, 0.2, 0.01, 1.1, 0.04, "light", "#fca5a5"],
      [0.05, 0.3, 1.9, 0.03, 1.47, 0.02, "light", "#fff6e6"]]),
    item("Dining table", 1.4, 1.3, [[0.2, 0.25, 1.0, 0.8, 0.72, 0.04, "plastic", WHITE], [0.19, 0.24, 1.02, 0.82, 0.7, 0.02, "metal", STEEL], [0.65, 0.6, 0.1, 0.1, 0.05, 0.65, "metal", M], [0.5, 0.45, 0.4, 0.4, 0, 0.05, "metal", DARK],
      [0.25, 0, 0.4, 0.2, 0.44, 0.06, "fabric", "#64748b"], [0.75, 0, 0.4, 0.2, 0.44, 0.06, "fabric", "#64748b"], [0.25, 1.1, 0.4, 0.2, 0.44, 0.06, "fabric", "#64748b"], [0.75, 1.1, 0.4, 0.2, 0.44, 0.06, "fabric", "#64748b"],
      [0.25, 0, 0.4, 0.04, 0.5, 0.45, "fabric", "#64748b"], [0.75, 0, 0.4, 0.04, 0.5, 0.45, "fabric", "#64748b"], [0.25, 1.26, 0.4, 0.04, 0.5, 0.45, "fabric", "#64748b"], [0.75, 1.26, 0.4, 0.04, 0.5, 0.45, "fabric", "#64748b"],
      [0.4, 0.05, 0.1, 0.1, 0, 0.44, "metal", M], [0.9, 0.05, 0.1, 0.1, 0, 0.44, "metal", M], [0.4, 1.15, 0.1, 0.1, 0, 0.44, "metal", M], [0.9, 1.15, 0.1, 0.1, 0, 0.44, "metal", M]]),
    item("Hydroponic rack", 1.2, 0.5, [[0, 0, 1.2, 0.5, 0, 0.05, "metal", M], [0, 0, 0.05, 0.5, 0, 1.9, "metal", M], [1.15, 0, 0.05, 0.5, 0, 1.9, "metal", M], [0, 0, 1.2, 0.04, 0, 1.9, "plastic", WHITE],
      [0.05, 0.05, 1.1, 0.4, 0.3, 0.08, "plastic", WHITE], [0.05, 0.05, 1.1, 0.4, 0.38, 0.16, "plant", LEAF], [0.05, 0.05, 1.1, 0.4, 0.9, 0.08, "plastic", WHITE], [0.05, 0.05, 1.1, 0.4, 0.98, 0.16, "plant", "#22c55e"],
      [0.05, 0.05, 1.1, 0.4, 0.75, 0.03, "light", "#f0abfc"], [0.05, 0.05, 1.1, 0.4, 1.35, 0.03, "light", "#f0abfc"], [0.1, 0.04, 0.03, 0.03, 0.3, 1.1, "plastic", "#38bdf8"], [0.05, 0.05, 1.1, 0.4, 1.5, 0.05, "plastic", WHITE]]),
  ],
  work: [
    item("Workstation", 1.4, 1.1, [[0, 0, 1.4, 0.7, 0.72, 0.04, "plastic", WHITE], [0, 0.68, 1.4, 0.02, 0.7, 0.06, "metal", STEEL], [0.05, 0.05, 0.08, 0.6, 0, 0.72, "metal", M], [1.27, 0.05, 0.08, 0.6, 0, 0.72, "metal", M],
      ...cabinet(0.9, 0.36, 0.6, 0.3, 0.4, "#cbd5e1", 2, true), ...screen(0.12, 0.08, 0.56, 0.8, 0.36), ...screen(0.72, 0.08, 0.56, 0.8, 0.36), [0.38, 0.06, 0.04, 0.04, 0.76, 0.06, "metal", M], [0.98, 0.06, 0.04, 0.04, 0.76, 0.06, "metal", M],
      [0.4, 0.4, 0.5, 0.16, 0.76, 0.015, "plastic", BLACK], [0.95, 0.42, 0.07, 0.1, 0.76, 0.015, "plastic", BLACK], ...chair(0.45, 0.68, "#475569")]),
    item("Lab bench", 1.6, 0.7, [...cabinet(0, 1.6, 0.7, 0, 0.88, "#cbd5e1", 4), [0, 0, 1.6, 0.7, 0.88, 0.04, "plastic", "#e5e7eb"], [0.15, 0.1, 0.4, 0.4, 0.92, 0.32, "metal", DARK], [0.25, 0.15, 0.2, 0.2, 1.24, 0.1, "metal", STEEL],
      [0.8, 0.05, 0.7, 0.5, 0.92, 0.04, "metal", STEEL], [0.8, 0.05, 0.7, 0.03, 0.96, 0.55, "metal", "#cbd5e1"], [0.8, 0.53, 0.7, 0.02, 1.1, 0.41, "glass", "#bfe3ff"], [0.8, 0.05, 0.02, 0.5, 0.96, 0.55, "glass", "#bfe3ff"], [1.48, 0.05, 0.02, 0.5, 0.96, 0.55, "glass", "#bfe3ff"],
      [0.8, 0.05, 0.7, 0.5, 1.51, 0.04, "metal", "#cbd5e1"], [0.85, 0.08, 0.6, 0.02, 1.45, 0.03, "light", "#fff6e6"]]),
    item("Technical rack", 0.6, 0.6, [[0, 0, 0.6, 0.58, 0, 2.0, "metal", DARK], [0.03, 0.56, 0.54, 0.02, 0.1, 1.8, "glass", "#94a3b8"],
      ...Array.from({ length: 7 }, (_, k) => [0.06, 0.5, 0.48, 0.05, 0.2 + k * 0.24, 0.18, "plastic", BLACK] as Piece), ...Array.from({ length: 7 }, (_, k) => [0.42, 0.55, 0.08, 0.008, 0.33 + k * 0.24, 0.02, "plastic", k % 3 ? "#22c55e" : "#38bdf8"] as Piece),
      [0.05, 0.58, 0.5, 0.02, 1.85, 0.06, "light", "#38bdf8"]]),
  ],
  medical: [
    item("Medical bed", 2.0, 0.9, [[0.1, 0.1, 1.8, 0.7, 0, 0.08, "metal", DARK], [0.2, 0.35, 0.1, 0.2, 0.08, 0.45, "metal", M], [1.7, 0.35, 0.1, 0.2, 0.08, 0.45, "metal", M], [0.02, 0.02, 1.96, 0.86, 0.53, 0.07, "metal", M],
      [0.05, 0.05, 1.9, 0.8, 0.6, 0.12, "fabric", WHITE], [0.05, 0.05, 0.55, 0.8, 0.72, 0.22, "fabric", WHITE], [0.4, 0.0, 1.2, 0.03, 0.72, 0.25, "metal", STEEL], [0.4, 0.87, 1.2, 0.03, 0.72, 0.25, "metal", STEEL],
      [0, 0, 0.05, 0.9, 0.53, 0.55, "plastic", WHITE], [1.95, 0.05, 0.03, 0.03, 0, 1.9, "metal", STEEL], [1.85, 0.03, 0.15, 0.04, 1.85, 0.02, "metal", STEEL], [1.9, 0.04, 0.06, 0.03, 1.6, 0.18, "plastic", "#e0f2fe"]]),
    item("Medical cabinet", 1.0, 0.45, [...cabinet(0, 1.0, 0.45, 0, 0.9, "#f1f5f9", 2), [0, 0, 1.0, 0.42, 0.9, 0.9, "metal", "#f1f5f9"], [0.02, 0.42, 0.47, 0.015, 0.95, 0.8, "glass", "#cfe8ff"], [0.51, 0.42, 0.47, 0.015, 0.95, 0.8, "glass", "#cfe8ff"],
      [0.05, 0.05, 0.9, 0.35, 1.2, 0.02, "metal", STEEL], [0.05, 0.05, 0.9, 0.35, 1.45, 0.02, "metal", STEEL], [0.4, 0.44, 0.2, 0.01, 1.82, 0.07, "light", "#ef4444"], [0.47, 0.44, 0.06, 0.01, 1.79, 0.13, "light", "#ef4444"]]),
    item("Patient monitor", 0.5, 0.5, [[0.1, 0.1, 0.3, 0.3, 0, 0.04, "metal", DARK], [0.22, 0.22, 0.06, 0.06, 0.04, 1.2, "metal", STEEL], [0.15, 0.2, 0.2, 0.1, 0.95, 0.12, "plastic", WHITE], ...screen(0.05, 0.25, 0.4, 1.24, 0.28)]),
  ],
  storage: [
    item("Storage cabinet", 1.2, 0.6, [...cabinet(0, 1.2, 0.6, 0, 2.0, "#a8b4c4", 2), [0.1, 0.58, 0.3, 0.02, 1.7, 0.08, "plastic", WHITE], [0.8, 0.58, 0.3, 0.02, 1.7, 0.08, "plastic", WHITE]]),
    item("Life-support unit", 1.2, 0.8, [[0, 0, 1.2, 0.77, 0, 1.6, "metal", "#6b7a90"], [0.05, 0.77, 0.5, 0.02, 0.3, 0.6, "metal", DARK], ...Array.from({ length: 5 }, (_, k) => [0.07, 0.78, 0.46, 0.02, 0.34 + k * 0.11, 0.04, "metal", STEEL] as Piece),
      [0.1, 0.78, 0.4, 0.02, 1.1, 0.25, "light", "#34d399"], [0.65, 0.77, 0.5, 0.02, 0.9, 0.5, "plastic", BLACK], [0.8, 0.1, 0.15, 0.6, 1.6, 0.3, "metal", M], [0.2, 0.1, 0.12, 0.12, 1.6, 0.35, "metal", STEEL]]),
    item("Storage cabinet", 1.2, 0.6, [...cabinet(0, 1.2, 0.6, 0, 2.0, "#a8b4c4", 2), [0.1, 0.58, 0.3, 0.02, 1.7, 0.08, "plastic", WHITE], [0.8, 0.58, 0.3, 0.02, 1.7, 0.08, "plastic", WHITE]]),
    item("Storage cabinet", 1.2, 0.6, [...cabinet(0, 1.2, 0.6, 0, 2.0, "#a8b4c4", 2), [0.1, 0.58, 0.3, 0.02, 1.7, 0.08, "plastic", WHITE], [0.8, 0.58, 0.3, 0.02, 1.7, 0.08, "plastic", WHITE]]),
  ],
};
const KIT = item("Emergency kit", 0.4, 0.25, [[0, 0, 0.4, 0.23, 0.9, 0.5, "emergency", "#ef4444"], [0.02, 0.23, 0.36, 0.02, 0.92, 0.46, "emergency", "#dc2626"], [0.1, 0.24, 0.2, 0.01, 1.25, 0.1, "light", "#fca5a5"], [0.17, 0.245, 0.06, 0.005, 1.0, 0.04, "metal", STEEL]]);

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
