import { ASSUMPTIONS, type Assumptions } from "./domain/assumptions";
import { LIMITS_LS, type LifeLimits } from "./sim/lifeSupport";
import { STRESS, type StressConfig } from "./safety/stressTest";

// EDITABLE SAFETY THRESHOLDS (M21). One place for the numbers the audit, evacuation routes, optimizer, life-support
// status, missions and the stress test compare against. EVERY value here is a PROTOTYPE ASSUMPTION chosen by the
// team; none is verified against NASA, ESA or any other standard. Defaults are the values the code shipped with,
// and at defaults the converters return the original objects, so results are bit-identical to before.
// Stored per browser in localStorage (`orbital.thresholds`, schema 1); invalid data falls back to defaults.

export type Thresholds = {
  layout: {
    volumeTargets: [number, number, number]; // m³ per crew member: missions ≤ 30 days, ≤ 180 days, longer
    volumeErrorRatio: number; sleepAreaPerCrew: number; storageAreaPerCrewDay: number; adjacencyDistance: number; noiseSeparation: number;
    minPassageWidth: number; exitClearanceDepth: number; accessibleDoorWidth: number; walkingSpeed: number; responseTime: number; exitHeadway: number;
    evacuationTarget: number; deductionError: number; deductionWarning: number;
  };
  life: LifeLimits;
  stress: { windowH: number; slowWindowH: number; responseDelayS: number; cautionWeight: number; roomWeight: number; resilient: number; degraded: number };
};
const A = ASSUMPTIONS;
export const DEFAULT_THRESHOLDS: Thresholds = {
  layout: {
    volumeTargets: [A.volumeTargets[0].target, A.volumeTargets[1].target, A.volumeTargets[2].target], volumeErrorRatio: A.volumeErrorRatio,
    sleepAreaPerCrew: A.sleepAreaPerCrew, storageAreaPerCrewDay: A.storageAreaPerCrewDay, adjacencyDistance: A.adjacencyDistance, noiseSeparation: A.noiseSeparation,
    minPassageWidth: A.minPassageWidth, exitClearanceDepth: A.exitClearanceDepth, accessibleDoorWidth: A.accessibleDoorWidth, walkingSpeed: A.walkingSpeed,
    responseTime: A.responseTime, exitHeadway: A.exitHeadway, evacuationTarget: A.evacuationTarget, deductionError: A.deduction.error, deductionWarning: A.deduction.warning,
  },
  life: JSON.parse(JSON.stringify(LIMITS_LS)),
  stress: { windowH: STRESS.windowH, slowWindowH: STRESS.slowWindowH, responseDelayS: STRESS.responseDelayS, cautionWeight: STRESS.cautionWeight, roomWeight: STRESS.roomWeight, resilient: STRESS.ratings.resilient, degraded: STRESS.ratings.degraded },
};
export const cloneThresholds = (t: Thresholds): Thresholds => JSON.parse(JSON.stringify(t));

