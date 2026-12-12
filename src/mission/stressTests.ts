import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { allZones } from "../domain/building";
import { emergencyExit } from "../domain/envelope";
import { CORE, modulesOf, moduleScenario } from "../domain/modules";
import { EVENTS, type Emergency, type SafetyEvent } from "../domain/resilience";
import { classify, maxRollingMean, PROFILES, thresholdFingerprint, type Threshold, type ThresholdKey, type ThresholdProfile } from "../domain/thresholds";
import type { HabitatScenario } from "../domain/types";
import { nodeValues } from "../sim/atmosphere";
import { evacuationAt } from "../sim/crewEvacuation";
import { advanceDrill, prepareDrill } from "../sim/emergencyDrill";
import type { Environment, Status } from "../sim/lifeSupport";

// STRESS TESTS (M19, pure, deterministic). Runs every emergency the resilience model knows (resilience.ts EVENTS)
// against every place it can happen — each module, exit, passage and room — through the timed drill model
// (emergencyDrill.ts: zonal atmosphere + crew evacuation queues), and judges each case against the active
// threshold profile (domain/thresholds.ts).
//
// Verdict per case, stated so a reader can check it:
//  FAIL     – crew stranded (no route), or crew exposed: an unsafe reading in a crew member's start room before
//             that person's evacuation finishes, or an unsafe reading spreading to a room or circulation space
//             outside the event's origin.
//  CAUTION  – a caution reading outside the origin, evacuation slower than the target (Assumptions.evacuationTarget),
//             rooms that lose their route, or an averaged limit judged on a run shorter than its window.
//  PASS     – none of the above.
// The origin is where the event starts (the burning room; the breached module); conditions there are reported
// but expected. Everything here inherits the drill model's limits (well-mixed rooms, crew routes fixed at the
// alarm, prototype coefficients); a PASS means "no problem found by this model", not "safe".

export type StressCase = { id: string; label: string; event: Emergency };
export type ReadingKey = "o2" | "co2" | "pressure" | "temp" | "tox";
export type Extreme = { key: ReadingKey; value: number; where: string; status: Status; averaged?: { windowS: number; complete: boolean } };
export type StressResult = {
  id: string; label: string; kind: SafetyEvent; moduleId: string; verdict: "pass" | "caution" | "fail"; reasons: string[];
  durationS: number;
  evacuation: { completionS: number | null; baselineS: number | null; stranded: number; exposed: string[]; lostRoutes: number; changedRoutes: number; bottlenecks: number };
  outside: Extreme[]; // worst readings outside the origin
  origin: Extreme[]; // worst readings inside the origin (expected to be bad)
  firstUnsafeS: number | null; // first time any non-origin habitable node went unsafe
  originNames: string[];
};
export type StressOptions = { minutes?: number; kinds?: SafetyEvent[]; maxCases?: number; batteryPercent?: number; environment?: Environment };
export type StressReport = {
  profile: { id: ThresholdProfile["id"]; label: string; fingerprint: string };
  options: Required<Omit<StressOptions, "batteryPercent">> & { batteryPercent: number | null };
  cases: StressResult[]; truncated: number; counts: Record<StressResult["verdict"], number>;
  robustness: number; // share of cases that pass (0–1)
  model: string;
};

export const STRESS_KINDS: SafetyEvent[] = ["primary", "exit", "doors", "passage", "isolation", "pressure", "fire", "power"];
export const DEFAULTS = { minutes: 15, maxCases: 120 };

// Crew starting rooms, dealt round-robin over every room (same rule as the drill panel's default).
export const defaultAssignments = (s: HabitatScenario) => {
  const rooms = allZones(s);
  return Array.from({ length: s.crewSize }, (_, i) => rooms[i % Math.max(1, rooms.length)]?.id ?? "");
};

