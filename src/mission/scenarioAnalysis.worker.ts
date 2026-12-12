import { compareMissions } from "./scenarioAnalysis";

self.onmessage = (e: MessageEvent<Parameters<typeof compareMissions>>) => {
  try { self.postMessage({ rows: compareMissions(...e.data) }); }
  catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }); }
};