// FIELD CATALOGUE: what the panel shows and what validation checks. `scale` converts the stored value to the
// displayed one (e.g. a fraction shown in %). Ranges are sanity bounds for the prototype, not engineering limits.
export type Group = "layout" | "life" | "stress";
export type Field = { path: string; group: Group; section: string; label: string; unit: string; min: number; max: number; step: number; scale?: number; help: string; uses: string };
const F = (path: string, group: Group, section: string, label: string, unit: string, min: number, max: number, step: number, help: string, uses: string, scale?: number): Field => ({ path, group, section, label, unit, min, max, step, help, uses, ...(scale ? { scale } : {}) });
export const FIELDS: Field[] = [
  F("layout.volumeTargets.0", "layout", "Habitable space", "Volume per crew member, missions ≤ 30 days", "m³", 1, 500, 0.5, "Habitat volume ÷ crew below this is a warning (AREA-01).", "Audit, optimizer"),
  F("layout.volumeTargets.1", "layout", "Habitable space", "Volume per crew member, missions ≤ 180 days", "m³", 1, 500, 0.5, "As above, for missions of 31–180 days.", "Audit, optimizer"),
  F("layout.volumeTargets.2", "layout", "Habitable space", "Volume per crew member, longer missions", "m³", 1, 500, 0.5, "As above, for missions over 180 days.", "Audit, optimizer"),
  F("layout.volumeErrorRatio", "layout", "Habitable space", "Volume error level", "% of target", 10, 100, 1, "Below this share of the target, AREA-01 is an error instead of a warning.", "Audit, optimizer", 100),
  F("layout.sleepAreaPerCrew", "layout", "Habitable space", "Sleep area per crew member", "m²", 0.5, 20, 0.1, "Total sleep zone area below crew × this is a warning (CREW-01).", "Audit, optimizer"),
  F("layout.storageAreaPerCrewDay", "layout", "Habitable space", "Storage area per crew member per day", "m²", 0, 0.5, 0.001, "Total storage area below crew × days × this is a warning (MISSION-01).", "Audit, optimizer"),
  F("layout.adjacencyDistance", "layout", "Neighbours and noise", "Neighbour conflict distance", "m", 0, 20, 0.1, "Conflict pairs (food–hygiene, food–medical) closer than this are a warning (ADJ-01).", "Audit, optimizer"),
  F("layout.noiseSeparation", "layout", "Neighbours and noise", "Noise separation", "m", 0, 20, 0.1, "Exercise closer than this to sleep, work or medical is a warning (NOISE-01).", "Audit, optimizer"),
  F("layout.minPassageWidth", "layout", "Evacuation", "Minimum passage width", "m", 0.5, 3, 0.5, "Narrower floor is a bottleneck (EGR-04); exits narrower than this are an error (EGR-03). A multiple of the 0.5 m route grid.", "Audit, routes, optimizer, stress test"),
  F("layout.exitClearanceDepth", "layout", "Evacuation", "Exit keep-clear depth", "m", 0, 5, 0.1, "Zones inside this area in front of the exit are an error (EGR-02).", "Audit, routes, optimizer"),
  F("layout.accessibleDoorWidth", "layout", "Evacuation", "Accessible door width", "m", 0.5, 2, 0.05, "Doors narrower than this get an accessibility warning (ACC-01).", "Audit"),
  F("layout.walkingSpeed", "layout", "Evacuation", "Walking speed", "m/s", 0.2, 3, 0.1, "Converts route length to walking time.", "Routes, audit (EGR-06), missions, stress test"),
  F("layout.responseTime", "layout", "Evacuation", "Response time", "s", 0, 600, 1, "From alarm until the crew start moving.", "Audit (EGR-06), missions, stress test"),
  F("layout.exitHeadway", "layout", "Evacuation", "Exit queue per person", "s", 0, 10, 0.1, "Time each extra person adds at the exit.", "Audit (EGR-06), missions, stress test"),
  F("layout.evacuationTarget", "layout", "Evacuation", "Group evacuation target", "s", 10, 3600, 1, "A group estimate above this is a warning (EGR-06).", "Audit, optimizer"),
  F("layout.deductionError", "layout", "Score", "Points lost per error", "points", 0, 100, 1, "Each error costs this many points in its category.", "Audit score, optimizer"),
  F("layout.deductionWarning", "layout", "Score", "Points lost per warning", "points", 0, 100, 1, "Each warning costs this many points in its category (not more than an error).", "Audit score, optimizer"),
  F("life.o2.caution", "life", "Oxygen", "O₂ caution below", "kPa", 5, 30, 0.1, "Oxygen partial pressure below this is caution.", "Life support, missions, stress test"),
  F("life.o2.unsafe", "life", "Oxygen", "O₂ unsafe below", "kPa", 5, 30, 0.1, "Below this is unsafe; simulated crew health is harmed.", "Life support, missions, stress test"),
  F("life.co2.caution", "life", "Carbon dioxide", "CO₂ caution above", "kPa", 0.05, 10, 0.01, "CO₂ partial pressure above this is caution.", "Life support, missions, stress test"),
  F("life.co2.unsafe", "life", "Carbon dioxide", "CO₂ unsafe above", "kPa", 0.05, 10, 0.01, "Above this is unsafe; simulated crew health is harmed.", "Life support, missions, stress test"),
  F("life.pressure.caution", "life", "Pressure", "Pressure caution below", "kPa", 20, 110, 0.5, "Total cabin pressure below this is caution.", "Life support, missions, stress test"),
  F("life.pressure.unsafe", "life", "Pressure", "Pressure unsafe below", "kPa", 20, 110, 0.5, "Below this is unsafe; simulated crew health is harmed.", "Life support, missions, stress test"),
  F("life.temp.unsafe.0", "life", "Temperature", "Unsafe below", "°C", -20, 80, 0.5, "Colder than this is unsafe.", "Life support, missions, stress test"),
  F("life.temp.caution.0", "life", "Temperature", "Caution below", "°C", -20, 80, 0.5, "Colder than this is caution.", "Life support, missions, stress test"),
  F("life.temp.caution.1", "life", "Temperature", "Caution above", "°C", -20, 80, 0.5, "Warmer than this is caution.", "Life support, missions, stress test"),
  F("life.temp.unsafe.1", "life", "Temperature", "Unsafe above", "°C", -20, 80, 0.5, "Warmer than this is unsafe.", "Life support, missions, stress test"),
  F("life.battery.caution", "life", "Power and water", "Battery caution below", "% charge", 0, 100, 1, "Battery charge below this share of capacity is caution.", "Life support, missions, stress test", 100),
  F("life.battery.unsafe", "life", "Power and water", "Battery unsafe below", "% charge", 0, 100, 1, "Below this is unsafe.", "Life support, missions, stress test", 100),
  F("life.waterDays.caution", "life", "Power and water", "Water caution below", "days", 0, 60, 0.5, "Water left for fewer days than this (at the current net use) is caution.", "Life support, missions, stress test"),
  F("life.waterDays.unsafe", "life", "Power and water", "Water unsafe below", "days", 0, 60, 0.5, "Fewer days than this is unsafe.", "Life support, missions, stress test"),
  F("life.tox.caution", "life", "Contaminants", "Contaminants caution above", "mg/m³", 0, 1000, 0.5, "Airborne smoke or chemical index above this is caution (room-level missions).", "Missions, stress test"),
  F("life.tox.unsafe", "life", "Contaminants", "Contaminants unsafe above", "mg/m³", 0, 1000, 0.5, "Above this is unsafe.", "Missions, stress test"),
  F("stress.windowH", "stress", "Stress test", "Window for breach, fire and leak", "h", 1, 72, 1, "Simulated hours after the emergency starts.", "Stress test"),
  F("stress.slowWindowH", "stress", "Stress test", "Window for power and O₂ failures", "h", 1, 96, 1, "These failures act over days.", "Stress test"),
  F("stress.responseDelayS", "stress", "Stress test", "Response delay", "min", 10, 120, 10, "When the tested crew action starts. Conditions are read every 10 min, so it is a multiple of 10 min.", "Stress test", 1 / 60),
  F("stress.cautionWeight", "stress", "Stress test", "Weight of caution time", "0–1", 0, 1, 0.05, "A caution hour costs this share of an unsafe hour in a room's score.", "Stress test"),
  F("stress.roomWeight", "stress", "Stress test", "Weight of room scores", "0–1", 0, 1, 0.05, "Scenario score = this × mean room score + (1 − this) × lowest simulated crew health.", "Stress test"),
  F("stress.resilient", "stress", "Stress test", "Resilient from", "score", 1, 100, 1, "Habitat or room scores at or above this are rated resilient.", "Stress test"),
  F("stress.degraded", "stress", "Stress test", "Degraded from", "score", 0, 99, 1, "Scores at or above this (and below resilient) are rated degraded; lower is fragile.", "Stress test"),
];

