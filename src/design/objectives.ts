import type { DesignPriority } from "./requirements";

// OBJECTIVE MODEL (Design Intelligence, D2). Every objective is a RAW engineering measurement taken from an
// existing engine (named in `source`), in its own unit, with an explicit direction. Raw values are never
// mixed across units: comparison uses per-objective normalized scores (below) and Pareto dominance, which
// compares each objective only with itself.

export type ObjectiveId =
  | "safetyScore" | "evacTime" | "longestRoute" | "resilience" | "structuralLoad" | "pressureFindings"
  | "volumePerCrew" | "wastedShare" | "nominalPower" | "dailyEnergy" | "waterUse" | "batteryMin"
  | "dailyWalking" | "comfortShortfall";

export type Direction = "max" | "min";
export type ObjectiveGroup = "Safety" | "Volume" | "Resources" | "Crew";

export type Objective = {
  id: ObjectiveId;
  label: string;
  short: string;
  unit: string;
  direction: Direction;
  group: ObjectiveGroup;
  digits: number;
  tolerance: number; // differences at or below this are ties (display precision of the source engine)
  source: string; // the existing function the raw value comes from
  description: string;
};

export const OBJECTIVES: Objective[] = [
  { id: "safetyScore", label: "Layout safety score", short: "Safety score", unit: "/100", direction: "max", group: "Safety", digits: 0, tolerance: 0.5, source: "auditBuilding()", description: "Rule-engine score after deductions for every error and warning (geometry, space, neighbours, noise, egress)." },
  { id: "evacTime", label: "Group evacuation estimate", short: "Evacuation", unit: "s", direction: "min", group: "Safety", digits: 0, tolerance: 0.5, source: "analyseEgress() via evaluateFull()", description: "Response time + longest route time + exit queue for the whole crew." },
  { id: "longestRoute", label: "Longest evacuation route", short: "Longest route", unit: "m", direction: "min", group: "Safety", digits: 1, tolerance: 0.05, source: "analyseEgress() via evaluateFull()", description: "Walking distance from the farthest room door to an exit." },
  { id: "resilience", label: "Routes kept with primary exit blocked", short: "Exit redundancy", unit: "%", direction: "max", group: "Safety", digits: 0, tolerance: 0.5, source: "compareEmergency(primary)", description: "Share of rooms that still reach an exit when the primary emergency exit is disabled." },
  { id: "structuralLoad", label: "Peak floor-load utilisation", short: "Floor load", unit: "%", direction: "min", group: "Safety", digits: 0, tolerance: 0.5, source: "structuralSafety()", description: "Estimated average floor loading as a share of the configured screening limit." },
  { id: "pressureFindings", label: "Pressure-boundary findings", short: "Pressure", unit: "", direction: "min", group: "Safety", digits: 0, tolerance: 0, source: "pressureSafety()", description: "Errors and warnings from the pressure-integrity network check." },
  { id: "volumePerCrew", label: "Habitable volume per crew member", short: "Volume / crew", unit: "m³", direction: "max", group: "Volume", digits: 1, tolerance: 0.05, source: "auditBuilding() metrics", description: "Accessible pressurised volume divided by crew size." },
  { id: "wastedShare", label: "Wasted floor share", short: "Wasted floor", unit: "%", direction: "min", group: "Volume", digits: 1, tolerance: 0.05, source: "evaluate() space metrics", description: "Unreachable floor plus slivers too narrow to use, as a share of the floor." },
  { id: "nominalPower", label: "Nominal electrical load", short: "Power", unit: "kW", direction: "min", group: "Resources", digits: 2, tolerance: 0.005, source: "nominalLoadKW(habitatOf())", description: "Base, lighting (scales with floor area) and life-support equipment load." },
  { id: "dailyEnergy", label: "Energy use over a simulated day", short: "Energy / day", unit: "kWh", direction: "min", group: "Resources", digits: 1, tolerance: 0.05, source: "advance() life-support simulation", description: "Integrated electrical load including heating/cooling at the mission destination." },
  { id: "waterUse", label: "Net water use over a simulated day", short: "Water / day", unit: "kg", direction: "min", group: "Resources", digits: 2, tolerance: 0.005, source: "advance() life-support simulation", description: "Tank draw after recycling, including electrolysis for oxygen." },
  { id: "batteryMin", label: "Lowest battery charge over a day", short: "Battery low", unit: "%", direction: "max", group: "Resources", digits: 0, tolerance: 0.5, source: "advance() life-support simulation", description: "Mission resource outlook: the minimum state of charge through one day–night cycle." },
  { id: "dailyWalking", label: "Daily walking per crew member", short: "Daily walking", unit: "m", direction: "min", group: "Crew", digits: 0, tolerance: 0.5, source: "evaluate() circulation", description: "Walking between rooms from the daily-trip table (a team assumption)." },
  { id: "comfortShortfall", label: "Comfort margin shortfall", short: "Comfort", unit: "m", direction: "min", group: "Crew", digits: 2, tolerance: 0.005, source: "evaluate() margin", description: "How far quiet/noisy and conflicting rooms fall short of the preferred separation." },
];
export const OBJECTIVE: Record<ObjectiveId, Objective> = Object.fromEntries(OBJECTIVES.map((o) => [o.id, o])) as Record<ObjectiveId, Objective>;
export const DEFAULT_PARETO: ObjectiveId[] = ["safetyScore", "evacTime", "resilience", "volumePerCrew", "nominalPower", "dailyWalking"];

