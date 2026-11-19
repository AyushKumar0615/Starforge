import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone } from "../domain/types";
import { scenarioProblems } from "../domain/validate";
import { asNewLayout, bestIndex, checkAlternative, COMPARE_ROWS, dedupe, diffLayouts, exploreSpec, generateAlternative, PRESET_SPECS, type Alternative } from "./alternatives";
import { EvaluationCache } from "./cache";
import { evaluateFull, gate } from "./constraints";
import { ALL_MOVES } from "./moves";
import { prng, shuffle } from "./prng";
import { optimize } from "./search";

const T = "2026-01-01T00:00:00.000Z";
const deepFreeze = <V,>(o: V): V => { Object.values(o as object).forEach((v) => v && typeof v === "object" && deepFreeze(v)); return Object.freeze(o); };
const rank = (r: { status: string } | undefined) => (!r ? 0 : r.status === "restricted" ? 1 : 2);

function checkAlt(input: HabitatScenario, alt: Alternative) {
  const base = evaluateFull(input), f = alt.final;
  expect(scenarioProblems(f.scenario)).toEqual([]);
  expect(f.metrics.errors).toBeLessThanOrEqual(base.metrics.errors);
  for (const z of input.zones) {
    expect(rank(f.egress.routes.find((r) => r.zoneId === z.id))).toBeGreaterThanOrEqual(rank(base.egress.routes.find((r) => r.zoneId === z.id)));
    if (z.locked) expect(f.scenario.zones.find((x) => x.id === z.id)).toEqual(z);
  }
  // Same zones, sizes, types; same crew, mission, habitat, exit and trip table.
  expect(f.scenario.zones.map((z) => [z.id, z.type, [z.rect.width, z.rect.length].sort().join()])).toEqual(input.zones.map((z) => [z.id, z.type, [z.rect.width, z.rect.length].sort().join()]));
  expect([f.scenario.crewSize, f.scenario.habitat, f.scenario.exits, f.scenario.dailyTrips]).toEqual([input.crewSize, input.habitat, input.exits, input.dailyTrips]);
}

describe("seeded randomness", () => {
  it("same seed → same sequence; shuffle is a deterministic permutation", () => {
    const a = prng(42), b = prng(42), c = prng(43);
    const xs = Array.from({ length: 5 }, () => a());
    expect(Array.from({ length: 5 }, () => b())).toEqual(xs);
    expect(Array.from({ length: 5 }, () => c())).not.toEqual(xs);
    for (const v of xs) expect(v >= 0 && v < 1).toBe(true);
    const s1 = shuffle([1, 2, 3, 4, 5, 6], prng(7)), s2 = shuffle([1, 2, 3, 4, 5, 6], prng(7));
    expect(s1).toEqual(s2);
    expect([...s1].sort()).toEqual([1, 2, 3, 4, 5, 6]);
  });
});

describe("exploration (seeded variants)", () => {
  const s = demoScenario(T);
  it("same seed → identical alternative; different seeds give genuinely different layouts", () => {
    const one = generateAlternative(s, exploreSpec(1), ALL_MOVES), again = generateAlternative(s, exploreSpec(1), ALL_MOVES);
    expect(again.moves).toEqual(one.moves);
    expect(again.final.scenario).toEqual(one.final.scenario);
    const finals = new Set([1, 2, 3, 4].map((seed) => JSON.stringify(generateAlternative(s, exploreSpec(seed), ALL_MOVES).final.scenario.zones)));
    expect(finals.size).toBeGreaterThan(1);
  });
  it("exploration steps pass the strict safety gate and never add or enlarge an error or warning", () => {
    for (const seed of [1, 2, 3]) {
      const r = optimize(s, { ...ALL_MOVES, preset: "balanced", explore: { seed } });
      const explored = r.steps.filter((x) => x.phase === "explore");
      expect(explored.length).toBeGreaterThan(0);
      for (const x of explored) {
        expect(gate(x.before, x.after, true).ok).toBe(true);
        expect(x.after.metrics.errors).toBeLessThanOrEqual(x.before.metrics.errors);
        expect(x.after.metrics.warnings).toBeLessThanOrEqual(x.before.metrics.warnings);
        expect(x.after.metrics.evacuation.longestM).toBeLessThanOrEqual(x.before.metrics.evacuation.longestM + 0.005);
      }
    }
  });
});

describe("alternatives: invariants and constraints", () => {
  it("every preset and seeded alternative is valid and safe, and the input is never changed", () => {
    const input = deepFreeze(demoScenario(T));
    const before = JSON.stringify(input);
    const cache = new EvaluationCache();
    for (const spec of [...PRESET_SPECS, exploreSpec(1), exploreSpec(2)]) checkAlt(input, generateAlternative(input, spec, ALL_MOVES, { cache }));
    expect(JSON.stringify(input)).toBe(before);
  });
  it("locked zones never appear in an alternative's changes", () => {
    const s = demoScenario(T);
    s.zones = s.zones.map((z) => (z.id === "z-storage" || z.id === "z-sleep" ? { ...z, locked: true } : z));
    for (const spec of [...PRESET_SPECS, exploreSpec(3)]) {
      const alt = generateAlternative(s, spec, ALL_MOVES);
      checkAlt(s, alt);
      expect(diffLayouts(s, alt.final.scenario).map((c) => c.id)).not.toContain("z-storage");
      expect(diffLayouts(s, alt.final.scenario).map((c) => c.id)).not.toContain("z-sleep");
    }
  });
  it("edge cases: empty habitat, everything locked, no allowed changes → no changes, still a valid result", () => {
    const empty = { ...demoScenario(T), zones: [] };
    expect(generateAlternative(empty, PRESET_SPECS[0], ALL_MOVES).moves).toEqual([]);
    const allLocked = { ...demoScenario(T), zones: demoScenario(T).zones.map((z) => ({ ...z, locked: true })) };
    const a = generateAlternative(allLocked, exploreSpec(1), ALL_MOVES);
    expect(diffLayouts(allLocked, a.final.scenario)).toEqual([]);
    const none = generateAlternative(demoScenario(T), PRESET_SPECS[3], { allowMove: false, allowDoor: false, allowRotate: false, allowSwap: false });
    expect(none.moves).toEqual([]);
  });
  it("older layouts without doors still work: alternatives propose doors and stay valid", () => {
    const legacy = demoScenario(T);
    legacy.zones = legacy.zones.map(({ door: _d, ...z }) => z as HabitatZone);
    const alt = generateAlternative(legacy, PRESET_SPECS[3], ALL_MOVES);
    checkAlt(legacy, alt);
    expect(alt.final.scenario.zones.every((z) => z.door)).toBe(true);
  });
});

