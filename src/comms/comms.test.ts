import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import { autonomyNeeds, blackoutDays, events, judge, link, marsGeometry, SYNODIC_D } from "./comms";

describe("M30a communication delay", () => {
  it("light time: Moon ~1.28 s, LEO relay ~0.24 s, Earth 0", () => {
    expect(link("lunar").oneWayS).toBeCloseTo(1.282, 2);
    expect(link("orbit").oneWayS).toBeCloseTo(0.2387, 3);
    expect(link("earth").oneWayS).toBe(0);
  });
  it("Mars: 0.524 AU at opposition (~4.4 min), 2.524 AU at conjunction (~21 min) and a blackout there", () => {
    expect(marsGeometry(0).au).toBeCloseTo(0.524, 3);
    expect(link("mars", 0).oneWayS / 60).toBeCloseTo(4.36, 1);
    const c = link("mars", SYNODIC_D / 2);
    expect(c.oneWayS / 60).toBeCloseTo(20.99, 1); expect(c.blackout).toBe(true);
    expect(link("mars", 0).blackout).toBe(false);
    const days = blackoutDays(); expect(days).toBeGreaterThan(5); expect(days).toBeLessThan(30);
  });
  it("verdicts: fire is always crew-only beyond Earth; long events can be directed from the ground on the Moon", () => {
    const { list } = events(demoScenario(), "lunar");
    const rows = judge(list, link("lunar"));
    expect(rows.find((r) => r.id === "fire")!.verdict).toBe("crew");
    const slow = rows.filter((r) => r.timeToUnsafeS === null || r.timeToUnsafeS > 4 * rows[0].loopS);
    for (const r of slow) expect(r.verdict).toBe("ground");
    const black = judge(list, link("mars", SYNODIC_D / 2));
    expect(black.every((r) => r.verdict === "crew")).toBe(true);
    expect(autonomyNeeds(black, link("mars", SYNODIC_D / 2)).some((t) => /conjunction/.test(t))).toBe(true);
  });
});
