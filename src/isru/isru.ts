import { ENVIRONMENTS, LS, type Environment } from "../sim/lifeSupport";

// ISRU PLANNING (M30c, pure). ESTIMATES. How much oxygen and water the crew must make up each day, and what a
// local-resource plant would need (soil dug, power, plant mass) to supply it, against bringing it from Earth.
//  physics:    water is 8/9 oxygen by mass; electrolysis minimum 15.9 MJ/kg H₂O = 4.41 kWh/kg (286 kJ/mol).
//  literature: lunar polar ice ~5.6 wt % at the LCROSS impact site (Colaprete et al. 2010);
//              MOXIE on Perseverance made up to ~10 g/h of O₂ from Mars CO₂ (Hoffman et al. 2022), using a few hundred W.
//  prototype:  everything else (yields, plant energy and mass, losses), labelled as team values.
export const ISRU = {
  o2InWater: 8 / 9,                 // physics
  electrolysisMinKWhPerKg: 4.41,    // physics, per kg of water split
  electrolysisEff: 0.7,             // prototype
  leakAirKgDay: 0.2,                // prototype: cabin air leaking out per day
  evaAirLossKg: 0.6,                // prototype: air not recovered per airlock cycle
  o2ShareOfAir: 0.21,               // physics (by volume; close enough by mass for a makeup estimate)
  powerKgPerKW: 60,                 // prototype: solar array + storage + cabling per kW of continuous power
} as const;

export type Product = "water" | "o2";
export type Process = { id: string; label: string; env: Environment; product: Product; gradeOrYield: number; kWhPerKg: number; plantKgPerKgDay: number; source: string; kinds: string };
export const PROCESSES: Process[] = [
  { id: "polarIce", label: "Polar ice mining (water)", env: "lunar", product: "water", gradeOrYield: 0.056, kWhPerKg: 10, plantKgPerKgDay: 150,
    source: "Ice grade 5.6 wt % (LCROSS, Colaprete et al. 2010). Energy and plant mass: team values.", kinds: "grade: published · energy, mass: team" },
  { id: "ilmenite", label: "Hydrogen reduction of regolith (O₂)", env: "lunar", product: "o2", gradeOrYield: 0.015, kWhPerKg: 30, plantKgPerKgDay: 300,
    source: "O₂ yield ~1–3 % of mare regolith mass (team pick 1.5 %), energy and plant mass: team values.", kinds: "team values" },
  { id: "moxie", label: "CO₂ electrolysis, MOXIE-type (O₂)", env: "mars", product: "o2", gradeOrYield: 0, kWhPerKg: 15, plantKgPerKgDay: 200,
    source: "MOXIE demo up to ~10 g/h (Hoffman et al. 2022). Full-scale energy 15 kWh/kg and plant mass: team values (demo unit was far less efficient).", kinds: "demo: published · scale-up: team" },
  { id: "marsIce", label: "Ground ice mining (water)", env: "mars", product: "water", gradeOrYield: 0.3, kWhPerKg: 8, plantKgPerKgDay: 150,
    source: "Mid-latitude ground ice; 30 % ice by mass is a team pick (some sites are near-pure ice). Energy and plant mass: team values.", kinds: "team values" },
];

export type IsruSettings = { crew: number; days: number; evasPerWeek: number; coverage: number; waterProcess: string | null; o2Process: string | null };

export type Demand = { o2KgDay: number; waterMakeupKgDay: number; waterForO2KgDay: number; o2Parts: { label: string; kg: number }[] };
export function demand(crew: number, evasPerWeek: number): Demand {
  const metabolic = crew * LS.o2PerCrewKgDay, leak = ISRU.leakAirKgDay * ISRU.o2ShareOfAir, eva = (evasPerWeek / 7) * ISRU.evaAirLossKg * ISRU.o2ShareOfAir;
  const o2 = metabolic + leak + eva, waterMakeup = crew * LS.waterPerCrewKgDay * (1 - LS.recyclerRecovery);
  return { o2KgDay: o2, waterMakeupKgDay: waterMakeup, waterForO2KgDay: o2 / ISRU.o2InWater,
    o2Parts: [{ label: "Breathing", kg: metabolic }, { label: "Cabin leaks", kg: leak }, { label: "Airlock cycles", kg: eva }] };
}

