import type { HabitatScenario } from "./domain/types";
import { scenarioProblems, withSuffix } from "./domain/validate";
import { newId as makeId } from "./scenarioOps";
import { describeMergeNotes, mergeById, type MergeNote } from "./persist/merge";
import { LATEST_VERSION, migrateScenarios, normalizeZoneText, OLDEST_VERSION } from "./persist/migrations";

// Storage keys keep the original ORBITAL names so layouts saved before the HABITERRA rebrand still load. Do not rename.
export const STORAGE_KEY = "orbital.layouts";
// Format history (each step lives in persist/migrations.ts and runs on read, for stored data and imported files):
//   1 → 2 (M23): multi-module fields (modules, moduleConnections, coreIsolated, supports, exit hatches/state/kind,
//          door state, equipmentKg). Builds that read only version 1 refuse version 2 instead of loading the core
//          module and writing it back without its modules. No field changes.
//   2 → 3: zone ids and names are trimmed and never blank; createdAt/updatedAt are strict ISO 8601.
// A later format change adds one step to MIGRATIONS; SCHEMA_VERSION follows it automatically.
export const SCHEMA_VERSION = LATEST_VERSION;
export const OLDEST_SCHEMA = OLDEST_VERSION;
export const BACKUP_KEY = "orbital.layouts.unreadable-backup";
// Before older data is first rewritten in the current version, an untouched copy is kept under this key.
export const backupKeyFor = (version: number) => `orbital.layouts.v${version}-backup`;
export const V1_BACKUP_KEY = backupKeyFor(1);
type KV = Pick<Storage, "getItem" | "setItem">;

// A second tab holds its own copy of the library, read when that tab opened. Without this check its next
// save would write that older copy over everything the first tab saved in the meantime, silently and with
// no way back. `seen` is the savedAt stamp this tab last read or wrote; a different stamp in storage means
// another tab wrote in between, so a plain saveLayouts refuses; commitLayouts re-reads (updating `seen`) and merges first. Module state is right here:
// a tab has one localStorage, and this file is its only writer.
let seen: string | null = null;
const stampOf = (raw: string | null): string | null => { try { return (raw ? JSON.parse(raw).savedAt : null) ?? null; } catch { return null; } };
export const CONFLICT = "Another tab saved layouts after this tab loaded them. Reload the page before saving, so you do not overwrite them.";


// Upgrades the scenarios of a version `from` record or file to the current version, step by step.
// Returns null for a version this build does not know.
export function upgradeScenarios(from: unknown, scenarios: unknown[], newId: () => string = makeId): unknown[] | null {
  return migrateScenarios(from, scenarios, { newId });
}
export const isNewerSchema = (v: unknown) => typeof v === "number" && Number.isInteger(v) && v > SCHEMA_VERSION;

type Stored =
  | { kind: "empty" }
  | { kind: "ok"; version: number; scenarios: HabitatScenario[]; kept: unknown[] }
  | { kind: "newer"; version: number }
  | { kind: "unreadable"; raw: string }
  | { kind: "unavailable" };

function readStored(storage: KV): Stored {
  let raw: string | null;
  try { raw = storage.getItem(STORAGE_KEY); } catch { return { kind: "unavailable" }; }
  seen = stampOf(raw); // what this tab has now read (commitLayouts merges with exactly this before writing)
  if (!raw) return { kind: "empty" };
  let data: any;
  try { data = JSON.parse(raw); } catch { data = undefined; }
  if (isNewerSchema(data?.schemaVersion)) return { kind: "newer", version: data.schemaVersion };
  const upgraded = Array.isArray(data?.scenarios) ? upgradeScenarios(data.schemaVersion, data.scenarios) : null;
  if (!upgraded) return { kind: "unreadable", raw };
  const ids = new Set<string>();
  const scenarios: HabitatScenario[] = [];
  const kept: unknown[] = Array.isArray(data.unloadable) ? [...data.unloadable] : [];
  for (const s of upgraded) {
    if (scenarioProblems(s).length || ids.has((s as HabitatScenario).id)) { kept.push(s); continue; }
    ids.add((s as HabitatScenario).id);
    scenarios.push(s as HabitatScenario);
  }
  return { kind: "ok", version: data.schemaVersion, scenarios, kept };
}

