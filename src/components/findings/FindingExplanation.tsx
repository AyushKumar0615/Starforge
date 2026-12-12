import { evidenceLabel, RATIONALE_LABEL, rationaleFor, thresholdFor } from "../../domain/ruleRationale";
import type { Finding, HabitatScenario } from "../../domain/types";
import { findingWhere } from "../../report/findingWhere";

const value = (v: string | number | boolean) => (typeof v === "number" ? v.toLocaleString(undefined, { maximumFractionDigits: 2 }) : typeof v === "boolean" ? (v ? "Yes" : "No") : v);

/**
 * The explanation of one finding: where, evidence (with units only where the evidence key names one), the
 * rule and its threshold from ASSUMPTIONS, why it matters and possible impact (the rule rationale catalogue),
 * and the engine's own suggested action. A rule without a catalogue entry shows no rationale section.
 */
export function FindingExplanation({ f, project, open = false, onLocate }: { f: Finding; project: HabitatScenario; open?: boolean; onLocate?: (f: Finding) => void }) {
  const r = rationaleFor(f.ruleId);
  const threshold = thresholdFor(f.ruleId);
  const evidence = Object.entries(f.evidence ?? {});
  return <details className="explain" open={open || undefined}>
    <summary>Explain this finding</summary>
    <dl className="facts">
      <div><dt>Where</dt><dd>{findingWhere(f, project)}{onLocate && <button className="btn small" onClick={() => onLocate(f)}>Locate</button>}</dd></div>
      <div><dt>Rule</dt><dd>{f.ruleId}{r ? ` · ${r.name}` : ""}</dd></div>
      {r && <div><dt>Checks</dt><dd>{r.checks}</dd></div>}
      {threshold && <div><dt>Threshold</dt><dd>{threshold}</dd></div>}
    </dl>
    {evidence.length > 0 && <>
      <h5>Evidence</h5>
      <dl className="facts">{evidence.map(([key, v]) => { const { label, unit } = evidenceLabel(key); return <div key={key}><dt>{label}</dt><dd>{value(v)}{unit && typeof v === "number" ? ` ${unit}` : ""}</dd></div>; })}</dl>
    </>}
    {r && <>
      <h5>Why it matters</h5><p>{r.why}</p>
      <h5>Possible impact</h5><p>{r.impact}</p>
    </>}
    <h5>Suggested action</h5><p>{f.recommendation}</p>
    {r && <p className="hint explain-source">{RATIONALE_LABEL}. Thresholds are prototype assumptions, not standards.</p>}
  </details>;
}
