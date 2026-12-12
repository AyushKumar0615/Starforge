import type { HabitatScenario } from "../domain/types";
import type { ThresholdProfile } from "../domain/thresholds";
import type { Environment } from "../sim/lifeSupport";
import { listCases, runStressTests, sensitivity, type StressOptions } from "./stressTests";

// M19/M20: stress tests and sensitivity off the main thread. Cancel = terminate the worker.
export type StressRequest =
  | { type: "suite"; project: HabitatScenario; profile: ThresholdProfile; options: StressOptions }
  | { type: "sensitivity"; project: HabitatScenario; profile: ThresholdProfile; caseId: string; minutes: number; environment?: Environment };

self.onmessage = (e: MessageEvent<StressRequest>) => {
  const req = e.data;
  try {
    if (req.type === "suite") {
      const report = runStressTests(req.project, req.profile, req.options, undefined, (done, total) => self.postMessage({ progress: { done, total } }));
      self.postMessage({ report });
    } else {
      const c = listCases(req.project).find((x) => x.id === req.caseId);
      if (!c) throw new Error("That case no longer exists in this layout.");
      self.postMessage({ sensitivity: sensitivity(req.project, c, req.profile, undefined, { minutes: req.minutes, environment: req.environment }) });
    }
  } catch (error) { self.postMessage({ error: error instanceof Error ? error.message : String(error) }); }
};