// Every case for the layout, in a fixed order (deterministic). Truncated to maxCases; the rest are counted.
export function listCases(s: HabitatScenario, kinds: SafetyEvent[] = STRESS_KINDS): StressCase[] {
  const out: StressCase[] = [];
  const modules = modulesOf(s);
  const name = (id: string) => (id === CORE ? s.name || "Core" : modules.find((m) => m.id === id)?.name ?? id);
  for (const kind of kinds) {
    if (kind === "power") { out.push({ id: "power", label: EVENTS.power, event: { kind, moduleId: CORE } }); continue; }
    if (kind === "passage") {
      for (const c of s.moduleConnections ?? []) out.push({ id: `passage:${c.id}`, label: `${EVENTS.passage}: ${name(c.from)} – ${name(c.to)}`, event: { kind, moduleId: c.from, passageId: c.id } });
      continue;
    }
    for (const m of modules) {
      const view = moduleScenario(s, m), rooms = allZones(view), where = modules.length > 1 ? ` (${name(m.id)})` : "";
      if (kind === "primary" && m.exits.some(emergencyExit)) out.push({ id: `primary:${m.id}`, label: `${EVENTS.primary}${where}`, event: { kind, moduleId: m.id } });
      if (kind === "exit") for (const e of m.exits.filter(emergencyExit)) out.push({ id: `exit:${m.id}:${e.id}`, label: `${EVENTS.exit}: ${e.id}${where}`, event: { kind, moduleId: m.id, exitId: e.id } });
      if (kind === "isolation" && modules.length > 1) out.push({ id: `isolation:${m.id}`, label: `${EVENTS.isolation}: ${name(m.id)}`, event: { kind, moduleId: m.id } });
      if (kind === "pressure") out.push({ id: `pressure:${m.id}`, label: `${EVENTS.pressure}${where}`, event: { kind, moduleId: m.id } });
      if (kind === "doors") for (const z of rooms) out.push({ id: `doors:${z.id}`, label: `${EVENTS.doors}: ${z.name}${where}`, event: { kind, moduleId: m.id, zoneIds: [z.id] } });
      if (kind === "fire") for (const z of rooms) out.push({ id: `fire:${z.id}`, label: `${EVENTS.fire}: ${z.name}${where}`, event: { kind, moduleId: m.id, zoneIds: [z.id] } });
    }
  }
  return out;
}

const KEYS: ReadingKey[] = ["o2", "co2", "pressure", "temp", "tox"];
const thresholdFor = (ts: Threshold[], k: ReadingKey): Threshold[] => ts.filter((t) => t.key === (k as ThresholdKey) || (k === "pressure" && t.key === "pressureHigh"));
const worst = (xs: Status[]): Status => (xs.includes("unsafe") ? "unsafe" : xs.includes("caution") ? "caution" : "nominal");

