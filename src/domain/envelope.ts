import { insideBounds } from "./geometry";
import type { Exit, Habitat, Point, Rect } from "./types";

export function floorArea(h: Pick<Habitat, "shape" | "width" | "length">): number {
  if (![h.width, h.length].every((n) => Number.isFinite(n) && n > 0)) return 0;
  if (h.shape === "cylinder") return h.width === h.length ? Math.PI * (h.width / 2) ** 2 : 0;
  return h.width * h.length;
}

export function internalVolume(h: Habitat): number {
  return Number.isFinite(h.clearHeight) && h.clearHeight > 0 ? floorArea(h) * h.clearHeight : 0;
}

export function contains(h: Habitat, rect: Rect): boolean {
  if (!insideBounds(rect, h.width, h.length)) return false;
  if (h.shape === "rectangle") return true;
  const r = h.width / 2;
  return Math.hypot(Math.max(Math.abs(rect.x - r), Math.abs(rect.x + rect.width - r)),
    Math.max(Math.abs(rect.y - r), Math.abs(rect.y + rect.length - r))) <= r + 1e-9;
}

export const blocksDoor = (state?: string) => ["closed", "locked", "disabled", "failed"].includes(state ?? "");
export const emergencyExit = (exit: Exit) => exit.emergency !== false && !blocksDoor(exit.state);

export function radialPoint(h: Habitat, angle: number): Point {
  const r = h.width / 2;
  return { x: r + r * Math.cos(angle), y: r + r * Math.sin(angle) };
}

export const radialAngle = (h: Habitat, p: Point) => Math.atan2(p.y - h.length / 2, p.x - h.width / 2);

export function openingFits(h: Habitat, e: Exit): boolean {
  const {x, y} = e.position;
  const half = e.width / 2;
  if (h.shape === "cylinder") return e.width <= h.width && Math.abs(Math.hypot(x - h.width / 2, y - h.width / 2) - h.width / 2) < 1e-6;
  return ((x === 0 || x === h.width) && y >= half && y <= h.length - half)
    || ((y === 0 || y === h.length) && x >= half && x <= h.width - half);
}

export function openingsOverlap(h: Habitat, a: Exit, b: Exit): boolean {
  const { x, y } = a.position;
  if (h.shape === "cylinder") {
    const angle = radialAngle(h, a.position) - radialAngle(h, b.position);
    const separation = Math.abs(Math.atan2(Math.sin(angle), Math.cos(angle)));
    return separation + 1e-8 < Math.asin(Math.min(1, a.width / h.width)) + Math.asin(Math.min(1, b.width / h.width));
  }
  const width = (a.width + b.width) / 2 - 1e-8;
  return ((x === 0 || x === h.width) && x === b.position.x && Math.abs(y - b.position.y) < width)
    || ((y === 0 || y === h.length) && y === b.position.y && Math.abs(x - b.position.x) < width);
}
