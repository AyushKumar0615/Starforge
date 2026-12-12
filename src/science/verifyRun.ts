import { maxRollingMean } from "../domain/thresholds";
import type { HabitatScenario } from "../domain/types";
import { orificeRate, PHYS } from "../sim/atmosphere";
import { habitatOf, initialState, pressures, step, type Environment } from "../sim/lifeSupport";

// VERIFICATION RUNS (M24, pure, deterministic). Short, fixed simulations whose numbers the requirement
// registry compares with a standard. They use the lumped life-support model (one well-mixed volume), so they
// say what THIS model predicts for the design, not what a real habitat would do.

export type NominalRun = {
  hours: number; environment: Environment;
  co2Max1hKPa: number; co2MaxKPa: number; co2AvgComplete: boolean;
  pressureMinKPa: number; pressureMaxKPa: number;
  tempMinC: number; tempMaxC: number;
  o2FractionMax: number; // O₂ share of total pressure (diluent ≥ 30 % ⇔ this ≤ 0.70)
  o2MinKPa: number;
};

export function nominalRun(s: HabitatScenario, environment: Environment, hours = 24): NominalRun {
  const h = habitatOf(s);
  let st = initialState(h, 6, environment);
  const co2: { t: number; v: number }[] = [];
  let pMin = Infinity, pMax = -Infinity, tMin = Infinity, tMax = -Infinity, frac = 0, o2Min = Infinity, co2Peak = 0;
  const sample = () => {
    const p = pressures(st, h);
    co2.push({ t: st.t, v: p.co2 }); co2Peak = Math.max(co2Peak, p.co2);
    pMin = Math.min(pMin, p.total); pMax = Math.max(pMax, p.total);
    tMin = Math.min(tMin, st.tempC); tMax = Math.max(tMax, st.tempC);
    frac = Math.max(frac, p.total > 0 ? p.o2 / p.total : 0); o2Min = Math.min(o2Min, p.o2);
  };
  sample();
  const steps = Math.round((hours * 3600) / 60);
  for (let i = 0; i < steps; i++) { for (let k = 0; k < 6; k++) st = step(st, h, environment, 10); sample(); }
  const avg = maxRollingMean(co2, 3600);
  const r = (v: number, d = 3) => Math.round(v * 10 ** d) / 10 ** d;
  return { hours, environment, co2Max1hKPa: r(avg.value), co2MaxKPa: r(co2Peak), co2AvgComplete: avg.complete, pressureMinKPa: r(pMin, 2), pressureMaxKPa: r(pMax, 2),
    tempMinC: r(tMin, 1), tempMaxC: r(tMax, 1), o2FractionMax: r(frac), o2MinKPa: r(o2Min, 2) };
}

// Initial pressure-change rate through the reference breach hole (PHYS.breachCm2) into the environment's outside
// pressure, for the whole pressurised volume (the fastest case is a smaller volume; this is the habitat average).
export function breachRate(s: HabitatScenario, environment: Environment): { kPaPerMin: number; holeCm2: number; volumeM3: number } {
  const h = habitatOf(s), p0 = 101.3;
  const frac = orificeRate(PHYS.breachCm2 / 1e4, h.volumeM3, p0, PHYS.ambientKPa[environment], 22);
  return { kPaPerMin: Math.round(frac * p0 * 60 * 1000) / 1000, holeCm2: PHYS.breachCm2, volumeM3: Math.round(h.volumeM3 * 10) / 10 };
}
