import { LIMITS_LS, type Limits, type Status } from "../sim/lifeSupport";

// SAFETY THRESHOLDS (M21, pure). One registry of the limits used to CLASSIFY readings (nominal / caution /
// unsafe) and to judge stress tests. Every bound says where it comes from:
//  - "standard":  a value stated in a cited standard (requirement id and revision in `reference`);
//  - "prototype": a team assumption for plausible orders of magnitude (the app's historic defaults);
//  - "user":      edited by the user in the Custom profile.
// Thresholds classify results; they do not change the simulated physics or the crew-health model (that keeps
// LIMITS_LS). A standard value is a reference point for comparison, not a certification of the design.

export type ThresholdKey = "o2" | "co2" | "pressure" | "pressureHigh" | "temp" | "waterDays" | "battery" | "tox";
export type Origin = "standard" | "prototype" | "user";
export type Bound = { caution: number; unsafe: number };
// "low": unsafe below; "high": unsafe above; "range": temp, [low, high] pairs.
export type Threshold = {
  key: ThresholdKey; label: string; unit: string; direction: "low" | "high" | "range";
  caution: number | [number, number]; unsafe: number | [number, number];
  origin: Origin; reference?: string; averagingS?: number; note?: string;
};
export type ProfileId = "prototype" | "nasa" | "custom";
export type ThresholdProfile = { id: ProfileId; label: string; description: string; thresholds: Threshold[] };

export const PARAMETER: Record<ThresholdKey, { label: string; unit: string; direction: Threshold["direction"]; min: number; max: number; step: number }> = {
  o2: { label: "Oxygen partial pressure", unit: "kPa", direction: "low", min: 0, max: 101.3, step: 0.1 },
  co2: { label: "CO₂ partial pressure", unit: "kPa", direction: "high", min: 0, max: 10, step: 0.01 },
  pressure: { label: "Cabin pressure (lower bound)", unit: "kPa", direction: "low", min: 0, max: 200, step: 0.5 },
  pressureHigh: { label: "Cabin pressure (upper bound)", unit: "kPa", direction: "high", min: 0, max: 200, step: 0.5 },
  temp: { label: "Cabin temperature", unit: "°C", direction: "range", min: -50, max: 100, step: 0.5 },
  waterDays: { label: "Water reserve", unit: "days", direction: "low", min: 0, max: 365, step: 0.5 },
  battery: { label: "Battery charge", unit: "fraction (0–1)", direction: "low", min: 0, max: 1, step: 0.01 },
  tox: { label: "Airborne contaminants (prototype index)", unit: "mg/m³", direction: "high", min: 0, max: 1000, step: 0.5 },
};
export const THRESHOLD_KEYS = Object.keys(PARAMETER) as ThresholdKey[];

const proto = (key: ThresholdKey, caution: Threshold["caution"], unsafe: Threshold["unsafe"], note?: string): Threshold =>
  ({ key, label: PARAMETER[key].label, unit: PARAMETER[key].unit, direction: PARAMETER[key].direction, caution, unsafe, origin: "prototype", ...(note ? { note } : {}) });

const L = LIMITS_LS;
const STD = "NASA-STD-3001 Volume 2, Revision D";
const CO2_REF = `${STD} [V2 6004]: one-hour average ppCO₂ in the habitable volume ≤ 3 mmHg (0.40 kPa).`;
// The app defaults (LIMITS_LS). Since the P0 fixes the CO₂ caution bound is the standard's 0.40 kPa (compared with the
// instantaneous value); every other default is a team assumption.
const PROTOTYPE: Threshold[] = [
  proto("o2", L.o2.caution, L.o2.unsafe),
  L.co2.caution === 0.4
    ? { ...proto("co2", L.co2.caution, L.co2.unsafe), origin: "standard", reference: CO2_REF,
      note: "Caution follows the standard but is applied to the instantaneous value (stricter than a 1-h average). The unsafe bound (1.0 kPa) is a prototype value." }
    : proto("co2", L.co2.caution, L.co2.unsafe),
  proto("pressure", L.pressure.caution, L.pressure.unsafe),
  proto("temp", [L.temp.caution[0], L.temp.caution[1]], [L.temp.unsafe[0], L.temp.unsafe[1]]),
  proto("waterDays", L.waterDays.caution, L.waterDays.unsafe),
  proto("battery", L.battery.caution, L.battery.unsafe),
  proto("tox", L.tox.caution, L.tox.unsafe, "A generic smoke/chemical index, not a comparison with spacecraft maximum allowable concentrations (SMACs)."),
];

