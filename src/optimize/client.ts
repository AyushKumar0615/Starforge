import type { HabitatScenario } from "../domain/types";
import { EvaluationCache, evaluationKey } from "./cache";
import { explain, type Recommendation } from "./explain";
import type { FromWorker, ToWorker, WorkerSearchOptions } from "./protocol";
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

// Key of everything that affects results; a result is stale when the current layout's key differs.
export const layoutKey = (s: HabitatScenario) => evaluationKey(s);
export const isStale = (outcome: { inputKey: string }, current: HabitatScenario) => outcome.inputKey !== layoutKey(current);

export const FALLBACK_WORK_BUDGET = 500_000; // ≈ 35 evaluations at 60 m (≈ 0.7 s pause); the whole search on small layouts

const defaultFactory = (): WorkerLike => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }) as unknown as WorkerLike;

export class OptimizerClient {
  private worker: WorkerLike | null = null;
  private runId = 0;
  private active: { runId: number; finish: (o: RunOutcome) => void; steps: Step[]; inputKey: string } | null = null;
  private inlineCache = new EvaluationCache(500_000);

  constructor(private factory: () => WorkerLike = defaultFactory, private watchdogMs = 15_000) {}

  get running() { return this.active !== null; }

  run(scenario: HabitatScenario, options: WorkerSearchOptions, cb: RunCallbacks = {}): Promise<RunOutcome> {
    this.cancel();
    const runId = ++this.runId;
    const inputKey = layoutKey(scenario);
    return new Promise<RunOutcome>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (o: RunOutcome) => {
        if (this.active?.runId !== runId) return; // already finished or superseded
        clearTimeout(timer);
        this.active = null;
        resolve(o);
      };
      this.active = { runId, finish, steps: [], inputKey };

      const fallback = (reason: string) => {
        this.discardWorker();
        try {
          const budget = Math.min(options.workBudget ?? DEFAULT_WORK_BUDGET, FALLBACK_WORK_BUDGET);
          const result = optimize(scenario, { ...options, workBudget: budget, cache: this.inlineCache, onProgress: cb.onProgress, onStep: cb.onStep });
          result.notes.push(`The background worker was unavailable (${reason}), so the search ran in the page with a smaller budget; the app may have paused briefly.`);
          finish({ kind: "done", result, recommendations: explain(result), inputKey, viaWorker: false, fallbackReason: reason });
        } catch (e) {
          finish({ kind: "failed", message: e instanceof Error ? e.message : String(e), inputKey });
        }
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
        if (!this.active || m.runId !== runId || this.active.runId !== runId) return; // stale message
        armWatchdog();
        if (m.type === "progress") cb.onProgress?.(m.progress);
        else if (m.type === "step") { this.active.steps[m.index] = m.step; cb.onStep?.(m.step, m.index); }
        else if (m.type === "done") finish({ kind: "done", result: m.result, recommendations: m.recommendations, inputKey, viaWorker: true });
        else if (m.type === "error") finish({ kind: "failed", message: m.message, inputKey }); // optimizer error: same code would fail inline too
      };
      w.onerror = (e) => { if (this.active?.runId === runId) fallback(`crashed: ${(e as { message?: string })?.message ?? "unknown error"}`); };
      w.onmessageerror = () => { if (this.active?.runId === runId) fallback("sent an unreadable message"); };
      armWatchdog();
      try {
        w.postMessage({ type: "run", runId, scenario, options });
      } catch (e) {
        fallback(`could not receive the layout: ${e instanceof Error ? e.message : String(e)}`);
      }
    });
  }

  // Stops the current run at once; resolves it as "cancelled" with the steps received so far.
  cancel() {
    const a = this.active;
    if (!a) return;
    this.discardWorker();
    a.finish({ kind: "cancelled", steps: a.steps.filter(Boolean), inputKey: a.inputKey });
  }

  clearCache() { this.worker?.postMessage({ type: "clear-cache" }); this.inlineCache.clear(); }

  dispose() { this.cancel(); this.discardWorker(); }

  private discardWorker() {
    if (!this.worker) return;
    this.worker.onmessage = this.worker.onerror = null;
    try { this.worker.terminate(); } catch { /* already gone */ }
    this.worker = null;
  }
}