export type RawValues = Record<ObjectiveId, number | null>;

// Is `p` better than `q` on this objective, beyond its tolerance? (null when either value is missing)
export function better(o: Objective, p: number | null, q: number | null): boolean | null {
  if (p === null || q === null) return null;
  return o.direction === "max" ? p > q + o.tolerance : p < q - o.tolerance;
}

// MIN–MAX NORMALIZATION per objective over one comparison set: 1 = best value in the set, 0 = worst,
// direction-aware. Missing values stay null (never 0). When every present value is within tolerance the
// objective does not discriminate and every present value scores 1.
export function normalize(o: Objective, values: (number | null)[]): (number | null)[] {
  const present = values.filter((v): v is number => v !== null && Number.isFinite(v));
  if (!present.length) return values.map(() => null);
  const lo = Math.min(...present), hi = Math.max(...present);
  if (hi - lo <= o.tolerance) return values.map((v) => (v === null || !Number.isFinite(v) ? null : 1));
  return values.map((v) => (v === null || !Number.isFinite(v) ? null : o.direction === "max" ? (v - lo) / (hi - lo) : (hi - v) / (hi - lo)));
}

export type Weights = Partial<Record<ObjectiveId, number>>;

// Objective weights per priority. Documented in README; used for the per-strategy choice and for the
// recommendation. Relative only: they are renormalized over the objectives that are available.
export const PRIORITY_WEIGHTS: Record<DesignPriority, Weights> = {
  safety: { safetyScore: 3, evacTime: 3, longestRoute: 1, resilience: 3, structuralLoad: 1, pressureFindings: 1 },
  volume: { wastedShare: 3, volumePerCrew: 1, dailyWalking: 2, comfortShortfall: 1, safetyScore: 1 },
  resource: { nominalPower: 3, dailyEnergy: 3, batteryMin: 2, waterUse: 1 },
  balanced: Object.fromEntries(OBJECTIVES.map((o) => [o.id, 1])) as Weights,
};

// Weighted mean of normalized scores over the objectives that are both weighted and available.
// `coverage` = share of the requested weight that had data, so a score built on few metrics is visible.
export function weightedScore(norm: Partial<Record<ObjectiveId, number | null>>, w: Weights, only?: ObjectiveId[]): { score: number | null; coverage: number; contributions: { id: ObjectiveId; weight: number; value: number }[] } {
  let total = 0, used = 0, requested = 0;
  const contributions: { id: ObjectiveId; weight: number; value: number }[] = [];
  for (const o of OBJECTIVES) {
    const weight = w[o.id] ?? 0;
    if (!weight || (only && !only.includes(o.id))) continue;
    requested += weight;
    const v = norm[o.id];
    if (v === null || v === undefined) continue;
    used += weight; total += weight * v;
    contributions.push({ id: o.id, weight, value: v });
  }
  return { score: used ? total / used : null, coverage: requested ? used / requested : 0, contributions };
}

export const formatValue = (o: Objective, v: number | null) => (v === null ? "n/a" : `${v.toFixed(o.digits)}${o.unit ? (o.unit.startsWith("/") || o.unit === "%" ? o.unit : " " + o.unit) : ""}`);