export function getPath(t: Thresholds, path: string): number {
  return path.split(".").reduce<any>((o, k) => o[k], t) as number;
}
export function setPath(t: Thresholds, path: string, v: number): Thresholds {
  const out = cloneThresholds(t), ks = path.split("."), last = ks.pop()!;
  (ks.reduce<any>((o, k) => o[k], out))[last] = v;
  return out;
}
export const display = (f: Field, stored: number) => Math.round(stored * (f.scale ?? 1) * 1e6) / 1e6;
export const store = (f: Field, shown: number) => Math.round((shown / (f.scale ?? 1)) * 1e9) / 1e9;

// VALIDATION. Errors block saving; warnings explain consequences but allow it.
export type Issue = { path: string | null; message: string };
export function validateThresholds(t: Thresholds): { errors: Issue[]; warnings: Issue[] } {
  const errors: Issue[] = [], warnings: Issue[] = [];
  for (const f of FIELDS) {
    let v: number;
    try { v = getPath(t, f.path); } catch { errors.push({ path: f.path, message: `${f.label}: missing` }); continue; }
    if (typeof v !== "number" || !Number.isFinite(v)) { errors.push({ path: f.path, message: `${f.label}: enter a number` }); continue; }
    const shown = display(f, v);
    if (shown < f.min || shown > f.max) errors.push({ path: f.path, message: `${f.label}: allowed range ${f.min}–${f.max} ${f.unit}` });
  }
  if (errors.length) return { errors, warnings };
  const L = t.life, Y = t.layout, S = t.stress;
  const order = (ok: boolean, path: string, message: string) => { if (!ok) errors.push({ path, message }); };
  order(L.o2.unsafe < L.o2.caution, "life.o2.unsafe", "O₂ unsafe level must be below the caution level");
  order(L.co2.unsafe > L.co2.caution, "life.co2.unsafe", "CO₂ unsafe level must be above the caution level");
  order(L.pressure.unsafe < L.pressure.caution, "life.pressure.unsafe", "Pressure unsafe level must be below the caution level");
  order(L.temp.unsafe[0] < L.temp.caution[0] && L.temp.caution[0] < L.temp.caution[1] && L.temp.caution[1] < L.temp.unsafe[1], "life.temp.caution.0", "Temperatures must increase: unsafe below < caution below < caution above < unsafe above");
  order(L.battery.unsafe < L.battery.caution, "life.battery.unsafe", "Battery unsafe level must be below the caution level");
  order(L.waterDays.unsafe < L.waterDays.caution, "life.waterDays.unsafe", "Water unsafe level must be below the caution level");
  order(L.tox.unsafe > L.tox.caution, "life.tox.unsafe", "Contaminants unsafe level must be above the caution level");
  order(Y.deductionWarning <= Y.deductionError, "layout.deductionWarning", "A warning cannot cost more points than an error");
  order(Math.abs(Y.minPassageWidth / ASSUMPTIONS.gridStep - Math.round(Y.minPassageWidth / ASSUMPTIONS.gridStep)) < 1e-9, "layout.minPassageWidth", `Minimum passage width must be a multiple of the ${ASSUMPTIONS.gridStep} m route grid`);
  order(S.degraded < S.resilient, "stress.degraded", "Degraded must be below resilient");
  order(Math.abs(S.responseDelayS / 600 - Math.round(S.responseDelayS / 600)) < 1e-9, "stress.responseDelayS", "Response delay must be a multiple of 10 min");
  const hi = L.pressureHigh;
  if (hi) order(Number.isFinite(hi.caution) && Number.isFinite(hi.unsafe) && hi.caution <= hi.unsafe && hi.caution > L.pressure.caution && hi.unsafe <= 200, "life.pressureHigh", "Upper pressure bound: caution ≤ unsafe, above the low caution level and at most 200 kPa");
  // Consequences worth knowing (allowed).
  const warn = (bad: boolean, path: string, message: string) => { if (bad) warnings.push({ path, message }); };
  warn(L.o2.caution > 21.3, "life.o2.caution", "The habitat's normal O₂ (21.3 kPa target) would read as caution.");
  warn(L.co2.caution < 0.3, "life.co2.caution", "Normal operation (about 0.25–0.3 kPa CO₂ with the scrubber running) may read as caution.");
  warn(L.pressure.caution > 101.3, "life.pressure.caution", "The habitat's normal pressure (101.3 kPa) would read as caution.");
  warn(L.temp.caution[0] > 22 || L.temp.caution[1] < 22, "life.temp.caution.0", "The thermal set point (22 °C) would read as caution.");
  warn(Y.volumeTargets[0] > Y.volumeTargets[1] || Y.volumeTargets[1] > Y.volumeTargets[2], "layout.volumeTargets.0", "Volume targets usually grow with mission length.");
  return { errors, warnings };
}
export const sameAsDefaults = (t: Thresholds) => JSON.stringify(t) === JSON.stringify(DEFAULT_THRESHOLDS);
export const changedPaths = (t: Thresholds) => FIELDS.filter((f) => getPath(t, f.path) !== getPath(DEFAULT_THRESHOLDS, f.path)).map((f) => f.path);

