import { ASSUMPTIONS } from "../domain/assumptions";
import { ENVIRONMENTS, LS } from "../sim/lifeSupport";
import type { DesignEvaluation, ConstraintResult } from "./evaluate";
import { ARRANGEMENT_LABEL, STRATEGIES, type Candidate, type GenerationResult } from "./generate";
import { better, formatValue, normalize, OBJECTIVE, OBJECTIVES, PRIORITY_WEIGHTS, weightedScore, type ObjectiveId } from "./objectives";
import { compareOn, dominates, paretoAnalysis, type ParetoEntry } from "./pareto";
import { PRIORITY_LABEL, type DesignPriority } from "./requirements";

// COMPARISON, RECOMMENDATION AND EXPLANATIONS (Design Intelligence, D2). Pure; recomputed in the UI whenever
// the selected objectives or the priority change (no regeneration needed).
// - Normalized scores are computed over the candidates AND the current design, so every column shares a scale.
// - The Pareto frontier is computed over the candidates only, on the selected objectives.
// - The recommendation is the feasible, Pareto-optimal candidate with the highest priority-weighted score.
//   An infeasible candidate is never recommended, whatever its score; with no feasible candidate there is
//   no recommendation.

export const CURRENT_ID = "current";
export type Row = {
  id: string;
  label: string;
  evaluation: DesignEvaluation;
  norm: Partial<Record<ObjectiveId, number | null>>;
  score: number | null; // priority-weighted normalized score (0–1)
  coverage: number;
  pareto: ParetoEntry | null; // null for the current design (reference only)
};
export type Analysis = {
  objectives: ObjectiveId[];
  priority: DesignPriority;
  rows: Row[]; // current design first, then candidates
  recommended: string | null;
  recommendation: string;
  currentDominatedBy: string[];
};

export function analyse(result: GenerationResult, objectives: ObjectiveId[], priority: DesignPriority): Analysis {
  const items = [{ id: CURRENT_ID, label: "Current design", evaluation: result.current.evaluation }, ...result.candidates.map((c) => ({ id: c.id, label: `${c.id} · ${c.name}`, evaluation: c.evaluation }))];
  const norms = items.map(() => ({} as Partial<Record<ObjectiveId, number | null>>));
  for (const o of OBJECTIVES) normalize(o, items.map((i) => i.evaluation.raw[o.id])).forEach((v, k) => (norms[k][o.id] = v));
  const label = (id: string) => (id === CURRENT_ID ? "the current design" : `Candidate ${id}`);
  const pareto = paretoAnalysis(result.candidates.map((c) => ({ id: c.id, feasible: c.evaluation.feasible, values: c.evaluation.raw })), objectives, label);
  const weights = PRIORITY_WEIGHTS[priority];
  const rows: Row[] = items.map((it, k) => {
    const ws = weightedScore(norms[k], weights);
    return { ...it, norm: norms[k], score: ws.score, coverage: ws.coverage, pareto: it.id === CURRENT_ID ? null : pareto.get(it.id)! };
  });
  const eligible = rows.filter((r) => r.pareto?.status === "frontier");
  const best = [...eligible].sort((p, q) => (q.score ?? -1) - (p.score ?? -1) || (p.id < q.id ? -1 : 1))[0];
  const infeasible = rows.filter((r) => r.pareto?.status === "infeasible").map((r) => r.id);
  let recommendation: string;
  if (!result.candidates.length) recommendation = "No candidates were generated.";
  else if (!best) recommendation = `No candidate satisfies every hard constraint, so none is recommended. Relax a requirement or enlarge the available footprint and generate again.`;
  else {
    recommendation = `Candidate ${best.id} is on the Pareto frontier and has the highest ${PRIORITY_LABEL[priority].toLowerCase()} score (${Math.round((best.score ?? 0) * 100)}/100) among the ${eligible.length} feasible non-dominated candidate(s).`;
    if (infeasible.length) recommendation += ` ${infeasible.map((id) => `Candidate ${id}`).join(", ")} ${infeasible.length > 1 ? "were" : "was"} excluded for failing hard constraints.`;
  }
  const currentItem = { id: CURRENT_ID, feasible: result.current.evaluation.feasible, values: result.current.evaluation.raw };
  const currentDominatedBy = result.candidates.filter((c) => c.evaluation.feasible && dominates({ id: c.id, feasible: true, values: c.evaluation.raw }, currentItem, objectives)).map((c) => c.id);
  return { objectives, priority, rows, recommended: best?.id ?? null, recommendation, currentDominatedBy };
}

