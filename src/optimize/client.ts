import type { Assumptions } from "../domain/assumptions";
import type { HabitatScenario } from "../domain/types";
import { generateAlternative, type Alternative, type AlternativeSpec } from "./alternatives";
import { EvaluationCache, evaluationKey } from "./cache";
import { explain, type Recommendation } from "./explain";
import type { FromWorker, ToWorker, WorkerSearchOptions } from "./protocol";
import type { MoveOptions } from "./moves";
import { DEFAULT_WORK_BUDGET, optimize, type Progress, type SearchResult, type Step } from "./search";

// OPTIMIZER CLIENT (ORBITAL 2.1, M5): main-thread side of the worker.
// - One run at a time; starting a new run cancels the previous one.
// - Stale-result protection: every message carries a runId; messages from older runs are ignored, and
//   each outcome records the key of the layout it was computed for (see isStale).
// - Cancel terminates the worker immediately (it cannot be interrupted mid-computation otherwise) and
//   returns the steps received so far. The next run starts a fresh worker.
// - Worker failure (cannot start, crashes, or goes silent past the watchdog) falls back to running on
//   the main thread with a reduced budget, so the feature still works; the result says so.

export type WorkerLike = {
  postMessage(m: ToWorker): void;
  terminate(): void;
  onmessage: ((e: { data: FromWorker }) => void) | null;
  onerror: ((e: unknown) => void) | null;
  onmessageerror?: ((e: unknown) => void) | null;
};

export type RunOutcome =
  | { kind: "done"; result: SearchResult; recommendations: Recommendation[]; inputKey: string; viaWorker: boolean; fallbackReason?: string }
  | { kind: "cancelled"; steps: Step[]; inputKey: string }
  | { kind: "failed"; message: string; inputKey: string };

export type RunCallbacks = { onProgress?: (p: Progress) => void; onStep?: (s: Step, index: number) => void };
export type AltOutcome =
  | { kind: "done"; alternatives: Alternative[]; inputKey: string; viaWorker: boolean; fallbackReason?: string }
  | { kind: "cancelled"; alternatives: Alternative[]; inputKey: string }
  | { kind: "failed"; message: string; alternatives: Alternative[]; inputKey: string };
export type AltCallbacks = { onProgress?: (index: number, total: number, p: Progress) => void; onAlternative?: (alt: Alternative, index: number) => void };

// Key of everything that affects results; a result is stale when the current layout's key differs.
// M21: keys include the assumptions, so results go stale when thresholds change.
// M23: and the storeys and connections around this one, so adding a storey or a connection makes a run
// stale even though the search itself is single-storey (evaluationKey, the cache key, stays scoped to one
// storey). Floor names are left out for the same reason the audit key leaves names out: renaming the
// ground storey (the only rename possible while the optimizer is available) must not invalidate a run.
export const layoutKey = (s: HabitatScenario, a?: Assumptions) =>
  evaluationKey(s, a) + "\u0000" + JSON.stringify([s.building?.floors ?? [], s.building?.connections ?? []]);
export const isStale = (outcome: { inputKey: string }, current: HabitatScenario, a?: Assumptions) => outcome.inputKey !== layoutKey(current, a);

export const FALLBACK_WORK_BUDGET = 500_000; // ≈ 35 evaluations at 60 m (≈ 0.7 s pause); the whole search on small layouts

const defaultFactory = (): WorkerLike => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;

export class OptimizerClient {
  private worker: WorkerLike | null = null;
  private runId = 0;
  private active: { runId: number; cancel: () => void } | null = null;
  private inlineCache = new EvaluationCache(500_000);

  constructor(private factory: () => WorkerLike = defaultFactory, private watchdogMs = 15_000) {}

  get running() { return this.active !== null; }

  // Step-by-step suggestions (M6).
  run(scenario: HabitatScenario, options: WorkerSearchOptions, cb: RunCallbacks = {}): Promise<RunOutcome> {
    const inputKey = layoutKey(scenario, options.assumptions);
    const steps: Step[] = [];
    return this.launch<RunOutcome>((runId) => ({ type: "run", runId, scenario, options }), {
      onMessage: (m, finish) => {
        if (m.type === "progress") cb.onProgress?.(m.progress);
        else if (m.type === "step") { steps[m.index] = m.step; cb.onStep?.(m.step, m.index); }
        else if (m.type === "done") finish({ kind: "done", result: m.result, recommendations: m.recommendations, inputKey, viaWorker: true });
        else if (m.type === "error") finish({ kind: "failed", message: m.message, inputKey }); // optimizer error: same code would fail inline too
      },
      inline: (reason) => {
        const budget = Math.min(options.workBudget ?? DEFAULT_WORK_BUDGET, FALLBACK_WORK_BUDGET);
        const { assumptions, ...rest } = options;
        const result = optimize(scenario, { ...rest, workBudget: budget, cache: this.inlineCache, onProgress: cb.onProgress, onStep: cb.onStep }, assumptions);
        result.notes.push(`The background worker was unavailable (${reason}), so the search ran in the page with a smaller budget; the app may have paused briefly.`);
        return { kind: "done", result, recommendations: explain(result, assumptions), inputKey, viaWorker: false, fallbackReason: reason };
      },
      cancelled: () => ({ kind: "cancelled", steps: steps.filter(Boolean), inputKey }),
      failed: (message) => ({ kind: "failed", message, inputKey }),
    });
  }

