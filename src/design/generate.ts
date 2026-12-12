import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import type { HabitatScenario } from "../domain/types";
import { evaluationKey, EvaluationCache } from "../optimize/cache";
import type { PresetId } from "../optimize/metrics";
import { ALL_MOVES } from "../optimize/moves";
import { optimize, type SearchStatus } from "../optimize/search";
import { evaluateDesign, type DesignEvaluation } from "./evaluate";
import { normalize, OBJECTIVES, PRIORITY_WEIGHTS, weightedScore, type ObjectiveId, type Weights } from "./objectives";
import { designSupport, requirementProblems, requirementsKey, type DesignPriority, type DesignRequirements } from "./requirements";
import { availableEnvelope, envelopeLadder, intermediateEnvelope, packDoubleLoaded, resizeEnvelope, withMission, withSecondaryExit, type Envelope } from "./transform";

// HYBRID CANDIDATE GENERATION (Design Intelligence, D1). Deterministic.
// 1. A POOL of design variants is built by combining supported transformations of the current design:
//      envelope option (available / intermediate / minimal volume-compliant footprint)
//    × exit configuration (as is / + secondary emergency exit, when allowed and it fits)
//    × room-arrangement goal (the existing optimizer presets: safety, compact, balanced — balanced with
//      seeded exploration, so the requirement seed changes it).
//    Each variant is then arranged by the EXISTING optimizer (optimize()), whose repair phase removes the
//    overlaps a smaller hull creates where single moves can, and whose safety gate is unchanged.
// 2. Every variant goes through the same evaluateDesign() as the current design.
// 3. Each STRATEGY picks the variant with the best weighted, normalized score for its own objective weights,
//    feasible variants first. Strategies pick in order A → D and a later one never takes a layout already
//    taken: when its first choice was taken, it takes its best distinct variant and says so (convergedWith).
//    Different weights do not guarantee different designs; when the pool has fewer distinct designs than
//    strategies, fewer candidates are returned and a note explains why.
// The search is limited by a work budget only (no wall-clock cutoff), so results do not depend on the device.

export type StrategyDef = { id: DesignPriority; letter: string; name: string; summary: string; weights: Weights };
export const STRATEGIES: StrategyDef[] = [
  { id: "safety", letter: "A", name: "Safety optimized", summary: "Evacuation quality, rule findings, exit redundancy, structural and pressure integrity.", weights: PRIORITY_WEIGHTS.safety },
  { id: "volume", letter: "B", name: "Volume optimized", summary: "Little wasted floor, efficient room placement and short daily walking within the hull.", weights: PRIORITY_WEIGHTS.volume },
  { id: "resource", letter: "C", name: "Resource optimized", summary: "Lowest electrical load and daily energy, best battery outlook, least water.", weights: PRIORITY_WEIGHTS.resource },
  { id: "balanced", letter: "D", name: "Balanced design", summary: "Equal weight on every supported objective.", weights: PRIORITY_WEIGHTS.balanced },
];

export type Arrangement = "scaled" | "corridor";
export const ARRANGEMENT_LABEL: Record<Arrangement, string> = { scaled: "current arrangement, scaled", corridor: "double-loaded corridor packing" };
export type Provenance = { envelope: Envelope; secondaryExit: boolean; arrangement: Arrangement; preset: PresetId; seed: number | null; searchStatus: SearchStatus; moves: number; evaluations: number; notes: string[] };
export type PoolMember = { id: string; provenance: Provenance; scenario: HabitatScenario; evaluation: DesignEvaluation; layoutKey: string };
export type Candidate = {
  id: string; // "A".."D"
  strategy: DesignPriority;
  name: string;
  summary: string;
  poolId: string;
  scenario: HabitatScenario;
  evaluation: DesignEvaluation;
  provenance: Provenance;
  strategyScore: number | null;
  convergedWith: string | null; // the candidate that took this strategy's first choice
};
export type Progress = { stage: "prepare" | "search" | "evaluate" | "select"; done: number; total: number; label: string };
export type GenerationResult = {
  key: string; // generationKey: everything the result depends on
  requirements: DesignRequirements;
  current: { scenario: HabitatScenario; evaluation: DesignEvaluation };
  candidates: Candidate[];
  pool: { id: string; label: string; feasible: boolean; layoutKey: string; pickedBy: string | null }[];
  notes: string[];
  status: "complete" | "cancelled";
};

