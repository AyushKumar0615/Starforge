import { describe, expect, it } from "vitest";
import type { ObjectiveId, RawValues } from "./objectives";
import { OBJECTIVES } from "./objectives";
import { compareOn, dominates, paretoAnalysis, type ParetoItem } from "./pareto";

const v = (vals: Partial<RawValues>): RawValues => ({ ...(Object.fromEntries(OBJECTIVES.map((o) => [o.id, null])) as RawValues), ...vals });
const item = (id: string, vals: Partial<RawValues>, feasible = true): ParetoItem => ({ id, feasible, values: v(vals) });
const MAX: ObjectiveId[] = ["safetyScore", "volumePerCrew"]; // both higher is better
const MIN: ObjectiveId[] = ["evacTime", "nominalPower"]; // both lower is better
const MIXED: ObjectiveId[] = ["safetyScore", "nominalPower"];

describe("Pareto dominance", () => {
  it("maximization objectives", () => {
    expect(dominates(item("a", { safetyScore: 90, volumePerCrew: 30 }), item("b", { safetyScore: 80, volumePerCrew: 30 }), MAX)).toBe(true);
    expect(dominates(item("b", { safetyScore: 80, volumePerCrew: 30 }), item("a", { safetyScore: 90, volumePerCrew: 30 }), MAX)).toBe(false);
  });

  it("minimization objectives", () => {
    expect(dominates(item("a", { evacTime: 30, nominalPower: 5 }), item("b", { evacTime: 40, nominalPower: 5 }), MIN)).toBe(true);
    expect(dominates(item("b", { evacTime: 40, nominalPower: 5 }), item("a", { evacTime: 30, nominalPower: 5 }), MIN)).toBe(false);
  });

  it("mixed directions: a trade-off means neither dominates", () => {
    const a = item("a", { safetyScore: 100, nominalPower: 5.3 }), b = item("b", { safetyScore: 85, nominalPower: 5.1 });
    expect(dominates(a, b, MIXED)).toBe(false);
    expect(dominates(b, a, MIXED)).toBe(false);
    expect(dominates(item("c", { safetyScore: 100, nominalPower: 5.1 }), a, MIXED)).toBe(true);
  });

  it("equal candidates do not dominate each other and both stay on the frontier", () => {
    const a = item("a", { safetyScore: 90, nominalPower: 5 }), b = item("b", { safetyScore: 90, nominalPower: 5 });
    expect(dominates(a, b, MIXED)).toBe(false);
    const r = paretoAnalysis([a, b], MIXED);
    expect(r.get("a")!.status).toBe("frontier");
    expect(r.get("a")!.equivalentTo).toEqual(["b"]);
    expect(r.get("b")!.status).toBe("frontier");
  });

  it("differences within tolerance are ties", () => {
    expect(dominates(item("a", { evacTime: 30.1 }), item("b", { evacTime: 30.4 }), ["evacTime"])).toBe(false);
  });

  it("missing values are not compared; no comparable objective means no dominance", () => {
    const a = item("a", { safetyScore: 90, nominalPower: null }), b = item("b", { safetyScore: 80, nominalPower: 4 });
    expect(compareOn(a, b, MIXED).comparable).toEqual(["safetyScore"]);
    expect(dominates(a, b, MIXED)).toBe(true); // better on the only comparable objective
    expect(dominates(item("x", {}), item("y", {}), MIXED)).toBe(false);
  });

  it("an infeasible candidate never dominates a feasible one and is excluded from the frontier", () => {
    const bad = item("bad", { safetyScore: 100, nominalPower: 1 }, false), ok = item("ok", { safetyScore: 50, nominalPower: 9 });
    expect(dominates(bad, ok, MIXED)).toBe(false);
    const r = paretoAnalysis([bad, ok], MIXED);
    expect(r.get("bad")!.status).toBe("infeasible");
    expect(r.get("ok")!.status).toBe("frontier");
    expect(r.get("ok")!.dominatedBy).toEqual([]);
  });

  it("identifies dominated and non-dominated candidates with reasons", () => {
    const r = paretoAnalysis([
      item("A", { safetyScore: 100, nominalPower: 5.2 }),
      item("B", { safetyScore: 100, nominalPower: 5.3 }), // dominated by A
      item("C", { safetyScore: 85, nominalPower: 5.1 }),
    ], MIXED, (id) => `Candidate ${id}`);
    expect(r.get("A")!.status).toBe("frontier");
    expect(r.get("A")!.dominates).toEqual(["B"]);
    expect(r.get("B")!.status).toBe("dominated");
    expect(r.get("B")!.dominatedBy).toEqual(["A"]);
    expect(r.get("B")!.reason).toMatch(/Candidate A .*power/);
    expect(r.get("C")!.status).toBe("frontier");
    expect(r.get("C")!.reason).toMatch(/leads on power/);
  });
});