  // Alternative layouts (M7): one full search per spec, sent back one by one. Cancel keeps finished ones.
  runAlternatives(scenario: HabitatScenario, specs: AlternativeSpec[], moves: MoveOptions, cb: AltCallbacks = {}, assumptions?: Assumptions): Promise<AltOutcome> {
    const inputKey = layoutKey(scenario, assumptions);
    const done: Alternative[] = [];
    return this.launch<AltOutcome>((runId) => ({ type: "alternatives", runId, scenario, specs, moves, ...(assumptions ? { assumptions } : {}) }), {
      onMessage: (m, finish) => {
        if (m.type === "alt-progress") cb.onProgress?.(m.index, m.total, m.progress);
        else if (m.type === "alternative") { done[m.index] = m.alternative; cb.onAlternative?.(m.alternative, m.index); }
        else if (m.type === "alternatives-done") finish({ kind: "done", alternatives: done.filter(Boolean), inputKey, viaWorker: true });
        else if (m.type === "error") finish({ kind: "failed", message: m.message, alternatives: done.filter(Boolean), inputKey });
      },
      inline: (reason) => {
        const budget = Math.floor(FALLBACK_WORK_BUDGET / Math.max(1, specs.length));
        const alts = specs.map((spec, i) => {
          const alt = generateAlternative(scenario, spec, moves, { cache: this.inlineCache, workBudget: budget, onProgress: (p) => cb.onProgress?.(i, specs.length, p) }, assumptions);
          alt.notes.push(`The background worker was unavailable (${reason}), so this alternative was generated in the page with a smaller budget.`);
          cb.onAlternative?.(alt, i);
          return alt;
        });
        return { kind: "done", alternatives: alts, inputKey, viaWorker: false, fallbackReason: reason };
      },
      cancelled: () => ({ kind: "cancelled", alternatives: done.filter(Boolean), inputKey }),
      failed: (message) => ({ kind: "failed", message, alternatives: done.filter(Boolean), inputKey }),
    });
  }

  // Shared run machinery: one run at a time, runId filtering (stale messages), watchdog, worker-failure
  // fallback to running in the page, and hard cancel.
  private launch<O>(request: (runId: number) => ToWorker, h: { onMessage: (m: FromWorker, finish: (o: O) => void) => void; inline: (reason: string) => O; cancelled: () => O; failed: (message: string) => O }): Promise<O> {
    this.cancel();
    const runId = ++this.runId;
    return new Promise<O>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (o: O) => {
        if (this.active?.runId !== runId) return; // already finished or superseded
        clearTimeout(timer);
        this.active = null;
        resolve(o);
      };
      this.active = { runId, cancel: () => { this.discardWorker(); finish(h.cancelled()); } };
      const fallback = (reason: string) => {
        this.discardWorker();
        try { finish(h.inline(reason)); } catch (e) { finish(h.failed(e instanceof Error ? e.message : String(e))); }
      };
      const armWatchdog = () => { clearTimeout(timer); timer = setTimeout(() => fallback(`no response for ${Math.round(this.watchdogMs / 1000)} s`), this.watchdogMs); };

      let w: WorkerLike;
      try {
        w = this.worker ??= this.factory();
      } catch (e) {
        fallback(`could not start: ${e instanceof Error ? e.message : String(e)}`);
        return;
      }
      w.onmessage = (e) => {
        const m = e.data;
        if (this.active?.runId !== runId || !("runId" in m) || m.runId !== runId) return; // stale message
        armWatchdog();
        h.onMessage(m, finish);
      };
      w.onerror = (e) => { if (this.active?.runId === runId) fallback(`crashed: ${(e as { message?: string })?.message ?? "unknown error"}`); };
      w.onmessageerror = () => { if (this.active?.runId === runId) fallback("sent an unreadable message"); };
      armWatchdog();
      try {
        w.postMessage(request(runId));
      } catch (e) {
        fallback(`could not receive the layout: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  }

  // Stops the current run at once; resolves it as "cancelled" with whatever was received so far.
  cancel() { this.active?.cancel(); }

  clearCache() { this.worker?.postMessage({ type: "clear-cache" }); this.inlineCache.clear(); }

  dispose() { this.cancel(); this.discardWorker(); }

  private discardWorker() {
    if (!this.worker) return;
    this.worker.onmessage = this.worker.onerror = null;
    try { this.worker.terminate(); } catch { /* already gone */ }
    this.worker = null;
  }
}
