import { describe, expect, it } from "vitest";
import { MISSION } from "../mission/mission";
import { compare, defaultMaint, gamma, maintAdvice, simulateSystem, weibullScale } from "./maintenance";

describe("M30b predictive maintenance (estimates)", () => {
  it("gamma and Weibull scale", () => {
    expect(gamma(5)).toBeCloseTo(24, 8); expect(gamma(1.5)).toBeCloseTo(Math.sqrt(Math.PI) / 2, 8);
    expect(weibullScale(120, 1)).toBeCloseTo(120, 8);
  });
  it("run to failure with shape 1 matches a Poisson rate (days / MTBF)", () => {
    const set = { ...defaultMaint(360), shapes: { fans: 1, thermal: 1, recycler: 1, o2Generator: 1, scrubber: 1 } };
    const r = simulateSystem("fans", "run", set);
    expect(r.unplanned).toBeGreaterThan(360 / MISSION.ops.mtbfDays * 0.9); expect(r.unplanned).toBeLessThan(360 / MISSION.ops.mtbfDays * 1.1);
  });
  it("with wear-out, scheduled and predictive maintenance cut breakdowns; with no wear-out the schedule does not", () => {
    const rs = compare(defaultMaint(360));
    expect(rs[1].unplanned).toBeLessThan(rs[0].unplanned); expect(rs[2].unplanned).toBeLessThan(rs[0].unplanned);
    expect(rs[1].planned).toBeGreaterThan(0);
    const flat = { ...defaultMaint(360), shapes: { fans: 1, thermal: 1, recycler: 1, o2Generator: 1, scrubber: 1 } };
    const f = compare(flat);
    expect(f[1].unplanned).toBeGreaterThan(f[0].unplanned * 0.85);
    expect(maintAdvice(f, flat).some((t) => /no wear-out/.test(t))).toBe(true);
  });
  it("deterministic for a seed", () => {
    expect(compare(defaultMaint(90), 3)).toEqual(compare(defaultMaint(90), 3));
  });
});
