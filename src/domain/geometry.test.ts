import { describe, expect, it } from "vitest";
import { area, gap, insideBounds, overlaps } from "./geometry";

const r = (x: number, y: number, width: number, length: number) => ({ x, y, width, length });

describe("geometry", () => {
  it("detects partial overlap", () => expect(overlaps(r(0, 0, 2, 2), r(1, 1, 2, 2))).toBe(true));
  it("edge-touching is not overlap", () => {
    expect(overlaps(r(0, 0, 2, 2), r(2, 0, 2, 2))).toBe(false);
    expect(overlaps(r(0, 0, 2, 2), r(0, 2, 2, 2))).toBe(false);
  });
  it("containment is overlap", () => expect(overlaps(r(0, 0, 4, 4), r(1, 1, 1, 1))).toBe(true));
  it("out-of-bounds on each edge", () => {
    expect(insideBounds(r(0, 0, 10, 8), 10, 8)).toBe(true);
    expect(insideBounds(r(-0.5, 0, 1, 1), 10, 8)).toBe(false);
    expect(insideBounds(r(0, -0.5, 1, 1), 10, 8)).toBe(false);
    expect(insideBounds(r(9.5, 0, 1, 1), 10, 8)).toBe(false);
    expect(insideBounds(r(0, 7.5, 1, 1), 10, 8)).toBe(false);
  });
  it("area and gap", () => {
    expect(area(r(0, 0, 3, 2.5))).toBe(7.5);
    expect(gap(r(0, 0, 1, 1), r(3, 0, 1, 1))).toBe(2);
    expect(gap(r(0, 0, 1, 1), r(1, 0, 1, 1))).toBe(0);
  });
});