// Run one case. `profile` classifies; `a` drives the drill (so sensitivity can vary it).
export function runCase(s: HabitatScenario, c: StressCase, profile: ThresholdProfile = PROFILES.prototype, a: Assumptions = ASSUMPTIONS,
  opts: { minutes?: number; batteryPercent?: number; assignments?: string[]; environment?: Environment } = {}): StressResult {
  const minutes = opts.minutes ?? DEFAULTS.minutes;
  const assignments = opts.assignments ?? defaultAssignments(s);
  const drill = prepareDrill(s, { event: c.event, minutes, assignments, batteryPercent: opts.batteryPercent, environment: opts.environment }, a);
  const { net } = drill;
  const nodes = net.nodes.map((n, i) => ({ i, n })).filter(({ n }) => n.kind !== "airlock");
  // Origin: the burning room, or the breached circulation space (the drill places the hole in the module's
  // ground-floor circulation). Conditions spreading beyond it count against the layout.
  const origin = new Set<number>();
  if (c.event.kind === "fire" && drill.fireNode !== undefined) origin.add(drill.fireNode);
  const breachAt = drill.initial.ls.air?.breachAt;
  if (c.event.kind === "pressure" && breachAt !== null && breachAt !== undefined) origin.add(breachAt);

  const series = new Map<number, Record<ReadingKey, { t: number; v: number }[]>>();
  const firstUnsafe = new Map<number, number>();
  const sample = (run: typeof drill.initial) => {
    for (const { i } of nodes) {
      const v = nodeValues(run.ls.air!, net, i), vals: Record<ReadingKey, number> = { o2: v.o2, co2: v.co2, pressure: v.total, temp: v.temp, tox: v.tox };
      let rec = series.get(i);
      if (!rec) series.set(i, rec = { o2: [], co2: [], pressure: [], temp: [], tox: [] });
      for (const k of KEYS) rec[k].push({ t: run.seconds, v: vals[k] });
      // Instantaneous status (averaged limits are judged after the run).
      const st = worst(KEYS.flatMap((k) => thresholdFor(profile.thresholds, k).filter((t) => !t.averagingS).map((t) => classify(t, vals[k]))));
      if (st === "unsafe" && !firstUnsafe.has(i)) firstUnsafe.set(i, run.seconds);
    }
  };
  let run = drill.initial;
  sample(run);
  while (run.seconds < drill.durationS) {
    const next = advanceDrill(drill, run);
    if (next === run) break;
    run = next;
    sample(run);
  }

  // Worst value and status per reading, inside and outside the origin.
  const extremes = (inside: boolean): Extreme[] => KEYS.flatMap((k) => {
    let best: Extreme | null = null;
    for (const { i, n } of nodes) {
      if (origin.has(i) !== inside) continue;
      const pts = series.get(i)![k];
      const ts = thresholdFor(profile.thresholds, k);
      const avg = ts.find((t) => t.averagingS);
      const lowIsBad = k === "o2" || k === "pressure";
      const raw = lowIsBad ? Math.min(...pts.map((p) => p.v)) : Math.max(...pts.map((p) => p.v));
      const rolled = avg ? maxRollingMean(pts, avg.averagingS!) : null;
      const status = worst(ts.map((t) => classify(t, t.averagingS ? rolled!.value : t.key === "pressureHigh" ? Math.max(...pts.map((p) => p.v)) : raw)));
      const cand: Extreme = { key: k, value: raw, where: n.name, status, ...(rolled ? { averaged: { windowS: avg!.averagingS!, complete: rolled.complete } } : {}) };
      const rank = (e: Extreme) => (e.status === "unsafe" ? 2 : e.status === "caution" ? 1 : 0);
      if (!best || rank(cand) > rank(best) || (rank(cand) === rank(best) && (lowIsBad ? cand.value < best.value : cand.value > best.value))) best = cand;
    }
    return best ? [best] : [];
  });
  const outside = extremes(false), inside = extremes(true);

  const ev = evacuationAt(drill.evacuation, Infinity), base = evacuationAt(drill.baselinePlan, Infinity);
  const roomNode = (id: string) => net.room.get(id);
  const exposed = drill.evacuation.crew.flatMap((crew, k) => {
    const node = roomNode(crew.roomId);
    const t = node === undefined ? undefined : firstUnsafe.get(node);
    return t !== undefined && (!Number.isFinite(crew.finishS) || t < crew.finishS) ? [`Crew ${k + 1} (${net.nodes[node!].name}) at ${Math.round(t)} s`] : [];
  });
  const outsideFirst = [...firstUnsafe].filter(([i]) => !origin.has(i)).map(([, t]) => t);

  const reasons: string[] = [];
  let verdict: StressResult["verdict"] = "pass";
  const fail = (r: string) => { verdict = "fail"; reasons.push(r); };
  const caution = (r: string) => { if (verdict === "pass") verdict = "caution"; reasons.push(r); };
  if (ev.stranded) fail(`${ev.stranded} crew member(s) have no evacuation route.`);
  if (exposed.length) fail(`${exposed.length} crew member(s) exposed to unsafe conditions before leaving their room.`);
  for (const e of outside) if (e.status === "unsafe") fail(`${labelOf(e.key)} unsafe outside the origin (${e.where}).`);
  for (const e of outside) if (e.status === "caution") caution(`${labelOf(e.key)} at caution outside the origin (${e.where}).`);
  if (ev.completionS !== null && ev.completionS > a.evacuationTarget) caution(`Evacuation takes ${Math.round(ev.completionS)} s (target ${a.evacuationTarget} s).`);
  if (drill.blocked.length) caution(`${drill.blocked.length} room(s) lose their evacuation route.`);
  const partial = outside.find((e) => e.averaged && !e.averaged.complete && e.status !== "nominal");
  if (partial) reasons.push(`Note: ${labelOf(partial.key)} has a ${partial.averaged!.windowS / 60}-minute averaged limit; this ${minutes}-minute run was judged on its own mean, which overstates a full-window average.`);

  return {
    id: c.id, label: c.label, kind: c.event.kind, moduleId: c.event.moduleId, verdict, reasons, durationS: drill.durationS,
    evacuation: { completionS: ev.completionS, baselineS: base.completionS, stranded: ev.stranded, exposed, lostRoutes: drill.blocked.length, changedRoutes: drill.changed.length, bottlenecks: drill.evacuation.bottlenecks.length },
    outside, origin: inside, firstUnsafeS: outsideFirst.length ? Math.min(...outsideFirst) : null,
    originNames: [...origin].map((i) => net.nodes[i].name),
  };
}
const LABEL: Record<ReadingKey, string> = { o2: "O₂", co2: "CO₂", pressure: "Pressure", temp: "Temperature", tox: "Contaminants" };
export const labelOf = (k: ReadingKey) => LABEL[k];

