import { storeyVolumes } from "../domain/volume";
import { hullVolume } from "../domain/hull";
import { floorsOf } from "../domain/building";
import { modulesOf, moduleScenario } from "../domain/modules";
import type { HabitatScenario } from "../domain/types";

// LIFE-SUPPORT SIMULATION (M12, pure, deterministic).
// A lumped model of ONE well-mixed pressurised volume (all storeys connected), stepped in fixed time steps:
//   gases (O2, CO2, N2) as moles → partial pressures by the ideal gas law p = nRT/V;
//   water tank, electrical power (solar generation × daylight, battery, load shedding);
//   cabin heat balance (crew + all electrical load as heat, hull conduction to the outside, thermal control);
//   events: hull breach (gas loss ∝ amount of gas), power failure (no generation), emergency O2 release.
// EVERY coefficient below is a PROTOTYPE ASSUMPTION chosen for plausible orders of magnitude. It is not a
// NASA/ESA design value, not a certified life-support model, and must not be used for real crew safety.
// Not modelled here: separate rooms/storeys (M15: the zonal model in atmosphere.ts plugs in via Habitat.zonal),
// humidity, radiation.

export const LS = {
  o2PerCrewKgDay: 0.84, co2PerCrewKgDay: 1.0, waterPerCrewKgDay: 3.5, heatPerCrewW: 100,
  o2TargetKPa: 21.3, initialPressureKPa: 101.3, initialCo2KPa: 0.04, initialTempC: 22,
  o2GenCapacityPerCrewKgDay: 1.2, o2GenPowerKW: 1.5, waterPerKgO2: 1.125, // electrolysis: 2 H2O → 2 H2 + O2 (36 g water per 32 g O2)
  scrubberCapacityPerCrewKgDay: 1.5, scrubberPowerKW: 0.8, scrubberHalfKPa: 0.4, // removal ∝ ppCO2 up to capacity
  fansPowerKW: 0.4, scrubberWithoutFans: 0.5, // without ventilation the scrubber sees half the cabin air
  recyclerRecovery: 0.85, recyclerPowerKW: 0.6,
  basePowerKW: 1.0, lightingKWPerM2: 0.01,
  solarPeakFactor: 3, // orbit/Earth: array sized at 3 × the nominal load (enough to also charge the battery for the night)
  surfaceSizingMargin: 1.25, // Moon/Mars: margin on the energy and heat balance (team value; see SURFACE SIZING)
  // Energy storage: ENVIRONMENTS[env].storageHours of nominal load (24 h before P0 everywhere; M13).
  initialBattery: 0.8,
  waterDaysInitial: 14, reserveO2PerCrewKg: 3, emergencyReleaseKgPerMin: 0.5,
  thermalMassKJPerKM3: 30, hullUA_WPerM2K: 0.05, thermalGainWPerK: 5000, thermalMaxW: 6000, thermalMaxWPerM3: 20, coolingCOP: 3, // MLI hull; thermal capacity scales with volume (M13), at least thermalMaxW
  breachFractionPerHour: 0.05,
  marsSolarFactor: 0.43, earthSolarFactor: 0.6, // M16: atmosphere and weather losses at an Earth analog site (illustrative)
  stepS: 10,
};
export const R = 8.314, M = { o2: 0.032, co2: 0.044, n2: 0.028 }; // J/(mol·K), kg/mol

export type Environment = "lunar" | "mars" | "orbit" | "earth"; // earth (M16): an analog test site on Earth's surface