// NASA-STD-3001 PRESET (from the suman branch's threshold profiles). Only values the standard states as numbers
// are applied; every other value stays on the team default. Tables and figures this project has not transcribed
// (inspired O₂ Table 6.2-1, temperature/humidity Figures 6.2-2 and 6.2-3) are deliberately NOT filled in.
// - CO₂ caution 0.40 kPa (3 mmHg): [V2 6004] states it as a one-hour average. The live classification compares the
//   instantaneous value (stricter); the Evidence tab checks the 1-hour average of a nominal run.
// - Upper total pressure 103 kPa (15.0 psia) for indefinite exposure: [V2 6006].
// - The low pressure alarms (90/70 kPa) stay: they are stricter than [V2 6006] (34.5 kPa < p).
export const NASA_STD = "NASA-STD-3001 Volume 2, Revision D";
export const NASA_REFS: Record<string, string> = {
  "life.co2.caution": `${NASA_STD} [V2 6004]: one-hour average ppCO₂ ≤ 3 mmHg (0.40 kPa).`,
  "life.pressureHigh": `${NASA_STD} [V2 6006]: total pressure ≤ 103 kPa (15.0 psia) for indefinite exposure.`,
};
export function nasaPreset(base: Thresholds = DEFAULT_THRESHOLDS): Thresholds {
  const t = cloneThresholds(base);
  t.life.co2.caution = 0.4;
  if (t.life.co2.unsafe <= 0.4) t.life.co2.unsafe = 1.0;
  t.life.pressureHigh = { caution: 103, unsafe: 103 };
  return t;
}
export const usesNasaPreset = (t: Thresholds) => !!t.life.pressureHigh && t.life.pressureHigh.unsafe === 103 && t.life.co2.caution === 0.4;
// Short name of the thresholds in force, for the Evidence tab and the report.
export const thresholdsLabel = (t: Thresholds) => sameAsDefaults(t) ? "App defaults" : JSON.stringify(t) === JSON.stringify(nasaPreset()) ? "NASA-STD-3001 preset" : usesNasaPreset(t) ? "NASA-STD-3001 preset, edited" : "Edited";
// Short, stable fingerprint for reports (FNV-1a over the canonical JSON).
export function thresholdsFingerprint(t: Thresholds): string {
  const json = JSON.stringify(t);
  let h = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) { h ^= json.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return h.toString(16).padStart(8, "0");
}

