import type { Rect } from "../domain/types";

// STAIR PLANNING (M11, pure). One plan drives both the 3D geometry and the walkthrough path, in plan
// coordinates (metres, x right, y down) and heights above the lower storey's floor.
// - Switchback (footprint at least SWITCHBACK_WIDTH wide): two flights side by side, each half the width,
//   joined by a half-landing across the far end at half the rise; you arrive back at the start end.
// - Straight with a mid-landing (flight at least LANDING_MIN_LENGTH long): flight, landing at half the rise, flight.
// - Plain straight flight otherwise.
// It climbs along the footprint's longer side, from the low end (smaller coordinate). Illustrative: no tread,
// riser or headroom rules are checked.

export type StairSegment = { kind: "flight" | "landing"; rect: Rect; y0: number; y1: number; dir: 1 | -1 }; // dir: climbing towards +/− along the long axis
export type StairPlan = { kind: "switchback" | "landing" | "straight"; along: "x" | "y"; segments: StairSegment[]; path: { x: number; y: number; h: number }[] };
export const STAIRS = { switchbackWidth: 1.8, landingMinLength: 2, landingMin: 0.6, landingMax: 1.2, riser: 0.18 };

export function stairPlan(r: Rect, rise: number): StairPlan {
  const along: "x" | "y" = r.length >= r.width ? "y" : "x";
  const L = along === "y" ? r.length : r.width, S = along === "y" ? r.width : r.length;
  const a0 = along === "y" ? r.y : r.x, s0 = along === "y" ? r.x : r.y;
  // A rect from long-axis interval [p, q) and short-axis interval [u, v).
  const box = (p: number, q: number, u: number, v: number): Rect => (along === "y" ? { x: u, y: p, width: v - u, length: q - p } : { x: p, y: u, width: q - p, length: v - u });
  const pt = (p: number, u: number, h: number) => (along === "y" ? { x: u, y: p, h } : { x: p, y: u, h });
  const mid = s0 + S / 2;
  const landing = Math.min(STAIRS.landingMax, Math.max(STAIRS.landingMin, L * 0.3));
  if (S >= STAIRS.switchbackWidth && L > landing + 0.5) {
    const run = L - landing;
    return {
      kind: "switchback", along,
      segments: [
        { kind: "flight", rect: box(a0, a0 + run, s0, mid), y0: 0, y1: rise / 2, dir: 1 },
        { kind: "landing", rect: box(a0 + run, a0 + L, s0, s0 + S), y0: rise / 2, y1: rise / 2, dir: 1 },
        { kind: "flight", rect: box(a0, a0 + run, mid, s0 + S), y0: rise / 2, y1: rise, dir: -1 },
      ],
      path: [pt(a0, s0 + S / 4, 0), pt(a0 + run, s0 + S / 4, rise / 2), pt(a0 + run + landing / 2, s0 + S / 4, rise / 2), pt(a0 + run + landing / 2, s0 + (3 * S) / 4, rise / 2), pt(a0 + run, s0 + (3 * S) / 4, rise / 2), pt(a0, s0 + (3 * S) / 4, rise)],
    };
  }
  if (L >= STAIRS.landingMinLength) {
    const run = (L - landing) / 2;
    return {
      kind: "landing", along,
      segments: [
        { kind: "flight", rect: box(a0, a0 + run, s0, s0 + S), y0: 0, y1: rise / 2, dir: 1 },
        { kind: "landing", rect: box(a0 + run, a0 + run + landing, s0, s0 + S), y0: rise / 2, y1: rise / 2, dir: 1 },
        { kind: "flight", rect: box(a0 + run + landing, a0 + L, s0, s0 + S), y0: rise / 2, y1: rise, dir: 1 },
      ],
      path: [pt(a0, mid, 0), pt(a0 + run, mid, rise / 2), pt(a0 + run + landing, mid, rise / 2), pt(a0 + L, mid, rise)],
    };
  }
  return { kind: "straight", along, segments: [{ kind: "flight", rect: box(a0, a0 + L, s0, s0 + S), y0: 0, y1: rise, dir: 1 }], path: [pt(a0, mid, 0), pt(a0 + L, mid, rise)] };
}

// Steps of one flight: n boxes, each from the flight's foot up to its tread (plan rect, top height).
export function flightSteps(seg: StairSegment, along: "x" | "y"): { rect: Rect; top: number }[] {
  const L = along === "y" ? seg.rect.length : seg.rect.width;
  const n = Math.max(2, Math.ceil(Math.abs(seg.y1 - seg.y0) / STAIRS.riser));
  const d = L / n, rs = (seg.y1 - seg.y0) / n;
  return Array.from({ length: n }, (_, i) => {
    const k = seg.dir === 1 ? i : n - 1 - i; // position along the axis of the i-th step up
    const p = (along === "y" ? seg.rect.y : seg.rect.x) + k * d;
    const rect = along === "y" ? { ...seg.rect, y: p, length: d } : { ...seg.rect, x: p, width: d };
    return { rect, top: seg.y0 + (i + 1) * rs };
  });
}