describe("diff, dedupe, open, compare", () => {
  const s = demoScenario(T);
  const fake = (scenario: HabitatScenario, label = "X", id = label): Alternative => ({ spec: { id, label, preset: "balanced" }, status: "complete", notes: [], evaluations: 0, moves: [], final: evaluateFull(scenario), inputKey: "" });

  it("diffLayouts lists moves (centre shift), 90° rotations and door changes only", () => {
    const changed: HabitatScenario = { ...s, zones: s.zones.map((z) =>
      z.id === "z-food" ? { ...z, rect: { ...z.rect, x: z.rect.x + 1 } }
      : z.id === "z-hygiene" ? { ...z, door: { side: "east", offset: 1 } }
      : z.id === "z-medical" ? { ...z, rect: { ...z.rect, width: z.rect.length, length: z.rect.width } } // 2 × 2: not a rotation
      : z.id === "z-sleep" ? { ...z, rect: { x: 8.5, y: -0.5, width: 3, length: 4 } } // 4 × 3 → 3 × 4 about the same centre
      : z) };
    const d = new Map(diffLayouts(s, changed).map((c) => [c.id, c]));
    expect(d.get("z-food")).toMatchObject({ moved: { dx: 1, dy: 0 }, rotated: false, door: null });
    expect(d.get("z-hygiene")).toMatchObject({ moved: null, door: { from: "south @ 1.25 m", to: "east @ 1 m" } });
    expect(d.get("z-sleep")).toMatchObject({ moved: null, rotated: true });
    expect(d.has("z-medical")).toBe(false);
    expect(diffLayouts(s, s)).toEqual([]);
  });

  it("dedupe marks identical results", () => {
    const list = dedupe([fake(s, "A"), fake(s, "B"), fake({ ...s, crewSize: 5 }, "C")]);
    expect(list.map((x) => x.sameAs)).toEqual([null, "A", null]);
  });

  it("checkAlternative: fresh → ok; stale after a manual edit; refuses a result with more errors", () => {
    const alt = generateAlternative(s, PRESET_SPECS[3], ALL_MOVES);
    expect(checkAlternative(s, alt)).toEqual({ ok: true, reasons: [] });
    const edited = { ...s, zones: s.zones.map((z, i) => (i ? z : { ...z, rect: { ...z.rect, x: z.rect.x + 0.5 } })) };
    expect(checkAlternative(edited, alt).reasons).toEqual(["the layout changed after this alternative was generated"]);
    const bad = { ...alt, final: evaluateFull({ ...s, zones: s.zones.map((z) => (z.id === "z-food" ? { ...z, rect: { ...z.rect, x: 0 } } : z)) }) };
    expect(checkAlternative(s, bad).ok).toBe(false);
  });

  it("asNewLayout: new id, suffixed name within limits, fresh dates; keeps locks, trips, exit; valid", () => {
    const base = { ...s, name: "N".repeat(1995), dailyTrips: [{ a: "sleep" as const, b: "food" as const, perCrewPerDay: 4 }], zones: s.zones.map((z, i) => (i ? z : { ...z, locked: true })) };
    const alt = generateAlternative(base, PRESET_SPECS[3], ALL_MOVES);
    const copy = asNewLayout(alt, "new-id", "2026-02-02T00:00:00.000Z");
    expect(copy.id).toBe("new-id");
    expect(copy.name.length).toBeLessThanOrEqual(2000);
    expect(copy.name.endsWith(" (Balanced alternative)")).toBe(true);
    expect([copy.createdAt, copy.updatedAt]).toEqual(["2026-02-02T00:00:00.000Z", "2026-02-02T00:00:00.000Z"]);
    expect(copy.dailyTrips).toEqual(base.dailyTrips);
    expect(copy.exits).toEqual(base.exits);
    expect(copy.zones[0].locked).toBe(true);
    expect(scenarioProblems(copy)).toEqual([]);
    expect(base.id).not.toBe(copy.id); // the original keeps its id
  });

  it("bestIndex respects direction, ties and neutral rows", () => {
    const e1 = evaluateFull(s), e2 = evaluateFull(generateAlternative(s, PRESET_SPECS[3], ALL_MOVES).final.scenario);
    const row = (label: string) => COMPARE_ROWS.find((r) => r.label === label)!;
    expect(bestIndex(row("Rule errors"), [e1, e2])).toBe(1); // 2 errors vs 0
    expect(bestIndex(row("Layout score"), [e1, e2])).toBe(1); // higher is better
    expect(bestIndex(row("Floor used by routes"), [e1, e2])).toBeNull(); // no direction
    expect(bestIndex(row("Rule errors"), [e1, e1])).toBeNull(); // all equal
  });
});
