import type { HabitatScenario } from "../domain/types";
import { EvaluationCache } from "../optimize/cache";
import { Cancelled, generateDesigns, type GenerationResult, type Progress } from "./generate";
import type { DesignRequirements } from "./requirements";

// DESIGN WORKER PROTOCOL. Plain, cloneable messages; createDesignHandler holds the logic so it is testable
// without a real Worker (worker.ts is a thin wrapper). Cancellation: the client terminates the worker
// (a synchronous search cannot be interrupted otherwise); an in-process `cancel` message is also honoured
// between optimizer evaluations by handlers that run with a message loop (tests, fallback).

export type ToDesignWorker =
  | { type: "generate"; runId: number; base: HabitatScenario; requirements: DesignRequirements; workBudget?: number }
  | { type: "cancel"; runId: number };

export type FromDesignWorker =
  | { type: "progress"; runId: number; progress: Progress }
  | { type: "done"; runId: number; result: GenerationResult }
  | { type: "cancelled"; runId: number }
  | { type: "error"; runId: number; message: string };

export function createDesignHandler(cache = new EvaluationCache(400_000)) {
  const cancelled = new Set<number>();
  return (msg: ToDesignWorker, post: (m: FromDesignWorker) => void) => {
    if (msg.type === "cancel") { cancelled.add(msg.runId); return; }
    const { runId } = msg;
    try {
      const result = generateDesigns(msg.base, msg.requirements, { cache, workBudget: msg.workBudget, shouldCancel: () => cancelled.has(runId), onProgress: (progress) => post({ type: "progress", runId, progress }) });
      post({ type: "done", runId, result });
    } catch (e) {
      if (e instanceof Cancelled) post({ type: "cancelled", runId });
      else post({ type: "error", runId, message: e instanceof Error ? e.message : String(e) });
    } finally {
      cancelled.delete(runId);
    }
  };
}