const newerWarning = (v: number) => `Saved layouts were written by a newer version of HABITERRA (format version ${v}). They are left untouched and saving is turned off in this tab; open the app's latest version to use them.`;

// `kept` holds stored records that fail validation. They are never dropped: saves write them back unchanged
// under `unloadable`, so a too-strict rule or a bad edit cannot erase a saved layout.
// `readOnly` is set when storage holds data this build must not overwrite (a newer format, or no storage).
export function loadLayouts(storage: KV = localStorage): { scenarios: HabitatScenario[]; kept: unknown[]; warning?: string; readOnly?: boolean } {
  const st = readStored(storage);
  if (st.kind === "unavailable") return { scenarios: [], kept: [], warning: "Browser storage is unavailable; saving is disabled.", readOnly: true };
  if (st.kind === "empty") return { scenarios: [], kept: [] };
  if (st.kind === "newer") return { scenarios: [], kept: [], warning: newerWarning(st.version), readOnly: true };
  if (st.kind === "unreadable") {
    // Keep the unreadable record so a later save cannot destroy it.
    try { storage.setItem(BACKUP_KEY, st.raw); } catch { /* best effort */ }
    return { scenarios: [], kept: [], warning: `Saved layouts could not be read (corrupted or unknown version). A copy was kept under "${BACKUP_KEY}".` };
  }
  if (st.version !== SCHEMA_VERSION) {
    // First read of older data: keep an untouched copy before any save rewrites it in the new version.
    const key = backupKeyFor(st.version);
    try { if (!storage.getItem(key)) storage.setItem(key, storage.getItem(STORAGE_KEY) ?? ""); } catch { /* best effort */ }
  }
  const { scenarios, kept } = st;
  return { scenarios, kept, warning: kept.length ? `${kept.length} saved layout(s) could not be loaded because they fail validation. They are kept unchanged in browser storage and are not deleted by saving.` : undefined };
}

// Low-level write of a whole list. The app saves through commitLayouts, which merges with other tabs first.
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

export type CommitResult =
  | { ok: true; scenarios: HabitatScenario[]; notes: MergeNote[]; message?: string }
  | { ok: false; error: string };

// M23 tab-safe save. `base` is the list this tab last read or wrote; `next` is what it wants stored. The current
// stored list is re-read and only this tab's changes are applied to it (see persist/merge.ts), so a save in one
// tab never erases a layout saved in another. Unloadable records are re-read too, never dropped.
export function commitLayouts(base: HabitatScenario[], next: HabitatScenario[], storage: KV = localStorage, newId: () => string = makeId): CommitResult {
  const st = readStored(storage);
  if (st.kind === "unavailable") return { ok: false, error: "Could not save: browser storage is unavailable." };
  if (st.kind === "newer") return { ok: false, error: newerWarning(st.version) };
  if (st.kind === "unreadable") { try { storage.setItem(BACKUP_KEY, st.raw); } catch { /* best effort */ } }
  // Unreadable data was backed up above; with nothing readable stored, this tab's list is written as is.
  const theirs = st.kind === "ok" ? st.scenarios : base;
  const kept = st.kind === "ok" ? st.kept : [];
  const now = new Date().toISOString();
  // Zone names and ids are stored trimmed (a blank one gets its type's label or a fresh id), so what is saved
  // always passes validation on the next read.
  next = next.map((s) => normalizeZoneText(s, newId));
  const merged = mergeById(base, next, theirs, (s) => ({ ...s, id: newId(), name: withSuffix(s.name, " (conflict copy)"), updatedAt: now }));
  const err = saveLayouts(merged.list, storage, kept);
  if (err) return { ok: false, error: err };
  return { ok: true, scenarios: merged.list, notes: merged.notes, message: describeMergeNotes(merged.notes, "layouts") };
}
