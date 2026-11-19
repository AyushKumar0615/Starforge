import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "../domain/assumptions";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario } from "../domain/types";
import { EvaluationCache, evaluationKey } from "./cache";
import { evaluateFull } from "./constraints";
import { explain } from "./explain";
import { ALL_MOVES } from "./moves";
import { optimize } from "./search";

const T = "2026-01-01T00:00:00.000Z";
const base = () => demoScenario(T);
const zoneEdit = (s: HabitatScenario, f: (z: HabitatScenario["zones"][number]) => HabitatScenario["zones"][number]): HabitatScenario => ({ ...s, zones: s.zones.map((z, i) => (i === 0 ? f(z) : z)) });

describe("evaluation cache: safe invalidation", () => {
  it("hits only for identical inputs; every input that affects results changes the key", () => {
    const s = base();
    const k = evaluationKey(s);
    expect(evaluationKey(structuredClone(s))).toBe(k);
    const variants: HabitatScenario[] = [
      zoneEdit(s, (z) => ({ ...z, rect: { ...z.rect, x: z.rect.x + 0.5 } })),
      zoneEdit(s, (z) => ({ ...z, door: { side: "east", offset: 1 } })),
      zoneEdit(s, (z) => ({ ...z, name: "Renamed" })), // names appear in finding titles
      zoneEdit(s, (z) => ({ ...z, type: "work" })),
      zoneEdit(s, (z) => ({ ...z, locked: true })),
      { ...s, crewSize: 5 },
      { ...s, missionDurationDays: 181 },
      { ...s, habitat: { ...s.habitat, clearHeight: 2.5 } },
      { ...s, exits: [{ ...s.exits[0], width: 1.5 }] },
      { ...s, dailyTrips: [{ a: "sleep", b: "food", perCrewPerDay: 1 }] },
    ];
    for (const v of variants) expect(evaluationKey(v)).not.toBe(k);
    expect(evaluationKey(s, { ...ASSUMPTIONS, walkingSpeed: 1.2 })).not.toBe(k); // assumptions are part of the key
  });

  it("ignores id, name and dates of the layout, but returns the caller's own scenario object", () => {
    const c = new EvaluationCache();
    const a = base(), b = { ...base(), id: "other", name: "Other name", updatedAt: "2026-02-02T00:00:00.000Z" };
    c.evaluate(a);
    const e = c.evaluate(b);
    expect(c.hits).toBe(1);
    expect(e.scenario).toBe(b);
    expect(e.metrics).toEqual(evaluateFull(b).metrics);
  });

  it("fills up to its cell limit and then stops adding; a new starting layout clears it", () => {
    const cells = evaluateFull(base()).egress.grid.N; // 384 on the 12 × 8 m demo
    const c = new EvaluationCache(cells * 2);
    const s1 = base(), s2 = zoneEdit(base(), (z) => ({ ...z, rect: { ...z.rect, x: 0.5 } })), s3 = zoneEdit(base(), (z) => ({ ...z, rect: { ...z.rect, x: 1 } }));
    c.beginRun(evaluationKey(s1));
    c.evaluate(s1); c.evaluate(s2); c.evaluate(s3); // s3 does not fit: not stored
    expect(c.size).toBe(2);
    c.evaluate(s1); c.evaluate(s2); expect(c.hits).toBe(2); // early entries kept (no thrashing)
    c.evaluate(s3); expect(c.misses).toBe(4);
    c.beginRun(evaluationKey(s1)); expect(c.size).toBe(2); // same starting layout: kept
    c.beginRun(evaluationKey(s3)); expect(c.size).toBe(0); // different starting layout: cleared
  });
});

describe("cache never changes search results", () => {
  it("cold cache, warm cache and no cache give identical suggestions", () => {
    const opts = { ...ALL_MOVES, preset: "balanced" as const };
    const none = optimize(base(), opts);
    const cache = new EvaluationCache();
    const cold = optimize(base(), { ...opts, cache });
    const warm = optimize(base(), { ...opts, cache });
    expect(warm.evaluations).toBe(none.evaluations);
    for (const r of [cold, warm]) {
      expect(r.steps.map((s) => s.move)).toEqual(none.steps.map((s) => s.move));
      expect(r.final.scenario).toEqual(none.final.scenario);
      expect(r.status).toBe(none.status);
    }
    expect(cache.hits).toBeGreaterThan(0);
  });

  it("results and recommendations are plain data that can cross a worker boundary", () => {
    const r = optimize(base(), { ...ALL_MOVES, preset: "balanced" });
    const copy = structuredClone({ r, recs: explain(r) });
    expect(copy.r.final.scenario).toEqual(r.final.scenario);
    expect(copy.r.final.egress.reachable).toEqual(r.final.egress.reachable);
    expect(copy.recs.map((x) => x.why)).toEqual(explain(r).map((x) => x.why));
  });
});
