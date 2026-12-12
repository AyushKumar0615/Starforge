import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, Side, ZoneType } from "../domain/types";
import { scenarioProblems } from "../domain/validate";
import { exportJson, parseImport } from "../transfer";
import { efficiencyCost, evaluate, PRESETS, type Metrics } from "./metrics";
import { best, perfIt } from "../testing/perf";

const T = "2026-01-01T00:00:00.000Z";
const hab = (W: number, L: number, zones: HabitatZone[], exitY = L / 2, extra: Partial<HabitatScenario> = {}): HabitatScenario => ({
  id: "h", name: "h", crewSize: 4, missionDurationDays: 30, habitat: { shape: "rectangle", width: W, length: L, clearHeight: 2.5 },
  exits: [{ id: "e", position: { x: 0, y: exitY }, width: 1 }], zones, createdAt: T, updatedAt: T, ...extra,
});
const zone = (id: string, type: ZoneType, x: number, y: number, width: number, length: number, side?: Side): HabitatZone => ({
  id, type, name: id, rect: { x, y, width, length }, ...(side ? { door: { side, offset: (side === "north" || side === "south" ? width : length) / 2 } } : {}),
});

describe("daily walking (C), hand-calculated", () => {
  // Sleep door centre (1, 1), hygiene door centre (7, 1), both south; open floor below.
  // Best cells (1.25, 1.25) and (6.75, 1.25): 0.354 + 11 × 0.5 + 0.354 = 6.207 m.
  const s = hab(10, 4, [zone("s", "sleep", 0, 0, 2, 1, "south"), zone("h", "hygiene", 6, 0, 2, 1, "south")], 2, { dailyTrips: [{ a: "sleep", b: "hygiene", perCrewPerDay: 3 }] });
  it("door-to-door distance, per crew and whole crew per day", () => {
    const c = evaluate(s).circulation;
    expect(c.pairs).toEqual([{ a: "sleep", b: "hygiene", perCrewPerDay: 3, meanDistanceM: 6.21, status: "ok" }]);
    expect(c.perCrewMPerDay).toBeCloseTo(3 * 6.2071, 2); // 18.62
    expect(c.totalMPerDay).toBeCloseTo(4 * 3 * 6.2071, 1); // 74.49
  });
  it("is symmetric: swapping a and b gives the same distance", () => {
    const flipped = evaluate({ ...s, dailyTrips: [{ a: "hygiene", b: "sleep", perCrewPerDay: 3 }] }).circulation;
    expect(flipped.pairs[0].meanDistanceM).toBe(6.21);
  });
  it("lists pairs with a missing zone type or no path, and leaves them out of the total", () => {
    const c = evaluate({ ...s, dailyTrips: [{ a: "sleep", b: "hygiene", perCrewPerDay: 3 }, { a: "food", b: "work", perCrewPerDay: 2 }] }).circulation;
    expect(c.pairs[1].status).toBe("missing-type");
    expect(c.perCrewMPerDay).toBeCloseTo(18.62, 2);
    const blocked = evaluate(hab(10, 4, [zone("s", "sleep", 0, 0, 2, 1, "south"), zone("h", "hygiene", 6, 0, 2, 1, "north")], 2, { dailyTrips: [{ a: "sleep", b: "hygiene", perCrewPerDay: 3 }] })).circulation;
    expect(blocked.pairs[0].status).toBe("unreachable"); // hygiene door faces the habitat wall
    expect(blocked.totalMPerDay).toBe(0);
  });
  it("uses the layout's own trip table if present, else the default assumption table", () => {
    const own = evaluate({ ...s, dailyTrips: [{ a: "sleep", b: "hygiene", perCrewPerDay: 1 }] }).circulation;
    expect(own.perCrewMPerDay).toBeCloseTo(6.21, 2);
    const defaults = evaluate({ ...s, dailyTrips: undefined }).circulation;
    expect(defaults.pairs.length).toBe(6); // ASSUMPTIONS.dailyTrips
  });
});

describe("space utilization (S), hand-calculated", () => {
  it("empty 4 × 4 habitat: all usable, nothing wasted", () => {
    const sp = evaluate(hab(4, 4, [])).space;
    expect(sp).toMatchObject({ floorM2: 16, occupiedM2: 0, usableFreeM2: 16, unreachableM2: 0, sliverM2: 0, wastedM2: 0, freeRegions: 1, largestFreeRectM2: 16 });
  });
  it("a wall sealing off the far side: 12 m² unreachable, 2 regions", () => {
    // 6 × 4 habitat, full-height wall at x = 2..3; the region x = 3..6 cannot reach the exit.
    const sp = evaluate(hab(6, 4, [zone("wall", "storage", 2, 0, 1, 4, "west")])).space;
    expect(sp).toMatchObject({ occupiedM2: 4, unreachableM2: 12, sliverM2: 0, wastedM2: 12, freeRegions: 2, largestFreeRectM2: 12 });
  });
  it("a 0.5 m strip nobody walks through is a sliver: 5 m × 0.5 m = 2.5 m²", () => {
    // Zone x 1..6, y 2..3.5 leaves a 0.5 m strip below it (y 3.5..4) from x = 1 to 6.
    const sp = evaluate(hab(6, 4, [zone("z", "storage", 1, 2, 5, 1.5, "north")], 1)).space;
    expect(sp.sliverM2).toBe(2.5);
    expect(sp.unreachableM2).toBe(0);
  });
});