// DAY/NIGHT PER ENVIRONMENT (P0-3, PH-01). Before P0 every environment had a 24 h Sun cycle.
//  sunCycleH: one full Sun cycle (sunrise to sunrise) in Earth hours; sunlitFraction: share of it in sunlight;
//  trackingArray: arrays face the Sun the whole sunlit time (orbit) instead of following a day arc;
//  storageHours: energy storage sized as hours of nominal load (PROTOTYPE sizing rule: the longest night + 25 % for
//  night-time heating and margin, at least 24 h; the 24 h store before P0 is kept where nights are short). The crew keep a 24 h clock (hourOf) everywhere; only the Sun follows the environment.
export type EnvironmentProfile = { sunCycleH: number; sunlitFraction: number; trackingArray: boolean; storageHours: number; source: string };
export const ENVIRONMENTS: Record<Environment, EnvironmentProfile> = {
  // Synodic month 29.53 d: a non-polar lunar site has ≈ 14.8 Earth days of sunlight, then ≈ 14.8 days of night.
  lunar: { sunCycleH: 29.530589 * 24, sunlitFraction: 0.5, trackingArray: false, storageHours: 450, source: "synodic month 29.53 d (non-polar site; polar sites are not modelled)" },
  // Mars solar day (sol) 24 h 39 min 35 s.
  mars: { sunCycleH: 24.6597, sunlitFraction: 0.5, trackingArray: false, storageHours: 24, source: "Mars sol 24.66 h (equatorial, equinox)" },
  // ISS-like low Earth orbit: ≈ 92.7 min period, up to ≈ 36 min in Earth's shadow (beta angle 0).
  orbit: { sunCycleH: 92.7 / 60, sunlitFraction: 0.61, trackingArray: true, storageHours: 24, source: "LEO ≈ 92.7 min orbit, ≈ 36 min eclipse at beta 0" },
  earth: { sunCycleH: 24, sunlitFraction: 0.5, trackingArray: false, storageHours: 24, source: "Earth solar day" },
};
// Sun position as a 0–24 "solar hour" dial (12 = local noon, 6 and 18 = sunrise and sunset when half the cycle
// is sunlit), whatever the environment's real cycle length. At t = 0 it equals the start hour.
export function solarHourOf(s: Pick<LsState, "startHour" | "t">, env: Environment): number {
  const phase = s.startHour / 24 + s.t / 3600 / ENVIRONMENTS[env].sunCycleH;
  return ((phase % 1) + 1) % 1 * 24;
}
// Sunlight factor (0–1) at a solar hour: a day arc between sunrise and sunset (same arc as the 3D sun; for a
// half-sunlit cycle this is exactly daylightAt), or full sunlight outside eclipse for Sun-tracking orbit arrays.
export function sunlightAt(env: Environment, solarHour: number): number {
  const { sunlitFraction: f, trackingArray } = ENVIRONMENTS[env];
  const rise = 12 - 12 * f, set = 12 + 12 * f;
  if (solarHour <= rise || solarHour >= set) return 0;
  return trackingArray ? 1 : Math.min(1, Math.sin((Math.PI * (solarHour - rise)) / (set - rise)) * 3);
}
export type SystemKey = "o2Generator" | "scrubber" | "fans" | "thermal" | "recycler";
export const SYSTEMS: SystemKey[] = ["o2Generator", "scrubber", "fans", "thermal", "recycler"];
export const SYSTEM_LABEL: Record<SystemKey, string> = { o2Generator: "O₂ generator (electrolysis)", scrubber: "CO₂ scrubber", fans: "Ventilation fans", thermal: "Thermal control", recycler: "Water recycler" };
// Load shedding order when the battery is empty: first item is switched off first.
export const SHED_ORDER: SystemKey[] = ["recycler", "thermal", "fans", "o2Generator", "scrubber"];