export const POOL_WORK_BUDGET = 600_000; // per variant; ≈ 1 500 evaluations on the 12 m × 8 m demo
const PRESETS: PresetId[] = ["safety", "compact", "balanced"];
const ARRANGEMENTS: Arrangement[] = ["scaled", "corridor"];

export const generationKey = (base: HabitatScenario, req: DesignRequirements, a: Assumptions = ASSUMPTIONS, budget = POOL_WORK_BUDGET) =>
  `${evaluationKey(base, a)}\u0000${requirementsKey(req)}\u0000${budget}`;

export class Cancelled extends Error { constructor() { super("cancelled"); } }

export function generateDesigns(base: HabitatScenario, req: DesignRequirements, opts: { onProgress?: (p: Progress) => void; shouldCancel?: () => boolean; cache?: EvaluationCache; workBudget?: number } = {}, a: Assumptions = ASSUMPTIONS): GenerationResult {
  const unsupported = designSupport(base);
  if (unsupported) throw new Error(unsupported);
  const problems = requirementProblems(req, base);
  if (problems.length) throw new Error(problems.join(" "));
  const budget = opts.workBudget ?? POOL_WORK_BUDGET;
  const check = () => { if (opts.shouldCancel?.()) throw new Cancelled(); };
  const notes: string[] = [];

  // ---- 1. pool of variants ----
  const mission = withMission(base, req);
  const cache = opts.cache ?? new EvaluationCache(400_000);
  const members = new Map<string, PoolMember | null>();
  const specId = (e: Envelope, x: boolean, arr: Arrangement, p: PresetId) => `${e.width}x${e.length}${x ? "+exit" : ""}${arr === "corridor" ? "/corridor" : ""}/${p}`;
  let searched = 0;
  // One variant: transform, arrange with the existing optimizer, evaluate. Memoized by its spec id.
  const variant = (envelope: Envelope, secondaryExit: boolean, arrangement: Arrangement, preset: PresetId, label: string): PoolMember | null => {
    const id = specId(envelope, secondaryExit, arrangement, preset);
    if (members.has(id)) return members.get(id) ?? null;
    const sized = resizeEnvelope(mission, envelope.width, envelope.length, a);
    const exits = secondaryExit ? withSecondaryExit(sized) : sized;
    const start = exits && (arrangement === "corridor" ? packDoubleLoaded(exits, a) : exits);
    if (!start) { members.set(id, null); return null; }
    check();
    opts.onProgress?.({ stage: "search", done: searched, total: Math.max(searched + 1, plannedTotal), label });
    const seed = preset === "balanced" ? req.seed : null;
    const r = optimize(start, { ...ALL_MOVES, preset, workBudget: budget, deadlineMs: Number.POSITIVE_INFINITY, cache, shouldCancel: opts.shouldCancel, ...(seed !== null ? { explore: { seed } } : {}) }, a);
    if (r.status === "cancelled") throw new Cancelled();
    check();
    const evaluation = evaluateDesign(r.final.scenario, req, a);
    searched++;
    const m: PoolMember = { id, scenario: r.final.scenario, evaluation, layoutKey: evaluationKey(r.final.scenario, a),
      provenance: { envelope, secondaryExit, arrangement, preset, seed, searchStatus: r.status, moves: r.steps.length, evaluations: r.evaluations, notes: r.notes } };
    members.set(id, m);
    return m;
  };
  const exitOptions = req.allowSecondaryExit && withSecondaryExit(mission) ? [false, true] : [false];
  let plannedTotal = 0;

  // 1a. Smallest feasible footprint: probe the ladder from the smallest size up; the first size in which the
  //     optimizer finds a feasible arrangement (with any allowed exit option) is "minimal".
  const available = availableEnvelope(req);
  const ladder = envelopeLadder(mission, req, a);
  let minimal: Envelope | null = null;
  let probes = 0;
  for (const e of ladder) {
    probes++;
    const ok = exitOptions.some((x) => ARRANGEMENTS.some((arr) => variant(e, x, arr, "safety", `Probing a ${e.width} m × ${e.length} m hull (${x ? "two exits" : "existing exits"}, ${ARRANGEMENT_LABEL[arr]})`)?.evaluation.feasible));
    if (ok) { minimal = e; break; }
  }
  if (!ladder.length) notes.push("The available footprint is already the smallest size that meets the volume requirement and holds every room, so the generator varies exits and room arrangement only.");
  else if (!minimal) notes.push(`${probes} smaller footprint(s) were probed (${ladder[0].width}–${ladder.at(-1)!.width} m wide); none gave a feasible arrangement within the search budget, so only the full footprint is used.`);
  else notes.push(`Smallest feasible footprint found: ${minimal.width} m × ${minimal.length} m (${probes} size(s) probed upward from ${ladder[0].width} m).`);
  const middle = minimal && intermediateEnvelope(minimal, available, mission.habitat.shape, a);
  const envelopes = [available, ...(middle ? [middle] : []), ...(minimal ? [minimal] : [])];

  // 1b. Full pool: every envelope × exit option × arrangement goal.
  plannedTotal = searched + envelopes.length * exitOptions.length * ARRANGEMENTS.length * PRESETS.length;
  for (const e of envelopes) for (const x of exitOptions) for (const arr of ARRANGEMENTS) for (const preset of PRESETS)
    variant(e, x, arr, preset, `Arranging rooms: ${e.label.toLowerCase()} (${e.width} × ${e.length} m), ${x ? "two exits" : "existing exits"}, ${ARRANGEMENT_LABEL[arr]}, ${preset} goal`);
  if (req.allowSecondaryExit && exitOptions.length === 1) notes.push("No secondary emergency exit was added: the hull already has two, or the mirrored position does not fit.");
  const pool = envelopes.flatMap((e) => exitOptions.flatMap((x) => ARRANGEMENTS.flatMap((arr) => PRESETS.map((p) => members.get(specId(e, x, arr, p)))))).filter((m): m is PoolMember => !!m)
    .map((m) => ({ ...m, provenance: { ...m.provenance, envelope: envelopes.find((e) => e.width === m.provenance.envelope.width && e.length === m.provenance.envelope.length)! } }));
  // ---- 2. strategy selection ----
  check();
  opts.onProgress?.({ stage: "select", done: searched, total: searched, label: "Selecting candidates" });
  const norm = normalizedTable(pool.map((p) => p.evaluation));
  const taken = new Map<string, string>(); // layoutKey -> candidate id
  const candidates: Candidate[] = [];
  for (const st of STRATEGIES) {
    const ranked = pool.map((p, i) => ({ p, i, s: weightedScore(norm[i], st.weights).score }))
      .sort((x, y) => Number(y.p.evaluation.feasible) - Number(x.p.evaluation.feasible) || (y.s ?? -1) - (x.s ?? -1) || x.i - y.i);
    const first = ranked[0];
    const pick = ranked.find((x) => !taken.has(x.p.layoutKey));
    if (!pick) { notes.push(`${st.letter} — ${st.name}: every variant in the pool was already chosen by another strategy, so no distinct candidate exists.`); continue; }
    const convergedWith = first && first !== pick ? taken.get(first.p.layoutKey)! : null;
    taken.set(pick.p.layoutKey, st.letter);
    candidates.push({ id: st.letter, strategy: st.id, name: st.name, summary: st.summary, poolId: pick.p.id, scenario: pick.p.scenario, evaluation: pick.p.evaluation, provenance: pick.p.provenance, strategyScore: pick.s, convergedWith });
  }
  const distinct = new Set(pool.map((p) => p.layoutKey)).size;
  notes.push(`${searched} optimizer searches in total (${probes} footprint probe(s) included).`);
  if (distinct < pool.length) notes.push(`${pool.length} variants were searched; ${distinct} distinct layouts resulted (different goals can converge on the same arrangement).`);

  return {
    key: generationKey(base, req, a, budget), requirements: req, status: "complete", notes, candidates,
    current: { scenario: base, evaluation: evaluateDesign(mission, req, a) }, // evaluated with the requirement crew, duration and height
    pool: pool.map((p) => ({ id: p.id, label: poolLabel(p.provenance), feasible: p.evaluation.feasible, layoutKey: p.layoutKey, pickedBy: candidates.find((c) => c.poolId === p.id)?.id ?? null })),
  };
}

export const poolLabel = (p: Provenance) => `${p.envelope.width} × ${p.envelope.length} m · ${p.secondaryExit ? "2 exits" : "existing exits"} · ${p.arrangement === "corridor" ? "corridor packing" : "scaled"} · ${p.preset}${p.seed !== null ? ` (seed ${p.seed})` : ""}`;

// Normalized scores of every objective over one set of evaluations (null where the raw value is missing).
export function normalizedTable(evals: DesignEvaluation[]): Partial<Record<ObjectiveId, number | null>>[] {
  const out = evals.map(() => ({} as Partial<Record<ObjectiveId, number | null>>));
  for (const o of OBJECTIVES) normalize(o, evals.map((e) => e.raw[o.id])).forEach((v, i) => (out[i][o.id] = v));
  return out;
}
