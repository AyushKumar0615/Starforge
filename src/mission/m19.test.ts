import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { allZones } from "../domain/building";
import { demoBuilding, demoScenario } from "../domain/sample";
import type { HabitatScenario } from "../domain/types";
import { createMission, scenarioTarget } from "./mission";
import { mostOccupiedRoom, rating, runStressTest, STRESS, STRESS_KINDS, stressProblems, stressTestSteps, windowFor, type StressResult } from "../safety/stressTest";
import { StressTestPanel } from "../components/StressTestPanel";
import { perfIt } from "../testing/perf";

// M19 HABITAT STRESS TEST (docs/M19_STRESS_TEST.md).
const T = "2026-01-01T00:00:00.000Z";
const ok = (r: StressResult) => { if (!r.ok) throw new Error(r.reason); return r; };
const deck = demoBuilding(T), single = demoScenario(T);
const deckRun = ok(runStressTest(deck)); // shared by several tests (≈ 1 s)
const singleRun = ok(runStressTest(single)); // shared: the default (lunar) run of the single-storey demo

describe("M19 emergency location", () => {
  it("defaults to the most-occupied room in the crew schedule (sleep quarters, 10 h a day)", () => {
    const t = mostOccupiedRoom(deck)!;
    expect(allZones(deck).find((z) => z.id === t.zoneId)!.type).toBe("sleep");
    expect(t.why).toMatch(/about 10 h a day/);
    expect(mostOccupiedRoom({ ...single, zones: [] })).toBeNull();
  });
  it("a mission can name its emergency room; the seeded choice of older missions is unchanged", () => {
    const base = { id: "x", name: "x", layout: deck, destination: "lunar" as const, crew: 4, durationDays: 3, seed: 9, now: T };
    const seeded = scenarioTarget(createMission({ ...base, emergency: { kind: "malfunction", atHour: 1 } }));
    const named = scenarioTarget(createMission({ ...base, emergency: { kind: "malfunction", atHour: 1, zoneId: deck.zones[2].id } }));
    expect(named.zoneId).toBe(deck.zones[2].id);
    expect(named.system).toBe(seeded.system); // the random system pick does not shift
    expect(scenarioTarget(createMission({ ...base, emergency: { kind: "breach", atHour: 1, zoneId: "nope" } })).zoneId).toBe(scenarioTarget(createMission({ ...base, emergency: { kind: "breach", atHour: 1 } })).zoneId);
  });
});

describe("M19 scenarios and scores", () => {
  it("runs all five emergencies and scores every room of every storey", () => {
    expect(deckRun.scenarios.map((s) => s.kind)).toEqual(STRESS_KINDS);
    expect(deckRun.rooms).toHaveLength(allZones(deck).length);
    for (const s of deckRun.scenarios) {
      expect(s.rooms).toHaveLength(allZones(deck).length);
      for (const r of s.rooms) { expect(r.score).toBeGreaterThanOrEqual(0); expect(r.score).toBeLessThanOrEqual(100); }
    }
  });
  it("room, scenario and habitat scores follow the documented formulas", () => {
    for (const s of deckRun.scenarios) {
      for (const r of s.rooms) expect(Math.abs(r.score - 100 * (1 - (r.unsafeH + STRESS.cautionWeight * r.cautionH) / windowFor(s.kind)))).toBeLessThanOrEqual(1); // M20: per-scenario window // hours are shown rounded to 0.1
      const mean = s.rooms.reduce((t, r) => t + r.score, 0) / s.rooms.length;
      expect(Math.abs(s.score - (STRESS.roomWeight * mean + STRESS.crewWeight * s.impact.lowestHealth))).toBeLessThanOrEqual(1);
      expect(s.affected.every((id) => s.rooms.find((r) => r.zoneId === id)!.status !== "nominal")).toBe(true);
    }
    expect(deckRun.score).toBe(Math.round(deckRun.scenarios.reduce((t, s) => t + s.score, 0) / deckRun.scenarios.length));
    expect(deckRun.status).toBe(rating(deckRun.score));
    expect([rating(80), rating(79), rating(50), rating(49)]).toEqual(["nominal", "caution", "caution", "unsafe"]);
  });
  it("hull breach: isolating the breached room is tested and recommended when it improves the outcome", () => {
    const b = deckRun.scenarios.find((s) => s.kind === "breach")!;
    expect(b.target?.name).toBe(deckRun.target.name);
    expect(b.response!.label).toMatch(/^Isolate /);
    expect(b.response!.helps).toBe(true);
    expect(b.response!.score).toBeGreaterThan(b.score);
    expect(b.recommendations[0]).toMatch(/score \d+ → \d+/);
  });
  it("fire: unanswered it is the worst case; suppression after 10 min changes the outcome", () => {
    const f = deckRun.scenarios.find((s) => s.kind === "fire")!;
    expect(f.score).toBeLessThan(deckRun.scenarios.find((s) => s.kind === "power")!.score);
    expect(f.response!.score).toBeGreaterThan(f.score);
    expect(f.affected.length).toBeGreaterThan(0);
  });
  it("power and O₂ failures report resource impact (battery drawn down, water used by the O₂ scenario)", () => {
    // On Mars (24 h store); the lunar store is sized for the 14.8-day night and rides through the window.
    const mars = ok(runStressTest(deck, { destination: "mars" }));
    const p = mars.scenarios.find((s) => s.kind === "power")!, o = mars.scenarios.find((s) => s.kind === "o2")!;
    expect(p.impact.batteryPct).toBeLessThan(0);
    expect(o.impact.waterKg).toBeLessThan(p.impact.waterKg); // the O₂ scenario dumps contaminated water
    expect(p.impact.recoveredH).toBeNull(); // M20: the baseline is unmitigated (nobody repairs)
    expect(p.response!.score).toBeGreaterThan(p.score); // the tested response (repair) restores it
  });
  it("chemical leak: isolation keeps the contamination out of other rooms", () => {
    const c = deckRun.scenarios.find((s) => s.kind === "contamination")!;
    expect(c.response!.unsafeRooms).toBeLessThan(c.rooms.filter((r) => r.status === "unsafe").length);
  });
  it("site matters: at an Earth analog site a breach does not depressurise the habitat", () => {
    const e = ok(runStressTest(single, { destination: "earth" })), l = singleRun;
    const be = e.scenarios.find((s) => s.kind === "breach")!, bl = l.scenarios.find((s) => s.kind === "breach")!;
    expect(be.score).toBeGreaterThan(bl.score);
    expect(Math.min(...be.rooms.map((r) => r.min.pressure))).toBeGreaterThan(95);
    expect(e.notes.some((n) => /Earth analog/.test(n))).toBe(true);
  });
});