export type Habitat = {
  crew: number; volumeM3: number; floorAreaM2: number; hullAreaM2: number;
  metabolic?: number; // M14: crew activity multiplier on O2 use, CO2 and heat (default 1)
  waterScale?: number; // M15: crew activity multiplier on water use (default 1)
  zonal?: Zonal; // M15: room-network model replacing the lumped gas-and-heat section (absent = M12 lumped model)
  crewAt?: number[]; // M15: crew metabolic load per zonal node (person-equivalents at the daily average)
  perf?: Perf; // M28: equipment performance multipliers (absent = 1 everywhere: unchanged behaviour)
  limits?: LifeLimits; // M21: status limits (absent = LIMITS_LS defaults)
};
// M28 (fault diagnosis): hidden equipment degradation, applied in the lumped model only. Each value multiplies
// the nominal performance (1 = healthy): o2Gen / scrubber capacity, fans = share of normal airflow, thermal capacity,
// solar = generation, fanPower = fan electrical draw; leakPerH = extra gas lost per hour (fraction of the cabin gas).
export type Perf = Partial<{ o2Gen: number; scrubber: number; fans: number; thermal: number; solar: number; fanPower: number; leakPerH: number }>;
// M15 hook (implemented in atmosphere.ts): advances gases and heat per room and writes the habitat totals
// (s.n, s.tempC) back, so power, water and every caller keep working; `worst` gives the worst habitable room.
export type ZonalWorst = { o2: number; co2: number; total: number; temp: number; tox: number; where: Record<"o2" | "co2" | "pressure" | "temp" | "tox", string> };
export type Zonal = { volumeM3: number; gas(s: LsState, h: Habitat, env: Environment, dt: number, ctx: { equipmentW: number }): void; worst(s: LsState): ZonalWorst };
export type LsState = {
  t: number; // simulated seconds since start
  startHour: number; // local time of day at t = 0
  n: { o2: number; co2: number; n2: number }; // mol
  tempC: number; waterKg: number; batteryKWh: number; reserveO2Kg: number;
  systems: Record<SystemKey, boolean>; // switched on by the crew
  shed: SystemKey[]; // switched off by load shedding
  setpointC: number;
  events: { breach: boolean; powerFailure: boolean; releasing: boolean; leak?: boolean }; // leak: M15 chemical leak
  lastThermalW: number; // thermal control heat flow in the last step (W, + heating / − cooling)
  failed?: SystemKey[]; // M13: broken equipment (cannot run until repaired), unlike systems switched off by the crew
  air?: Air; // M15: per-room atmosphere (zonal model only)
  shedOrder?: SystemKey[]; // M15 power priority: load-shedding order (absent = SHED_ORDER)
  waterFloorKg?: number; // M15 water priority: the O2 generator leaves this much water for the crew (zonal model only)
  out?: { o2KgH: number; co2KgH: number; coldW: number }; // M18: O2 generated, CO2 removed (kg/h) and cold-plate heat (W) in the last step
};
// M15 zonal state, indexed like the network's nodes (atmosphere.ts). Gases in mol, contaminants in mg (both
// amounts, so exchange conserves them), temperatures in °C. `closed` lists isolated door/hatch refs.
export type Air = { o2: number[]; co2: number[]; n2: number[]; temp: number[]; tox: number[]; closed: string[]; breachAt: number | null; leakAt: number | null; hotS: number[];
  // M18 (physics missions): airlock hatches by exit id (absent = shut); room/shaft refs whose ventilation unit is off; breach hole size.
  locks?: Record<string, { inner: boolean; outer: boolean }>; ventOff?: string[]; breachCm2?: number };

export function habitatOf(s: HabitatScenario): Habitat {
  if (s.modules?.length) {
    return modulesOf(s).map((m) => habitatOf(moduleScenario(s, m))).reduce((total, next) => ({
      crew: s.crewSize, volumeM3: total.volumeM3 + next.volumeM3, floorAreaM2: total.floorAreaM2 + next.floorAreaM2, hullAreaM2: total.hullAreaM2 + next.hullAreaM2,
    }), { crew: s.crewSize, volumeM3: 0, floorAreaM2: 0, hullAreaM2: 0 });
  }
  const fs = storeyVolumes(s);
  // A 0 g shell (rocket stage, capsule) is one open cabin: the air fills the whole shell, not just the
  // rooms' clear height.
  const volumeM3 = s.hull?.microgravity ? hullVolume(s.hull, s.habitat.width, s.habitat.length, floorsOf(s), true) : fs.reduce((t, f) => t + f.gross, 0);
  const floorAreaM2 = fs.reduce((t, f) => t + f.area, 0);
  const top = fs[fs.length - 1], bottom = fs[0];
  const hullAreaM2 = fs.reduce((t, f) => t + (f.habitat.shape === "cylinder" ? Math.PI * f.habitat.width : 2 * (f.habitat.width + f.habitat.length)) * f.habitat.clearHeight, 0) + top.area + bottom.area;
  return { crew: s.crewSize, volumeM3, floorAreaM2, hullAreaM2 };
}