export function runStressTests(s: HabitatScenario, profile: ThresholdProfile = PROFILES.prototype, opts: StressOptions = {}, a: Assumptions = ASSUMPTIONS,
  onProgress?: (done: number, total: number) => void): StressReport {
  const options = { minutes: opts.minutes ?? DEFAULTS.minutes, kinds: opts.kinds ?? STRESS_KINDS, maxCases: opts.maxCases ?? DEFAULTS.maxCases, batteryPercent: opts.batteryPercent ?? null, environment: opts.environment ?? "orbit" as Environment };
  const all = listCases(s, options.kinds), cases = all.slice(0, options.maxCases);
  const assignments = defaultAssignments(s);
  const results = cases.map((c, k) => {
    const r = runCase(s, c, profile, a, { minutes: options.minutes, batteryPercent: c.event.kind === "power" ? options.batteryPercent ?? undefined : undefined, assignments, environment: options.environment });
    onProgress?.(k + 1, cases.length);
    return r;
  });
  const counts = { pass: 0, caution: 0, fail: 0 };
  results.forEach((r) => counts[r.verdict]++);
  return {
    profile: { id: profile.id, label: profile.label, fingerprint: thresholdFingerprint(profile) }, options, cases: results,
    truncated: all.length - cases.length, counts, robustness: results.length ? counts.pass / results.length : 1,
    model: `Timed drill model (zonal atmosphere, crew evacuation queues), environment: ${options.environment}. Prototype coefficients; not validated against flight data.`,
  };
}

// M20 SENSITIVITY (pure). One-at-a-time: each parameter at ×(1 − delta) and ×(1 + delta), every other input fixed,
// on one case. Shows how much the case's outputs depend on assumptions the team chose. It is a property of the
// model, not an uncertainty range for the real habitat.
export type SensitivityParam = { id: string; label: string; unit: string; get: (s: HabitatScenario, a: Assumptions) => number;
  set: (s: HabitatScenario, a: Assumptions, v: number) => [HabitatScenario, Assumptions] };
const drillParam = (key: keyof Assumptions["drill"], label: string, unit: string): SensitivityParam => ({ id: `drill.${key}`, label, unit,
  get: (_s, a) => a.drill[key], set: (s, a, v) => [s, { ...a, drill: { ...a.drill, [key]: v } }] });
