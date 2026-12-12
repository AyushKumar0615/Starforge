import type { HabitatScenario } from "../domain/types";
import { runOne, type Settings } from "./monteCarlo";

// M29: Monte Carlo runs off the main thread. One worker handles a slice of run indices.
export type McRequest = { project: HabitatScenario; settings: Settings; indices: number[] };
self.onmessage = (e: MessageEvent<McRequest>) => {
  const { project, settings, indices } = e.data;
  try { for (const i of indices) self.postMessage({ result: runOne(project, settings, i) }); self.postMessage({ done: true }); }
  catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }); }
};
