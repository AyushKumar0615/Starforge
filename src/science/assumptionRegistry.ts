import { ASSUMPTIONS } from "../domain/assumptions";
import { CREW_RESPONSE_S, FIRE, HUGGETT_J_PER_KG_O2 } from "../domain/hazards";
import { MISSION } from "../mission/mission";
import { PHYS } from "../sim/atmosphere";
import { ENVIRONMENTS, LS } from "../sim/lifeSupport";
import { SHIELD } from "../shielding/shielding";

// ASSUMPTION REGISTRY (M24, pure). Every model constant that drives a result, with where it comes from and an
// uncertainty range. Values are READ from the live constants (never copied), so this list cannot drift from the
// code. Kinds:
//  - "physics":    a physical law or exact quantity (stoichiometry, orbital periods). High confidence.
//  - "literature": a published value with a citation in `source`.
//  - "standard":   a value stated in a cited standard.
//  - "prototype":  a team assumption for plausible orders of magnitude. Not validated.
// `range` is the band the Monte Carlo analysis (M29) samples. For prototype values it is a TEAM-CHOSEN band
// (stated as such), not a measured uncertainty.

export type AssumptionKind = "physics" | "literature" | "standard" | "prototype";
export type Assumption = {
  id: string; label: string; value: number; unit: string; kind: AssumptionKind; source: string;
  range: [number, number]; rangeSource: string; usedBy: string; toCheck?: string;
};

const TEAM_BAND = "Team-chosen band for sensitivity analysis, not a measured uncertainty.";
const band = (v: number, lo: number, hi: number): [number, number] => [round(v * lo), round(v * hi)];
const round = (v: number) => Math.round(v * 1e4) / 1e4;
const BVAD = "NASA/TP-2015-218570/REV2 (BVAD, 2022)";

