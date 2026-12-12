import { describe, expect, it } from "vitest";
import { better, formatValue, normalize, OBJECTIVE, OBJECTIVES, PRIORITY_WEIGHTS, weightedScore } from "./objectives";

describe("objective model", () => {
  it("every objective has a direction, unit-safe tolerance and a named source engine", () => {
    for (const o of OBJECTIVES) {
      expect(["max", "min"]).toContain(o.direction);
      expect(o.tolerance).toBeGreaterThanOrEqual(0);
      expect(o.source.length).toBeGreaterThan(3);
    }
    expect(new Set(OBJECTIVES.map((o) => o.id)).size).toBe(OBJECTIVES.length);
  });

  it("better() respects direction and tolerance, and refuses missing values", () => {
    expect(better(OBJECTIVE.safetyScore, 90, 80)).toBe(true); // max
    expect(better(OBJECTIVE.safetyScore, 80, 90)).toBe(false);
    expect(better(OBJECTIVE.evacTime, 30, 40)).toBe(true); // min
    expect(better(OBJECTIVE.evacTime, 40, 30)).toBe(false);
    expect(better(OBJECTIVE.evacTime, 30.2, 30.5)).toBe(false); // within 0.5 s tolerance: a tie
    expect(better(OBJECTIVE.evacTime, null, 30)).toBeNull();
    expect(better(OBJECTIVE.evacTime, 30, null)).toBeNull();
  });

  it("normalizes per objective with the right direction (1 = best, 0 = worst)", () => {
    expect(normalize(OBJECTIVE.safetyScore, [100, 50, 75])).toEqual([1, 0, 0.5]);
    expect(normalize(OBJECTIVE.nominalPower, [6, 4, 5])).toEqual([0, 1, 0.5]);
  });

  it("keeps missing values missing — never zero — and does not let them change the scale", () => {
    expect(normalize(OBJECTIVE.evacTime, [40, null, 20])).toEqual([0, null, 1]);
    expect(normalize(OBJECTIVE.evacTime, [null, null])).toEqual([null, null]);
  });

  it("an objective with no spread scores every present value 1 (it does not discriminate)", () => {
    expect(normalize(OBJECTIVE.waterUse, [5.6, 5.6, null])).toEqual([1, 1, null]);
  });

  it("weighted score renormalizes over available objectives and reports coverage", () => {
    const w = { safetyScore: 3, evacTime: 1 };
    expect(weightedScore({ safetyScore: 1, evacTime: 0 }, w)).toMatchObject({ score: 0.75, coverage: 1 });
    const partial = weightedScore({ safetyScore: 1, evacTime: null }, w);
    expect(partial.score).toBe(1);
    expect(partial.coverage).toBe(0.75);
    expect(weightedScore({}, w).score).toBeNull();
  });

  it("each priority weights at least one objective of its own group", () => {
    expect(Object.keys(PRIORITY_WEIGHTS.resource).every((id) => OBJECTIVE[id as keyof typeof OBJECTIVE].group === "Resources")).toBe(true);
    expect(PRIORITY_WEIGHTS.safety.evacTime).toBeGreaterThan(0);
    expect(Object.keys(PRIORITY_WEIGHTS.balanced)).toHaveLength(OBJECTIVES.length);
  });

  it("formats units and missing values explicitly", () => {
    expect(formatValue(OBJECTIVE.safetyScore, 85)).toBe("85/100");
    expect(formatValue(OBJECTIVE.nominalPower, 5.2)).toBe("5.20 kW");
    expect(formatValue(OBJECTIVE.resilience, 100)).toBe("100%");
    expect(formatValue(OBJECTIVE.evacTime, null)).toBe("n/a");
  });
});
