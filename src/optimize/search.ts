import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { doorSegment, exitClearance } from "../domain/egress";
import { gap, overlapArea } from "../domain/geometry";
import type { HabitatScenario, HabitatZone, Point, Rect, Side } from "../domain/types";
import { evaluateFull, gate, type Evaluation } from "./constraints";
import { efficiencyCost, PRESETS, type Metrics, type PresetId } from "./metrics";
import { applyMove, generateMoves, type Move, type MoveOptions } from "./moves";
import { prng, shuffle } from "./prng";
import { evaluationKey, type EvaluationCache } from "./cache";

// DETERMINISTIC LOCAL SEARCH (ORBITAL 2.1, M3). Suggests improvements from the given layout; it does
// NOT find a globally optimal layout. Same input + options → same output (unless cut by wall clock or cancel).

export type SearchOptions = MoveOptions & {
  preset: PresetId;
  workBudget?: number; // cell-evaluations (grid cells × full evaluations); default sized for ~5 s at 60 m / 200 zones
  deadlineMs?: number; // hard wall-clock safety cutoff, default 5000
  topK?: number; // full evaluations per round when candidates must be pre-ranked
  maxSteps?: number;
  now?: () => number;
  shouldCancel?: () => boolean;
  cache?: EvaluationCache; // speeds repeated evaluations; never changes results (work is counted either way)
  onProgress?: (p: Progress) => void; // called about every PROGRESS_EVERY evaluations and after each accepted step
  onStep?: (step: Step, index: number) => void; // called once per accepted step, in order
  // Seeded exploration for alternative layouts (the "simulated annealing" variant of §2): before the
  // improvement phase, take up to `steps` randomly chosen moves that may cost up to `maxWorsening` of
  // efficiency (normalized J) but pass the strict safety gate and never add or enlarge an error or warning.
  explore?: { seed: number; steps?: number; maxWorsening?: number };
};
export type Progress = { phase: Phase; evaluations: number; workUsed: number; workBudget: number; steps: number; elapsedMs: number };
const PROGRESS_EVERY = 25;
export type Phase = "repair" | "door" | "explore" | "improve";
// `makesRoomFor`: this step only clears space so the next step can repair an error (2-step repair).
export type Step = { phase: Phase; move: Move; before: Evaluation; after: Evaluation; makesRoomFor?: string[] };
export type SearchStatus = "complete" | "partial-budget" | "partial-time" | "cancelled";
// `preset` records the goal the search optimized for, so explanations always use the same weights.
export type SearchResult = { preset: PresetId; baseline: Evaluation; steps: Step[]; final: Evaluation; status: SearchStatus; evaluations: number; workUsed: number; notes: string[] };

export const DEFAULT_WORK_BUDGET = 3_000_000; // ≈ 208 full evaluations at 60 m (14 400 cells) ≈ 4 s here; ≈ 7 800 on the demo
const EPS = 0.005;
const J_GAIN = 0.02; // §3.3 reporting threshold: ≥ 2 % of the baseline cost …
const MEANINGFUL = { evacM: 0.5, walkMPerCrewDay: 0.5, wastedM2: 0.5, marginM: 0.25 }; // … and one of these real gains

const E = (m: Metrics) => 0.5 * m.evacuation.longestM + 0.5 * m.evacuation.meanM;

