import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import { budget, WORK, workAdvice } from "./workload";

const set = { crew: 4, evasPerWeek: 2, crewPerEva: 2, strategy: "predictive" as const, days: 180 };

describe("M30d crew workload (estimates)", () => {
  it("the week adds up to 168 h when not overloaded", () => {
    const b = budget(demoScenario(), "lunar", set);
    expect(b.overloaded).toBe(false);
    expect(b.items.reduce((t, x) => t + x.hWeek, 0)).toBeCloseTo(168, 6);
    expect(b.items.find((x) => x.id === "sleep")!.hWeek).toBeCloseTo(WORK.sleepH * 7, 9);
  });
  it("Mars adds self-planning; more EVAs reduce science; many EVAs overload", () => {
    const moon = budget(demoScenario(), "lunar", set), mars = budget(demoScenario(), "mars", set);
    expect(mars.items.some((x) => x.id === "plan")).toBe(true); expect(moon.items.some((x) => x.id === "plan")).toBe(false);
    const more = budget(demoScenario(), "lunar", { ...set, evasPerWeek: 4 });
    expect(more.scienceHWeek).toBeLessThan(moon.scienceHWeek);
    const over = budget(demoScenario(), "lunar", { ...set, crew: 2, evasPerWeek: 7 });
    expect(over.overloaded).toBe(true); expect(workAdvice(over, set)[0]).toMatch(/Overloaded/);
  });
});
