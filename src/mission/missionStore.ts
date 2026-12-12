import { describeMergeNotes, mergeById, type MergeNote } from "../persist/merge";
import { scenarioProblems } from "../domain/validate";
import { SYSTEMS } from "../sim/lifeSupport";
import type { Mission } from "./mission";

// MISSION STORAGE (M13). Missions live under their own localStorage key, separate from saved layouts (which
// are never touched). Schema-versioned; records that fail validation are kept unchanged under `unloadable`
// (never dropped by a later save), like layouts.

// Kept from the ORBITAL era so saved missions still load. Do not rename.
export const MISSION_KEY = "orbital.missions";
export const MISSION_SCHEMA = 1;
type KV = Pick<Storage, "getItem" | "setItem">;

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const obj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const str = (v: unknown, max = 2000): v is string => typeof v === "string" && v.length <= max;
const DEST = ["lunar", "mars", "orbit", "earth"], KINDS = ["none", "breach", "power", "o2", "malfunction", "fire", "contamination"], OUT = ["running", "complete", "failed"];

export function missionProblems(v: unknown): string[] {
  if (!obj(v)) return ["not an object"];
  const p: string[] = [];
  if (!str(v.id, 200) || !v.id) p.push("missing id");
  if (!str(v.name)) p.push("name must be text");
  if (!DEST.includes(v.destination)) p.push("unknown destination");
  if (!num(v.crew) || !Number.isInteger(v.crew) || v.crew < 1 || v.crew > 1000) p.push("crew must be 1–1000");
  if (!num(v.durationDays) || v.durationDays <= 0 || v.durationDays > 3650) p.push("duration must be up to 3650 days");
  if (!num(v.seed)) p.push("seed must be a number");
  if (!obj(v.emergency) || !KINDS.includes(v.emergency.kind) || !num(v.emergency.atHour) || v.emergency.atHour < 0) p.push("invalid emergency");
  const lp = scenarioProblems(v.layout);
  if (lp.length) p.push(`layout snapshot: ${lp[0]}`);
  const s = v.state;
  if (!obj(s) || !num(s.t) || s.t < 0 || !num(s.carry) || !num(s.health) || !OUT.includes(s.outcome) || !Array.isArray(s.log) || !Array.isArray(s.history) || !Array.isArray(s.objectives) || !Array.isArray(s.repairs)) { p.push("invalid simulation state"); return p; }
  // M14 operations (optional; M13 records have none).
  if (v.ops !== undefined) {
    const o = v.ops;
    if (!obj(o) || !["single", "staggered"].includes(o.shifts) || !num(o.resupplyDays) || o.resupplyDays < 0 || typeof o.failures !== "boolean" || !num(o.spares) || o.spares < 0 || (o.autoRepair !== undefined && typeof o.autoRepair !== "boolean") || (o.spatial !== undefined && typeof o.spatial !== "boolean") || (o.physics !== undefined && typeof o.physics !== "boolean")
      || (o.evacTransit !== undefined && typeof o.evacTransit !== "boolean") || (o.continueAfterLoss !== undefined && typeof o.continueAfterLoss !== "boolean")) p.push("invalid operations settings");
    if (!Array.isArray(v.plan) || !v.plan.every((f: any) => obj(f) && num(f.atHour) && SYSTEMS.includes(f.system))) p.push("invalid failure plan");
    const crewOk = Array.isArray(s.crew) && s.crew.length === v.crew && s.crew.every((c: any) => obj(c) && str(c.id, 200) && str(c.name) && num(c.health) && num(c.fatigue) && (c.group === 0 || c.group === 1) && (c.task === null || typeof c.task === "string"));
    if (!crewOk || !num(s.foodKg) || !num(s.spares) || !obj(s.stats) || !obj(s.stats.peaks) || !obj(s.stats.crewH)) p.push("invalid crew or supplies state");
    // M15 spatial state (optional).
    if (o.spatial) {
      const al = s.alloc;
      if (!(s.refuge === null || s.refuge === undefined || str(s.refuge, 200)) || (s.stranded !== undefined && !(obj(s.stranded) && Object.values(s.stranded).every((n) => Number.isInteger(n))))
        || (al !== undefined && !(obj(al) && ["oxygen", "crew"].includes(al.water) && ["air", "thermal"].includes(al.power) && [1, 0.75].includes(al.ration)))
        // M20 (optional): evacuation transit (crew id → room node and arrival time)
        || (s.transit !== undefined && !(obj(s.transit) && Object.values(s.transit).every((x: any) => obj(x) && Number.isInteger(x.node) && num(x.until))))) p.push("invalid spatial mission state");
    }
  }
  // M21 snapshots (optional): life-support limits in a sensible order, evacuation timing as non-negative numbers.
  if (v.limits !== undefined && !limitsOk(v.limits)) p.push("invalid life-support limits");
  if (v.evacuation !== undefined && !(obj(v.evacuation) && ["responseTime", "exitHeadway", "walkingSpeed"].every((k) => num(v.evacuation[k]) && v.evacuation[k] >= 0) && v.evacuation.walkingSpeed > 0)) p.push("invalid evacuation timing");
  if (s.ls !== null) {
    const ls = s.ls;
    const ok = obj(ls) && num(ls.t) && obj(ls.n) && num(ls.n.o2) && num(ls.n.co2) && num(ls.n.n2) && num(ls.tempC) && num(ls.waterKg) && num(ls.batteryKWh) && num(ls.reserveO2Kg)
      && obj(ls.systems) && SYSTEMS.every((k) => typeof ls.systems[k] === "boolean") && Array.isArray(ls.shed) && obj(ls.events);
    if (!ok) p.push("invalid life-support state");
    else if (ls.air !== undefined) {
      const a = ls.air, n = Array.isArray(a?.o2) ? a.o2.length : -1, arr = (x: unknown) => Array.isArray(x) && x.length === n && x.every(num);
      const idx = (x: unknown) => x === null || (Number.isInteger(x) && (x as number) >= 0 && (x as number) < n);
      if (!obj(a) || n < 1 || !["o2", "co2", "n2", "temp", "tox", "hotS"].every((k) => arr(a[k])) || !Array.isArray(a.closed) || !a.closed.every((x: unknown) => str(x, 200)) || !idx(a.breachAt) || !idx(a.leakAt)
        // M18 (optional): airlock hatches, ventilation units switched off, breach hole size.
        || (a.locks !== undefined && !(obj(a.locks) && Object.values(a.locks).every((h: any) => obj(h) && typeof h.inner === "boolean" && typeof h.outer === "boolean")))
        || (a.ventOff !== undefined && !(Array.isArray(a.ventOff) && a.ventOff.every((x: unknown) => str(x, 200)))) || (a.breachCm2 !== undefined && !(num(a.breachCm2) && a.breachCm2 > 0))) p.push("invalid room atmosphere state");
    }
  }
  return p;
}

