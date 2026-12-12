import { ASSUMPTIONS, volumeTarget, type Assumptions } from "../domain/assumptions";
import { floorArea } from "../domain/envelope";
import { round } from "../domain/geometry";
import { ZONE_TYPES, type HabitatScenario, type ZoneType } from "../domain/types";
import { LIMITS } from "../domain/validate";
import type { Environment } from "../sim/lifeSupport";

// MISSION REQUIREMENTS (Design Intelligence, D1). Everything the generator and the evaluation read from the
// user. Defaults come from the current design and from ASSUMPTIONS (the project's own prototype heuristics);
// nothing here is an aerospace standard.

export type DesignPriority = "safety" | "volume" | "resource" | "balanced";
export const PRIORITY_LABEL: Record<DesignPriority, string> = { safety: "Safety-first", volume: "Volume efficiency", resource: "Resource efficiency", balanced: "Balanced design" };

export type DesignRequirements = {
  // Mission parameters (user-configurable)
  crewSize: number;
  missionDurationDays: number;
  destination: Environment;
  maxWidthM: number; // available footprint (the generator never exceeds it)
  maxLengthM: number;
  clearHeightM: number;
  // Hard constraints (user-configurable thresholds; defaults are project assumptions)
  minVolumePerCrewM3: number;
  requiredZones: ZoneType[];
  maxGroupEvacuationS: number;
  enforceSeparation: boolean; // noise / neighbour conflicts become hard constraints
  maxPowerKW: number | null; // null = not constrained
  maxWaterKgDay: number | null;
  // Generation options and optimization preferences
  allowSecondaryExit: boolean;
  priority: DesignPriority;
  seed: number;
};

// Where a value comes from, shown next to every field.
export type Source = "requirement" | "assumption" | "hard" | "preference";
export const SOURCE_LABEL: Record<Source, string> = { requirement: "Requirement", assumption: "Project assumption", hard: "Hard constraint", preference: "Preference" };

// Why the generator cannot work on a project (null = supported). The existing optimizer models one floor with
// its own exterior exits; storeys and modules are not resized or repacked by this generator.
export function designSupport(s: HabitatScenario): string | null {
  if (s.modules?.length) return "This project has attached modules. Design Intelligence generates single-module habitats in this version; module topology is not varied, so it is turned off rather than ignoring the other modules.";
  if (s.building && (s.building.floors.length || s.building.connections.length)) return "This project has several storeys or vertical connections. Design Intelligence generates single-floor habitats in this version (the layout optimizer it builds on is single-floor), so it is turned off rather than ignoring the other storeys.";
  return null;
}

export function defaultRequirements(s: HabitatScenario, destination: Environment = "lunar", a: Assumptions = ASSUMPTIONS): DesignRequirements {
  return {
    crewSize: s.crewSize,
    missionDurationDays: s.missionDurationDays,
    destination,
    maxWidthM: s.habitat.width,
    maxLengthM: s.habitat.length,
    clearHeightM: s.habitat.clearHeight,
    minVolumePerCrewM3: volumeTarget(s.missionDurationDays, a),
    requiredZones: [...ZONE_TYPES],
    maxGroupEvacuationS: a.evacuationTarget,
    enforceSeparation: false,
    maxPowerKW: null,
    maxWaterKgDay: null,
    allowSecondaryExit: true,
    priority: "balanced",
    seed: 1,
  };
}

// Available pressurised volume of the footprint the user allows (same envelope formula as the audit).
export const availableVolumeM3 = (shape: HabitatScenario["habitat"]["shape"], r: Pick<DesignRequirements, "maxWidthM" | "maxLengthM" | "clearHeightM">) =>
  round(floorArea({ shape, width: r.maxWidthM, length: r.maxLengthM }) * r.clearHeightM);

export function requirementProblems(r: DesignRequirements, s: HabitatScenario): string[] {
  const p: string[] = [];
  const num = (v: number, lo: number, hi: number, label: string) => { if (!Number.isFinite(v) || v < lo || v > hi) p.push(`${label} must be between ${lo} and ${hi}.`); };
  num(r.crewSize, 1, LIMITS.crew, "Crew size");
  if (!Number.isInteger(r.crewSize)) p.push("Crew size must be a whole number.");
  num(r.missionDurationDays, 1, LIMITS.missionDays, "Mission duration");
  num(r.maxWidthM, 2, LIMITS.habitatSide, "Available width");
  num(r.maxLengthM, 2, LIMITS.habitatSide, "Available length");
  num(r.clearHeightM, 1.8, LIMITS.clearHeight, "Clear height");
  num(r.minVolumePerCrewM3, 0, 1000, "Minimum volume per crew member");
  num(r.maxGroupEvacuationS, 1, 3600, "Maximum group evacuation time");
  if (r.maxPowerKW !== null) num(r.maxPowerKW, 0.1, 10000, "Power limit");
  if (r.maxWaterKgDay !== null) num(r.maxWaterKgDay, 0.1, 100000, "Water limit");
  if (!Number.isInteger(r.seed) || r.seed < 0 || r.seed > 1_000_000) p.push("Seed must be a whole number from 0 to 1 000 000.");
  if (s.habitat.shape === "cylinder" && r.maxWidthM !== r.maxLengthM) p.push("A cylindrical hull needs equal width and length (its diameter).");
  const widest = Math.max(0, ...s.zones.map((z) => Math.min(z.rect.width, z.rect.length)));
  if (widest > Math.min(r.maxWidthM, r.maxLengthM)) p.push(`The available footprint is narrower than the smallest side of an existing room (${widest} m).`);
  return p;
}

// Deterministic fingerprint of a requirement set (key order fixed by construction).
export const requirementsKey = (r: DesignRequirements) => JSON.stringify([r.crewSize, r.missionDurationDays, r.destination, r.maxWidthM, r.maxLengthM, r.clearHeightM,
  r.minVolumePerCrewM3, [...r.requiredZones].sort(), r.maxGroupEvacuationS, r.enforceSeparation, r.maxPowerKW, r.maxWaterKgDay, r.allowSecondaryExit, r.seed]);