// CONVERTERS into the shapes the engines already take. At defaults they return the original objects.
const memo = new Map<string, unknown>();
function cached<T>(kind: string, part: unknown, make: () => T): T {
  const k = kind + JSON.stringify(part);
  if (!memo.has(k)) { if (memo.size > 50) memo.clear(); memo.set(k, make()); }
  return memo.get(k) as T;
}
export function toAssumptions(t: Thresholds): Assumptions {
  const Y = t.layout;
  if (JSON.stringify(Y) === JSON.stringify(DEFAULT_THRESHOLDS.layout)) return ASSUMPTIONS;
  return cached("a", Y, () => ({
    ...ASSUMPTIONS,
    volumeTargets: [{ maxDays: 30, target: Y.volumeTargets[0] }, { maxDays: 180, target: Y.volumeTargets[1] }, { maxDays: Infinity, target: Y.volumeTargets[2] }],
    volumeErrorRatio: Y.volumeErrorRatio, sleepAreaPerCrew: Y.sleepAreaPerCrew, storageAreaPerCrewDay: Y.storageAreaPerCrewDay, adjacencyDistance: Y.adjacencyDistance,
    noiseSeparation: Y.noiseSeparation, minPassageWidth: Y.minPassageWidth, exitClearanceDepth: Y.exitClearanceDepth, accessibleDoorWidth: Y.accessibleDoorWidth,
    walkingSpeed: Y.walkingSpeed, responseTime: Y.responseTime, exitHeadway: Y.exitHeadway, evacuationTarget: Y.evacuationTarget,
    deduction: { error: Y.deductionError, warning: Y.deductionWarning, info: 0 },
  }));
}
export function toLifeLimits(t: Thresholds): LifeLimits {
  if (JSON.stringify(t.life) === JSON.stringify(DEFAULT_THRESHOLDS.life)) return LIMITS_LS;
  return cached("l", t.life, () => JSON.parse(JSON.stringify(t.life)) as LifeLimits);
}
export function toStressConfig(t: Thresholds): Partial<StressConfig> {
  const S = t.stress;
  if (JSON.stringify(S) === JSON.stringify(DEFAULT_THRESHOLDS.stress)) return {};
  return { windowH: S.windowH, slowWindowH: S.slowWindowH, responseDelayS: S.responseDelayS, cautionWeight: S.cautionWeight, roomWeight: S.roomWeight, crewWeight: Math.round((1 - S.roomWeight) * 1e9) / 1e9, ratings: { resilient: S.resilient, degraded: S.degraded } };
}
// Evacuation timing a mission snapshots at creation (M21).
export const evacuationOf = (t: Thresholds) => ({ responseTime: t.layout.responseTime, exitHeadway: t.layout.exitHeadway, walkingSpeed: t.layout.walkingSpeed });