export const SENSITIVITY_PARAMS: SensitivityParam[] = [
  { id: "crew", label: "Crew size", unit: "people", get: (s) => s.crewSize, set: (s, a, v) => [{ ...s, crewSize: Math.max(1, Math.round(v)) }, a] },
  { id: "responseTime", label: "Alarm response time", unit: "s", get: (_s, a) => a.responseTime, set: (s, a, v) => [s, { ...a, responseTime: v }] },
  drillParam("walkingMps", "Walking speed", "m/s"),
  drillParam("exitPeoplePerS", "Exit flow rate", "people/s"),
  drillParam("passagePeoplePerS", "Narrow-passage flow rate", "people/s"),
  drillParam("fireHeatW", "Fire heat release", "W"),
  drillParam("smokeMgS", "Smoke production", "mg/s"),
  drillParam("failedDoorExchangeM3s", "Leak through a failed door", "m³/s"),
];
export type SensitivityMetric = "evacuationS" | "outsideTox" | "outsidePressure" | "outsideO2" | "outsideTemp";
export const METRIC_LABEL: Record<SensitivityMetric, string> = { evacuationS: "Evacuation time (s)", outsideTox: "Peak contaminants outside origin (mg/m³)",
  outsidePressure: "Lowest pressure outside origin (kPa)", outsideO2: "Lowest O₂ outside origin (kPa)", outsideTemp: "Peak temperature outside origin (°C)" };
const metricsOf = (r: StressResult): Record<SensitivityMetric, number | null> => {
  const v = (k: ReadingKey) => r.outside.find((e) => e.key === k)?.value ?? null;
  return { evacuationS: r.evacuation.completionS, outsideTox: v("tox"), outsidePressure: v("pressure"), outsideO2: v("o2"), outsideTemp: v("temp") };
};
export type SensitivityRow = { param: string; label: string; unit: string; base: number; low: number; high: number;
  verdicts: { low: StressResult["verdict"]; high: StressResult["verdict"] }; metrics: Record<SensitivityMetric, { low: number | null; high: number | null }> };

export function sensitivity(s: HabitatScenario, c: StressCase, profile: ThresholdProfile = PROFILES.prototype, a: Assumptions = ASSUMPTIONS,
  opts: { delta?: number; minutes?: number; params?: SensitivityParam[]; environment?: Environment } = {}) {
  const delta = opts.delta ?? 0.2, minutes = opts.minutes ?? DEFAULTS.minutes, environment = opts.environment;
  const baseRun = runCase(s, c, profile, a, { minutes, environment });
  const base = metricsOf(baseRun);
  const rows: SensitivityRow[] = (opts.params ?? SENSITIVITY_PARAMS).map((p) => {
    const v0 = p.get(s, a);
    const at = (f: number) => { const [s2, a2] = p.set(s, a, v0 * f); return runCase(s2, c, profile, a2, { minutes, environment }); };
    const lo = at(1 - delta), hi = at(1 + delta), ml = metricsOf(lo), mh = metricsOf(hi);
    return { param: p.id, label: p.label, unit: p.unit, base: v0, low: p.get(...p.set(s, a, v0 * (1 - delta))), high: p.get(...p.set(s, a, v0 * (1 + delta))),
      verdicts: { low: lo.verdict, high: hi.verdict },
      metrics: Object.fromEntries((Object.keys(base) as SensitivityMetric[]).map((k) => [k, { low: ml[k], high: mh[k] }])) as SensitivityRow["metrics"] };
  });
  // Largest effect first (by evacuation-time swing, then contaminants).
  const swing = (r: SensitivityRow) => Math.abs((r.metrics.evacuationS.high ?? 0) - (r.metrics.evacuationS.low ?? 0)) * 1000 + Math.abs((r.metrics.outsideTox.high ?? 0) - (r.metrics.outsideTox.low ?? 0));
  rows.sort((p, q) => swing(q) - swing(p) || p.param.localeCompare(q.param));
  return { caseId: c.id, label: c.label, delta, base, baseVerdict: baseRun.verdict, rows };
}
export type SensitivityReport = ReturnType<typeof sensitivity>;