type Verdict = "repair" | "warning" | "efficiency" | null;
// Lexicographic comparison (§3.1): errors, error size, warnings, warning size, then efficiency.
function judge(c: Metrics, cur: Metrics, jc: number, jcur: number): Verdict {
  if (c.errors < cur.errors || (c.errors === cur.errors && c.errorSize < cur.errorSize - EPS)) return "repair";
  if (c.errors > cur.errors || c.errorSize > cur.errorSize + EPS) return null;
  if (c.warnings < cur.warnings || (c.warnings === cur.warnings && c.warningSize < cur.warningSize - EPS)) return "warning";
  if (c.warnings > cur.warnings || c.warningSize > cur.warningSize + EPS) return null;
  const real = E(cur) - E(c) >= MEANINGFUL.evacM || cur.circulation.perCrewMPerDay - c.circulation.perCrewMPerDay >= MEANINGFUL.walkMPerCrewDay
    || cur.space.wastedM2 - c.space.wastedM2 >= MEANINGFUL.wastedM2 || cur.marginShortfallM - c.marginShortfallM >= MEANINGFUL.marginM;
  return jcur - jc >= J_GAIN && real ? "efficiency" : null;
}
// Strictly better in lexicographic order (used to pick the best accepted candidate).
const key = (m: Metrics, j: number) => [m.errors, m.errorSize, m.warnings, m.warningSize, j];
const lexLess = (p: number[], q: number[]) => { for (let i = 0; i < p.length; i++) if (Math.abs(p[i] - q[i]) > (i === 4 ? 1e-9 : EPS)) return p[i] < q[i]; return false; };

const stateKey = (s: HabitatScenario) => JSON.stringify(s.zones.map((z) => [z.id, z.rect, z.door ?? null]));