describe("M19 determinism, progress and edge cases", () => {
  it("is deterministic: the same layout and options give the same result", () => {
    const a = singleRun, b = ok(runStressTest(single));
    expect({ ...a, ms: 0 }).toEqual({ ...b, ms: 0 });
  });
  it("reports monotonic progress from 0 to 1 while it runs", () => {
    const g = stressTestSteps(single), p: number[] = [];
    let n = g.next();
    while (!n.done) { p.push(n.value.progress); n = g.next(); }
    expect(p.length).toBeGreaterThan(20);
    expect(p.every((v, i) => i === 0 || v >= p[i - 1])).toBe(true);
    expect(p[p.length - 1]).toBeLessThanOrEqual(1);
    expect(n.value.ok).toBe(true);
  });
  it("a chosen room is used; an unknown room falls back to the most-occupied one", () => {
    const z = single.zones.find((q) => q.type === "storage")!;
    expect(ok(runStressTest(single, { zoneId: z.id })).target.name).toBe(z.name);
    expect(ok(runStressTest(single, { zoneId: "missing" })).target.zoneId).toBe(mostOccupiedRoom(single)!.zoneId);
  });
  it("empty and invalid layouts return a reason instead of throwing", () => {
    const empty = runStressTest({ ...single, zones: [] });
    expect(empty.ok).toBe(false);
    expect(!empty.ok && empty.reason).toMatch(/Add at least one room/);
    const bad = runStressTest({ ...single, crewSize: 0 } as HabitatScenario);
    expect(bad.ok).toBe(false);
    expect(!bad.ok && bad.reason).toMatch(/^Invalid layout/);
    expect(stressProblems(single)).toEqual([]);
  });
  it("a layout without an exit is rejected by the layout validator with its reason; overlapping zones do not stop the test", () => {
    const r = runStressTest({ ...single, exits: [] });
    expect(r.ok).toBe(false);
    // M24 merge: the "exactly one exit" rule left scenarioProblems (a module reached only by passages has
    // none), so this reason now comes from stressProblems rather than carrying the "Invalid layout:" prefix.
    expect(!r.ok && r.reason).toMatch(/exit/i);
    const z = single.zones[0], overlap = ok(runStressTest({ ...single, zones: [...single.zones, { ...z, id: "dup", name: "Dup" }] }));
    expect(overlap.rooms).toHaveLength(single.zones.length + 1);
  });
});

describe("M19 UI and performance", () => {
  it("the panel renders its controls, and explains why it cannot run on an empty layout", () => {
    const html = renderToString(createElement(StressTestPanel, { layout: single, destination: "lunar", onHighlight: () => {}, onSelect: () => {} }));
    expect(html).toMatch(/Habitat stress test/);
    expect(html).toMatch(/Most-occupied room \(automatic\)/);
    expect(html).toMatch(/>Run stress test</);
    const empty = renderToString(createElement(StressTestPanel, { layout: { ...single, zones: [] }, destination: "lunar", onHighlight: () => {}, onSelect: () => {} }));
    expect(empty).toMatch(/Add at least one room/);
    expect(empty).toMatch(/disabled=""[^>]*>Run stress test/);
  });
  perfIt("benchmark: 3-deck demo and a 100-room storey", () => {
    const types = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"] as const;
    const grid: HabitatScenario = { ...deck, building: undefined, habitat: { shape: "rectangle", width: 31, length: 58, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 3 }, width: 1 }], crewSize: 12,
      zones: Array.from({ length: 100 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 1 + (i % 10) * 2.9, y: 1 + Math.floor(i / 10) * 5.6, width: 2.6, length: 4 }, door: { side: "south" as const, offset: 0.8 } })) };
    const big = ok(runStressTest(grid));
    console.log(`M19 bench: 3-deck demo (${allZones(deck).length} rooms) ${deckRun.ms} ms; 100 rooms ${big.ms} ms; 10 simulated runs of ${STRESS.windowH} h each`);
    expect(big.rooms).toHaveLength(100);
    expect(big.ms).toBeLessThan(30_000);
  }, 60_000);
});
