import type { HabitatScenario } from "./domain/types";
import { scenarioProblems, withSuffix } from "./domain/validate";
import { isNewerSchema, OLDEST_SCHEMA, SCHEMA_VERSION, upgradeScenarios } from "./storage";

// File format id, kept from the ORBITAL era so existing exported files still import. Do not rename.
export const FILE_FORMAT = "orbital-layouts";
export const MAX_IMPORT_BYTES = 5_000_000;
const MAX_LAYOUTS = 500;

export type ExportFile = { format: typeof FILE_FORMAT; schemaVersion: number; exportedAt: string; scenarios: HabitatScenario[] };

export function exportJson(scenarios: HabitatScenario[], now = new Date()): string {
  const file: ExportFile = { format: FILE_FORMAT, schemaVersion: SCHEMA_VERSION, exportedAt: now.toISOString(), scenarios };
  return JSON.stringify(file, null, 2) + "\n";
}

export function exportFileName(scenarios: HabitatScenario[], now = new Date()): string {
  const day = now.toISOString().slice(0, 10);
  if (scenarios.length !== 1) return `habiterra-layouts-${day}.json`;
  const slug = scenarios[0].name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 50) || "layout";
  return `habiterra-${slug}-${day}.json`;
}

export type ImportResult =
  | { ok: false; error: string }
  | { ok: true; added: HabitatScenario[]; notes: string[] };

const uniqueName = (name: string, taken: Set<string>) => {
  if (!taken.has(name)) return name;
  for (let i = 1; ; i++) {
    const n = withSuffix(name, ` (imported${i > 1 ? ` ${i}` : ""})`);
    if (!taken.has(n)) return n;
  }
};

// Validates an export file and returns the layouts to append to `existing`.
// Never mutates or replaces existing layouts: an identical layout (same id and content) is skipped,
// an id clash gets a new id, and a name clash gets an "(imported)" suffix.
export function parseImport(text: string, existing: HabitatScenario[], newId: () => string): ImportResult {
  let data: any;
  try { data = JSON.parse(text); } catch { return { ok: false, error: "The file is not valid JSON." }; }
  if (typeof data !== "object" || data === null || Array.isArray(data) || data.format !== FILE_FORMAT)
    return { ok: false, error: "This is not a HABITERRA layout file (missing \"format\": \"orbital-layouts\")." };
  if (isNewerSchema(data.schemaVersion))
    return { ok: false, error: `This file was made by a newer version of HABITERRA (format version ${data.schemaVersion}). This version reads versions ${OLDEST_SCHEMA}–${SCHEMA_VERSION}; nothing was imported.` };
  if (!Array.isArray(data.scenarios) || data.scenarios.length === 0) {
    if (upgradeScenarios(data.schemaVersion, []) === null)
      return { ok: false, error: `Unsupported schema version ${JSON.stringify(data.schemaVersion)}. This version of HABITERRA reads versions ${OLDEST_SCHEMA}–${SCHEMA_VERSION}.` };
    return { ok: false, error: "The file contains no layouts." };
  }
  // M23: older files are upgraded step by step (storage.upgradeScenarios) before validation.
  const upgraded = upgradeScenarios(data.schemaVersion, data.scenarios);
  if (!upgraded) return { ok: false, error: `Unsupported schema version ${JSON.stringify(data.schemaVersion)}. This version of HABITERRA reads versions ${OLDEST_SCHEMA}–${SCHEMA_VERSION}.` };
  data = { ...data, scenarios: upgraded };
  if (data.scenarios.length > MAX_LAYOUTS) return { ok: false, error: `The file has ${data.scenarios.length} layouts; the limit is ${MAX_LAYOUTS}.` };

  const fileIds = new Set<string>();
  for (const [i, s] of (data.scenarios as unknown[]).entries()) {
    const problems = scenarioProblems(s);
    const label = typeof (s as any)?.name === "string" ? `“${(s as any).name.slice(0, 60)}”` : `#${i + 1}`;
    if (problems.length) return { ok: false, error: `Layout ${label} is invalid: ${problems.slice(0, 3).join("; ")}${problems.length > 3 ? "; …" : ""}. Nothing was imported.` };
    const id = (s as HabitatScenario).id;
    if (fileIds.has(id)) return { ok: false, error: `The file contains two layouts with the same id (${id}). Nothing was imported.` };
    fileIds.add(id);
  }

  const byId = new Map(existing.map((s) => [s.id, s]));
  const ids = new Set(existing.map((s) => s.id));
  const names = new Set(existing.map((s) => s.name));
  const added: HabitatScenario[] = [];
  const notes: string[] = [];
  for (const s of data.scenarios as HabitatScenario[]) {
    const same = byId.get(s.id);
    if (same && JSON.stringify(same) === JSON.stringify(s)) { notes.push(`“${s.name}” is already saved; skipped.`); continue; }
    let copy = s;
    if (ids.has(s.id)) {
      copy = { ...copy, id: newId() };
      notes.push(`“${s.name}” has the same id as a saved layout with different content; imported as a new layout.`);
    }
    const name = uniqueName(copy.name, names);
    if (name !== copy.name) { notes.push(`“${copy.name}” was renamed to “${name}” to avoid a duplicate name.`); copy = { ...copy, name }; }
    ids.add(copy.id);
    names.add(copy.name);
    added.push(copy);
  }
  return { ok: true, added, notes };
}
