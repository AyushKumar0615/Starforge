import type { HabitatScenario } from "../domain/types";
import { EvaluationCache } from "./cache";
import { explain, type Recommendation } from "./explain";
import { optimize, type Progress, type SearchOptions, type SearchResult, type Step } from "./search";

// WORKER PROTOCOL (ORBITAL 2.1, M5). Plain, cloneable messages only. `createHandler` holds the logic so
// it can be tested without a real Worker; worker.ts is a thin wrapper around it.

// Options that can cross the worker boundary (no functions).
export type WorkerSearchOptions = Omit<SearchOptions, "now" | "shouldCancel" | "cache" | "onProgress" | "onStep">;

export type ToWorker =
  | { type: "run"; runId: number; scenario: HabitatScenario; options: WorkerSearchOptions }
  | { type: "clear-cache" };

export type FromWorker =
  | { type: "progress"; runId: number; progress: Progress }
  | { type: "step"; runId: number; index: number; step: Step }
  | { type: "done"; runId: number; result: SearchResult; recommendations: Recommendation[]; cache: { hits: number; misses: number; entries: number } }
  | { type: "error"; runId: number; message: string };

export function createHandler(cache = new EvaluationCache()) {
  return (msg: ToWorker, post: (m: FromWorker) => void) => {
    if (msg.type === "clear-cache") { cache.clear(); return; }
    if (msg.type !== "run") return;
    const { runId } = msg;
    try {
      const result = optimize(msg.scenario, {
        ...msg.options,
        cache,
        onProgress: (progress) => post({ type: "progress", runId, progress }),
        onStep: (step, index) => post({ type: "step", runId, index, step }),
      });
      post({ type: "done", runId, result, recommendations: explain(result), cache: { hits: cache.hits, misses: cache.misses, entries: cache.size } });
    } catch (e) {
      post({ type: "error", runId, message: e instanceof Error ? e.message : String(e) });
    }
  };
}
