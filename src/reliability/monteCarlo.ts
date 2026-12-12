import type { HabitatScenario } from "../domain/types";
import { advanceMission, createMission, MISSION, missionEnd, opsStart, type Destination } from "../mission/mission";
import { prng } from "../optimize/prng";
import { assumptionRegistry } from "../science/assumptionRegistry";
import { LS } from "../sim/lifeSupport";

// MONTE CARLO MISSION RELIABILITY (M29). Runs the existing mission engine (M13/M14 operations: random equipment
// failures from the MTBF, crew repairs, spares, resupply) many times. Each run draws:
//  - a new failure seed (failure timing),
//  - every uncertain model input below uniformly within its range from the M24 assumption registry
//    (team-chosen bands for prototype values, NOT measured uncertainty),
//  - a resupply delay (0–50 % late).
// Results are probabilities UNDER THESE ASSUMED RANGES and this simplified model, with 95 % Wilson intervals
// for the sampling error only. They are not mission-success predictions.
//
// Inputs are set on the shared LS / MISSION.ops objects for the duration of one synchronous run and always
// restored (try/finally). Runs happen in a worker, so the UI's copy is never touched.

type Target = { obj: Record<string, number>; key: string };
const TARGETS: Record<string, Target> = {
  "ls.o2PerCrew": { obj: LS as unknown as Record<string, number>, key: "o2PerCrewKgDay" },
  "ls.co2PerCrew": { obj: LS as unknown as Record<string, number>, key: "co2PerCrewKgDay" },
  "ls.waterPerCrew": { obj: LS as unknown as Record<string, number>, key: "waterPerCrewKgDay" },
  "ls.heatPerCrew": { obj: LS as unknown as Record<string, number>, key: "heatPerCrewW" },
  "ls.scrubberCapacity": { obj: LS as unknown as Record<string, number>, key: "scrubberCapacityPerCrewKgDay" },
  "ls.o2GenCapacity": { obj: LS as unknown as Record<string, number>, key: "o2GenCapacityPerCrewKgDay" },
  "ls.recyclerRecovery": { obj: LS as unknown as Record<string, number>, key: "recyclerRecovery" },
  "ls.hullUA": { obj: LS as unknown as Record<string, number>, key: "hullUA_WPerM2K" },
  "ls.solarPeak": { obj: LS as unknown as Record<string, number>, key: "solarPeakFactor" },
  "ls.surfaceMargin": { obj: LS as unknown as Record<string, number>, key: "surfaceSizingMargin" },
  "ops.mtbf": { obj: MISSION.ops as unknown as Record<string, number>, key: "mtbfDays" },
  "ops.food": { obj: MISSION.ops as unknown as Record<string, number>, key: "foodPerCrewKgDay" },
};
export type Param = { id: string; label: string; unit: string; range: [number, number]; nominal: number };
export function parameters(): Param[] {
  const reg = assumptionRegistry();
  const ps: Param[] = reg.filter((a) => TARGETS[a.id] && a.range[1] > a.range[0]).map((a) => ({ id: a.id, label: a.label, unit: a.unit, range: a.range, nominal: a.value }));
  return [...ps, { id: "resupply.delay", label: "Resupply delay", unit: "× interval", range: [1, 1.5], nominal: 1 }];
}

export type Settings = { destination: Destination; days: number; crew: number; runs: number; resupplyDays: number; spares: number; baseSeed: number };
export type RunResult = {
  i: number; params: Record<string, number>; outcome: "complete" | "failed";
  objectives: Record<string, "met" | "failed" | "pending">; failedAtDay: number | null; firstUnsafeDay: number | null; lowestHealth: number; failures: number;
};

