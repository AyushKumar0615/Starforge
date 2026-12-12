import { MISSION } from "../mission/mission";
import { SYSTEM_LABEL, SYSTEMS, type SystemKey } from "../sim/lifeSupport";

// PREDICTIVE MAINTENANCE (M30b, pure). ESTIMATES. Compares three strategies for the five life-support systems:
//  - run to failure:  repair only after a breakdown;
//  - preventive:      replace on a fixed schedule (a fraction of the mean life), and after any breakdown;
//  - predictive:      condition monitoring sees wear coming a few days before failure with some probability.
// Lifetimes are Weibull. The mean life is the mission engine's MTBF (MISSION.ops.mtbfDays) so both models agree on
// how often things break; the SHAPE (how strongly a part wears out) is a team assumption per system. With shape 1
// (no wear-out, which is what the mission engine assumes) preventive replacement cannot help: the panel shows this.
export const WEAR_SHAPE: Record<SystemKey, number> = { fans: 2.5, thermal: 2, recycler: 1.8, o2Generator: 1.5, scrubber: 1.3 }; // prototype
export const MAINT = {
  plannedFactor: 0.5,   // prototype: planned work takes half the crew time of an unplanned repair (parts and tools ready)
  waitUnplannedH: 2,    // prototype: time to notice, diagnose and fetch parts before an unplanned repair starts
  runs: 2000,
} as const;

export type Strategy = "run" | "preventive" | "predictive";
export const STRATEGY_LABEL: Record<Strategy, string> = { run: "Run to failure", preventive: "Fixed schedule", predictive: "Condition monitoring" };
export type MaintSettings = { days: number; intervalFrac: number; detectP: number; leadDays: number; shapes: Record<SystemKey, number> };
export const defaultMaint = (days: number): MaintSettings => ({ days, intervalFrac: 0.5, detectP: 0.8, leadDays: 5, shapes: { ...WEAR_SHAPE } });

// Lanczos approximation of the gamma function (g = 7).
const LC = [0.99999999999980993, 676.5203681218851, -1259.1392167224028, 771.32342877765313, -176.61502916214059, 12.507343278686905, -0.13857109526572012, 9.9843695780195716e-6, 1.5056327351493116e-7];
export function gamma(z: number): number {
  if (z < 0.5) return Math.PI / (Math.sin(Math.PI * z) * gamma(1 - z));
  z -= 1; let x = LC[0]; for (let i = 1; i < 9; i++) x += LC[i] / (z + i);
  const t = z + 7.5; return Math.sqrt(2 * Math.PI) * t ** (z + 0.5) * Math.exp(-t) * x;
}
export const weibullScale = (meanDays: number, shape: number) => meanDays / gamma(1 + 1 / shape);

function prng(seed: number) { let a = seed >>> 0; return () => { a = (a + 0x6d2b79f5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }

export type SysResult = { system: SystemKey; label: string; unplanned: number; planned: number; pAnyFailure: number; spares95: number; crewH: number; downH: number };
export type StratResult = { strategy: Strategy; systems: SysResult[]; unplanned: number; planned: number; spares95: number; crewH: number; downH: number };

function quantile(xs: number[], q: number) { const s = [...xs].sort((a, b) => a - b); return s[Math.min(s.length - 1, Math.floor(q * s.length))] ?? 0; }

export function simulateSystem(system: SystemKey, strategy: Strategy, set: MaintSettings, seed = 1): SysResult {
  const mean = MISSION.ops.mtbfDays, k = set.shapes[system], lam = weibullScale(mean, k), rnd = prng(seed * 7919 + SYSTEMS.indexOf(system) * 104729);
  const life = () => lam * (-Math.log(1 - rnd())) ** (1 / k);
  const repairH = MISSION.repairH[system], interval = set.intervalFrac * mean;
  let U = 0, P = 0, any = 0; const spares: number[] = [];
  for (let r = 0; r < MAINT.runs; r++) {
    let t = 0, u = 0, p = 0;
    for (;;) {
      const L = life();
      if (strategy === "preventive" && L > interval) { t += interval; if (t >= set.days) break; p++; continue; }
      if (strategy === "predictive" && L > set.leadDays && rnd() < set.detectP) { t += L - set.leadDays; if (t >= set.days) break; p++; continue; }
      t += L; if (t >= set.days) break; u++;
    }
    U += u; P += p; if (u) any++; spares.push(u + p);
  }
  const unplanned = U / MAINT.runs, planned = P / MAINT.runs;
  return { system, label: SYSTEM_LABEL[system], unplanned, planned, pAnyFailure: any / MAINT.runs, spares95: quantile(spares, 0.95),
    crewH: unplanned * repairH + planned * repairH * MAINT.plannedFactor, downH: unplanned * (repairH + MAINT.waitUnplannedH) };
}

export function compare(set: MaintSettings, seed = 1): StratResult[] {
  return (Object.keys(STRATEGY_LABEL) as Strategy[]).map((strategy) => {
    const systems = SYSTEMS.map((s) => simulateSystem(s, strategy, set, seed));
    const sum = (f: (x: SysResult) => number) => systems.reduce((t, x) => t + f(x), 0);
    return { strategy, systems, unplanned: sum((x) => x.unplanned), planned: sum((x) => x.planned), spares95: sum((x) => x.spares95), crewH: sum((x) => x.crewH), downH: sum((x) => x.downH) };
  });
}

export function maintAdvice(rs: StratResult[], set: MaintSettings): string[] {
  const [run, prev, pred] = rs, out: string[] = [];
  const best = [...rs].sort((a, b) => a.unplanned - b.unplanned || a.crewH - b.crewH)[0];
  out.push(`${STRATEGY_LABEL[best.strategy]} gives the fewest breakdowns: ${best.unplanned.toFixed(1)} expected over ${set.days} days (run to failure: ${run.unplanned.toFixed(1)}).`);
  if (prev.spares95 > run.spares95) out.push(`A fixed schedule needs ${prev.spares95 - run.spares95} more spare(s) on board than run to failure (95 % level).`);
  if (pred.unplanned < run.unplanned * 0.6) out.push("Condition monitoring pays off most for parts that wear out (fans, pumps). Sensors on these are the first to add.");
  const flat = SYSTEMS.filter((s) => set.shapes[s] <= 1.05);
  if (flat.length) out.push(`${flat.map((s) => SYSTEM_LABEL[s]).join(", ")}: no wear-out (shape ≈ 1), so scheduled replacement only wastes spares.`);
  return out;
}