// Only values the standard states as numbers are used; every other bound stays on the prototype value and is
// labelled as such. Values in tables or figures that this project has not transcribed (inspired O₂ Table 6.2-1,
// temperature/humidity Figures 6.2-2 and 6.2-3) are deliberately NOT filled in.
const NASA: Threshold[] = PROTOTYPE.map((t): Threshold => {
  if (t.key === "co2") return { ...t, caution: 0.4, origin: "standard", averagingS: 3600, reference: CO2_REF,
    note: "Caution at the standard's limit, judged on the 1-hour average as the standard states. The unsafe bound (1.0 kPa) is a prototype value: the standard gives no second tier." };
  if (t.key === "pressure") return { ...t,
    note: `The prototype alarm bounds (90/70 kPa) are kept: they are stricter than ${STD} [V2 6006], which allows 34.5 kPa < p ≤ 103 kPa for an atmosphere designed for it.` };
  return t;
}).concat([{ key: "pressureHigh", label: PARAMETER.pressureHigh.label, unit: "kPa", direction: "high", caution: 103, unsafe: 103, origin: "standard",
  reference: `${STD} [V2 6006]: total pressure ≤ 103 kPa (15.0 psia) for indefinite exposure.` }]);

export const PROFILES: Record<Exclude<ProfileId, "custom">, ThresholdProfile> = {
  prototype: { id: "prototype", label: "App defaults", thresholds: PROTOTYPE,
    description: "The app's built-in limits: team assumptions for plausible orders of magnitude, except the CO₂ caution bound, which follows NASA-STD-3001 [V2 6004]. Not crew-safety limits." },
  nasa: { id: "nasa", label: "NASA-STD-3001 reference", thresholds: NASA,
    description: "Applies the numeric limits stated in NASA-STD-3001 Vol 2 Rev D where they exist, as the standard states them: CO₂ judged on a 1-hour average (V2 6004) and an upper total-pressure bound of 103 kPa (V2 6006). Every other bound stays prototype and is labelled so. A reference for comparison, not a certification." },
};

export const customFrom = (base: Threshold[]): ThresholdProfile => ({ id: "custom", label: "Custom",
  description: "Your own limits. They classify results only; they do not change the simulation.",
  thresholds: base.map((t) => ({ ...t, origin: "user" as const, reference: undefined, note: t.origin === "standard" ? `Started from the standard value (${t.reference})` : t.note })) });

