import { describe, expect, it } from "vitest";
import { overlapArea } from "../domain/geometry";
import { flightSteps, stairPlan, STAIRS } from "./stairs";

const inside = (o: { x: number; y: number; width: number; length: number }, r: { x: number; y: number; width: number; length: number }) => o.x >= r.x - 1e-9 && o.y >= r.y - 1e-9 && o.x + o.width <= r.x + r.width + 1e-9 && o.y + o.length <= r.y + r.length + 1e-9;

describe("stair plans (M11)", () => {
  it("narrow and short: a plain straight flight", () => {
    const p = stairPlan({ x: 0, y: 0, width: 1, length: 1.5 }, 2.8);
    expect(p.kind).toBe("straight");
    expect(p.path.map((q) => q.h)).toEqual([0, 2.8]);
  });
  it("narrow and long: straight with a landing at half the rise", () => {
    const r = { x: 11, y: 3, width: 1, length: 3 };
    const p = stairPlan(r, 2.8);
    expect(p.kind).toBe("landing");
    expect(p.segments.map((s) => [s.kind, s.y0, s.y1])).toEqual([["flight", 0, 1.4], ["landing", 1.4, 1.4], ["flight", 1.4, 2.8]]);
    const land = p.segments[1].rect;
    expect(land.length).toBeGreaterThanOrEqual(STAIRS.landingMin - 1e-9);
    for (const s of p.segments) expect(inside(s.rect, r)).toBe(true);
    expect(p.segments.reduce((t, s) => t + s.rect.length, 0)).toBeCloseTo(3, 9);
  });
  it("wide: a switchback with two side-by-side flights and a half-landing; you arrive back at the start end", () => {
    const r = { x: 0, y: 0, width: 2, length: 3.5 };
    const p = stairPlan(r, 3);
    expect(p.kind).toBe("switchback");
    const [f1, land, f2] = p.segments;
    expect(overlapArea(f1.rect, f2.rect)).toBe(0);
    expect(land.rect.width).toBeCloseTo(2, 9);
    expect([f1.dir, f2.dir]).toEqual([1, -1]);
    const first = p.path[0], last = p.path[p.path.length - 1];
    expect(first.y).toBeCloseTo(last.y, 9); // same end of the footprint
    expect(first.x).not.toBeCloseTo(last.x, 3); // other half
    expect(last.h).toBe(3);
    for (const s of p.segments) expect(inside(s.rect, r)).toBe(true);
  });
  it("steps climb the flight in its direction, one riser at a time, ending at the flight's top", () => {
    const p = stairPlan({ x: 0, y: 0, width: 2, length: 3.5 }, 3);
    const down = flightSteps(p.segments[2], p.along); // the returning flight climbs towards −y
    expect(down[0].rect.y).toBeGreaterThan(down[down.length - 1].rect.y);
    expect(down[down.length - 1].top).toBeCloseTo(3, 9);
    const up = flightSteps(p.segments[0], p.along);
    expect(up[0].top - p.segments[0].y0).toBeLessThanOrEqual(STAIRS.riser + 1e-9);
  });
});