export const molesAt = (kPa: number, tempC: number, v: number) => (kPa * 1000 * v) / (R * (tempC + 273.15));
export function initialState(h: Habitat, startHour = 6, env: Environment = "orbit"): LsState {
  const T = LS.initialTempC;
  return {
    t: 0, startHour,
    n: { o2: molesAt(LS.o2TargetKPa, T, h.volumeM3), co2: molesAt(LS.initialCo2KPa, T, h.volumeM3), n2: molesAt(LS.initialPressureKPa - LS.o2TargetKPa - LS.initialCo2KPa, T, h.volumeM3) },
    tempC: T, waterKg: h.crew * LS.waterPerCrewKgDay * LS.waterDaysInitial, batteryKWh: batteryCapacity(h, env) * LS.initialBattery, reserveO2Kg: h.crew * LS.reserveO2PerCrewKg,
    systems: { o2Generator: true, scrubber: true, fans: true, thermal: true, recycler: true }, shed: [], setpointC: 22,
    events: { breach: false, powerFailure: false, releasing: false }, lastThermalW: 0,
  };
}
// SURFACE SIZING (per environment, user-approved 2026-12-12). Before this, every environment used the same rules
// (array 3 × nominal load, battery = hours of nominal load, cooling ≥ 6 kW). That left a HEALTHY lunar habitat
// overheating in the 14-day lunar day and a Mars habitat with too little array for its dim, short sol.
// For "lunar" and "mars" the array, storage and heat rejection are now sized from an energy and heat balance:
//  design load  = nominal electrical load + power to reject equipment + crew heat (÷ COP);
//  array peak   = design load × margin ÷ (mean sunlight over a Sun cycle × atmosphere factor);
//  storage      = design load × storageHours (longest night + 25 %);
//  heat removal = margin × (equipment + crew heat + hull gain at the hottest outside temperature).
// Margin 1.25 is a team value. Orbit and Earth keep the earlier rules (they already balance).
// NOT modelled: Mars dust storms (weeks of 1–30 % sunlight), polar lunar sites with near-continuous sun.
export const SURFACE_SIZED: Environment[] = ["lunar", "mars"];
const sized = (env: Environment) => SURFACE_SIZED.includes(env);
const crewHeatW = (h: Habitat) => h.crew * LS.heatPerCrewW;
export const designLoadKW = (h: Habitat) => nominalLoadKW(h) + (nominalLoadKW(h) * 1000 + crewHeatW(h)) / 1000 / LS.coolingCOP;
export const atmosphereFactor = (env: Environment) => env === "mars" ? LS.marsSolarFactor : env === "earth" ? LS.earthSolarFactor : 1;
// Mean of sunlightAt over one Sun cycle (the dial is always 0–24 whatever the cycle length).
const sunCache = new Map<Environment, number>(), hotCache = new Map<Environment, number>(); // pure functions of the environment
export function meanSunlight(env: Environment): number {
  const c = sunCache.get(env); if (c !== undefined) return c;
  let t = 0; const n = 2400; for (let i = 0; i < n; i++) t += sunlightAt(env, ((i + 0.5) / n) * 24);
  sunCache.set(env, t / n); return t / n;
}
function hottestOutsideC(env: Environment): number {
  const c = hotCache.get(env); if (c !== undefined) return c;
  let hot = -Infinity; for (let i = 0; i < 240; i++) hot = Math.max(hot, outsideTempC(env, (i / 240) * 24));
  hotCache.set(env, hot); return hot;
}
export const solarPeakKW = (h: Habitat, env: Environment = "orbit") => sized(env)
  ? (designLoadKW(h) * LS.surfaceSizingMargin) / (meanSunlight(env) * atmosphereFactor(env))
  : nominalLoadKW(h) * LS.solarPeakFactor;
export const batteryCapacity = (h: Habitat, env: Environment = "orbit") => (sized(env) ? designLoadKW(h) : nominalLoadKW(h)) * ENVIRONMENTS[env].storageHours;
export const thermalCapacityW = (h: Habitat, env: Environment = "orbit") => {
  const base = Math.max(LS.thermalMaxW, LS.thermalMaxWPerM3 * h.volumeM3);
  if (!sized(env)) return base;
  const hot = hottestOutsideC(env);
  const peak = nominalLoadKW(h) * 1000 + crewHeatW(h) + LS.hullUA_WPerM2K * h.hullAreaM2 * Math.max(0, hot - LS.initialTempC);
  return Math.max(base, LS.surfaceSizingMargin * peak);
};
export const nominalLoadKW = (h: Habitat) => LS.basePowerKW + h.floorAreaM2 * LS.lightingKWPerM2 + LS.o2GenPowerKW + LS.scrubberPowerKW + LS.fansPowerKW + LS.recyclerPowerKW;

