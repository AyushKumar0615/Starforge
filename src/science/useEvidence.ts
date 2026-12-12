import { useMemo } from "react";
import type { ThresholdProfile } from "../domain/thresholds";
import type { AuditResult, HabitatScenario } from "../domain/types";
import type { Environment } from "../sim/lifeSupport";
import { traceability, type TraceRow } from "./requirements";
import { breachRate, nominalRun } from "./verifyRun";

// M24 hook: verification runs + traceability for the layout on screen. Runs only while `active` (the Audit tab),
// keyed on the layout JSON, so dragging in other tabs costs nothing.
export function useEvidence(active: boolean, json: string, scenario: HabitatScenario, audit: AuditResult | null, profile: ThresholdProfile, environment: Environment): { rows: TraceRow[]; runNote: string } | null {
  const runs = useMemo(() => {
    if (!active) return null;
    try { return { run: nominalRun(scenario, environment), breach: breachRate(scenario, environment) }; } catch { return { run: null, breach: null }; }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [active, json, environment]);
  return useMemo(() => runs && {
    rows: traceability({ audit, profile, environment, run: runs.run, breach: runs.breach }),
    runNote: runs.run ? `Verification run: 24 h nominal operation of this layout (${environment}), lumped life-support model, all systems on.` : "The verification run failed for this layout.",
  }, [runs, audit, profile, environment]);
}
