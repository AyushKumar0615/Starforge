import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import { applyUndo, snapshot } from "../undo";
import { checkRecommendation, historyView, pushApplied, startHistory } from "./apply";
import { evaluationKey } from "./cache";
import { explain } from "./explain";
import { ALL_MOVES } from "./moves";
import { optimize } from "./search";
import { perfIt } from "../testing/perf";

const T = "2026-01-01T00:00:00.000Z";
const result = optimize(demoScenario(T), { ...ALL_MOVES, preset: "balanced" });
const recs = explain(result);
const key = (s: HabitatScenario) => evaluationKey(s);

describe("fresh validation before preview/apply", () => {
  it("applying every suggestion in order: each re-check passes and matches the search's numbers; ends at the optimized layout", () => {
    let s = demoScenario(T);
    for (const r of recs) {
      const c = checkRecommendation(s, r);
      expect(c.reasons).toEqual([]);
      expect(c.after!.metrics).toEqual(r.after.metrics); // same layout → same measurement
      s = c.next!;
    }
    expect(key(s)).toBe(key(result.final.scenario));
  });

  it("rejects a suggestion applied out of order when it is no longer safe (with the reason)", () => {
    // Suggestion "Move Storage 0.5 m west" depends on the earlier make-room step (Medical bay 1 m west).
    const fix = recs.find((r) => r.what.startsWith("Move Storage"))!;
    const c = checkRecommendation(demoScenario(T), fix);
    expect(c.ok).toBe(false);
    expect(c.reasons.join()).toMatch(/new error GEO-02/);
  });

  it("rejects a suggestion that touches a zone the user locked after the run", () => {
    const s = demoScenario(T);
    const locked = { ...s, zones: s.zones.map((z) => (z.id === "z-medical" ? { ...z, locked: true } : z)) };
    expect(checkRecommendation(locked, recs[0]).reasons.join()).toMatch(/touches locked zone Medical bay/);
  });

  it("rejects suggestions that are already applied, or whose zone was deleted", () => {
    const after0 = checkRecommendation(demoScenario(T), recs[0]).next!;
    expect(checkRecommendation(after0, recs[0]).reasons).toEqual(["already applied"]);
    const s = demoScenario(T);
    expect(checkRecommendation({ ...s, zones: s.zones.filter((z) => z.id !== "z-medical") }, recs[0]).reasons).toEqual(["a zone in this suggestion no longer exists"]);
  });

  it("never changes the layout it is given", () => {
    const s = Object.freeze(demoScenario(T));
    const before = JSON.stringify(s);
    for (const r of recs) checkRecommendation(s, r);
    expect(JSON.stringify(s)).toBe(before);
  });
});

describe("apply history: stale detection with undo/redo", () => {
  it("tracks applied suggestions, treats undo as 'pending again', and a manual edit as stale", () => {
    const s0 = demoScenario(T);
    let h = startHistory(key(s0));
    expect(historyView(h, key(s0))).toEqual({ stale: false, applied: new Set() });

    // Apply suggestions 1 and 2 (each one undo step).
    const c1 = checkRecommendation(s0, recs[0]); const s1 = c1.next!;
    const u1 = snapshot(s0, recs[0].zoneIds, "apply 1");
    h = pushApplied(h, key(s0), recs[0].id, key(s1));
    const c2 = checkRecommendation(s1, recs[1]); const s2 = c2.next!;
    const u2 = snapshot(s1, recs[1].zoneIds, "apply 2");
    h = pushApplied(h, key(s1), recs[1].id, key(s2));
    expect(historyView(h, key(s2)).applied).toEqual(new Set([recs[0].id, recs[1].id]));

    // Undo the second apply: it becomes pending again, not stale.
    const back = applyUndo(s2, u2).scenario;
    expect(key(back)).toBe(key(s1));
    expect(historyView(h, key(back))).toEqual({ stale: false, applied: new Set([recs[0].id]) });
    // Undo both: back to the original.
    expect(historyView(h, key(applyUndo(back, u1).scenario)).applied.size).toBe(0);

    // A manual edit the panel did not make → stale; applies are blocked by the UI.
    const manual: HabitatScenario = { ...s1, zones: s1.zones.map((z) => (z.id === "z-food" ? { ...z, rect: { ...z.rect, x: 4.5 } } : z)) };
    expect(historyView(h, key(manual)).stale).toBe(true);
    // Renaming the layout is not a change that affects results.
    expect(historyView(h, key({ ...s2, name: "Renamed" })).stale).toBe(false);
  });

  it("applying after an undo drops the undone branch", () => {
    const s0 = demoScenario(T);
    const s1 = checkRecommendation(s0, recs[0]).next!;
    let h = pushApplied(startHistory(key(s0)), key(s0), recs[0].id, key(s1));
    // User undid back to s0 and applies a different suggestion there.
    const alt = recs.find((r) => r.what.startsWith("Crew quarters: door"))!;
    const c = checkRecommendation(s0, alt);
    h = pushApplied(h, key(s0), alt.id, key(c.next!));
    expect(h.map((e) => e.recId)).toEqual([null, alt.id]);
  });
});

describe("200-zone layout: sequential apply with fresh validation", () => {
  perfIt("applies all suggestions in order, each re-validated, within a reasonable time per check", () => {
    const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
    const zones: HabitatZone[] = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
    const big: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones };
    const r = optimize(big, { ...ALL_MOVES, preset: "balanced" });
    const bigRecs = explain(r);
    expect(bigRecs.length).toBeGreaterThan(3);
    let s = big;
    const times: number[] = [];
    for (const rec of bigRecs) {
      const t = performance.now();
      const c = checkRecommendation(s, rec);
      times.push(performance.now() - t);
      expect(c.reasons).toEqual([]);
      s = c.next!;
    }
    expect(key(s)).toBe(key(r.final.scenario));
    const worst = Math.max(...times);
    expect(worst).toBeLessThan(500);
    console.log(`200 zones: ${bigRecs.length} suggestions applied in order; re-check ${Math.round(times.reduce((a, b) => a + b) / times.length)} ms average, ${Math.round(worst)} ms worst`);
  }, 30000);
});

describe("integration: the panel's full flow (search → re-check → apply as undo steps → undo all → redo all)", () => {
  it("reaches the optimized layout, undoes back to the exact original, and redoes forward again", async () => {
    const { redoFor } = await import("../undo");
    const original = demoScenario(T);
    const undoStack: ReturnType<typeof snapshot>[] = [];
    let s = original;
    let h = startHistory(key(s));
    for (const r of recs) {
      const c = checkRecommendation(s, r);
      expect(c.ok).toBe(true);
      undoStack.push(snapshot(s, r.zoneIds, `apply: ${r.what}`)); // what App.applyRecommendation records
      h = pushApplied(h, key(s), r.id, key(c.next!));
      s = c.next!;
      expect(historyView(h, key(s)).applied.has(r.id)).toBe(true);
    }
    const optimized = s;
    expect(key(optimized)).toBe(key(result.final.scenario));
    // Undo everything (what App.undo does), collecting redo steps.
    const redoStack: ReturnType<typeof snapshot>[] = [];
    while (undoStack.length) { const e = undoStack.pop()!; redoStack.push(redoFor(s, e)); s = applyUndo(s, e).scenario; }
    expect(s).toEqual(original);
    expect(historyView(h, key(s))).toEqual({ stale: false, applied: new Set() });
    // Redo everything.
    while (redoStack.length) s = applyUndo(s, redoStack.pop()!).scenario;
    expect(key(s)).toBe(key(optimized));
    expect(historyView(h, key(s)).applied.size).toBe(recs.length);
  });
});
