import type { HabitatScenario } from "./domain/types";
import { scenarioProblems } from "./domain/validate";

export const STORAGE_KEY = "orbital.layouts";
export const SCHEMA_VERSION = 1;
export const BACKUP_KEY = "orbital.layouts.unreadable-backup";
type KV = Pick<Storage, "getItem" | "setItem">;

export function loadLayouts(storage: KV = localStorage): { scenarios: HabitatScenario[]; warning?: string } {
  let raw: string | null;
  try { raw = storage.getItem(STORAGE_KEY); } catch { return { scenarios: [], warning: "Browser storage is unavailable; saving is disabled." }; }
  if (!raw) return { scenarios: [] };
  let data: any;
  try { data = JSON.parse(raw); } catch { data = undefined; }
  if (data?.schemaVersion !== SCHEMA_VERSION || !Array.isArray(data.scenarios)) {
    // Keep the unreadable record so a later save cannot destroy it.
    try { storage.setItem(BACKUP_KEY, raw); } catch { /* best effort */ }
    return { scenarios: [], warning: `Saved layouts could not be read (corrupted or unknown version). A copy was kept under "${BACKUP_KEY}".` };
  }
  const ids = new Set<string>();
  const scenarios: HabitatScenario[] = [];
  let dropped = 0;
  for (const s of data.scenarios) {
    if (scenarioProblems(s).length || ids.has(s.id)) { dropped++; continue; }
    ids.add(s.id);
    scenarios.push(s);
  }
  return { scenarios, warning: dropped ? `${dropped} saved layout(s) were invalid and skipped.` : undefined };
}

export function saveLayouts(scenarios: HabitatScenario[], storage: KV = localStorage): string | undefined {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: SCHEMA_VERSION, savedAt: new Date().toISOString(), scenarios }));
  } catch (e) {
    return `Could not save: ${(e as Error).message}`;
  }
}