export function runOne(project: HabitatScenario, s: Settings, i: number): RunResult {
  const rnd = prng(s.baseSeed * 7919 + i * 104729 + 17);
  const params: Record<string, number> = {};
  for (const p of parameters()) params[p.id] = p.range[0] + rnd() * (p.range[1] - p.range[0]);
  const saved: [Target, number][] = [];
  try {
    const L = LS as unknown as Record<string, number>, tankDays = { obj: L, key: "waterDaysInitial" };
    saved.push([tankDays, L.waterDaysInitial]);
    const nominalWater = LS.waterPerCrewKgDay;
    for (const [id, v] of Object.entries(params)) { const t = TARGETS[id]; if (t) { saved.push([t, t.obj[t.key]]); t.obj[t.key] = v; } }
    // The water tank is a design choice: keep its mass fixed when the crew's water use is uncertain
    // (the engine sizes the tank as use × days, which would otherwise grow with the sampled use).
    L.waterDaysInitial = (tankDays as Target).obj.waterDaysInitial * nominalWater / LS.waterPerCrewKgDay;
    const resupplyDays = s.resupplyDays > 0 ? s.resupplyDays * params["resupply.delay"] : 0;
    const m = createMission({ id: `mc-${i}`, name: "Monte Carlo", layout: project, destination: s.destination, crew: s.crew, durationDays: s.days,
      emergency: { kind: "none", atHour: 0 }, seed: s.baseSeed * 1000 + i, now: "2026-01-01T00:00:00.000Z",
      ops: { shifts: "single", resupplyDays, failures: true, spares: s.spares, autoRepair: true } });
    const st = advanceMission(m, m.state, missionEnd(m) + 60);
    const start = opsStart(m);
    const unsafe = st.log.find((l) => l.severity === "unsafe" && l.t >= start);
    return {
      i, params, outcome: st.outcome === "complete" ? "complete" : "failed",
      objectives: Object.fromEntries(st.objectives.map((o) => [o.id, o.status])) as RunResult["objectives"],
      failedAtDay: st.outcome === "failed" ? Math.round(((st.t - start) / 86400) * 10) / 10 : null,
      firstUnsafeDay: unsafe ? Math.round(((unsafe.t - start) / 86400) * 10) / 10 : null,
      lowestHealth: Math.round(st.lowestHealth), failures: st.stats?.failures ?? 0,
    };
  } finally {
    for (const [t, v] of saved.reverse()) t.obj[t.key] = v;
  }
}

// 95 % Wilson score interval for k successes in n trials.
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (!n) return [0, 1];
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), r = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - r) / d), Math.min(1, (c + r) / d)];
}

export type Summary = {
  n: number;
  allMet: { p: number; ci: [number, number] }; // complete with every objective met
  degraded: { p: number; ci: [number, number] }; // crew survived but at least one objective failed
  lost: { p: number; ci: [number, number] }; // mission failed (crew lost)
  objectives: { id: string; pFailed: number; ci: [number, number] }[];
  failureDays: number[]; // day of loss, for lost runs
  firstUnsafeDays: number[];
  sensitivity: { id: string; label: string; low: number; high: number; effect: number; se: number; significant: boolean }[]; // P(not all met) in the lower vs upper half of the range
};
export function summarize(rs: RunResult[], ps: Param[] = parameters()): Summary {
  const n = rs.length, ok = (r: RunResult) => r.outcome === "complete" && Object.values(r.objectives).every((v) => v === "met");
  const kAll = rs.filter(ok).length, kLost = rs.filter((r) => r.outcome === "failed").length, kDeg = n - kAll - kLost;
  const ids = [...new Set(rs.flatMap((r) => Object.keys(r.objectives)))];
  const bad = (r: RunResult) => !ok(r);
  const sensitivity = ps.map((p) => {
    const mid = (p.range[0] + p.range[1]) / 2, lo = rs.filter((r) => r.params[p.id] < mid), hi = rs.filter((r) => r.params[p.id] >= mid);
    const f = (xs: RunResult[]) => xs.length ? xs.filter(bad).length / xs.length : 0;
    const a = f(lo), b = f(hi), se = Math.sqrt((a * (1 - a)) / Math.max(1, lo.length) + (b * (1 - b)) / Math.max(1, hi.length) + 1e-12);
    return { id: p.id, label: p.label, low: a, high: b, effect: b - a, se, significant: Math.abs(b - a) > 2.9 * se && lo.length >= 5 && hi.length >= 5 }; // 2.9 SE ≈ 5 % false alarms over ~12 inputs (Bonferroni)
  }).sort((a, b) => Number(b.significant) - Number(a.significant) || Math.abs(b.effect) - Math.abs(a.effect));
  return {
    n,
    allMet: { p: n ? kAll / n : 0, ci: wilson(kAll, n) }, degraded: { p: n ? kDeg / n : 0, ci: wilson(kDeg, n) }, lost: { p: n ? kLost / n : 0, ci: wilson(kLost, n) },
    objectives: ids.map((id) => { const k = rs.filter((r) => r.objectives[id] === "failed").length; return { id, pFailed: n ? k / n : 0, ci: wilson(k, n) }; }).sort((a, b) => b.pFailed - a.pFailed),
    failureDays: rs.filter((r) => r.failedAtDay !== null).map((r) => r.failedAtDay!).sort((a, b) => a - b),
    firstUnsafeDays: rs.filter((r) => r.firstUnsafeDay !== null).map((r) => r.firstUnsafeDay!).sort((a, b) => a - b),
    sensitivity,
  };
}
export const OBJECTIVE_LABEL: Record<string, string> = { survive: "Crew survives", health: "Crew health stays above the floor", nominal: "No unsafe reading for 90 % of operations", reserves: "End with 3 days of reserves", recover: "Recover from the emergency" };
