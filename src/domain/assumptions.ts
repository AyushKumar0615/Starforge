import type { Category, DailyTrip, ZoneType } from "./types";
import { CREW_RESPONSE_S, FIRE } from "./hazards";

// PROTOTYPE ASSUMPTIONS — every number here is a hackathon design heuristic chosen by the team.
// None of them come from NASA, ESA or any flight-safety standard. These are the defaults; most can be
// changed in the app (M21 Thresholds panel, src/thresholds.ts) without editing code.
export const ASSUMPTIONS = {
  gridStep: 0.5, // m, editor snap step and egress search step
  minPassageWidth: 1.0, // m, a crew member is modelled as a 1 m × 1 m square moving through free floor
  exitClearanceDepth: 1.5, // m, keep-clear area in front of each exit
  doorWidth: 1.0, // m, default clear width of a zone's door opening (a door may set its own, M11)
  accessibleDoorWidth: 0.9, // m, doors narrower than this get an accessibility warning (ACC-01, M11)
  selfClosingDelay: 3, // s added to a route that starts through a self-closing door (M11)
  walkingSpeed: 1.0, // m/s, unhurried walking pace used for travel-time estimates
  responseTime: CREW_RESPONSE_S, // s, time from alarm until crew start moving (group estimate and drill; hazards.ts)
  exitHeadway: 1.0, // s per person, queueing time through the exit opening (group estimate only)
  evacuationTarget: 120, // s, group evacuation estimate above this is a warning (EGR-06)
  adjacencyDistance: 1.0, // m, zones closer than this (edge to edge) count as neighbours
  noiseSeparation: 2.0, // m, minimum edge-to-edge gap between quiet and noisy zones
  sleepAreaPerCrew: 2.5, // m² of sleep zone per crew member
  storageAreaPerCrewDay: 0.01, // m² of storage per crew member per mission day
  // Habitable volume per crew member, stepped by mission length.
  volumeTargets: [
    { maxDays: 30, target: 10 },
    { maxDays: 180, target: 20 },
    { maxDays: Infinity, target: 25 },
  ],
  volumeErrorRatio: 0.75, // below 75% of target is an error, below 100% a warning
  conflictPairs: [
    ["food", "hygiene"],
    ["food", "medical"],
  ] as [ZoneType, ZoneType][],
  quietZones: ["sleep", "work", "medical"] as ZoneType[],
  noisyZones: ["exercise"] as ZoneType[],
  // DAILY TRIPS — a team guess for the optimizer's daily-walking metric, NOT researched data.
  // Users can edit a per-layout copy (HabitatScenario.dailyTrips).
  dailyTrips: [
    { a: "sleep", b: "hygiene", perCrewPerDay: 3 },
    { a: "sleep", b: "food", perCrewPerDay: 3 },
    { a: "food", b: "work", perCrewPerDay: 2 },
    { a: "work", b: "storage", perCrewPerDay: 2 },
    { a: "sleep", b: "exercise", perCrewPerDay: 1 },
    { a: "work", b: "medical", perCrewPerDay: 0.2 },
  ] as DailyTrip[],
  marginFactor: 1.25, // optimizer prefers noise/adjacency gaps of 1.25 × their threshold (soft margin)
  // SCORE POLICY (P0-1). Every category is scored, including "structure" (storey consistency STR-*, structural
  // screening, pressure boundaries PRE-*, module geometry MOD-03), so a structural or pressure finding costs points.
  // Before P0 structure had max 0 and was never scored. The maxima still add up to 100.
  categoryMax: { geometry: 20, space: 15, adjacency: 10, noise: 10, egress: 25, structure: 20 } as Record<Category, number>,
  // While the status is UNSAFE (any error finding) the score is capped here, so score and status never disagree.
  unsafeScoreCap: 49,
  // MULTI-STOREY (M9) — prototype assumptions, not structural or evacuation standards.
  minSlabThickness: 0.2, // m, minimum gap between one floor's clear height and the next floor surface
  // Vertical travel as an equivalent walking distance per metre of height climbed or descended.
  stairDistancePerMetre: 2.0, // m per m of rise (stairs)
  ladderDistancePerMetre: 4.0, // m per m of rise (emergency ladders are slower)
  // Elevators and utility shafts are never evacuation routes in this model (they block floor space instead).
  safety: {
    occupiedLoadKgM2: 25,
    floorLoadLimitKgM2: 150,
    roomLoadLimitKgM2: 300,
    loadEccentricityRatio: 0.35,
    maxSupportReachM: 3,
    maxSupportSpacingM: 6,
    supportSampleM: 0.5,
    minJunctionWidthM: 1.2,
    maxJunctionSpanM: 6,
    pressureExposureKPa: 1,
    smokeExposureMgM3: 1,
    powerHours: 24,
    eventMinutes: 15,
  },
  drill: {
    // Fire size, smoke and O₂ use come from hazards.ts (FIRE); O₂ use follows the heat by Huggett's rule.
    // Crew response time is ASSUMPTIONS.responseTime (one value for the audit estimate and the drill).
    stepS: 10, maxMinutes: 120, startHour: 12, fireGrowthS: 90, fireHeatW: FIRE.heatW, smokeMgS: FIRE.smokeMgS,
    extinguishO2KPa: 15, failedDoorExchangeM3s: 0.08,
    walkingMps: 1, passagePeoplePerS: 0.65, exitPeoplePerS: 1,
    temperatureRiseC: 5,
  },
  control: {
    crewHealthCritical: 45, crewHealthWarning: 70, fatigueWarning: 75, // simulated percentages
    reserveMarginDays: 3, telemetryStaleS: 2, comparisonHours: 6,
  },
  deduction: { error: 15, warning: 5, info: 0 },
};

export type Assumptions = typeof ASSUMPTIONS;

export function volumeTarget(days: number, a: Assumptions = ASSUMPTIONS): number {
  return a.volumeTargets.find((t) => days <= t.maxDays)!.target;
}
