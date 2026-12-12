import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import { scenarioProblems } from "../domain/validate";
import { gate } from "./constraints";
import { ALL_MOVES, applyMove } from "./moves";
import { optimize, type SearchOptions } from "./search";
import { benchDescribe } from "../testing/bench";

const T = "2026-01-01T00:00:00.000Z";
const deepFreeze = <V,>(o: V): V => { Object.values(o as object).forEach((v) => v && typeof v === "object" && deepFreeze(v)); return Object.freeze(o); };
const opts: SearchOptions = { ...ALL_MOVES, preset: "balanced" };
const rank = (r: { status: string } | undefined) => (!r ? 0 : r.status === "restricted" ? 1 : 2);

// Invariants every search result must satisfy (§7).
function checkInvariants(input: HabitatScenario, o: SearchOptions = opts) {
  const r = optimize(deepFreeze(structuredClone(input)), o);
  let s = input;
  for (const st of r.steps) {
    expect(gate(st.before, st.after, false).ok).toBe(true); // every step passes the hard gate
    expect(st.after.metrics.errors).toBeLessThanOrEqual(st.before.metrics.errors); // never more errors
    if (st.phase === "improve") expect(st.after.metrics.warnings).toBeLessThanOrEqual(st.before.metrics.warnings);
    s = applyMove(s, st.move);
    expect(s).toEqual(st.after.scenario); // replaying the moves reproduces each step
  }
  expect(r.final.scenario).toEqual(s);
  expect(scenarioProblems(r.final.scenario)).toEqual([]);
  for (const z of input.zones) {
    const before = r.baseline.egress.routes.find((x) => x.zoneId === z.id), after = r.final.egress.routes.find((x) => x.zoneId === z.id);
    expect(rank(after)).toBeGreaterThanOrEqual(rank(before)); // no route worse than at the start
    if (z.locked) expect(r.final.scenario.zones.find((x) => x.id === z.id)).toEqual(z);
  }
  return r;
}

describe("search on the demo layout", () => {
  const r = checkInvariants(demoScenario(T));
  it("repairs both errors (overlap via a make-room step, exit obstruction) and the noise warning", () => {
    expect(r.baseline.metrics.errors).toBe(2);
    expect(r.final.metrics.errors).toBe(0);
    expect(r.final.metrics.warnings).toBe(0);
    expect(r.steps.some((s) => s.makesRoomFor)).toBe(true);
    const lastRepair = r.steps.map((s) => s.phase).lastIndexOf("repair");
    expect(r.steps.findIndex((s) => s.phase === "improve")).toBeGreaterThan(lastRepair);
    expect(r.status).toBe("complete");
  });
  it("REGRESSION: repair order — full repairs and make-room pairs before any partial repair or improvement", () => {
    const repairs = r.steps.filter((s) => s.phase === "repair");
    // No partial repair (same error count) unless it is a make-room step: the corridor detour must not come back.
    expect(repairs.filter((s) => !s.makesRoomFor && s.after.metrics.errors === s.before.metrics.errors)).toEqual([]);
    // Every repair step happens before every improvement step.
    const firstImprove = r.steps.findIndex((s) => s.phase === "improve");
    const lastRepair = r.steps.map((s) => s.phase).lastIndexOf("repair");
    expect(firstImprove === -1 || firstImprove > lastRepair).toBe(true);
  });

  it("REGRESSION: no step ever reintroduces an error (no new error id, count never rises)", () => {
    for (const s of r.steps) {
      const before = new Set(s.before.audit.findings.filter((f) => f.severity === "error").map((f) => f.id));
      for (const f of s.after.audit.findings.filter((x) => x.severity === "error")) expect(before.has(f.id)).toBe(true);
      expect(s.after.metrics.errors).toBeLessThanOrEqual(s.before.metrics.errors);
    }
  });

  it("REGRESSION: partial repair is used only when nothing better exists, and it shrinks the error every time", () => {
    // 5 × 3 habitat, two 3 × 3 zones overlapping by 2 m: the overlap can only shrink to 1 m, never vanish.
    const s: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 5, length: 3, clearHeight: 2.5 }, exits: [{ id: "e", position: { x: 2.5, y: 0 }, width: 1 }],
      zones: [{ id: "a", type: "storage", name: "A", rect: { x: 0, y: 0, width: 3, length: 3 }, door: { side: "north", offset: 1 } }, { id: "b", type: "work", name: "B", rect: { x: 1, y: 0, width: 3, length: 3 }, door: { side: "north", offset: 2 } }] };
    const p = optimize(s, opts);
    const partial = p.steps.filter((x) => x.phase === "repair" && x.after.metrics.errors === x.before.metrics.errors);
    expect(partial.length).toBeGreaterThan(0);
    for (const x of partial) expect(x.after.metrics.errorSize).toBeLessThan(x.before.metrics.errorSize);
  });

  it("efficiency steps never lengthen the longest evacuation route", () => {
    for (const s of r.steps.filter((x) => x.phase === "improve" && x.after.metrics.warnings === x.before.metrics.warnings))
      expect(s.after.metrics.evacuation.longestM).toBeLessThanOrEqual(s.before.metrics.evacuation.longestM + 0.005);
  });
  it("is deterministic", () => {
    const again = optimize(demoScenario(T), opts);
    expect(again.steps.map((s) => s.move)).toEqual(r.steps.map((s) => s.move));
    expect(again.final.scenario).toEqual(r.final.scenario);
  });
  it("does not churn: optimizing its own result suggests nothing", () => {
    const again = optimize(r.final.scenario, opts);
    expect(again.steps).toEqual([]);
    expect(again.status).toBe("complete");
  });
  it("every preset satisfies the invariants", () => {
    for (const preset of ["safety", "circulation", "compact"] as const) checkInvariants(demoScenario(T), { ...opts, preset });
  });
});