// PERSISTENCE (per browser). Never throws; a bad store is kept as a backup and defaults are used.
export const THRESHOLDS_KEY = "orbital.thresholds";
export const THRESHOLDS_SCHEMA = 1;
type KV = { getItem(k: string): string | null; setItem(k: string, v: string): void };
// Rebuilds a Thresholds object from parsed data, taking only known fields; null if anything is missing or not a number.
function fromData(d: unknown): Thresholds | null {
  try {
    let t = cloneThresholds(DEFAULT_THRESHOLDS);
    for (const f of FIELDS) { const v = getPath(d as Thresholds, f.path); if (typeof v !== "number" || !Number.isFinite(v)) return null; t = setPath(t, f.path, v); }
    const hi = (d as Thresholds).life?.pressureHigh; // optional (NASA-STD-3001 preset)
    if (hi !== undefined) { if (typeof hi?.caution !== "number" || typeof hi?.unsafe !== "number") return null; t.life.pressureHigh = { caution: hi.caution, unsafe: hi.unsafe }; }
    return t;
  } catch { return null; }
}
export function loadThresholds(storage: KV = localStorage): { thresholds: Thresholds; warning?: string } {
  let raw: string | null;
  try { raw = storage.getItem(THRESHOLDS_KEY); } catch { return { thresholds: cloneThresholds(DEFAULT_THRESHOLDS), warning: "Browser storage is unavailable; thresholds use their defaults and cannot be saved." }; }
  if (!raw) return { thresholds: cloneThresholds(DEFAULT_THRESHOLDS) };
  let data: any;
  try { data = JSON.parse(raw); } catch { data = null; }
  const t = data?.schemaVersion === THRESHOLDS_SCHEMA ? fromData(data.thresholds) : null;
  if (!t || validateThresholds(t).errors.length) {
    try { storage.setItem(`${THRESHOLDS_KEY}.unreadable-backup`, raw); } catch { /* best effort */ }
    return { thresholds: cloneThresholds(DEFAULT_THRESHOLDS), warning: `Saved thresholds could not be used; defaults apply. A copy was kept under "${THRESHOLDS_KEY}.unreadable-backup".` };
  }
  return { thresholds: t };
}
export function saveThresholds(t: Thresholds, storage: KV = localStorage): string | undefined {
  if (validateThresholds(t).errors.length) return "Thresholds are invalid and were not saved.";
  try { storage.setItem(THRESHOLDS_KEY, JSON.stringify({ schemaVersion: THRESHOLDS_SCHEMA, thresholds: t })); return undefined; } catch { return "Thresholds could not be saved in this browser."; }
}
