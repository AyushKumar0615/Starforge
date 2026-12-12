import type { Assumptions } from "../domain/assumptions";
import type { HabitatScenario } from "../domain/types";
import { generateAlternative, type Alternative, type AlternativeSpec } from "./alternatives";
import { EvaluationCache } from "./cache";
import type { MoveOptions } from "./moves";
import { explain, type Recommendation } from "./explain";
import { optimize, type Progress, type SearchOptions, type SearchResult, type Step } from "./search";

// WORKER PROTOCOL (ORBITAL 2.1, M5). Plain, cloneable messages only. `createHandler` holds the logic so
// it can be tested without a real Worker; worker.ts is a thin wrapper around it.

// Options that can cross the worker boundary (no functions).
// M21: `assumptions` (optional, cloneable) are the thresholds the run uses; absent = the defaults.
export type WorkerSearchOptions = Omit<SearchOptions, "now" | "shouldCancel" | "cache" | "onProgress" | "onStep"> & { assumptions?: Assumptions };

export type ToWorker =
  | { type: "run"; runId: number; scenario: HabitatScenario; options: WorkerSearchOptions }
  | { type: "alternatives"; runId: number; scenario: HabitatScenario; specs: AlternativeSpec[]; moves: MoveOptions; assumptions?: Assumptions }
  | { type: "clear-cache" };

export type FromWorker =
  | { type: "progress"; runId: number; progress: Progress }
  | { type: "step"; runId: number; index: number; step: Step }
  | { type: "done"; runId: number; result: SearchResult; recommendations: Recommendation[]; cache: { hits: number; misses: number; entries: number } }
  | { type: "error"; runId: number; message: string }
  | { type: "alt-progress"; runId: number; index: number; total: number; progress: Progress }
  | { type: "alternative"; runId: number; index: number; alternative: Alternative }
  | { type: "alternatives-done"; runId: number };

export function createHandler(cache = new EvaluationCache()) {
  return (msg: ToWorker, post: (m: FromWorker) => void) => {
    if (msg.type === "clear-cache") { cache.clear(); return; }
    if (msg.type === "alternatives") {
      const { runId, specs } = msg;
      try {
        specs.forEach((spec, index) => {
          const alternative = generateAlternative(msg.scenario, spec, msg.moves, { cache, onProgress: (progress) => post({ type: "alt-progress", runId, index, total: specs.length, progress }) }, msg.assumptions);
          post({ type: "alternative", runId, index, alternative });
        });
        post({ type: "alternatives-done", runId });
      } catch (e) {
        post({ type: "error", runId, message: e instanceof Error ? e.message : String(e) });
      }
      return;
    }
    if (msg.type !== "run") return;
    const { runId } = msg;
    try {
      const { assumptions, ...options } = msg.options;
      const result = optimize(msg.scenario, {
        ...options,
        cache,
        onProgress: (progress) => post({ type: "progress", runId, progress }),
        onStep: (step, index) => post({ type: "step", runId, index, step }),
      }, assumptions);
      post({ type: "done", runId, result, recommendations: explain(result, assumptions), cache: { hits: cache.hits, misses: cache.misses, entries: cache.size } });
    } catch (e) {
      post({ type: "error", runId, message: e instanceof Error ? e.message : String(e) });
    }
  };
}