export function optimize(input: HabitatScenario, opts: SearchOptions, a: Assumptions = ASSUMPTIONS): SearchResult {
  const now = opts.now ?? (() => Date.now());
  const t0 = now();
  const budget = opts.workBudget ?? DEFAULT_WORK_BUDGET;
  const deadline = opts.deadlineMs ?? 5000;
  const topK = opts.topK ?? 24;
  const maxSteps = opts.maxSteps ?? 60;
  const w = PRESETS[opts.preset].weights;

  opts.cache?.beginRun(evaluationKey(input, a));
  const evaluateAny = (s: HabitatScenario) => (opts.cache ? opts.cache.evaluate(s, a) : evaluateFull(s, a));
  const baseline = evaluateAny(input);
  let phase: Phase = "repair";
  const progress = () => opts.onProgress?.({ phase, evaluations, workUsed, workBudget: budget, steps: steps.length, elapsedMs: now() - t0 });
  const cellsPerEval = Math.max(1, baseline.egress.grid.N);
  const J = (m: Metrics) => efficiencyCost(m, baseline.metrics, w);
  let cur = baseline;
  const steps: Step[] = [];
  const notes: string[] = [];
  const seen = new Set([stateKey(input)]);
  let evaluations = 0, workUsed = 0;
  let status: SearchStatus = "complete";

  // Returns null when the search must stop (budget, time, cancel); sets `status`.
  const evalOne = (s: HabitatScenario): Evaluation | null => {
    if (opts.shouldCancel?.()) { status = "cancelled"; return null; }
    if (now() - t0 > deadline) { status = "partial-time"; return null; }
    if (workUsed + cellsPerEval > budget) { status = "partial-budget"; return null; }
    evaluations++;
    workUsed += cellsPerEval; // counted for cache hits too, so a warm cache never changes the result
    if (evaluations % PROGRESS_EVERY === 0) progress();
    return evaluateAny(s);
  };
  const stopped = () => status !== "complete";

  // ---- one round: best acceptable single move from `cur` ----
  // `fullRepairOnly`: accept repairs only if they remove an error (not just shrink one).
  const round = (allow: Verdict[], fullRepairOnly = false): { e: Evaluation; move: Move; verdict: Verdict } | null => {
    const moves = generateMoves(cur.scenario, opts, focusZones(cur), a);
    const all = moves.length * cellsPerEval <= budget / 20;
    const ranked = all ? moves : rankBySurrogate(cur, moves, a).slice(0, topK);
    let best: { e: Evaluation; move: Move; verdict: Verdict; k: number[] } | null = null;
    const jcur = J(cur.metrics);
    for (const move of ranked) {
      const next = applyMove(cur.scenario, move, a);
      if (seen.has(stateKey(next))) continue; // never undo an earlier step (no cycling)
      const e = evalOne(next);
      if (!e) break;
      const jc = J(e.metrics);
      const verdict = judge(e.metrics, cur.metrics, jc, jcur);
      if (!verdict || !allow.includes(verdict)) continue;
      // A partial repair (same error count, smaller size) may not add warnings or lengthen evacuation.
      const partial = verdict === "repair" && e.metrics.errors === cur.metrics.errors;
      if (partial && (fullRepairOnly || e.metrics.warnings > cur.metrics.warnings)) continue;
      if (!gate(cur, e, verdict === "efficiency" || partial).ok) continue;
      const k = key(e.metrics, jc);
      if (!best || lexLess(k, best.k)) best = { e, move, verdict, k };
    }
    return best;
  };
  // Two-step repair: a neutral move of a zone next to an error (gate-safe, nothing worse), then a move
  // of an affected zone that removes an error. Candidates are pre-filtered geometrically so only
  // promising pairs are fully evaluated.
  const makeRoom = (): { m1: Move; e1: Evaluation; m2: Move; e2: Evaluation; forZones: string[] } | null => {
    const s = cur.scenario;
    const affected = new Set(cur.audit.findings.filter((f) => f.severity === "error").flatMap((f) => f.affectedZoneIds).filter((id) => !s.zones.find((z) => z.id === id)?.locked));
    const near = new Set(s.zones.filter((z) => !z.locked && !affected.has(z.id) && s.zones.some((o) => affected.has(o.id) && gap(z.rect, o.rect) < 1)).map((z) => z.id));
    if (!affected.size || !near.size) return null;
    const geo0 = geometricError(s, a);
    let best: { m1: Move; e1: Evaluation; m2: Move; e2: Evaluation; k: number[] } | null = null;
    for (const m1 of generateMoves(s, { ...opts, allowDoor: false }, near, a)) {
      const s1 = applyMove(s, m1, a);
      if (seen.has(stateKey(s1)) || geometricError(s1, a) > geo0 + EPS) continue;
      const m2s = generateMoves(s1, { ...opts, allowDoor: false }, affected, a).filter((m2) => geometricError(applyMove(s1, m2, a), a) < geo0 - EPS);
      if (!m2s.length) continue;
      const e1 = evalOne(s1);
      if (!e1) break;
      const neutral = e1.metrics.errors <= cur.metrics.errors && e1.metrics.warnings <= cur.metrics.warnings && gate(cur, e1, true).ok;
      if (!neutral) continue;
      for (const m2 of m2s) {
        const e2 = evalOne(applyMove(s1, m2, a));
        if (!e2) break;
        if (e2.metrics.errors >= cur.metrics.errors || !gate(e1, e2, false).ok) continue;
        const k = key(e2.metrics, J(e2.metrics));
        if (!best || lexLess(k, best.k)) best = { m1, e1, m2, e2, k };
      }
      if (stopped()) break;
    }
    return best && { ...best, forZones: [...affected].sort() };
  };

  const accept = (p: Phase, move: Move, e: Evaluation, makesRoomFor?: string[]) => {
    steps.push({ phase: p, move, before: cur, after: e, ...(makesRoomFor ? { makesRoomFor } : {}) });
    seen.add(stateKey(e.scenario));
    cur = e;
    opts.onStep?.(steps[steps.length - 1], steps.length - 1);
    progress();
  };

  // 1. Repair, in order of preference: a move that removes an error; "make room, then remove an error";
  //    a move that only shrinks an error.
  while (steps.length < maxSteps && cur.metrics.errors > 0 && !stopped()) {
    const full = round(["repair"], true);
    if (full) { accept("repair", full.move, full.e); continue; }
    const pair = !stopped() && makeRoom();
    if (pair) {
      accept("repair", pair.m1, pair.e1, pair.forZones);
      accept("repair", pair.m2, pair.e2);
      continue;
    }
    const partial = !stopped() && round(["repair"]);
    if (!partial) break;
    accept("repair", partial.move, partial.e);
  }
  if (!stopped() && cur.metrics.errors > 0)
    notes.push(`${cur.metrics.errors} error(s) could not be fixed by single moves within the safety constraints. They need a manual change (for example unlocking, resizing or removing a zone).`);

  // 2. Door suggestions for unlocked zones without a door (older layouts).
  phase = "door";
  for (const z of cur.scenario.zones.filter((x) => !x.door && !x.locked)) {
    if (stopped() || steps.length >= maxSteps) break;
    let best: { e: Evaluation; move: Move; k: number[] } | null = null;
    for (const side of ["north", "east", "south", "west"] as Side[]) {
      const move: Move = { kind: "door", zoneId: z.id, door: { side, offset: (side === "north" || side === "south" ? z.rect.width : z.rect.length) / 2 } };
      const e = evalOne(applyMove(cur.scenario, move, a));
      if (!e) break;
      if (!gate(cur, e, false).ok || e.metrics.errors > cur.metrics.errors || e.metrics.warnings > cur.metrics.warnings) continue;
      const own = e.egress.routes.find((r) => r.zoneId === z.id)?.distanceM ?? Infinity;
      const k = [...key(e.metrics, J(e.metrics)), own];
      if (!best || lexLess(k, best.k)) best = { e, move, k };
    }
    if (best) accept("door", best.move, best.e);
    else if (!stopped()) notes.push(`No door side keeps ${z.name}'s evacuation route at least as good; it was left without a door.`);
  }

  // 2b. Seeded exploration (alternatives only): accept a few slightly worse but fully safe moves so the
  //     improvement phase starts from a different place and can reach a different local optimum.
  if (opts.explore && !stopped()) {
    phase = "explore";
    const rand = prng(opts.explore.seed);
    const maxWorse = opts.explore.maxWorsening ?? 0.05;
    const PER_STEP = 30; // evaluations tried per exploration step
    for (let n = 0; n < (opts.explore.steps ?? 4) && !stopped() && steps.length < maxSteps; n++) {
      const jcur = J(cur.metrics);
      const candidates = shuffle(generateMoves(cur.scenario, opts, focusZones(cur), a), rand).slice(0, PER_STEP);
      let taken = false;
      for (const move of candidates) {
        const next = applyMove(cur.scenario, move, a);
        if (seen.has(stateKey(next))) continue;
        const e = evalOne(next);
        if (!e) break;
        const m = e.metrics, c = cur.metrics;
        const noWorseRules = m.errors <= c.errors && m.errorSize <= c.errorSize + EPS && m.warnings <= c.warnings && m.warningSize <= c.warningSize + EPS;
        if (!noWorseRules || J(m) > jcur + maxWorse || !gate(cur, e, true).ok) continue;
        accept("explore", move, e);
        taken = true;
        break;
      }
      if (!taken) break;
    }
  }

  // 3. Improve: fewer/smaller warnings, then efficiency (strict evacuation gate).
  phase = "improve";
  while (!stopped() && steps.length < maxSteps) {
    const best = round(["repair", "warning", "efficiency"]);
    if (!best) break;
    accept(best.verdict === "repair" ? "repair" : "improve", best.move, best.e);
  }
  if (steps.length >= maxSteps && status === "complete") { status = "partial-budget"; notes.push(`Stopped after ${maxSteps} suggestions.`); }

  return { preset: opts.preset, baseline, steps, final: cur, status, evaluations, workUsed, notes };
}

