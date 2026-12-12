import { ASSUMPTIONS } from "../domain/assumptions";
import type { AuditResult, Finding, HabitatScenario } from "../domain/types";
import { FindingExplanation } from "./findings/FindingExplanation";

import type { ReactNode } from "react";

type Props = { hidden?: boolean; routes: ReactNode; volume?: ReactNode; result: AuditResult | null; stale: boolean; onRun: () => void; onFinding: (f: Finding) => void; activeFindingId: string | null; project?: HabitatScenario };

export const STATUS_TEXT = { safe: "SAFE", caution: "CAUTION", unsafe: "UNSAFE" } as const;
const ICON = { error: "✕", warning: "!", info: "i" };

export function ResultsPanel({ hidden, routes, volume, result, stale, onRun, onFinding, activeFindingId, project }: Props) {
  if (!result)
    return (
      <aside className="panel right" role="tabpanel" aria-labelledby="tab-audit" hidden={hidden}>
      <h2>Layout audit</h2>
        <div className="empty-state">
          <p>Checks have not been run on this layout yet.</p>
          <button className="btn primary" onClick={onRun}>Run habitat audit</button>
          <p className="hint">Checks bounds, overlap, volume per crew, neighbour conflicts, noise separation, and emergency egress.</p>
        </div>
        <Details routes={routes} volume={volume} />
        <Disclaimer />
      </aside>
    );
  const errors = result.findings.filter((f) => f.severity === "error");
  const warnings = result.findings.filter((f) => f.severity !== "error");
  const m = result.metrics;
  return (
    <aside className="panel right" role="tabpanel" aria-labelledby="tab-audit" hidden={hidden}>
      <h2>Layout audit</h2>
      {stale && (
        <div className="stale" role="status">
          Layout changed since this audit. <button className="btn small" onClick={onRun}>Re-run</button>
        </div>
      )}
      <div className={`status-card ${result.overallStatus}${stale ? " is-stale" : ""}`}>
        <div>
          <div className={`status-badge ${result.overallStatus}`}>{STATUS_TEXT[result.overallStatus]}</div>
          <div className="status-sub">Prototype heuristic, not certification</div>
        </div>
        <div className="score"><span className="score-num">{result.score}</span><span className="score-max">/100</span></div>
      </div>

      <section>
        <h3>Findings</h3>
        {!result.findings.length && <p className="empty">No issues found under the current prototype assumptions.</p>}
        {[["Errors", errors], ["Warnings", warnings]].map(([label, list]) => (list as Finding[]).length ? (
          <div key={label as string}>
            <h4>{label as string} ({(list as Finding[]).length})</h4>
            <ul className="findings">
              {(list as Finding[]).map((f) => (
                <li key={f.id}>
                  <button className={`finding ${f.severity}${activeFindingId === f.id ? " active" : ""}`} onClick={() => onFinding(f)} aria-label={`${f.severity}: ${f.title}. Show affected zones.`}>
                    <div className="finding-head"><span className={`sev ${f.severity}`} aria-hidden>{ICON[f.severity]}</span><span className="rule">{f.ruleId}</span><span className="finding-title">{f.title}</span></div>
                    <p>{f.message}</p>
                    <p className="rec">→ {f.recommendation}</p>
                  </button>
                  {project && <FindingExplanation f={f} project={project} />}
                </li>
              ))}
            </ul>
          </div>
        ) : null)}
      </section>

      <Details routes={routes} volume={volume} />
      <details className="disclosure">
        <summary>Score breakdown and metrics</summary>
        <div className="disclosure-body">
        <h4>Score breakdown</h4>
        {result.scoreBreakdown.map((b) => (
          <div key={b.category} className="bar-row" title={b.explanation}>
            <div className="bar-head"><span>{b.label}</span><span className="mono">{b.score}/{b.maxScore}</span></div>
            <div className="bar"><div className={`bar-fill ${b.score === b.maxScore ? "ok" : b.score === 0 ? "bad" : "mid"}`} style={{ width: `${(b.score / b.maxScore) * 100}%` }} /></div>
            <div className="bar-note">{b.explanation}</div>
          </div>
        ))}
        <h4>Metrics</h4>
        <dl className="metrics">
          <dt>Floor area</dt><dd>{m.totalFloorArea} m²</dd>
          <dt>Zones occupy</dt><dd>{m.occupiedArea} m²</dd>
          <dt>Floor per crew</dt><dd>{m.areaPerCrewMember} m²</dd>
          <dt>Volume per crew</dt><dd>{m.volumePerCrewMember} m³</dd>
          <dt>Zones with exit route</dt><dd>{m.reachableZoneCount} / {m.totalZoneCount}</dd>
        </dl>
      </div>
      </details>
      <details className="assumptions">
        <summary>Prototype assumptions</summary>
        <ul>
          <li>Volume target per crew: {ASSUMPTIONS.volumeTargets.map((t) => `${t.target} m³ up to ${t.maxDays === Infinity ? "any length" : t.maxDays + " days"}`).join("; ")}. Below {ASSUMPTIONS.volumeErrorRatio * 100}% is an error.</li>
          <li>Sleep area: {ASSUMPTIONS.sleepAreaPerCrew} m² per crew member. Storage: {ASSUMPTIONS.storageAreaPerCrewDay} m² per crew member per day.</li>
          <li>Conflict pairs (closer than {ASSUMPTIONS.adjacencyDistance} m): {ASSUMPTIONS.conflictPairs.map((p) => p.join("–")).join(", ")}.</li>
          <li>Noise: {ASSUMPTIONS.noisyZones.join(", ")} at least {ASSUMPTIONS.noiseSeparation} m from {ASSUMPTIONS.quietZones.join(", ")}.</li>
          <li>Egress: shortest walkable path on a {ASSUMPTIONS.gridStep} m grid from each zone's {ASSUMPTIONS.doorWidth} m door to the exit. Passages under {ASSUMPTIONS.minPassageWidth} m are "narrow" (EGR-04). {ASSUMPTIONS.exitClearanceDepth} m keep-clear area at the exit. Zones without a door are assumed open on every side.</li>
          <li>Time: walking {ASSUMPTIONS.walkingSpeed} m/s; group estimate adds {ASSUMPTIONS.responseTime} s response and {ASSUMPTIONS.exitHeadway} s per extra person at the exit; target {ASSUMPTIONS.evacuationTarget} s (EGR-06). Indicative only.</li>
          <li>Storeys (M9): vertical travel counts as {ASSUMPTIONS.stairDistancePerMetre} m of walking per metre climbed on stairs and {ASSUMPTIONS.ladderDistancePerMetre} m on emergency ladders; elevators and utility shafts are never escape routes; minimum slab between storeys {ASSUMPTIONS.minSlabThickness} m (STR-01). Structural (STR) checks compare layout geometry only and are not engineering calculations.</li>
          <li>Scoring: each category starts at its maximum; −{ASSUMPTIONS.deduction.error} per error, −{ASSUMPTIONS.deduction.warning} per warning, floor 0.</li>
        </ul>
        <p className="hint">Edit in <code>src/domain/assumptions.ts</code>.</p>
      </details>
      <Disclaimer />
    </aside>
  );
}

// Route table and volume ledger: one click away, below the audit status and findings.
const Details = ({ routes, volume }: { routes: ReactNode; volume?: ReactNode }) => <>
  <details className="disclosure" open>
    <summary>Evacuation routes</summary>
    <div className="disclosure-body">{routes}</div>
  </details>
  {volume && <details className="disclosure">
    <summary>Volume breakdown</summary>
    <div className="disclosure-body">{volume}</div>
  </details>}
</>;

const Disclaimer = () => <p className="disclaimer">ORBITAL is a hackathon prototype. Thresholds are team-chosen assumptions, not NASA/ESA or flight-safety standards. A score is not proof of real-world safety.</p>;