// Problems with one threshold (empty = valid). Caution must be reached before unsafe.
export function thresholdProblems(t: Threshold): string[] {
  const p: string[] = [], spec = PARAMETER[t.key];
  if (!spec) return [`unknown parameter ${String(t.key)}`];
  const nums = [t.caution, t.unsafe].flat();
  if (!nums.every((n) => typeof n === "number" && Number.isFinite(n))) return [`${spec.label}: limits must be numbers`];
  if (nums.some((n) => n < spec.min || n > spec.max)) p.push(`${spec.label}: limits must be between ${spec.min} and ${spec.max} ${spec.unit}`);
  if (spec.direction === "range") {
    if (!Array.isArray(t.caution) || !Array.isArray(t.unsafe) || t.caution.length !== 2 || t.unsafe.length !== 2) return [`${spec.label}: needs a low and a high value`];
    const [cl, ch] = t.caution, [ul, uh] = t.unsafe;
    if (!(ul <= cl && cl < ch && ch <= uh)) p.push(`${spec.label}: needs unsafe low ≤ caution low < caution high ≤ unsafe high`);
  } else {
    if (Array.isArray(t.caution) || Array.isArray(t.unsafe)) return [`${spec.label}: needs single values`];
    if (spec.direction === "low" && t.unsafe > t.caution) p.push(`${spec.label}: the unsafe bound must not be above the caution bound`);
    if (spec.direction === "high" && t.unsafe < t.caution) p.push(`${spec.label}: the unsafe bound must not be below the caution bound`);
  }
  if (t.averagingS !== undefined && !(Number.isFinite(t.averagingS) && t.averagingS >= 0 && t.averagingS <= 86400)) p.push(`${spec.label}: averaging window must be 0–86400 s`);
  return p;
}
export const profileProblems = (ts: Threshold[]) => {
  const keys = ts.map((t) => t.key);
  const dup = keys.filter((k, i) => keys.indexOf(k) !== i);
  return [...(dup.length ? [`duplicate parameters: ${[...new Set(dup)].join(", ")}`] : []), ...ts.flatMap(thresholdProblems)];
};

// The limits object the life-support code classifies with (lifeSupport.readings / atmosphere.nodeStatus).
export function toLimits(ts: Threshold[]): Limits {
  const get = (k: ThresholdKey) => ts.find((t) => t.key === k);
  const one = (k: Exclude<ThresholdKey, "temp" | "pressureHigh">): Bound => {
    const t = get(k);
    return t && !Array.isArray(t.caution) && !Array.isArray(t.unsafe) ? { caution: t.caution, unsafe: t.unsafe } : { ...LIMITS_LS[k] };
  };
  const temp = get("temp"), hi = get("pressureHigh");
  return {
    o2: one("o2"), co2: one("co2"), pressure: one("pressure"), waterDays: one("waterDays"), battery: one("battery"), tox: one("tox"),
    temp: temp && Array.isArray(temp.caution) && Array.isArray(temp.unsafe) ? { caution: [...temp.caution], unsafe: [...temp.unsafe] } : { caution: [...LIMITS_LS.temp.caution], unsafe: [...LIMITS_LS.temp.unsafe] },
    ...(hi && !Array.isArray(hi.caution) && !Array.isArray(hi.unsafe) ? { pressureHigh: { caution: hi.caution, unsafe: hi.unsafe } } : {}),
  };
}

// Classify one value against one threshold.
export function classify(t: Threshold, v: number): Status {
  if (!Number.isFinite(v)) return "nominal";
  if (t.direction === "range") {
    const [cl, ch] = t.caution as [number, number], [ul, uh] = t.unsafe as [number, number];
    return v < ul || v > uh ? "unsafe" : v < cl || v > ch ? "caution" : "nominal";
  }
  const c = t.caution as number, u = t.unsafe as number;
  return t.direction === "low" ? (v < u ? "unsafe" : v < c ? "caution" : "nominal") : (v > u ? "unsafe" : v > c ? "caution" : "nominal");
}

// Highest trailing-window mean of a series (t in s, sorted). A run shorter than the window returns the mean
// of the whole run and says so (`complete: false`): an averaged limit cannot be fully judged on it.
export function maxRollingMean(series: { t: number; v: number }[], windowS: number): { value: number; complete: boolean } {
  const xs = series.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v));
  if (!xs.length) return { value: NaN, complete: false };
  if (!(windowS > 0) || xs.length === 1) return { value: windowS > 0 ? xs[0].v : Math.max(...xs.map((p) => p.v)), complete: !(windowS > 0) };
  // Trapezoidal integral over a sliding window [t - windowS, t].
  const span = xs[xs.length - 1].t - xs[0].t;
  if (span < windowS) return { value: integral(xs, xs[0].t, xs[xs.length - 1].t) / Math.max(span, 1e-9), complete: false };
  let best = -Infinity;
  for (const p of xs) if (p.t - xs[0].t >= windowS) best = Math.max(best, integral(xs, p.t - windowS, p.t) / windowS);
  return { value: best, complete: true };
}
function integral(xs: { t: number; v: number }[], a: number, b: number): number {
  let s = 0;
  for (let i = 1; i < xs.length; i++) {
    const t0 = Math.max(a, xs[i - 1].t), t1 = Math.min(b, xs[i].t);
    if (t1 <= t0) continue;
    const at = (t: number) => xs[i - 1].v + ((xs[i].v - xs[i - 1].v) * (t - xs[i - 1].t)) / (xs[i].t - xs[i - 1].t || 1);
    s += ((at(t0) + at(t1)) / 2) * (t1 - t0);
  }
  return s;
}