export const pressures = (s: LsState, h: Habitat) => {
  const k = (n: number) => (n * R * (s.tempC + 273.15)) / h.volumeM3 / 1000;
  return { o2: k(s.n.o2), co2: k(s.n.co2), n2: k(s.n.n2), total: k(s.n.o2 + s.n.co2 + s.n.n2) };
};
export const hourOf = (s: LsState) => (((s.startHour + s.t / 3600) % 24) + 24) % 24;
// Daylight factor (0–1) on a simple arc: sunrise 06:00, noon overhead, sunset 18:00 (same arc as the 3D sun).
export const daylightAt = (hour: number) => Math.max(0, Math.min(1, Math.sin((Math.PI * (hour - 6)) / 12) * 3));
// Outside temperature the hull exchanges heat with (°C, illustrative): lunar surface swings hard between day
// and night; Mars is cold with a smaller swing; in orbit the sink is cold and constant.
// `solarHour`: the Sun dial from solarHourOf (P0-3), not the crew clock.
export function outsideTempC(env: Environment, solarHour: number): number {
  const d = env === "orbit" ? 0 : sunlightAt(env, solarHour);
  return env === "lunar" ? -150 + 250 * d : env === "mars" ? -80 + 60 * d : env === "earth" ? 8 + 12 * d : -40;
}
const active = (s: LsState, k: SystemKey) => s.systems[k] && !s.shed.includes(k) && !s.failed?.includes(k);
export const isRunning = active;

// Electrical load (kW) of what is running now (thermal control from its last heat flow).
const thermalKW = (s: LsState) => (active(s, "thermal") ? (s.lastThermalW < 0 ? -s.lastThermalW / LS.coolingCOP : s.lastThermalW) / 1000 : 0);
export function loadKW(s: LsState, h: Habitat): number {
  const thermal = thermalKW(s);
  return LS.basePowerKW + h.floorAreaM2 * LS.lightingKWPerM2 + (active(s, "o2Generator") ? LS.o2GenPowerKW : 0) + (active(s, "scrubber") ? LS.scrubberPowerKW : 0) + (active(s, "fans") ? LS.fansPowerKW * (h.perf?.fanPower ?? 1) : 0) + (active(s, "recycler") ? LS.recyclerPowerKW : 0) + thermal;
}
export function generationKW(s: LsState, h: Habitat, env: Environment): number {
  if (s.events.powerFailure) return 0;
  return solarPeakKW(h, env) * sunlightAt(env, solarHourOf(s, env)) * atmosphereFactor(env) * (h.perf?.solar ?? 1);
}

