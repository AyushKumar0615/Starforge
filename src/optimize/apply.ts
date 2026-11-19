import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import type { HabitatScenario } from "../domain/types";
import { evaluationKey } from "./cache";
import { evaluateFull, gate, type Evaluation } from "./constraints";
import { compare, type Delta, type Recommendation } from "./explain";
import { applyMove } from "./moves";

// APPLYING RECOMMENDATIONS (ORBITAL 2.1, M6). Pure helpers used by the Optimize panel.

export type Check = { ok: boolean; reasons: string[]; next: HabitatScenario | null; before: Evaluation; after: Evaluation | null; improves: Delta[]; worsens: Delta[] };

// Re-applies a recommendation's move to the CURRENT layout and validates it from scratch with the same
// hard safety gate as the search. Used for every preview and every apply, so a suggestion computed for
// an earlier state can never be applied unchecked.
export function checkRecommendation(current: HabitatScenario, rec: Recommendation, a: Assumptions = ASSUMPTIONS): Check {
  const before = evaluateFull(current, a);
  const missing = rec.zoneIds.filter((id) => !current.zones.some((z) => z.id === id));
  if (missing.length) return { ok: false, reasons: ["a zone in this suggestion no longer exists"], next: null, before, after: null, improves: [], worsens: [] };
  const next = applyMove(current, rec.move, a);
  if (evaluationKey(next, a) === evaluationKey(current, a)) return { ok: false, reasons: ["already applied"], next: null, before, after: null, improves: [], worsens: [] };
  const after = evaluateFull(next, a);
  const mb = before.metrics, ma = after.metrics;
  const pureEfficiency = rec.phase === "improve" && ma.errors >= mb.errors && ma.warnings >= mb.warnings;
  const reasons = [...gate(before, after, pureEfficiency).reasons];
  if (rec.phase !== "repair" && ma.warnings > mb.warnings) reasons.push("adds a warning on the current layout");
  const { improves, worsens } = compare(before, after);
  if (!improves.length && rec.phase !== "door") reasons.push("no longer improves anything on the current layout");
  return { ok: reasons.length === 0, reasons, next, before, after, improves, worsens };
}

// History of layouts produced by applying suggestions: entry 0 is the layout the search started from.
// The panel is "stale" when the current layout is not one of these (the user changed something by hand).
// Undoing an applied suggestion returns to an earlier entry, which makes that suggestion pending again.
export type ApplyHistory = { key: string; recId: string | null }[];
export const startHistory = (inputKey: string): ApplyHistory => [{ key: inputKey, recId: null }];

export function historyView(h: ApplyHistory, currentKey: string): { stale: boolean; applied: Set<string> } {
  let idx = -1;
  for (let i = h.length - 1; i >= 0; i--) if (h[i].key === currentKey) { idx = i; break; }
  if (idx === -1) return { stale: true, applied: new Set() };
  return { stale: false, applied: new Set(h.slice(1, idx + 1).map((e) => e.recId!).filter(Boolean)) };
}

// Record an applied suggestion: anything after the current position (undone applies) is dropped.
export function pushApplied(h: ApplyHistory, currentKey: string, recId: string, newKey: string): ApplyHistory {
  let idx = -1;
  for (let i = h.length - 1; i >= 0; i--) if (h[i].key === currentKey) { idx = i; break; }
  return [...h.slice(0, idx + 1), { key: newKey, recId }];
}