function limitsOk(l: any): boolean {
  const pair = (x: any) => obj(x) && num(x.caution) && num(x.unsafe);
  if (!obj(l) || !["o2", "co2", "pressure", "waterDays", "battery", "tox"].every((k) => pair(l[k])) || !obj(l.temp)) return false;
  const t = l.temp, two = (a: any) => Array.isArray(a) && a.length === 2 && a.every(num);
  if (!two(t.caution) || !two(t.unsafe)) return false;
  return l.o2.unsafe < l.o2.caution && l.co2.unsafe > l.co2.caution && l.pressure.unsafe < l.pressure.caution && l.waterDays.unsafe < l.waterDays.caution
    && l.battery.unsafe < l.battery.caution && l.tox.unsafe > l.tox.caution && t.unsafe[0] < t.caution[0] && t.caution[0] < t.caution[1] && t.caution[1] < t.unsafe[1];
}

export function loadMissions(storage: KV = localStorage): { missions: Mission[]; kept: unknown[]; warning?: string } {
  let raw: string | null;
  try { raw = storage.getItem(MISSION_KEY); } catch { return { missions: [], kept: [], warning: "Browser storage is unavailable; missions cannot be saved." }; }
  if (!raw) return { missions: [], kept: [] };
  let data: any;
  try { data = JSON.parse(raw); } catch { data = undefined; }
  if (data?.schemaVersion !== MISSION_SCHEMA || !Array.isArray(data.missions)) {
    try { storage.setItem(`${MISSION_KEY}.unreadable-backup`, raw); } catch { /* best effort */ }
    return { missions: [], kept: [], warning: `Saved missions could not be read; a copy was kept under "${MISSION_KEY}.unreadable-backup".` };
  }
  const ids = new Set<string>(), missions: Mission[] = [];
  const kept: unknown[] = Array.isArray(data.unloadable) ? [...data.unloadable] : [];
  for (const m of data.missions) {
    if (missionProblems(m).length || ids.has(m.id)) { kept.push(m); continue; }
    ids.add(m.id);
    missions.push(m);
  }
  return { missions, kept, warning: kept.length ? `${kept.length} saved mission(s) could not be loaded; they are kept unchanged.` : undefined };
}

export function saveMissions(missions: Mission[], storage: KV = localStorage, kept: unknown[] = []): string | undefined {
  try { storage.setItem(MISSION_KEY, JSON.stringify({ schemaVersion: MISSION_SCHEMA, savedAt: new Date().toISOString(), missions, ...(kept.length ? { unloadable: kept } : {}) })); }
  catch (e) { return `Could not save missions: ${(e as Error).message}`; }
}

// A copy with a new id and name, from the start (state reset by the caller's createMission) or as-is.
export function duplicateMission(m: Mission, id: string, now: string, name = `${m.name} (copy)`): Mission {
  return { ...structuredClone(m), id, name: name.slice(0, 2000), createdAt: now, updatedAt: now };
}

// M23 tab-safe save for missions (same three-way merge as layouts: persist/merge.ts). `base` is the list this
// tab last read or wrote. A mission changed in two tabs keeps the other tab's version and adds this tab's as a
// copy. Returns the stored list and a message describing any merge.
export function commitMissions(base: Mission[], next: Mission[], storage: KV = localStorage, newId: () => string): { ok: true; missions: Mission[]; notes: MergeNote[]; message?: string } | { ok: false; error: string } {
  const cur = loadMissions(storage);
  if (cur.warning && cur.warning.startsWith("Browser storage is unavailable")) return { ok: false, error: cur.warning };
  let raw: string | null = null;
  try { raw = storage.getItem(MISSION_KEY); } catch { /* handled above */ }
  // Unreadable stored data was backed up by loadMissions; with nothing readable, this tab's list is written.
  const theirs = raw && !cur.missions.length && !cur.kept.length && cur.warning ? base : cur.missions;
  const now = new Date().toISOString();
  const merged = mergeById(base, next, theirs, (m) => duplicateMission(m, newId(), now, `${m.name} (conflict copy)`));
  const err = saveMissions(merged.list, storage, cur.kept);
  if (err) return { ok: false, error: err };
  return { ok: true, missions: merged.list, notes: merged.notes, message: describeMergeNotes(merged.notes, "missions") };
}
