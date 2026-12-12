import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import { dust, dustAdvice, DUST, defaultDust, MITIGATION } from "./dust";

describe("M27b lunar dust (estimates)", () => {
  it("not applicable in orbit or on Earth", () => {
    expect(dust(demoScenario(), "orbit", defaultDust()).applicable).toBe(false);
    expect(dust(demoScenario(), "earth", defaultDust()).applicable).toBe(false);
  });
  it("mass balance: settled + filtered = tracked in; deposits fall with distance", () => {
    const set = defaultDust(), r = dust(demoScenario(), "lunar", set);
    expect(r.applicable).toBe(true);
    const settled = r.rooms.reduce((t, x) => t + x.gPerWeek, 0);
    expect(settled).toBeCloseTo(r.gPerWeekInside * (1 - DUST.airborne), 6);
    expect(r.gPerWeekInside).toBe(MITIGATION.airlock.gPerSuit * set.crewPerEva * set.evasPerWeek);
    for (let i = 1; i < r.rooms.length; i++) expect(r.rooms[i].distanceM).toBeGreaterThanOrEqual(r.rooms[i - 1].distanceM);
  });
  it("mitigation lowers everything; filter life is finite", () => {
    const a = dust(demoScenario(), "lunar", { ...defaultDust(), mitigation: "airlock" }), b = dust(demoScenario(), "lunar", { ...defaultDust(), mitigation: "suitport" });
    expect(b.gPerWeekInside).toBeLessThan(a.gPerWeekInside); expect(b.entryPeakMgM3).toBeLessThan(a.entryPeakMgM3); expect(b.filterDays).toBeGreaterThan(a.filterDays);
    expect(Number.isFinite(a.filterDays)).toBe(true);
    expect(a.arrayLossPct(12)).toBeCloseTo((1 - 0.99 ** 12) * 100, 6);
    expect(dustAdvice(a, defaultDust()).length).toBeGreaterThan(0);
  });
});
