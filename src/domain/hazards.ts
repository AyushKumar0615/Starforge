// SHARED HAZARD AND CREW-RESPONSE CONSTANTS (P0-6 / PH-03). One value per physical quantity, used by the audit's
// group evacuation estimate, the timed drill, the mission engine (lumped and zonal fire) and the resilience
// comparison, so every panel gives the same answer for the same event. Editable thresholds (M21) should read
// and override these rather than add a second copy. PROTOTYPE ASSUMPTIONS unless a source is given.

// Oxygen-consumption calorimetry (Huggett's rule): about 13.1 MJ of heat is released per kg of O₂ consumed,
// nearly independent of the fuel. Source: C. Huggett, "Estimation of rate of heat release by means of oxygen
// consumption measurements", Fire and Materials 4 (1980) 61–65.
export const HUGGETT_J_PER_KG_O2 = 13.1e6;
// O₂ a fire of `heatW` consumes (kg/h) by Huggett's rule.
export const fireO2KgPerH = (heatW: number) => (heatW / HUGGETT_J_PER_KG_O2) * 3600;

// The reference cabin fire: 20 kW (a small furnishing or equipment fire), ≈ 5.50 kg O₂ per hour.
export const FIRE = {
  heatW: 20_000,
  o2KgPerH: fireO2KgPerH(20_000),
  co2KgPerKgO2: 44 / 32, // complete combustion of carbon: 1 mol CO₂ per mol O₂
  smokeMgS: 50, // soot into the burning room (prototype index)
};

// Time from the alarm until the crew start moving, in every evacuation model (audit estimate and drill).
// Prototype assumption: the larger of the two earlier values (30 s audit, 10 s drill) was kept as the cautious one.
export const CREW_RESPONSE_S = 30;