// One fixed step of dt seconds. Pure: returns a new state.
export function step(s0: LsState, h: Habitat, env: Environment, dt = LS.stepS): LsState {
  const s: LsState = { ...s0, n: { ...s0.n }, systems: { ...s0.systems }, shed: [...s0.shed], events: { ...s0.events } };
  const day = dt / 86400, crew = h.crew, met = h.metabolic ?? 1;
  // Crew metabolism.
  s.n.o2 = Math.max(0, s.n.o2 - (crew * met * LS.o2PerCrewKgDay * day) / M.o2);
  s.n.co2 += (crew * met * LS.co2PerCrewKgDay * day) / M.co2;
  const waterUse = crew * LS.waterPerCrewKgDay * day * (h.waterScale ?? 1);
  s.waterKg = Math.max(0, s.waterKg - waterUse);

  // Power: generation and load into the battery; shed (and later restore) systems when it runs out.
  const gen = generationKW(s, h, env), load = loadKW(s, h);
  const cap = batteryCapacity(h, env);
  s.batteryKWh = Math.min(cap, Math.max(0, s.batteryKWh + ((gen - load) * dt) / 3600));
  if (s.batteryKWh <= 0 && gen < load) {
    const next = (s.shedOrder ?? SHED_ORDER).find((k) => s.systems[k] && !s.shed.includes(k));
    if (next) s.shed.push(next);
  } else if (s.shed.length && s.batteryKWh > cap * 0.1) s.shed.pop(); // restore the most recently shed system (hysteresis)

  if (h.zonal) {
    h.zonal.gas(s, h, env, dt, { equipmentW: (load - thermalKW(s)) * 1000 });
    if (active(s, "recycler")) s.waterKg += waterUse * LS.recyclerRecovery;
    s.t += dt;
    return s;
  }
  // O2 generator: proportional to the deficit below the target, up to capacity; uses water.
  const p = pressures(s, h);
  if (active(s, "o2Generator") && s.waterKg > 0) {
    const deficitMol = Math.max(0, molesAt(LS.o2TargetKPa - p.o2, s.tempC, h.volumeM3));
    const maxKg = crew * LS.o2GenCapacityPerCrewKgDay * day * (h.perf?.o2Gen ?? 1);
    const kg = Math.min(maxKg, deficitMol * M.o2, s.waterKg / LS.waterPerKgO2);
    s.n.o2 += kg / M.o2;
    s.waterKg -= kg * LS.waterPerKgO2;
  }
  // CO2 scrubber: removal ∝ ppCO2 (saturating at its half-capacity point), halved without ventilation.
  if (active(s, "scrubber")) {
    const fanShare = active(s, "fans") ? (h.perf?.fans ?? 1) : 0; // M28: weak airflow behaves partly like fans off
    const cap2 = crew * LS.scrubberCapacityPerCrewKgDay * day * (h.perf?.scrubber ?? 1) * (LS.scrubberWithoutFans + (1 - LS.scrubberWithoutFans) * fanShare);
    const kg = Math.min(cap2 * Math.min(1, p.co2 / LS.scrubberHalfKPa), s.n.co2 * M.co2);
    s.n.co2 -= kg / M.co2;
  }
  // Water recycler returns a fraction of the water the crew used.
  if (active(s, "recycler")) s.waterKg += waterUse * LS.recyclerRecovery;
  // Emergency O2 release from the reserve, until the O2 target is reached or the reserve is empty.
  if (s.events.releasing) {
    const kg = Math.min(s.reserveO2Kg, (LS.emergencyReleaseKgPerMin * dt) / 60, Math.max(0, molesAt(LS.o2TargetKPa - pressures(s, h).o2, s.tempC, h.volumeM3)) * M.o2);
    s.reserveO2Kg -= kg;
    s.n.o2 += kg / M.o2;
    if (kg <= 1e-9) s.events.releasing = false;
  }
  // Hull breach: every gas leaks in proportion to its amount.
  if (s.events.breach || h.perf?.leakPerH) {
    const f = Math.exp((-((s.events.breach ? LS.breachFractionPerHour : 0) + (h.perf?.leakPerH ?? 0)) * dt) / 3600);
    s.n = { o2: s.n.o2 * f, co2: s.n.co2 * f, n2: s.n.n2 * f };
  }
  // Heat: crew + electrical load (except thermal control, whose own power is either the heat it delivers
  // or work rejected outside by the heat pump) + hull conduction + thermal control towards the set point.
  const C = LS.thermalMassKJPerKM3 * 1000 * h.volumeM3; // J/K
  const hull = LS.hullUA_WPerM2K * h.hullAreaM2 * (outsideTempC(env, solarHourOf(s, env)) - s.tempC);
  const tcap = thermalCapacityW(h, env) * (h.perf?.thermal ?? 1);
  const ctrl = active(s, "thermal") ? Math.max(-tcap, Math.min(tcap, -LS.thermalGainWPerK * (s.tempC - s.setpointC))) : 0;
  const equipmentW = (load - thermalKW(s)) * 1000;
  s.tempC += ((crew * met * LS.heatPerCrewW + equipmentW + hull + ctrl) * dt) / C;
  s.lastThermalW = ctrl;
  s.t += dt;
  return s;
}

// Advance by `seconds` in fixed steps (the last step may be shorter).
export function advance(s: LsState, h: Habitat, env: Environment, seconds: number): LsState {
  let out = s, left = seconds;
  while (left > 1e-9) { const dt = Math.min(LS.stepS, left); out = step(out, h, env, dt); left -= dt; }
  return out;
}