describe("violation sizes and margins", () => {
  it("demo: overlap 1.5 m² + exit keep-clear 0.25 m²; noise gap 0 of 2 m = 1.0", () => {
    const m = evaluate(demoScenario(T));
    expect(m.errors).toBe(2);
    expect(m.warnings).toBe(1);
    expect(m.violationSizes).toMatchObject({ "GEO-02": 1.5, "EGR-02": 0.25, "NOISE-01": 1 });
    expect(m.errorSize).toBe(1.75);
    expect(m.warningSize).toBe(1);
  });
  it("GEO-01 size is the area outside the habitat", () => {
    const m = evaluate(hab(10, 8, [zone("z", "storage", 9, 3, 2, 2, "west")]));
    expect(m.violationSizes["GEO-01"]).toBe(2); // 1 m × 2 m sticks out
  });
  it("soft margin: gap exactly at the 2 m noise threshold still falls 0.5 m short of 1.25 × 2 m", () => {
    const m = evaluate(hab(12, 8, [zone("s", "sleep", 0, 0, 2, 2, "south"), zone("x", "exercise", 4, 0, 2, 2, "south")]));
    expect(m.violationSizes["NOISE-01"]).toBeUndefined(); // the rule itself is satisfied
    expect(m.marginShortfallM).toBe(0.5);
  });
});

describe("evacuation (E) and the efficiency cost J", () => {
  it("E reads the engine's routes", () => {
    const e = evaluate(demoScenario(T)).evacuation;
    expect(e).toMatchObject({ longestM: 10.31, routes: 7, clear: 7, restricted: 0, unreachable: 0 });
    expect(e.meanM).toBeCloseTo((1.91 + 6.02 + 10.31 + 2.1 + 4.91 + 7.02 + 10.02) / 7, 1);
  });
  const fake = (e: number, c: number, s: number, m: number): Metrics => ({ evacuation: { longestM: e, meanM: e }, circulation: { totalMPerDay: c }, space: { wastedM2: s }, marginShortfallM: m } as unknown as Metrics);
  it("J of the baseline is 1 for every preset (weights sum to 1)", () => {
    for (const p of Object.values(PRESETS)) {
      expect(p.weights.e + p.weights.c + p.weights.s + p.weights.m).toBeCloseTo(1, 10);
      expect(efficiencyCost(fake(10, 100, 5, 2), fake(10, 100, 5, 2), p.weights)).toBeCloseTo(1, 10);
    }
  });
  it("J falls when a term improves and uses a floor when the baseline is zero", () => {
    const w = PRESETS.balanced.weights;
    expect(efficiencyCost(fake(5, 100, 5, 2), fake(10, 100, 5, 2), w)).toBeCloseTo(1 - 0.3 * 0.5, 10);
    expect(efficiencyCost(fake(10, 100, 2, 2), fake(10, 100, 0, 2), w)).toBeCloseTo(0.8 + 0.2 * 2, 10); // 2 m² over a 1 m² floor
  });
});

describe("determinism, data model and performance", () => {
  it("same input → identical metrics", () => expect(evaluate(demoScenario(T))).toEqual(evaluate(demoScenario(T))));

  it("locked and dailyTrips validate and survive export/import unchanged", () => {
    const s = { ...demoScenario(T), dailyTrips: [{ a: "sleep" as const, b: "food" as const, perCrewPerDay: 4 }] };
    s.zones[0] = { ...s.zones[0], locked: true };
    expect(scenarioProblems(s)).toEqual([]);
    const r = parseImport(exportJson([s]), [], () => "x");
    expect(r.ok && r.added[0]).toEqual(s);
  });

  it("rejects bad daily trips and non-boolean locks", () => {
    const base = demoScenario(T);
    const bad = (dailyTrips: unknown) => scenarioProblems({ ...base, dailyTrips });
    expect(bad([{ a: "sleep", b: "sleep", perCrewPerDay: 1 }])).not.toEqual([]);
    expect(bad([{ a: "sleep", b: "lounge", perCrewPerDay: 1 }])).not.toEqual([]);
    expect(bad([{ a: "sleep", b: "food", perCrewPerDay: -1 }])).not.toEqual([]);
    expect(bad([{ a: "sleep", b: "food", perCrewPerDay: 1 }, { a: "food", b: "sleep", perCrewPerDay: 2 }])).toEqual(["duplicate daily trip food|sleep"]);
    expect(bad("lots")).not.toEqual([]);
    expect(scenarioProblems({ ...base, zones: [{ ...base.zones[0], locked: "yes" }] })).not.toEqual([]);
  });

  perfIt("evaluates a 60 m × 60 m habitat with 200 zones quickly", () => {
    const zones = Array.from({ length: 200 }, (_, i) => zone(`z${i}`, (["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"] as ZoneType[])[i % 7], 2 + (i % 20) * 2.5 + 0.5 * (i % 2), 2 + Math.floor(i / 20) * 5.5, 1.5, 2, "south"));
    const s = hab(60, 60, zones, 30);
    const m = evaluate(s);
    const ms = best(() => evaluate(s));
    expect(m.evacuation.routes).toBeGreaterThan(150);
    expect(ms).toBeLessThan(1000); // generous for CI; see TEST_PLAN for the measured figure
  });
});