export type PlantRow = { process: Process; productKgDay: number; o2CoveredKgDay: number; waterCoveredKgDay: number; soilTDay: number; kW: number; arrayKW: number; plantKg: number; powerKg: number; paybackDays: number };
export type IsruPlan = { demand: Demand; carriedNoIsruKg: number; plants: PlantRow[]; carriedWithIsruKg: number; isruHardwareKg: number; savedKg: number; note: string };

export function plan(env: Environment, set: IsruSettings): IsruPlan {
  const d = demand(set.crew, set.evasPerWeek), cov = Math.max(0, Math.min(1, set.coverage));
  const sun = ENVIRONMENTS[env].sunlitFraction || 1;
  // Without ISRU: bring the water makeup and the water that becomes O₂ (the O₂ generator splits water).
  const perDayNoIsru = d.waterMakeupKgDay + d.waterForO2KgDay;
  const water = PROCESSES.find((p) => p.id === set.waterProcess && p.env === env) ?? null, o2 = PROCESSES.find((p) => p.id === set.o2Process && p.env === env) ?? null;
  const plants: PlantRow[] = [];
  let o2Left = d.o2KgDay * cov, waterLeft = d.waterMakeupKgDay * cov;
  if (o2) { // direct O₂ process covers the O₂ need
    const kg = o2Left; plants.push(row(o2, kg, kg, 0, sun)); o2Left = 0;
  }
  if (water) { // water process covers water makeup and, if no O₂ process, the water split for O₂
    const forO2 = o2Left / ISRU.o2InWater, kg = waterLeft + forO2;
    const r = row(water, kg, o2Left, waterLeft, sun);
    r.kW += (forO2 * ISRU.electrolysisMinKWhPerKg / ISRU.electrolysisEff) / 24; r.arrayKW = r.kW / sun; r.powerKg = r.arrayKW * ISRU.powerKgPerKW;
    r.paybackDays = (r.plantKg + r.powerKg) / Math.max(1e-9, kg);
    plants.push(r); o2Left = 0; waterLeft = 0;
  }
  const covered = plants.reduce((t, p) => t + p.o2CoveredKgDay / ISRU.o2InWater + p.waterCoveredKgDay, 0);
  const carriedPerDay = Math.max(0, perDayNoIsru - covered);
  const hardware = plants.reduce((t, p) => t + p.plantKg + p.powerKg, 0);
  return { demand: d, carriedNoIsruKg: perDayNoIsru * set.days, plants, carriedWithIsruKg: carriedPerDay * set.days, isruHardwareKg: hardware,
    savedKg: perDayNoIsru * set.days - (carriedPerDay * set.days + hardware),
    note: env === "lunar" ? "Polar ice exists only in permanently shadowed craters near the poles; regolith reduction works anywhere." : env === "mars" ? "Mars nitrogen and argon (~4.6 % of the air) could also replace leaked buffer gas; not modelled." : "" };
}
function row(p: Process, productKgDay: number, o2: number, water: number, sun: number): PlantRow {
  const kW = (productKgDay * p.kWhPerKg) / 24, arrayKW = kW / sun, plantKg = productKgDay * p.plantKgPerKgDay, powerKg = arrayKW * ISRU.powerKgPerKW;
  return { process: p, productKgDay, o2CoveredKgDay: o2, waterCoveredKgDay: water, soilTDay: p.gradeOrYield > 0 ? productKgDay / p.gradeOrYield / 1000 : 0, kW, arrayKW, plantKg, powerKg,
    paybackDays: (plantKg + powerKg) / Math.max(1e-9, o2 / ISRU.o2InWater + water) }; // days of avoided Earth supply to repay the hardware
}
export const processesFor = (env: Environment) => PROCESSES.filter((p) => p.env === env);