// STATUS (thresholds are prototype assumptions, not crew-safety limits).
export type Status = "nominal" | "caution" | "unsafe";
export type Reading = { key: string; label: string; value: number; unit: string; status: Status; note: string };
export const LIMITS_LS = {
  o2: { caution: 19, unsafe: 16 },
  // CO₂ caution 0.40 kPa = 3 mmHg, the NASA-STD-3001 Vol. 2 Rev. B [V2 6004] 1-hour average limit (P0, was 0.5).
  // Compared with the instantaneous value here (no 1-h averaging yet). Unsafe 1.0 kPa stays a prototype assumption.
  co2: { caution: 0.4, unsafe: 1.0 }, pressure: { caution: 90, unsafe: 70 },
  temp: { caution: [18, 27], unsafe: [10, 35] }, waterDays: { caution: 3, unsafe: 1 }, battery: { caution: 0.2, unsafe: 0.05 },
  tox: { caution: 1, unsafe: 20 }, // M15 airborne contaminants (mg/m³): prototype assumption, not an exposure standard
};
// M21: the classification limits a caller may pass instead of the prototype defaults (thresholds.ts toLifeLimits builds
// them from the edited thresholds). `pressureHigh` is an optional upper bound on total pressure.
// The mission engine's crew-health model keeps using LIMITS_LS: editing thresholds changes how readings are
// classified and alerted, never the simulated physics or crew health.
export type Limits = typeof LIMITS_LS & { pressureHigh?: { caution: number; unsafe: number } };
const worstOf = (...xs: Status[]): Status => (xs.includes("unsafe") ? "unsafe" : xs.includes("caution") ? "caution" : "nominal");
export const pressureStatus = (kPa: number, L: Limits = LIMITS_LS): Status =>
  worstOf(kPa < L.pressure.unsafe ? "unsafe" : kPa < L.pressure.caution ? "caution" : "nominal",
    L.pressureHigh ? (kPa > L.pressureHigh.unsafe ? "unsafe" : kPa > L.pressureHigh.caution ? "caution" : "nominal") : "nominal");
// M21 (main): the same limits under the name the thresholds editor and missions use.
export type LifeLimits = Limits;
const low = (v: number, l: { caution: number; unsafe: number }): Status => (v < l.unsafe ? "unsafe" : v < l.caution ? "caution" : "nominal");
const high = (v: number, l: { caution: number; unsafe: number }): Status => (v > l.unsafe ? "unsafe" : v > l.caution ? "caution" : "nominal");
const round = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;

export function readings(s: LsState, h: Habitat, env: Environment, limits?: Limits): Reading[] {
  // M15 zonal: gas and temperature readings are those of the worst habitable room (named in the note).
  const w = h.zonal && s.air ? h.zonal.worst(s) : null;
  const p = w ? { o2: w.o2, co2: w.co2, total: w.total } : pressures(s, h), L: Limits = limits ?? h.limits ?? LIMITS_LS, tempC = w ? w.temp : s.tempC;
  const at = (k: keyof ZonalWorst["where"]) => (w ? `; worst room: ${w.where[k]}` : "");
  const waterDays = s.waterKg / Math.max(1e-9, h.crew * LS.waterPerCrewKgDay * (s.systems.recycler && !s.shed.includes("recycler") ? 1 - LS.recyclerRecovery : 1));
  const t = L.temp;
  const tempStatus: Status = tempC < t.unsafe[0] || tempC > t.unsafe[1] ? "unsafe" : tempC < t.caution[0] || tempC > t.caution[1] ? "caution" : "nominal";
  const gen = generationKW(s, h, env), load = loadKW(s, h);
  const out: Reading[] = [
    { key: "o2", label: "Oxygen partial pressure", value: round(p.o2), unit: "kPa", status: low(p.o2, L.o2), note: `caution < ${L.o2.caution}, unsafe < ${L.o2.unsafe} kPa${at("o2")}` },
    { key: "co2", label: "CO₂ partial pressure", value: round(p.co2, 3), unit: "kPa", status: high(p.co2, L.co2), note: `caution > ${L.co2.caution}, unsafe > ${L.co2.unsafe} kPa${at("co2")}` },
    { key: "pressure", label: "Cabin pressure", value: round(p.total, 1), unit: "kPa", status: pressureStatus(p.total, L), note: `caution < ${L.pressure.caution}, unsafe < ${L.pressure.unsafe} kPa${L.pressureHigh ? `, unsafe > ${L.pressureHigh.unsafe} kPa` : ""}${at("pressure")}` },
    { key: "temp", label: "Cabin temperature", value: round(tempC, 1), unit: "°C", status: tempStatus, note: `nominal ${t.caution[0]}–${t.caution[1]} °C${at("temp")}` },
    { key: "water", label: "Water", value: round(s.waterKg, 0), unit: "kg", status: low(waterDays, L.waterDays), note: `≈ ${round(waterDays, 1)} days at the current net use` },
    { key: "power", label: "Battery", value: round((s.batteryKWh / batteryCapacity(h, env)) * 100, 0), unit: "%", status: low(s.batteryKWh / batteryCapacity(h, env), L.battery), note: `generation ${round(gen, 1)} kW, load ${round(load, 1)} kW; storage ${ENVIRONMENTS[env].storageHours} h of ${SURFACE_SIZED.includes(env) ? "design" : "nominal"} load` },
    { key: "ventilation", label: "Ventilation", value: active(s, "fans") ? 1 : 0, unit: "", status: active(s, "fans") ? "nominal" : "caution", note: active(s, "fans") ? "fans running" : w ? "fans off: rooms exchange air only through open doors" : "fans off: CO₂ removal halved" },
  ];
  if (w) out.push({ key: "tox", label: "Airborne contaminants", value: round(w.tox, 1), unit: "mg/m³", status: high(w.tox, L.tox), note: `smoke or chemical (prototype index); caution > ${L.tox.caution}, unsafe > ${L.tox.unsafe} mg/m³${at("tox")}` });
  return out;
}
export const overall = (rs: Reading[]): Status => (rs.some((r) => r.status === "unsafe") ? "unsafe" : rs.some((r) => r.status === "caution") ? "caution" : "nominal");

