import { describe, expect, it } from "vitest";
import { demoScenario } from "./domain/sample";
import { runStressTest, stressKey } from "./mission/stressTest";
import { loadResults, RESULTS_BACKUP_KEY, RESULTS_KEY, saveResults, type SavedStress } from "./results";

const mem = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const T = "2026-01-01T00:00:00.000Z";
const layout = demoScenario(T);
const opts = { destination: "orbit" as const };
// One real run for the whole file (as the optimizer tests do): the store is indifferent to its contents,
// and running it per test made these tests slow enough to time out on a loaded machine.
const result = runStressTest(layout, opts);
const entry = (): SavedStress => ({ key: stressKey(layout, opts), result });

describe("stress-test results saved with layouts (M23)", () => {
  it("round-trips a result and its key", () => {
    const s = mem(), e = entry();
    expect(saveResults({ [layout.id]: e }, [layout.id], s)).toBeUndefined();
    expect(loadResults(s)).toEqual({ results: { [layout.id]: e }, warning: undefined });
  });

  it("a restored result is stale when the layout or the options changed", () => {
    const e = entry();
    expect(e.key).toBe(stressKey(layout, opts)); // same layout, same options: current
    const moved = { ...layout, zones: layout.zones.map((z, i) => (i ? z : { ...z, rect: { ...z.rect, x: z.rect.x + 0.5 } })) };
    expect(stressKey(moved, opts)).not.toBe(e.key);
    expect(stressKey(layout, { ...opts, destination: "mars" })).not.toBe(e.key);
  });

  it("no stored results, and layouts saved before this version, load as empty without a warning", () => {
    expect(loadResults(mem())).toEqual({ results: {} });
    const s = mem();
    s.setItem("orbital.layouts", JSON.stringify({ schemaVersion: 1, scenarios: [layout] }));
    expect(loadResults(s)).toEqual({ results: {} });
  });

  it("corrupt or unknown data is backed up, not read, and never throws", () => {
    const s = mem();
    s.setItem(RESULTS_KEY, "{nope");
    expect(loadResults(s).results).toEqual({});
    expect(loadResults(s).warning).toMatch(/could not be read/);
    expect(s.m.get(RESULTS_BACKUP_KEY)).toBe("{nope");
    const v2 = mem();
    v2.setItem(RESULTS_KEY, JSON.stringify({ schemaVersion: 99, stress: {} }));
    expect(loadResults(v2).results).toEqual({});
  });

  it("records that are not a usable result are dropped, the rest are kept", () => {
    const s = mem(), e = entry();
    s.setItem(RESULTS_KEY, JSON.stringify({ schemaVersion: 1, stress: { good: e, noKey: { result: e.result }, noResult: { key: "k" }, half: { key: "k", result: { ok: true, score: 1 } } } }));
    expect(Object.keys(loadResults(s).results)).toEqual(["good"]);
  });

  it("results for layouts that no longer exist are dropped on the next save", () => {
    const s = mem(), e = entry();
    saveResults({ a: e, b: e }, ["a", "b"], s);
    saveResults(loadResults(s).results, ["a"], s);
    expect(Object.keys(loadResults(s).results)).toEqual(["a"]);
  });

  it("a storage failure is reported, not thrown, so saving the layout still succeeds", () => {
    const s = { getItem: () => null, setItem: () => { throw new Error("quota exceeded"); } };
    expect(saveResults({ a: entry() }, ["a"], s)).toMatch(/quota exceeded/);
  });
});