// PERSISTENCE: one record under its own key, robust to corruption (falls back to the prototype profile).
export const THRESHOLD_KEY = "orbital.thresholds";
export const THRESHOLD_SCHEMA = 1;
export type ThresholdSettings = { profile: ProfileId; custom: Threshold[] | null };
export const DEFAULT_SETTINGS: ThresholdSettings = { profile: "prototype", custom: null };
type KV = Pick<Storage, "getItem" | "setItem">;

export function parseSettings(raw: string | null): { settings: ThresholdSettings; warning?: string } {
  if (!raw) return { settings: DEFAULT_SETTINGS };
  let data: any;
  try { data = JSON.parse(raw); } catch { return { settings: DEFAULT_SETTINGS, warning: "Saved thresholds could not be read; using the prototype profile." }; }
  if (data?.schemaVersion !== THRESHOLD_SCHEMA || !["prototype", "nasa", "custom"].includes(data.profile))
    return { settings: DEFAULT_SETTINGS, warning: "Saved thresholds have an unknown format; using the prototype profile." };
  const custom = Array.isArray(data.custom) ? data.custom as Threshold[] : null;
  if (custom && (profileProblems(custom).length || custom.some((t) => !PARAMETER[t.key])))
    return { settings: { profile: data.profile === "custom" ? "prototype" : data.profile, custom: null }, warning: "Saved custom thresholds were invalid and were not loaded." };
  if (data.profile === "custom" && !custom) return { settings: DEFAULT_SETTINGS, warning: "The custom profile was missing; using the prototype profile." };
  return { settings: { profile: data.profile, custom } };
}
export function loadSettings(storage: KV = localStorage) {
  try { return parseSettings(storage.getItem(THRESHOLD_KEY)); } catch { return { settings: DEFAULT_SETTINGS, warning: "Browser storage is unavailable; threshold changes will not be kept." }; }
}
export function saveSettings(s: ThresholdSettings, storage: KV = localStorage): string | undefined {
  try { storage.setItem(THRESHOLD_KEY, JSON.stringify({ schemaVersion: THRESHOLD_SCHEMA, savedAt: new Date().toISOString(), ...s })); }
  catch (e) { return `Could not save thresholds: ${(e as Error).message}`; }
}

export function activeProfile(s: ThresholdSettings): ThresholdProfile {
  if (s.profile === "custom" && s.custom) return { ...customFrom(PROTOTYPE), thresholds: s.custom };
  return PROFILES[s.profile === "custom" ? "prototype" : s.profile];
}

// Short, stable fingerprint for reports and stale-result checks (FNV-1a over the canonical JSON).
export function thresholdFingerprint(p: ThresholdProfile): string {
  const json = JSON.stringify([p.id, p.thresholds.map((t) => [t.key, t.caution, t.unsafe, t.averagingS ?? 0, t.origin])]);
  let h = 0x811c9dc5;
  for (let i = 0; i < json.length; i++) { h ^= json.charCodeAt(i); h = Math.imul(h, 0x01000193) >>> 0; }
  return `${p.id}-${h.toString(16).padStart(8, "0")}`;
}