// Net rates per hour at the current state (measured by stepping a copy for one minute). Gas rates are the
// mass balance at the current temperature (a short temperature swing would otherwise dominate them); the
// temperature has its own rate. Thermal control is proportional-only, so it settles slightly off its set point.
export function ratesPerHour(s: LsState, h: Habitat, env: Environment) {
  const a = pressures(s, h), n = advance(s, h, env, 60), b = pressures({ ...n, tempC: s.tempC }, h);
  const k = 60; // per minute → per hour
  return { o2KPa: (b.o2 - a.o2) * k, co2KPa: (b.co2 - a.co2) * k, pressureKPa: (b.total - a.total) * k, tempC: (n.tempC - s.tempC) * k, waterKg: (n.waterKg - s.waterKg) * k, batteryKWh: (n.batteryKWh - s.batteryKWh) * k };
}

// Hours until a reading crosses its unsafe limit at the current rate (null = not heading there).
export function hoursToUnsafe(s: LsState, h: Habitat, env: Environment, limits?: Limits): Partial<Record<"o2" | "co2" | "pressure" | "battery" | "water", number>> {
  const p = pressures(s, h), r = ratesPerHour(s, h, env), L: Limits = limits ?? h.limits ?? LIMITS_LS, out: Partial<Record<"o2" | "co2" | "pressure" | "battery" | "water", number>> = {};
  const until = (v: number, limit: number, rate: number, falling: boolean) => (falling ? (rate < -1e-9 && v > limit ? (v - limit) / -rate : undefined) : rate > 1e-9 && v < limit ? (limit - v) / rate : undefined);
  const set = (k: keyof typeof out, v: number | undefined) => { if (v !== undefined) out[k] = round(v, 1); };
  // O2 is regulated while the generator runs (and has water): no forecast for a held quantity.
  if (!(active(s, "o2Generator") && s.waterKg > 0)) set("o2", until(p.o2, L.o2.unsafe, r.o2KPa, true));
  set("co2", until(p.co2, L.co2.unsafe, r.co2KPa, false));
  set("pressure", until(p.total, L.pressure.unsafe, r.pressureKPa, true));
  set("battery", until(s.batteryKWh, batteryCapacity(h, env) * L.battery.unsafe, r.batteryKWh, true));
  set("water", until(s.waterKg, h.crew * LS.waterPerCrewKgDay * L.waterDays.unsafe, r.waterKg, true));
  return out;
}