describe("locks, doors and switches", () => {
  it("never moves locked zones; all locked → no suggestions", () => {
    const s = demoScenario(T);
    s.zones = s.zones.map((z) => (z.id === "z-storage" || z.id === "z-work" ? { ...z, locked: true } : z));
    checkInvariants(s);
    const all = { ...s, zones: s.zones.map((z) => ({ ...z, locked: true })) };
    expect(optimize(all, opts).steps).toEqual([]);
  });
  it("suggests doors for doorless zones (door phase), but never for locked ones", () => {
    const s = demoScenario(T);
    s.zones = s.zones.map(({ door: _d, ...z }) => (z.id === "z-hygiene" ? { ...z, locked: true } : z));
    const r = checkInvariants(s);
    const doorSteps = r.steps.filter((x) => x.phase === "door");
    expect(doorSteps.length).toBe(6);
    expect(doorSteps.map((x) => (x.move as { zoneId: string }).zoneId)).not.toContain("z-hygiene");
    expect(r.final.scenario.zones.filter((z) => !z.door).map((z) => z.id)).toEqual(["z-hygiene"]);
  });
  it("only uses allowed move kinds", () => {
    const r = checkInvariants(demoScenario(T), { ...opts, allowMove: false, allowRotate: false, allowSwap: false });
    expect(new Set(r.steps.map((x) => x.move.kind))).toEqual(new Set(["door"]));
  });
  it("reports an error it cannot fix instead of hiding it", () => {
    // Two 3 × 3 zones in a 4 × 3 habitat must overlap; no single or two-step move can fix it.
    const s: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 4, length: 3, clearHeight: 2.5 }, exits: [{ id: "e", position: { x: 0, y: 1.5 }, width: 1 }],
      zones: [{ id: "a", type: "storage", name: "A", rect: { x: 0, y: 0, width: 3, length: 3 }, door: { side: "east", offset: 1.5 } }, { id: "b", type: "work", name: "B", rect: { x: 1, y: 0, width: 3, length: 3 }, door: { side: "west", offset: 1.5 } }] };
    const r = checkInvariants(s);
    expect(r.final.metrics.errors).toBeGreaterThan(0);
    expect(r.notes.join()).toMatch(/could not be fixed/);
  });
});

describe("budgets, time limit and cancellation", () => {
  it("a tiny work budget gives a valid partial result", () => {
    const r = optimize(demoScenario(T), { ...opts, workBudget: 384 * 10 });
    expect(r.status).toBe("partial-budget");
    expect(r.evaluations).toBeLessThanOrEqual(10);
    expect(scenarioProblems(r.final.scenario)).toEqual([]);
  });
  it("the wall-clock cutoff gives a partial-time result (fake clock)", () => {
    let t = 0;
    const r = optimize(demoScenario(T), { ...opts, now: () => (t += 100), deadlineMs: 1000 });
    expect(r.status).toBe("partial-time");
  });
  it("cancel stops the search", () => {
    let n = 0;
    const r = optimize(demoScenario(T), { ...opts, shouldCancel: () => ++n > 50 });
    expect(r.status).toBe("cancelled");
    expect(r.evaluations).toBeLessThanOrEqual(50);
  });
});

describe("random layouts (property test)", () => {
  // Small deterministic generator so the test itself is repeatable.
  let seed = 12345;
  const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const types: ZoneType[] = ["sleep", "exercise", "hygiene", "food", "work", "medical", "storage"];
  it("all invariants hold on 12 random layouts", () => {
    for (let n = 0; n < 12; n++) {
      const zones: HabitatZone[] = types.map((type, i) => {
        const w = 1.5 + Math.floor(rnd() * 4) * 0.5, l = 1.5 + Math.floor(rnd() * 4) * 0.5;
        const sides = ["north", "south", "east", "west"] as const;
        return { id: `z${i}`, type, name: type, rect: { x: Math.floor(rnd() * ((12 - w) / 0.5)) * 0.5, y: Math.floor(rnd() * ((8 - l) / 0.5)) * 0.5, width: w, length: l }, ...(rnd() < 0.7 ? { door: { side: sides[Math.floor(rnd() * 4)], offset: 0.5 } } : {}), ...(rnd() < 0.15 ? { locked: true } : {}) };
      });
      checkInvariants({ ...demoScenario(T), zones }, { ...opts, workBudget: 384 * 400 });
    }
  }, 30000);
});

benchDescribe("performance at the limits", () => {
  it("60 m × 60 m with 200 zones finishes within the budget and the 5 s cutoff", () => {
    const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
    const zones: HabitatZone[] = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
    const s: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones };
    const t = performance.now();
    const r = optimize(s, opts);
    const ms = performance.now() - t;
    expect(["complete", "partial-budget", "partial-time"]).toContain(r.status);
    expect(ms).toBeLessThan(6500);
    expect(scenarioProblems(r.final.scenario)).toEqual([]);
    console.log(`60 m / 200 zones: ${r.status}, ${r.evaluations} evaluations, ${r.steps.length} suggestions, ${Math.round(ms)} ms`);
  }, 20000);
});