// ---- explanations, built only from measured values, constraint results and objective contributions ----

export type Explanation = {
  provenance: string[];
  strengths: string[];
  weaknesses: string[];
  satisfied: ConstraintResult[];
  failed: ConstraintResult[];
  tradeoffs: { against: string; better: string[]; worse: string[] } | null;
  contributions: { label: string; weight: number; value: number }[];
  assumptions: { label: string; value: string; affects: string }[];
  notes: string[];
};

const range = (rows: Row[], id: ObjectiveId) => {
  const vs = rows.map((r) => r.evaluation.raw[id]).filter((v): v is number => v !== null);
  return vs.length ? `${formatValue(OBJECTIVE[id], Math.min(...vs))}–${formatValue(OBJECTIVE[id], Math.max(...vs))}` : "n/a";
};

export function explainCandidate(c: Candidate, a: Analysis): Explanation {
  const row = a.rows.find((r) => r.id === c.id)!;
  const strategy = STRATEGIES.find((s) => s.id === c.strategy)!;
  const p = c.provenance;
  const provenance = [
    `Hull ${p.envelope.width} m × ${p.envelope.length} m — ${p.envelope.label.toLowerCase()}.`,
    p.secondaryExit ? "A secondary emergency exit was added opposite the primary exit." : "Exits as in the current design (moved with the hull walls).",
    `Rooms started from the ${ARRANGEMENT_LABEL[p.arrangement]}, then the existing optimizer (“${p.preset}” goal${p.seed !== null ? `, seed ${p.seed}` : ""}) made ${p.moves} change(s) in ${p.evaluations} evaluations (${p.searchStatus}).`,
    `Selected by the ${strategy.name.toLowerCase()} strategy with a strategy score of ${c.strategyScore === null ? "n/a" : Math.round(c.strategyScore * 100) + "/100"} over the design pool.`,
  ];
  const notes: string[] = [];
  if (c.convergedWith) notes.push(`This strategy's top-scoring variant is the same layout as Candidate ${c.convergedWith}; this is its best distinct alternative.`);
  notes.push(...p.notes);

  // Strengths / weaknesses: best or worst in the comparison set on an objective that actually varies.
  const strengths: string[] = [], weaknesses: string[] = [];
  const ordered = [...OBJECTIVES].sort((x, y) => (strategy.weights[y.id] ?? 0) - (strategy.weights[x.id] ?? 0));
  for (const o of ordered) {
    const n = row.norm[o.id], v = c.evaluation.raw[o.id];
    const spread = a.rows.some((r) => better(o, r.evaluation.raw[o.id], v) || better(o, v, r.evaluation.raw[o.id]));
    if (n === null || n === undefined || !spread) continue;
    if (n >= 0.999) strengths.push(`Best ${o.label.toLowerCase()}: ${formatValue(o, v)} (range ${range(a.rows, o.id)}).`);
    else if (n <= 0.001) weaknesses.push(`Weakest ${o.label.toLowerCase()}: ${formatValue(o, v)} (range ${range(a.rows, o.id)}).`);
  }
  if (c.evaluation.warnings) weaknesses.push(`${c.evaluation.warnings} audit warning(s): ${[...new Set(c.evaluation.findings.filter((f) => f.severity === "warning").map((f) => f.ruleId))].join(", ")}.`);
  const unavailable = OBJECTIVES.filter((o) => c.evaluation.raw[o.id] === null).map((o) => o.short);
  if (unavailable.length) weaknesses.push(`No measurement for ${unavailable.join(", ")}; excluded from comparisons rather than scored as zero.`);

  // Trade-offs against the recommended candidate (or, for the recommended one, against the current design).
  const otherId = a.recommended && a.recommended !== c.id ? a.recommended : CURRENT_ID;
  const other = a.rows.find((r) => r.id === otherId)!;
  const cmp = compareOn({ id: c.id, feasible: true, values: c.evaluation.raw }, { id: otherId, feasible: true, values: other.evaluation.raw }, OBJECTIVES.map((o) => o.id));
  const delta = (id: ObjectiveId) => `${OBJECTIVE[id].short} ${formatValue(OBJECTIVE[id], c.evaluation.raw[id])} vs ${formatValue(OBJECTIVE[id], other.evaluation.raw[id])}`;
  const tradeoffs = { against: otherId === CURRENT_ID ? "the current design" : `Candidate ${otherId} (recommended)`, better: cmp.pBetter.map(delta), worse: cmp.qBetter.map(delta) };

  const contributions = weightedScore(row.norm, PRIORITY_WEIGHTS[a.priority]).contributions
    .sort((x, y) => y.weight * y.value - x.weight * x.value).slice(0, 5).map((x) => ({ label: OBJECTIVE[x.id].label, weight: x.weight, value: x.value }));

  // Assumptions behind the objectives on which this candidate differs from the others.
  const varies = new Set(OBJECTIVES.filter((o) => a.rows.some((r) => better(o, r.evaluation.raw[o.id], c.evaluation.raw[o.id]) || better(o, c.evaluation.raw[o.id], r.evaluation.raw[o.id]))).map((o) => o.id));
  const assumptions = ASSUMPTION_NOTES.filter((x) => x.objectives.some((id) => varies.has(id))).map(({ label, value, affects }) => ({ label, value, affects }));

  return { provenance, strengths: strengths.slice(0, 4), weaknesses: weaknesses.slice(0, 4), satisfied: c.evaluation.constraints.filter((x) => x.status === "pass"),
    failed: c.evaluation.constraints.filter((x) => x.status === "fail" || x.status === "unavailable"), tradeoffs, contributions, assumptions, notes };
}