// Zones that get candidate moves this round: all unlocked zones for small layouts (≤ FOCUS_MAX); for
// large ones, zones named in errors, then warnings, then the longest evacuation routes, up to FOCUS_MAX.
const FOCUS_MAX = 40;
function focusZones(e: Evaluation): Set<string> | undefined {
  const unlocked = new Set(e.scenario.zones.filter((z) => !z.locked).map((z) => z.id));
  if (unlocked.size <= FOCUS_MAX) return undefined;
  const ordered = [
    ...e.audit.findings.filter((f) => f.severity === "error").flatMap((f) => f.affectedZoneIds),
    ...e.audit.findings.filter((f) => f.severity === "warning").flatMap((f) => f.affectedZoneIds),
    ...[...e.egress.routes].sort((p, q) => q.distanceM - p.distanceM || (p.zoneId < q.zoneId ? -1 : 1)).map((r) => r.zoneId),
  ];
  const ids = new Set<string>();
  for (const id of ordered) { if (ids.size >= FOCUS_MAX) break; if (unlocked.has(id)) ids.add(id); }
  return ids;
}

// Cheap pre-ranking for large layouts (lower is better). Only orders candidates; every accepted move
// is still fully evaluated and gated.
function rankBySurrogate(e: Evaluation, moves: Move[], a: Assumptions): Move[] {
  const s = e.scenario;
  const { width: W, length: L } = s.habitat;
  const clear = s.exits.map((x) => exitClearance(x, W, L, a));
  const bounds: Rect = { x: 0, y: 0, width: W, length: L };
  const doorMid = (z: HabitatZone): Point => { if (!z.door) return { x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 }; const [p, q] = doorSegment(z.rect, z.door, a); return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; };
  const g = e.egress.grid;
  const field = (p: Point) => { const i = Math.min(g.nx - 1, Math.max(0, Math.floor(p.x / g.st))), j = Math.min(g.ny - 1, Math.max(0, Math.floor(p.y / g.st))); const d = e.egress.anyDist[j * g.nx + i]; return Number.isFinite(d) ? d : Math.hypot(p.x, p.y - L / 2) + 50; };
  const cost = (zs: HabitatZone[], changed: Set<string>) => {
    let c = 0;
    for (const z of zs) {
      if (!changed.has(z.id)) continue;
      const area = z.rect.width * z.rect.length;
      c += 1000 * (area - overlapArea(z.rect, bounds));
      for (const r of clear) c += 1000 * overlapArea(z.rect, r);
      for (const o of zs) if (o.id !== z.id) {
        c += 1000 * overlapArea(z.rect, o.rect);
        const quietNoisy = (a.quietZones.includes(z.type) && a.noisyZones.includes(o.type)) || (a.noisyZones.includes(z.type) && a.quietZones.includes(o.type));
        if (quietNoisy) c += 10 * Math.max(0, a.marginFactor * a.noiseSeparation - gap(z.rect, o.rect));
      }
      c += 0.1 * field(doorMid(z));
    }
    return c;
  };
  const scored = moves.map((m, i) => {
    const after = applyMove(s, m, a);
    const changed = new Set(m.kind === "swap" ? m.zoneIds : [m.zoneId]);
    return { m, i, d: cost(after.zones, changed) - cost(s.zones, changed) };
  });
  return scored.sort((p, q) => p.d - q.d || p.i - q.i).map((x) => x.m);
}

// Total m² of overlap between zones, area outside the habitat and exit keep-clear intrusion (cheap, no routing).
function geometricError(s: HabitatScenario, a: Assumptions): number {
  const { width: W, length: L } = s.habitat;
  const bounds: Rect = { x: 0, y: 0, width: W, length: L };
  const clear = s.exits.map((x) => exitClearance(x, W, L, a));
  let t = 0;
  s.zones.forEach((z, i) => {
    t += z.rect.width * z.rect.length - overlapArea(z.rect, bounds);
    for (const c of clear) t += overlapArea(z.rect, c);
    for (let j = i + 1; j < s.zones.length; j++) t += overlapArea(z.rect, s.zones[j].rect);
  });
  return t;
}