export function assumptionRegistry(): Assumption[] {
  return [
    { id: "ls.o2PerCrew", label: "Crew O₂ consumption", value: LS.o2PerCrewKgDay, unit: "kg/crew-day", kind: "prototype", source: "Team value (life-support model, M12).",
      range: band(LS.o2PerCrewKgDay, 0.8, 1.25), rangeSource: TEAM_BAND, usedBy: "Life support, missions", toCheck: `Compare with ${BVAD} metabolic tables (not yet transcribed).` },
    { id: "ls.co2PerCrew", label: "Crew CO₂ production", value: LS.co2PerCrewKgDay, unit: "kg/crew-day", kind: "prototype", source: "Team value (life-support model, M12).",
      range: band(LS.co2PerCrewKgDay, 0.8, 1.25), rangeSource: TEAM_BAND, usedBy: "Life support, missions, drills", toCheck: `Compare with ${BVAD} metabolic tables (not yet transcribed).` },
    { id: "ls.waterPerCrew", label: "Crew water use", value: LS.waterPerCrewKgDay, unit: "kg/crew-day", kind: "prototype", source: "Team value (life-support model, M12).",
      range: band(LS.waterPerCrewKgDay, 0.7, 1.5), rangeSource: TEAM_BAND, usedBy: "Life support, logistics", toCheck: `Compare with ${BVAD} water tables (not yet transcribed).` },
    { id: "ls.heatPerCrew", label: "Crew metabolic heat", value: LS.heatPerCrewW, unit: "W/crew", kind: "prototype", source: "Team value (life-support model, M12).",
      range: band(LS.heatPerCrewW, 0.8, 1.4), rangeSource: TEAM_BAND, usedBy: "Thermal balance" },
    { id: "ls.waterPerKgO2", label: "Water used per kg O₂ by electrolysis", value: LS.waterPerKgO2, unit: "kg/kg", kind: "physics", source: "Stoichiometry 2 H₂O → 2 H₂ + O₂ (36 g water per 32 g O₂).",
      range: [LS.waterPerKgO2, LS.waterPerKgO2 * 1.1], rangeSource: "Upper end allows 10 % process losses (team band).", usedBy: "Life support" },
    { id: "ls.scrubberCapacity", label: "CO₂ scrubber capacity", value: LS.scrubberCapacityPerCrewKgDay, unit: "kg/crew-day", kind: "prototype", source: "Team value; not tied to any real scrubber curve.",
      range: band(LS.scrubberCapacityPerCrewKgDay, 0.6, 1.2), rangeSource: TEAM_BAND, usedBy: "Life support, drills" },
    { id: "ls.o2GenCapacity", label: "O₂ generator capacity", value: LS.o2GenCapacityPerCrewKgDay, unit: "kg/crew-day", kind: "prototype", source: "Team value.",
      range: band(LS.o2GenCapacityPerCrewKgDay, 0.7, 1.2), rangeSource: TEAM_BAND, usedBy: "Life support" },
    { id: "ls.recyclerRecovery", label: "Water recycler recovery", value: LS.recyclerRecovery, unit: "fraction", kind: "prototype", source: "Team value.",
      range: [0.7, 0.98], rangeSource: TEAM_BAND, usedBy: "Life support, logistics" },
    { id: "ls.hullUA", label: "Hull heat-loss coefficient", value: LS.hullUA_WPerM2K, unit: "W/(m²·K)", kind: "prototype", source: "Team value for a multi-layer-insulated hull.",
      range: band(LS.hullUA_WPerM2K, 0.5, 3), rangeSource: TEAM_BAND, usedBy: "Thermal balance" },
    { id: "ls.solarPeak", label: "Solar array size, orbit/Earth (× nominal load)", value: LS.solarPeakFactor, unit: "×", kind: "prototype", source: "Team sizing rule (Moon/Mars use the surface sizing margin).",
      range: band(LS.solarPeakFactor, 0.6, 1.2), rangeSource: TEAM_BAND, usedBy: "Power" },
    { id: "ls.surfaceMargin", label: "Moon/Mars sizing margin (array, storage, cooling)", value: LS.surfaceSizingMargin, unit: "×", kind: "prototype", source: "Team value on the energy and heat balance (lifeSupport.ts SURFACE SIZING).",
      range: [1, 1.5], rangeSource: TEAM_BAND, usedBy: "Power and thermal sizing on the Moon and Mars" },
    { id: "ls.breach", label: "Lumped breach gas loss", value: LS.breachFractionPerHour, unit: "fraction/h", kind: "prototype", source: "Team value (sandbox model). Physics missions use the orifice model instead.",
      range: band(LS.breachFractionPerHour, 0.2, 5), rangeSource: TEAM_BAND, usedBy: "Life-support sandbox" },
    { id: "phys.breachHole", label: "Reference breach hole", value: PHYS.breachCm2, unit: "cm²", kind: "prototype", source: "Team scenario choice (≈ 16 mm hole).",
      range: [0.5, 10], rangeSource: TEAM_BAND, usedBy: "Physics missions, drills" },
    { id: "phys.discharge", label: "Orifice discharge coefficient", value: PHYS.dischargeCoeff, unit: "–", kind: "literature", source: "Textbook value for a sharp-edged orifice (≈ 0.6).",
      range: [0.55, 0.7], rangeSource: "Typical textbook spread for sharp-edged orifices.", usedBy: "Breach physics" },
    { id: "env.lunarDay", label: "Lunar Sun cycle", value: ENVIRONMENTS.lunar.sunCycleH, unit: "h", kind: "physics", source: "Synodic month 29.53 d (non-polar site).",
      range: [ENVIRONMENTS.lunar.sunCycleH, ENVIRONMENTS.lunar.sunCycleH], rangeSource: "Exact.", usedBy: "Power" },
    { id: "env.lunarStorage", label: "Lunar energy storage", value: ENVIRONMENTS.lunar.storageHours, unit: "h of design load", kind: "prototype", source: "Team sizing rule (longest night + 25 %).",
      range: [360, 540], rangeSource: TEAM_BAND, usedBy: "Power" },
    { id: "fire.heat", label: "Reference cabin fire", value: FIRE.heatW, unit: "W", kind: "prototype", source: "Team scenario (small furnishing or equipment fire).",
      range: [5000, 50000], rangeSource: TEAM_BAND, usedBy: "Fire drills, missions" },
    { id: "fire.huggett", label: "Heat per kg O₂ consumed", value: HUGGETT_J_PER_KG_O2, unit: "J/kg", kind: "literature", source: "Huggett, Fire and Materials 4 (1980) 61–65.",
      range: [12.6e6, 13.6e6], rangeSource: "Huggett's stated spread (≈ ±5 %).", usedBy: "Fire O₂ use" },
    { id: "crew.response", label: "Crew response time", value: CREW_RESPONSE_S, unit: "s", kind: "prototype", source: "Team value (hazards.ts).",
      range: [10, 90], rangeSource: TEAM_BAND, usedBy: "Evacuation estimate, drills" },
    { id: "crew.walk", label: "Walking speed", value: ASSUMPTIONS.walkingSpeed, unit: "m/s", kind: "prototype", source: "Team value (unhurried pace).",
      range: [0.6, 1.3], rangeSource: TEAM_BAND, usedBy: "Evacuation" },
    { id: "crew.headway", label: "Exit headway", value: ASSUMPTIONS.exitHeadway, unit: "s/person", kind: "prototype", source: "Team value.",
      range: [0.5, 3], rangeSource: TEAM_BAND, usedBy: "Evacuation estimate" },
    { id: "egr.target", label: "Group evacuation target", value: ASSUMPTIONS.evacuationTarget, unit: "s", kind: "prototype", source: "Team target (EGR-06).",
      range: [ASSUMPTIONS.evacuationTarget, ASSUMPTIONS.evacuationTarget], rangeSource: "A design target, not an uncertain input.", usedBy: "Audit" },
    { id: "egr.passage", label: "Minimum passage width", value: ASSUMPTIONS.minPassageWidth, unit: "m", kind: "prototype", source: "Team value (1 m crew square).",
      range: [0.8, 1.2], rangeSource: TEAM_BAND, usedBy: "Audit routes" },
    { id: "ops.mtbf", label: "Equipment mean time between failures", value: MISSION.ops.mtbfDays, unit: "days", kind: "prototype", source: "Team value, same for every system.",
      range: [30, 365], rangeSource: TEAM_BAND, usedBy: "Mission random failures" },
    { id: "ops.food", label: "Food per crew member", value: MISSION.ops.foodPerCrewKgDay, unit: "kg/crew-day", kind: "prototype", source: "Team value.",
      range: band(MISSION.ops.foodPerCrewKgDay, 0.8, 1.2), rangeSource: TEAM_BAND, usedBy: "Mission logistics" },
    { id: "rad.hull", label: "Hull areal density", value: SHIELD.hullGcm2, unit: "g/cm²", kind: "prototype", source: "Team value (shell + MMOD + outfitting).",
      range: [5, 20], rangeSource: TEAM_BAND, usedBy: "Radiation shielding (M27a)" },
    { id: "rad.regolith", label: "Regolith bulk density", value: SHIELD.regolithGcm3, unit: "g/cm³", kind: "literature", source: "Lunar Sourcebook (Carrier et al. 1991), top ~30 cm.",
      range: [1.3, 1.8], rangeSource: "Lunar Sourcebook depth profile.", usedBy: "Radiation shielding cover" },
    { id: "rad.marsAtmos", label: "Mars atmosphere overhead", value: SHIELD.marsAtmosGcm2, unit: "g/cm²", kind: "literature", source: "Hassler et al. 2014 (MSL RAD, Gale crater).",
      range: [15, 25], rangeSource: "Varies with season and site elevation.", usedBy: "Radiation shielding on Mars" },
    { id: "rad.shelter", label: "Storm shelter target", value: SHIELD.shelterTargetGcm2, unit: "g/cm²", kind: "prototype", source: "Team value; not a NASA limit.",
      range: [10, 40], rangeSource: TEAM_BAND, usedBy: "Radiation shielding" },
  ];
}

export const KIND_LABEL: Record<AssumptionKind, string> = { physics: "Physics", literature: "Published", standard: "Standard", prototype: "Team assumption" };
export function assumptionSummary(list = assumptionRegistry()): Record<AssumptionKind, number> {
  const out: Record<AssumptionKind, number> = { physics: 0, literature: 0, standard: 0, prototype: 0 };
  for (const a of list) out[a.kind]++;
  return out;
}
