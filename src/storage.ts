import type { HabitatScenario } from "./domain/types";
import { scenarioProblems } from "./domain/validate";

export const STORAGE_KEY = "orbital.layouts";
export const SCHEMA_VERSION = 1;
export const BACKUP_KEY = "orbital.layouts.unreadable-backup";
type KV = Pick<Storage, "getItem" | "setItem">;

// A second tab holds its own copy of the library, read when that tab opened. Without this check its next
// save would write that older copy over everything the first tab saved in the meantime, silently and with
// no way back. `seen` is the savedAt stamp this tab last read or wrote; a different stamp in storage means
// another tab wrote in between, so we refuse rather than guess how to merge. Module state is right here:
// a tab has one localStorage, and this file is its only writer.
let seen: string | null = null;
const stampOf = (raw: string | null): string | null => { try { return (raw ? JSON.parse(raw).savedAt : null) ?? null; } catch { return null; } };
export const CONFLICT = "Another tab saved layouts after this tab loaded them. Reload the page before saving, so you do not overwrite them.";

// `kept` holds stored records that fail validation. They are never dropped: saveLayouts writes them
// back unchanged under `unloadable`, so a too-strict rule or a bad edit cannot erase a saved layout.
export function loadLayouts(storage: KV = localStorage): { scenarios: HabitatScenario[]; kept: unknown[]; warning?: string } {
  let raw: string | null;
  try { raw = storage.getItem(STORAGE_KEY); } catch { return { scenarios: [], kept: [], warning: "Browser storage is unavailable; saving is disabled." }; }
  seen = stampOf(raw); // what this tab has seen, readable or not: overwriting unreadable data is intended
  if (!raw) return { scenarios: [], kept: [] };
  let data: any;
  try { data = JSON.parse(raw); } catch { data = undefined; }
  if (data?.schemaVersion !== SCHEMA_VERSION || !Array.isArray(data.scenarios)) {
    // Keep the unreadable record so a later save cannot destroy it.
    try { storage.setItem(BACKUP_KEY, raw); } catch { /* best effort */ }
    return { scenarios: [], kept: [], warning: `Saved layouts could not be read (corrupted or unknown version). A copy was kept under "${BACKUP_KEY}".` };
  }
  const ids = new Set<string>();
  const scenarios: HabitatScenario[] = [];
  const kept: unknown[] = Array.isArray(data.unloadable) ? [...data.unloadable] : [];
  for (const s of data.scenarios) {
    if (scenarioProblems(s).length || ids.has(s.id)) { kept.push(s); continue; }
    ids.add(s.id);
    scenarios.push(s);
  }
  return { scenarios, kept, warning: kept.length ? `${kept.length} saved layout(s) could not be loaded because they fail validation. They are kept unchanged in browser storage and are not deleted by saving.` : undefined };
}

export function saveLayouts(scenarios: HabitatScenario[], storage: KV = localStorage, kept: unknown[] = []): string | undefined {
  let current: string | null = null;
  try { current = storage.getItem(STORAGE_KEY); } catch { /* unreadable: the write below reports the real failure */ }
  if (current !== null && stampOf(current) !== seen) return CONFLICT;
  const savedAt = new Date().toISOString();
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: SCHEMA_VERSION, savedAt, scenarios, ...(kept.length ? { unloadable: kept } : {}) }));
  } catch (e) {
    return `Could not save: ${(e as Error).message}`;
  }
  seen = savedAt;
}