// Project assumptions that drive each objective (values read from the live constants, never copied).
const A = ASSUMPTIONS;
export const ASSUMPTION_NOTES: { label: string; value: string; affects: string; objectives: ObjectiveId[] }[] = [
  { label: "Walking speed / response time / exit headway", value: `${A.walkingSpeed} m/s · ${A.responseTime} s · ${A.exitHeadway} s per person`, affects: "Group evacuation estimate", objectives: ["evacTime"] },
  { label: "Minimum passage width / exit keep-clear depth", value: `${A.minPassageWidth} m · ${A.exitClearanceDepth} m`, affects: "Routes, wasted floor, rule errors", objectives: ["longestRoute", "evacTime", "wastedShare", "safetyScore"] },
  { label: "Rule deductions", value: `${A.deduction.error} per error, ${A.deduction.warning} per warning`, affects: "Layout safety score", objectives: ["safetyScore"] },
  { label: "Noise separation / neighbour distance (+ comfort factor)", value: `${A.noiseSeparation} m · ${A.adjacencyDistance} m · ×${A.marginFactor}`, affects: "Comfort shortfall, warnings", objectives: ["comfortShortfall", "safetyScore"] },
  { label: "Daily trip table (team estimate)", value: `${A.dailyTrips.length} room-pair trips per crew per day`, affects: "Daily walking", objectives: ["dailyWalking"] },
  { label: "Occupied floor load / floor screening limit", value: `${A.safety.occupiedLoadKgM2} kg/m² · ${A.safety.floorLoadLimitKgM2} kg/m²`, affects: "Floor-load utilisation", objectives: ["structuralLoad"] },
  { label: "Lighting load / base load", value: `${LS.lightingKWPerM2} kW/m² · ${LS.basePowerKW} kW`, affects: "Nominal power, daily energy", objectives: ["nominalPower", "dailyEnergy"] },
  { label: "Hull heat transfer / thermal capacity", value: `${LS.hullUA_WPerM2K} W/m²K · ≥ ${LS.thermalMaxW} W`, affects: "Daily energy, battery outlook", objectives: ["dailyEnergy", "batteryMin"] },
  { label: "Battery sizing / solar array sizing", value: `${Object.entries(ENVIRONMENTS).map(([k, e]) => `${k} ${e.storageHours} h`).join(", ")} of nominal load · ×${LS.solarPeakFactor} peak`, affects: "Battery outlook", objectives: ["batteryMin"] },
  { label: "Water use / recycler recovery", value: `${LS.waterPerCrewKgDay} kg per crew-day · ${LS.recyclerRecovery * 100} %`, affects: "Net water use", objectives: ["waterUse"] },
  { label: "Volume target by mission length", value: A.volumeTargets.map((t) => `${t.target} m³ up to ${t.maxDays === Infinity ? "∞" : t.maxDays} d`).join(", "), affects: "Default minimum volume per crew", objectives: ["volumePerCrew"] },
];
