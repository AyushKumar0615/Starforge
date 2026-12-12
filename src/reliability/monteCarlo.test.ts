import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import { MISSION } from "../mission/mission";
import { LS } from "../sim/lifeSupport";
import { parameters, runOne, summarize, wilson, type RunResult } from "./monteCarlo";

const settings = { destination: "orbit" as const, days: 3, crew: 4, runs: 4, resupplyDays: 30, spares: 4, baseSeed: 1 };

describe("M29 Monte Carlo", () => {
  it("Wilson interval: known values and edge cases", () => {
    const [lo, hi] = wilson(50, 100);
    expect(lo).toBeCloseTo(0.4038, 3); expect(hi).toBeCloseTo(0.5962, 3);
    expect(wilson(0, 20)[0]).toBe(0); expect(wilson(20, 20)[1]).toBeCloseTo(1, 9); expect(wilson(0, 0)).toEqual([0, 1]);
  });
  it("every parameter comes from the assumption registry with a real range", () => {
    for (const p of parameters()) { expect(p.range[1]).toBeGreaterThan(p.range[0]); expect(p.nominal).toBeGreaterThanOrEqual(p.range[0]); expect(p.nominal).toBeLessThanOrEqual(p.range[1]); }
  });
  it("a run is reproducible, samples inside the ranges, and restores the shared constants", () => {
    const before = JSON.stringify([LS, MISSION.ops]);
    const a = runOne(demoScenario(), settings, 3), b = runOne(demoScenario(), settings, 3);
    expect(a).toEqual(b);
    expect(JSON.stringify([LS, MISSION.ops])).toBe(before);
    for (const p of parameters()) { expect(a.params[p.id]).toBeGreaterThanOrEqual(p.range[0]); expect(a.params[p.id]).toBeLessThanOrEqual(p.range[1]); }
    expect(runOne(demoScenario(), settings, 4).params).not.toEqual(a.params);
  }, 30000);
  it("summary probabilities add up and sensitivity points the right way on synthetic runs", () => {
    const ps = parameters(), p0 = ps[0];
    const rs: RunResult[] = Array.from({ length: 40 }, (_, i) => {
      const v = p0.range[0] + ((i + 0.5) / 40) * (p0.range[1] - p0.range[0]), high = v > (p0.range[0] + p0.range[1]) / 2;
      const params = Object.fromEntries(ps.map((p) => [p.id, (p.range[0] + p.range[1]) / 2])); params[p0.id] = v;
      return { i, params, outcome: high && i % 2 ? "failed" : "complete", objectives: { survive: high && i % 2 ? "failed" : "met", reserves: high ? "failed" : "met" }, failedAtDay: high && i % 2 ? 2 : null, firstUnsafeDay: null, lowestHealth: 50, failures: 0 };
    });
    const s = summarize(rs, ps);
    expect(s.allMet.p + s.degraded.p + s.lost.p).toBeCloseTo(1, 9);
    expect(s.lost.p).toBeCloseTo(0.25, 9);
    expect(s.sensitivity[0].id).toBe(p0.id);
    expect(s.sensitivity[0].effect).toBeCloseTo(1, 9);
    expect(s.sensitivity[0].significant).toBe(true);
    expect(s.sensitivity.slice(1).every((x) => !x.significant)).toBe(true);
    expect(s.objectives[0].id).toBe("reserves");
  });
});
