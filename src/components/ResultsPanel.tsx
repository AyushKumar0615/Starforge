import { ASSUMPTIONS as DEFAULT_ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { CATEGORY_LABEL, unscoredCategories, unscoredFindings } from "../domain/audit";
import type { AuditResult, Finding, HabitatScenario } from "../domain/types";
import { FindingExplanation } from "./findings/FindingExplanation";

import type { ReactNode } from "react";

type Props = { hidden?: boolean; routes: ReactNode; volume?: ReactNode; stress?: ReactNode; assumptions?: Assumptions; onEditThresholds?: () => void; onExport?: (kind: "pdf" | "md") => void; result: AuditResult | null; stale: boolean; onRun: () => void; onFinding: (f: Finding) => void; activeFindingId: string | null; project?: HabitatScenario };

export const STATUS_TEXT = { safe: "SAFE", caution: "CAUTION", unsafe: "UNSAFE" } as const;
const ICON = { error: "✕", warning: "!", info: "i" };

// One panel for both states, never one per state: `routes`, `volume` and `stress` must keep their position
// in the tree. React rebuilds a child that moves, and a rebuilt StressTestPanel loses the result it is
// holding — running the audit used to wipe a stress-test result that was on screen (M23, D-041).
// M24 merge: origin/main returned a different <aside> when there was no result, which is that same bug.
// Its presentation is kept (disclosures, per-finding explanations, volume ledger); its structure is not.
export function ResultsPanel(props: Props) {
  const { hidden, routes, volume, stress, result, onRun } = props;
  return (
    <aside className="panel right" role="tabpanel" aria-labelledby="tab-audit" hidden={hidden}>
      <h2>Layout audit</h2>
      {result ? <AuditBody {...props} result={result} /> : <EmptyState onRun={onRun} />}
      <Details routes={routes} volume={volume} />
      {stress}
      <Disclaimer />
    </aside>
  );
}

const EmptyState = ({ onRun }: { onRun: () => void }) => (
  <div className="empty-state">
    <p>Checks have not been run on this layout yet.</p>
    <button className="btn primary" onClick={onRun}>Run habitat audit</button>
    <p className="hint">Checks bounds, overlap, volume per crew, neighbour conflicts, noise separation, and emergency egress.</p>
  </div>
);

function AuditBody({ assumptions, onEditThresholds, onExport, result, stale, onRun, onFinding, activeFindingId, project }: Props & { result: AuditResult }) {
  const ASSUMPTIONS = assumptions ?? DEFAULT_ASSUMPTIONS; // M21: show the thresholds the audit used
  const errors = result.findings.filter((f) => f.severity === "error");
  const warnings = result.findings.filter((f) => f.severity !== "error");
  const m = result.metrics;
  // D-044: findings in a category worth 0 points. They are in the list below and set the status above, but
  // the number in the score card cannot show them, so say so rather than let the score imply they are absent.
  const unscored = unscoredFindings(result.findings, ASSUMPTIONS);
  const unscoredErrors = unscored.filter((f) => f.severity === "error").length;
  const unscoredWhere = unscoredCategories(result.findings, ASSUMPTIONS).map((c) => CATEGORY_LABEL[c]).join(", ");
  return (
    <>
      {stale && (
        <div className="stale" role="status">
          The layout or the thresholds changed since this audit. <button className="btn small" onClick={onRun}>Re-run</button>
        </div>
      )}
      <div className={`status-card ${result.overallStatus}${stale ? " is-stale" : ""}`}>
        <div>
          <div className={`status-badge ${result.overallStatus}`}>{STATUS_TEXT[result.overallStatus]}</div>
          <div className="status-sub">Prototype heuristic, not certification</div>
        </div>
        <div className="score"><span className="score-num">{result.score}</span><span className="score-max">/100</span></div>
      </div>
      {unscored.length > 0 && (
        <p className="unscored" role="note">
          <strong>{unscored.length} finding{unscored.length === 1 ? "" : "s"} carry no points</strong>{unscoredErrors > 0 ? `, ${unscoredErrors} of them error${unscoredErrors === 1 ? "" : "s"}` : ""} — {unscoredWhere} {unscored.length === 1 ? "is" : "are"} reported but not scored, so the score above does not reflect {unscored.length === 1 ? "it" : "them"}. The status does: <strong>{STATUS_TEXT[result.overallStatus]}</strong> is the verdict, not the number.
        </p>
      )}
      {onExport && (
        <div className="report-export" role="group" aria-label="Export audit report">
          <span className="hint">Audit report{stale ? " (for the audited layout; re-run for the current one)" : ""}:</span>
          <button className="btn small" onClick={() => onExport("pdf")}>Export PDF</button>
          <button className="btn small" onClick={() => onExport("md")}>Export Markdown</button>
        </div>
      )}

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
          {unscored.length > 0 && (
            <p className="bar-note">Not in this breakdown: {unscoredWhere} — {unscored.length} finding{unscored.length === 1 ? "" : "s"} worth 0 points by design, listed in full above.</p>
          )}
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
        <p className="hint">Team-chosen prototype assumptions, not verified standards. {onEditThresholds ? <button className="btn small link" onClick={onEditThresholds}>Edit thresholds</button> : null}</p>
      </details>
    </>
  );
}

// Route table and volume ledger: one click away, below the audit, and in the same place in the tree
// whether or not an audit has been run (D-041).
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
