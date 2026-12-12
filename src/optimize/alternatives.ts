import { optimizationProject } from "./moduleContext";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import type { HabitatScenario, HabitatZone } from "../domain/types";
import { scenarioProblems, withSuffix } from "../domain/validate";
import type { EvaluationCache } from "./cache";
import { evaluationKey } from "./cache";
import { evaluateFull, gate, type Evaluation } from "./constraints";
import { PRESETS, type PresetId } from "./metrics";
import type { Move, MoveOptions } from "./moves";
import { optimize, type Progress, type SearchStatus } from "./search";

// ALTERNATIVE LAYOUTS (ORBITAL 2.1, M7). Each alternative is the end result of a full search from the
// current layout: one per goal preset, plus seeded exploration variants ("Generate another" = next seed).
// Alternatives are proposals only: the current layout and saved layouts are never changed.

export type AlternativeSpec = { id: string; label: string; preset: PresetId; seed?: number };
export const MAX_ALTERNATIVES = 4;
export const PRESET_SPECS: AlternativeSpec[] = (Object.keys(PRESETS) as PresetId[]).map((p) => ({ id: p, label: PRESETS[p].label, preset: p }));
export const exploreSpec = (seed: number, preset: PresetId = "balanced"): AlternativeSpec => ({ id: `explore-${preset}-${seed}`, label: `${PRESETS[preset].label}, variant ${seed}`, preset, seed });

// Lean result (cloneable, about one evaluation in size): the steps themselves are not kept, only their moves.
export type Alternative = {
  spec: AlternativeSpec;
  status: SearchStatus;
  notes: string[];
  evaluations: number;
  moves: Move[];
  final: Evaluation;
  inputKey: string; // layout the alternative was computed from (stale check)
};

export function generateAlternative(input: HabitatScenario, spec: AlternativeSpec, moves: MoveOptions, opts: { cache?: EvaluationCache; workBudget?: number; onProgress?: (p: Progress) => void; shouldCancel?: () => boolean } = {}, a: Assumptions = ASSUMPTIONS): Alternative {
  const r = optimize(input, { ...moves, preset: spec.preset, ...(spec.seed !== undefined ? { explore: { seed: spec.seed } } : {}), cache: opts.cache, workBudget: opts.workBudget, onProgress: opts.onProgress, shouldCancel: opts.shouldCancel }, a);
  return { spec, status: r.status, notes: r.notes, evaluations: r.evaluations, moves: r.steps.map((s) => s.move), final: r.final, inputKey: evaluationKey(input, a) };
}

export type ZoneChange = { id: string; name: string; locked: boolean; moved: { dx: number; dy: number } | null; rotated: boolean; door: { from: string; to: string } | null };

// What differs between two versions of the same layout, zone by zone (only zones that changed).
export function diffLayouts(from: HabitatScenario, to: HabitatScenario): ZoneChange[] {
  const out: ZoneChange[] = [];
  for (const z of from.zones) {
    const n = to.zones.find((x) => x.id === z.id);
    if (!n) continue;
    const rotated = z.rect.width !== n.rect.width && z.rect.width === n.rect.length && z.rect.length === n.rect.width;
    const dx = n.rect.x + n.rect.width / 2 - (z.rect.x + z.rect.width / 2), dy = n.rect.y + n.rect.length / 2 - (z.rect.y + z.rect.length / 2);
    const moved = Math.abs(dx) > 1e-9 || Math.abs(dy) > 1e-9 ? { dx, dy } : null;
    const doorText = (zz: HabitatZone) => (zz.door ? `${zz.door.side} @ ${zz.door.offset} m` : "none (any side)");
    const door = doorText(z) !== doorText(n) ? { from: doorText(z), to: doorText(n) } : null;
    if (moved || rotated || door) out.push({ id: z.id, name: z.name, locked: !!z.locked, moved, rotated, door });
  }
  return out;
}

// Alternatives with exactly the same resulting layout are shown once ("same as …").
export function dedupe(list: Alternative[]): { alt: Alternative; sameAs: string | null }[] {
  const seen = new Map<string, string>();
  return list.map((alt) => {
    const k = evaluationKey(alt.final.scenario);
    const first = seen.get(k);
    if (!first) seen.set(k, alt.spec.label);
    return { alt, sameAs: first ?? null };
  });
}

