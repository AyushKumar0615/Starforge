import { ASSUMPTIONS } from "../domain/assumptions";
import type { AuditResult, Finding } from "../domain/types";

import { useEffect, useState, type ReactNode } from "react";
import type { Category } from "../domain/types";

type Props = { hidden?: boolean; routes: ReactNode; volume?: ReactNode; result: AuditResult | null; stale: boolean; onRun: () => void; onFinding: (f: Finding) => void; activeFindingId: string | null; layoutId?: string; zoneName?: (id: string) => string };

// P2: why each kind of problem matters (plain-language context for the rule's own message and evidence).
export const WHY: Record<Category, string> = {
  geometry: "Rooms that overlap or leave the hull cannot be built as drawn, and every other check assumes rooms are where the plan puts them.",
  space: "Floor area and volume per crew member drive long-duration habitability: crowding, privacy, and room for the mission's supplies.",
  adjacency: "Some rooms should not share a wall: a galley next to hygiene or medical raises contamination and hygiene risks.",
  noise: "Exercise machines are loud and vibrate; next to sleep, work or medical rooms they disturb rest and focused work.",
  egress: "In a fire, toxic release or depressurisation every crew member must reach an exit quickly. Blocked, narrow or missing routes slow or prevent evacuation.",
  structure: "Storeys, stairs and shafts that do not line up cannot be built, and they can break the escape path between decks.",
};
// Where to act on a finding in the app.
const NEXT: Partial<Record<Category, string>> = {
  geometry: "Optimize tab → Safety repairs proposes a specific move for this, with a before/after check.",
  egress: "Optimize tab → Safety repairs proposes a move; in the 3D view, ⚠ Emergency drill shows the crew walking the routes.",
  noise: "Optimize tab suggests a swap or move that adds separation, with measured before/after values.",
  adjacency: "Optimize tab suggests a swap or move that separates the pair, with measured before/after values.",
};

type Snapshot = { at: string; result: AuditResult };

// P2: compare the current audit with a pinned baseline (by finding id, which is rule + affected rooms).
export function compareAudits(before: AuditResult, after: AuditResult) {
  const ids = new Set(after.findings.map((f) => f.id)), was = new Set(before.findings.map((f) => f.id));
  return {
    score: [before.score, after.score] as const,
    status: [before.overallStatus, after.overallStatus] as const,
    categories: after.scoreBreakdown.map((b) => ({ label: b.label, before: before.scoreBreakdown.find((x) => x.category === b.category)?.score ?? 0, after: b.score, max: b.maxScore })).filter((c) => c.max > 0),
    resolved: before.findings.filter((f) => !ids.has(f.id)),
    added: after.findings.filter((f) => !was.has(f.id)),
    reach: [before.metrics.reachableZoneCount, after.metrics.reachableZoneCount, after.metrics.totalZoneCount] as const,
  };
}

export const STATUS_TEXT = { safe: "SAFE", caution: "CAUTION", unsafe: "UNSAFE" } as const;
const ICON = { error: "✕", warning: "!", info: "i" };

export function ResultsPanel({ hidden, routes, volume, result, stale, onRun, onFinding, activeFindingId, layoutId, zoneName }: Props) {
  // The first audit of a layout becomes the baseline automatically; "Set as baseline" moves it.
  const [base, setBase] = useState<Snapshot | null>(null);
  useEffect(() => setBase(null), [layoutId]);
  useEffect(() => { if (result && !base) setBase({ at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), result }); }, [result, base]);
  if (!result)
    return (
      <aside className="panel right" role="tabpanel" aria-labelledby="tab-audit" hidden={hidden}>
      <h2>Layout audit</h2>
        <div className="empty-state">
          <p>Checks have not been run on this layout yet.</p>
          <button className="btn primary" onClick={onRun}>Run audit</button>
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
      {result.scoreCappedFrom !== undefined && <p className="hint">Score capped at {result.score} because the layout is unsafe (categories add up to {result.scoreCappedFrom}). Fix every error to lift the cap.</p>}

      {base && base.result !== result && <Compare base={base} result={result} onPin={() => setBase({ at: new Date().toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }), result })} />}
      {base && base.result === result && <p className="hint compare-hint">This audit is the comparison baseline. Edit the layout (or apply an optimizer suggestion) and re-run the audit to see a before/after comparison.</p>}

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
                  {activeFindingId === f.id && (
                    <div className="finding-why">
                      <p><b>Why it matters:</b> {WHY[f.category]}</p>
                      {f.affectedZoneIds.length > 0 && zoneName && <p><b>Rooms:</b> {f.affectedZoneIds.map(zoneName).join(", ")}</p>}
                      {f.evidence && Object.keys(f.evidence).length > 0 && <dl className="evidence">{Object.entries(f.evidence).map(([k, v]) => <div key={k}><dt>{k.replace(/([A-Z])/g, " $1").toLowerCase()}</dt><dd className="mono">{String(v)}</dd></div>)}</dl>}
                      {NEXT[f.category] && <p className="hint">{NEXT[f.category]}</p>}
                    </div>
                  )}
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

const Disclaimer = () => <p className="disclaimer">HABITERRA is a hackathon prototype. Thresholds are team-chosen assumptions, not NASA/ESA or flight-safety standards. A score is not proof of real-world safety.</p>;

function Compare({ base, result, onPin }: { base: Snapshot; result: AuditResult; onPin: () => void }) {
  const c = compareAudits(base.result, result);
  const d = c.score[1] - c.score[0];
  return (
    <section className="compare" aria-label="Before and after audit comparison">
      <h3>Before → after <small className="hint">(baseline from {base.at})</small></h3>
      <div className="compare-head">
        <span className={`status-badge small ${c.status[0]}`}>{STATUS_TEXT[c.status[0]]} {c.score[0]}</span>
        <span aria-hidden>→</span>
        <span className={`status-badge small ${c.status[1]}`}>{STATUS_TEXT[c.status[1]]} {c.score[1]}</span>
        <b className={d > 0 ? "delta-good" : d < 0 ? "delta-bad" : ""}>{d > 0 ? "+" : ""}{d}</b>
      </div>
      <table className="compare-table"><tbody>
        {c.categories.filter((x) => x.before !== x.after).map((x) => <tr key={x.label}><th scope="row">{x.label}</th><td className="mono">{x.before}</td><td aria-hidden>→</td><td className={`mono ${x.after > x.before ? "delta-good" : "delta-bad"}`}>{x.after}/{x.max}</td></tr>)}
        {c.reach[0] !== c.reach[1] && <tr><th scope="row">Rooms with an exit route</th><td className="mono">{c.reach[0]}</td><td aria-hidden>→</td><td className={`mono ${c.reach[1] > c.reach[0] ? "delta-good" : "delta-bad"}`}>{c.reach[1]}/{c.reach[2]}</td></tr>}
      </tbody></table>
      {c.resolved.length > 0 && <><h4>Resolved ({c.resolved.length})</h4><ul className="compare-list good">{c.resolved.map((f) => <li key={f.id}>✓ {f.ruleId} {f.title}</li>)}</ul></>}
      {c.added.length > 0 && <><h4>New ({c.added.length})</h4><ul className="compare-list bad">{c.added.map((f) => <li key={f.id}>✕ {f.ruleId} {f.title}</li>)}</ul></>}
      {!c.resolved.length && !c.added.length && d === 0 && <p className="hint">Same findings as the baseline.</p>}
      <button className="btn small" onClick={onPin}>Set this audit as the new baseline</button>
    </section>
  );
}
