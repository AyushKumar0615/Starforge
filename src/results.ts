import type { StressResult } from "./mission/stressTest";

// SAVED STRESS-TEST RESULTS (M23). Stored beside the layouts under their own key and schema, never inside
// a layout: the layout format, the JSON export and layout comparison are unchanged, and old data loads as
// before. `key` is the stressKey the result was computed for, so a restored result that no longer matches
// the layout and options is shown as stale instead of being trusted.
// Optimizer runs are NOT stored here: see docs/M23_INTEGRATION.md.

export const RESULTS_KEY = "orbital.results";
export const RESULTS_SCHEMA = 1;
export const RESULTS_BACKUP_KEY = "orbital.results.unreadable-backup";
type KV = Pick<Storage, "getItem" | "setItem">;

export type SavedStress = { key: string; result: StressResult };
export type SavedResults = Record<string, SavedStress>; // by layout id

// Stored data is untrusted: a record that is not a result this app can render is dropped, not rendered.
const usable = (v: any): v is SavedStress =>
  typeof v?.key === "string" && v.result && (v.result.ok === false
    ? typeof v.result.reason === "string"
    : v.result.ok === true && Array.isArray(v.result.scenarios) && Array.isArray(v.result.rooms) && typeof v.result.score === "number");

export function loadResults(storage: KV = localStorage): { results: SavedResults; warning?: string } {
  let raw: string | null;
  try { raw = storage.getItem(RESULTS_KEY); } catch { return { results: {} }; } // storage unavailable: loadLayouts already warns
  if (!raw) return { results: {} };
  let data: any;
  try { data = JSON.parse(raw); } catch { data = undefined; }
  if (data?.schemaVersion !== RESULTS_SCHEMA || typeof data.stress !== "object" || data.stress === null) {
    // Keep the unreadable record, as the layout store does, so a later save cannot destroy it.
    try { storage.setItem(RESULTS_BACKUP_KEY, raw); } catch { /* best effort */ }
    return { results: {}, warning: `Saved stress-test results could not be read (corrupted or unknown version). A copy was kept under "${RESULTS_BACKUP_KEY}".` };
  }
  const results: SavedResults = {};
  for (const [id, v] of Object.entries(data.stress)) if (usable(v)) results[id] = { key: v.key, result: v.result };
  return { results };
}

// `keepIds` are the layouts that still exist: results for deleted layouts are dropped, so this key cannot
// grow without limit (a result is roughly 15 kB on the demo layout and grows with the number of rooms).
// Failure is reported, never thrown: saving a layout must succeed even when its result does not fit.
export function saveResults(results: SavedResults, keepIds: string[], storage: KV = localStorage): string | undefined {
  const keep = new Set(keepIds);
  const stress: SavedResults = {};
  for (const [id, v] of Object.entries(results)) if (keep.has(id)) stress[id] = v;
  try { storage.setItem(RESULTS_KEY, JSON.stringify({ schemaVersion: RESULTS_SCHEMA, savedAt: new Date().toISOString(), stress })); }
  catch (e) { return `The layout was saved, but its stress-test result was not: ${(e as Error).message}`; }
}