// Fresh check before an alternative is opened: it must have been computed from the CURRENT layout, and
// it must pass the hard safety gate against the current layout as a whole (non-strict: repairs allowed).
export function checkAlternative(current: HabitatScenario, alt: Alternative, a: Assumptions = ASSUMPTIONS): { ok: boolean; reasons: string[] } {
  if (alt.inputKey !== evaluationKey(current, a)) return { ok: false, reasons: ["the layout changed after this alternative was generated"] };
  const before = evaluateFull(current, a);
  const after = evaluateFull(alt.final.scenario, a);
  const reasons = [...gate(before, after, false).reasons];
  if (after.metrics.errors > before.metrics.errors) reasons.push("has more rule errors than the current layout");
  return { ok: reasons.length === 0, reasons };
}

// The alternative as a NEW, unsaved layout: new id, "(… alternative)" name, fresh timestamps. Everything
// else (crew, mission, habitat, exit, trip table, locks, notes) comes from the alternative itself.
export function asNewLayout(alt: Alternative, id: string, now: string): HabitatScenario {
  const s = optimizationProject(alt.final.scenario);
  const copy: HabitatScenario = { ...s, id, name: withSuffix(s.name, ` (${alt.spec.label} alternative)`), createdAt: now, updatedAt: now };
  if (scenarioProblems(copy).length) throw new Error(`alternative is not a valid layout: ${scenarioProblems(copy).join("; ")}`);
  return copy;
}

// Rows shared by the M6 metrics table and the M7 comparison. kind: M = model measurement, E = estimate.
// lower: true = lower is better, false = higher is better, null = neither.
export type CompareRow = { label: string; unit: string; get: (e: Evaluation) => number | null; kind: "M" | "E"; lower: boolean | null };
export const COMPARE_ROWS: CompareRow[] = [
  { label: "Rule errors", unit: "", get: (e) => e.metrics.errors, kind: "M", lower: true },
  { label: "Rule warnings", unit: "", get: (e) => e.metrics.warnings, kind: "M", lower: true },
  { label: "Layout score", unit: "/100", get: (e) => e.audit.score, kind: "M", lower: false },
  { label: "Longest evacuation walk", unit: "m", get: (e) => e.metrics.evacuation.longestM, kind: "M", lower: true },
  { label: "Mean evacuation walk", unit: "m", get: (e) => e.metrics.evacuation.meanM, kind: "M", lower: true },
  { label: "Group evacuation time", unit: "s", get: (e) => e.metrics.evacuation.groupEstimateS, kind: "E", lower: true },
  { label: "Daily walking per crew member", unit: "m/day", get: (e) => e.metrics.circulation.perCrewMPerDay, kind: "E", lower: true },
  { label: "Daily walking, whole crew", unit: "m/day", get: (e) => e.metrics.circulation.totalMPerDay, kind: "E", lower: true },
  { label: "Usable free floor", unit: "m²", get: (e) => e.metrics.space.usableFreeM2, kind: "M", lower: false },
  { label: "Wasted floor", unit: "m²", get: (e) => e.metrics.space.wastedM2, kind: "M", lower: true },
  { label: "Largest free rectangle", unit: "m²", get: (e) => e.metrics.space.largestFreeRectM2, kind: "M", lower: false },
  { label: "Floor used by routes", unit: "%", get: (e) => Math.round(e.metrics.space.circulationShare * 100), kind: "M", lower: null },
  { label: "Comfort margin shortfall", unit: "m", get: (e) => e.metrics.marginShortfallM, kind: "M", lower: true },
];

// Index of the best value in a row (null if all equal, the row has no direction, or values are missing).
export function bestIndex(row: CompareRow, evals: Evaluation[]): number | null {
  if (row.lower === null) return null;
  const vals = evals.map(row.get);
  if (vals.some((v) => v === null) || new Set(vals).size === 1) return null;
  const nums = vals as number[];
  const target = row.lower ? Math.min(...nums) : Math.max(...nums);
  return nums.indexOf(target);
}
