import type { Category, DailyTrip, ZoneType } from "./types";

// PROTOTYPE ASSUMPTIONS — every number here is a hackathon design heuristic chosen by the team.
// None of them come from NASA, ESA or any flight-safety standard. Edit freely.
export const ASSUMPTIONS = {
  gridStep: 0.5, // m, editor snap step and egress search step
  minPassageWidth: 1.0, // m, a crew member is modelled as a 1 m × 1 m square moving through free floor
  exitClearanceDepth: 1.5, // m, keep-clear area in front of each exit
  doorWidth: 1.0, // m, width of a zone's door opening
  walkingSpeed: 1.0, // m/s, unhurried walking pace used for travel-time estimates
  responseTime: 30, // s, time from alarm until crew start moving (group estimate only)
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
  categoryMax: { geometry: 25, space: 20, adjacency: 15, noise: 15, egress: 25 } as Record<Category, number>,
  deduction: { error: 15, warning: 5, info: 0 },
};

export type Assumptions = typeof ASSUMPTIONS;

export function volumeTarget(days: number, a: Assumptions = ASSUMPTIONS): number {
  return a.volumeTargets.find((t) => days <= t.maxDays)!.target;
}
