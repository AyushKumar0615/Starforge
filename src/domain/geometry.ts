import type { Point, Rect } from "./types";

const EPS = 1e-9;

export const area = (r: Rect) => r.width * r.length;

// Positive-area intersection only: edge-touching rectangles do not overlap.
export function overlaps(a: Rect, b: Rect): boolean {
  return a.x < b.x + b.width - EPS && b.x < a.x + a.width - EPS && a.y < b.y + b.length - EPS && b.y < a.y + a.length - EPS;
}

export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const l = Math.min(a.y + a.length, b.y + b.length) - Math.max(a.y, b.y);
  return w > 0 && l > 0 ? w * l : 0;
}

// Edge-to-edge distance; 0 when touching or overlapping.
export function gap(a: Rect, b: Rect): number {
  const dx = Math.max(0, b.x - (a.x + a.width), a.x - (b.x + b.width));
  const dy = Math.max(0, b.y - (a.y + a.length), a.y - (b.y + b.length));
  return Math.hypot(dx, dy);
}

export function insideBounds(r: Rect, width: number, length: number): boolean {
  return r.x >= -EPS && r.y >= -EPS && r.x + r.width <= width + EPS && r.y + r.length <= length + EPS;
}

export const round = (n: number, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
export const distance = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);
