import { auditBuilding } from "../safety/buildingAudit";
import type { AuditResult, HabitatScenario } from "../domain/types";

// AUDIT RESULTS PER SAVED LAYOUT (M23), in memory for this tab only. The library dialog used to re-audit every
// saved layout each time it opened (about 1.7 s for ten 200-room layouts); results are now reused while a
// layout's content is unchanged. An entry is keyed by layout id and holds the JSON it was computed for, so an
// edited layout is never shown an old result. Entries of deleted layouts are removed (pruneAudits), including
// layouts deleted in another tab. Not persisted: a reload always re-audits with the current rules.

type Entry = { json: string; result: AuditResult };
const cache = new Map<string, Entry>();

export function rememberAudit(layoutId: string, json: string, result: AuditResult): void {
  cache.set(layoutId, { json, result });
}

// The cached result if it was computed for exactly this content; otherwise audits now and caches.
export function cachedAudit(s: HabitatScenario, run: (s: HabitatScenario) => AuditResult = auditBuilding): AuditResult {
  const json = JSON.stringify(s);
  const hit = cache.get(s.id);
  if (hit && hit.json === json) return hit.result;
  const result = run(s);
  cache.set(s.id, { json, result });
  return result;
}

export function peekAudit(layoutId: string, json: string): AuditResult | undefined {
  const hit = cache.get(layoutId);
  return hit && hit.json === json ? hit.result : undefined;
}

// Drops every entry whose layout is not in `keepIds` (deleted layouts). Returns how many were removed.
export function pruneAudits(keepIds: Iterable<string>): number {
  const keep = new Set(keepIds);
  let n = 0;
  for (const id of [...cache.keys()]) if (!keep.has(id)) { cache.delete(id); n++; }
  return n;
}

export const auditCacheSize = () => cache.size;
export const clearAuditCache = () => cache.clear();
