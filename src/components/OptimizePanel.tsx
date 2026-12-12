import { optimizationContext } from "../optimize/moduleContext";
import { useEffect, useMemo, useRef, useState } from "react";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { round } from "../domain/geometry";
import type { DailyTrip, HabitatScenario, HabitatZone, Route } from "../domain/types";
import { COMPARE_ROWS, type Alternative } from "../optimize/alternatives";
import { AlternativesView } from "./AlternativesView";
import { checkRecommendation, historyView, pushApplied, startHistory, type ApplyHistory, type Check } from "../optimize/apply";
import { layoutKey, OptimizerClient, type RunOutcome } from "../optimize/client";
import { evaluateFull, type Evaluation } from "../optimize/constraints";
import { explain, SUGGESTION_DISCLAIMER, type Delta, type Recommendation } from "../optimize/explain";
import { efficiencyCost, PRESETS, type PresetId } from "../optimize/metrics";
import type { MoveOptions } from "../optimize/moves";
import type { Phase, Progress, SearchResult, SearchStatus } from "../optimize/search";
import { NumberField } from "./NumberField";
import type { OptimizerSummary } from "../report/auditReport";
import { PlanThumb } from "./PlanThumb";

export type PreviewData = { recId: string; from: HabitatZone[]; to: HabitatZone[]; routes: Route[]; valid: boolean };

type Props = {
  onSummary?: (s: OptimizerSummary | null) => void; // M22: last run, for the audit report
  assumptions?: Assumptions; // M21: the active thresholds (default: the shipped assumptions)
  visible: boolean; // hidden panels keep their state (run, worker, suggestions) but skip current-layout metrics
  scenario: HabitatScenario; // frozen during a drag, so nothing here recomputes on pointer moves
  dragging: boolean;
  previewId: string | null;
  onPreview: (p: PreviewData | null) => void;
  onApply: (rec: Recommendation, next: HabitatScenario) => void;
  onTripsChange: (trips: DailyTrip[] | undefined) => void;
  onOpenAlternative: (alt: Alternative) => boolean;
};

const STATUS: Record<SearchStatus, string> = {
  complete: "Complete: no further single change improves this layout under the current settings.",
  "partial-budget": "Partial: the search used its full work budget. More improvements may exist.",
  "partial-time": "Partial: stopped at the 5 s safety limit (slower device). Results may differ between devices.",
  cancelled: "Cancelled: showing the suggestions found before you cancelled.",
};
const GROUPS: { phase: Phase; title: string; hint: string }[] = [
  { phase: "repair", title: "Safety repairs", hint: "Fix rule errors first. A “makes room” step only clears space for the repair after it." },
  { phase: "door", title: "Door suggestions", hint: "Zones from older layouts have no door; routes assumed they could be left from any side." },
  { phase: "improve", title: "Improvements", hint: "Fewer warnings, then shorter walking, less wasted floor and more comfort margin. Never a longer evacuation." },
];

const fmt = (v: number | null, unit = "") => (v === null ? "—" : `${round(v)}${unit ? " " + unit : ""}`);
const MoveSwitches: { key: keyof MoveOptions; label: string }[] = [
  { key: "allowMove", label: "Move zones" }, { key: "allowDoor", label: "Change doors" }, { key: "allowRotate", label: "Rotate 90°" }, { key: "allowSwap", label: "Swap zones" },
];

export function OptimizePanel({ onSummary, assumptions = ASSUMPTIONS, visible, scenario, dragging, previewId, onPreview, onApply, onTripsChange, onOpenAlternative }: Props) {
  const client = useRef<OptimizerClient | null>(null);
  const [preset, setPreset] = useState<PresetId>("balanced");
  const [moves, setMoves] = useState<MoveOptions>({ allowMove: true, allowDoor: true, allowRotate: true, allowSwap: true });
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [found, setFound] = useState(0);
  const [run, setRun] = useState<{ outcome: RunOutcome; result: SearchResult | null; recs: Recommendation[]; status: SearchStatus; preset: PresetId } | null>(null);
  const [history, setHistory] = useState<ApplyHistory>([]);
  const [rejected, setRejected] = useState<Set<string>>(new Set());
  const [checks, setChecks] = useState<Map<string, Check>>(new Map());
  const [message, setMessage] = useState<string>("");
  const [optView, setOptView] = useState<"suggestions" | "alternatives">("suggestions");
  const [altRunning, setAltRunning] = useState(false);

  useEffect(() => () => client.current?.dispose(), []);
  const key = layoutKey(scenario, assumptions);
  useEffect(() => setChecks(new Map()), [key]); // fresh checks belong to one layout only
  const view = run ? historyView(history, key) : { stale: false, applied: new Set<string>() };
  // M22: report the last run (suggestions, which are applied to the layout as it is now, which were rejected).
  useEffect(() => {
    if (!onSummary) return;
    if (!run) { onSummary(null); return; }
    const d = (x: Delta) => `${x.label} ${x.before === null ? "-" : round(x.before)} -> ${x.after === null ? "-" : round(x.after)}${x.unit ? " " + x.unit : ""}`;
    onSummary({ preset: PRESETS[run.preset].label, status: STATUS[run.status], stale: view.stale,
      suggestions: run.recs.map((r) => ({ what: r.what, why: r.why, phase: r.phase, applied: view.applied.has(r.id), rejected: rejected.has(r.id), improves: r.improves.map(d), worsens: r.worsens.map(d) })) });
  }, [run, history, rejected, key]); // eslint-disable-line react-hooks/exhaustive-deps

  const getClient = () => (client.current ??= new OptimizerClient());
  const start = async () => {
    onPreview(null);
    setRunning(true); setProgress(null); setFound(0); setMessage("");
    const outcome = await getClient().run(scenario, { preset, ...moves, ...(assumptions !== ASSUMPTIONS ? { assumptions } : {}) }, { onProgress: setProgress, onStep: (_s, i) => setFound(i + 1) });
    setRunning(false);
    if (outcome.kind === "failed") { setMessage(`The optimizer could not run: ${outcome.message}. Your layout is unchanged.`); return; }
    const result = outcome.kind === "done" ? outcome.result : null;
    const recs = outcome.kind === "done" ? outcome.recommendations : explain({ preset, steps: outcome.steps } as SearchResult, assumptions);
    setRun({ outcome, result, recs, status: outcome.kind === "done" ? outcome.result.status : "cancelled", preset });
    setHistory(startHistory(outcome.inputKey)); setRejected(new Set()); setChecks(new Map());
    setMessage(recs.length ? `${recs.length} suggestion${recs.length > 1 ? "s" : ""} found. Nothing has been changed yet.` : "No improvements found under the current settings.");
  };
  const cancel = () => client.current?.cancel();

  const check = (rec: Recommendation): Check => {
    const cached = checks.get(rec.id);
    if (cached) return cached;
    const c = checkRecommendation(scenario, rec, assumptions);
    setChecks((m) => new Map(m).set(rec.id, c));
    return c;
  };
  const togglePreview = (rec: Recommendation) => {
    if (previewId === rec.id) { onPreview(null); return; }
    const c = check(rec);
    const from = scenario.zones.filter((z) => rec.zoneIds.includes(z.id));
    const to = (c.next ?? scenario).zones.filter((z) => rec.zoneIds.includes(z.id));
    onPreview({ recId: rec.id, from, to, routes: c.after?.egress.routes ?? [], valid: c.ok });
    // On narrow screens the plan is above the panel: bring it into view so the preview can be seen.
    if (window.matchMedia("(max-width: 1100px)").matches) document.querySelector(".stage")?.scrollIntoView({ block: "start" });
  };
  const apply = (rec: Recommendation) => {
    if (view.stale) return;
    const c = checkRecommendation(scenario, rec, assumptions); // always re-check at the moment of applying
    if (!c.ok || !c.next) { setChecks((m) => new Map(m).set(rec.id, c)); setMessage(`Not applied: ${c.reasons.join("; ")}.`); return; }
    onPreview(null);
    setHistory((h) => pushApplied(h, key, rec.id, layoutKey(c.next!, assumptions)));
    onApply(rec, c.next);
    setMessage(`Applied: ${rec.what}. Undo with ⌘Z / Ctrl+Z.`);
  };
  const reject = (rec: Recommendation) => { if (previewId === rec.id) onPreview(null); setRejected((r) => new Set(r).add(rec.id)); };

  // Current-layout metrics: evaluated once per completed edit, never during a drag.
  const current = useMemo(() => (visible && optView === "suggestions" ? evaluateFull(scenario, assumptions) : null), [key, visible, optView]); // eslint-disable-line react-hooks/exhaustive-deps
  const original: Evaluation | null = run?.result?.baseline ?? null;
  const optimized: Evaluation | null = run?.result?.final ?? null;
  const weights = PRESETS[run?.preset ?? preset].weights;
  const J = (e: Evaluation) => efficiencyCost(e.metrics, (original ?? current ?? e).metrics, weights);

  return (
    <aside className="panel right" role="tabpanel" aria-labelledby="tab-optimize" hidden={!visible}>
      <section aria-labelledby="opt-setup">
        <h2 id="opt-setup">Optimize</h2>
        {optimizationContext(scenario) && <p className="hint">Edits apply to the selected module and floor. Each candidate is checked against passage state, landing clearance and evacuation routes across the habitat.</p>}
        <fieldset className="switches" disabled={running || altRunning}>
          <legend className="field-label">Allowed changes</legend>
          {MoveSwitches.map((m) => (
            <label key={m.key} className="toggle"><input type="checkbox" checked={moves[m.key]} onChange={(e) => setMoves((o) => ({ ...o, [m.key]: e.target.checked }))} /> {m.label}</label>
          ))}
        </fieldset>
        <p className="hint">Locked zones are never changed. Safety rules are hard limits, never traded for efficiency. Nothing changes until you press Apply or Open.</p>
        <div className="subtabs" role="tablist" aria-label="Optimize views">
          {(["suggestions", "alternatives"] as const).map((v) => (
            <button key={v} role="tab" id={`opt-tab-${v}`} aria-selected={optView === v} tabIndex={optView === v ? 0 : -1} className={`tab${optView === v ? " active" : ""}`}
              onClick={() => { setOptView(v); onPreview(null); }}
              onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const n = v === "suggestions" ? "alternatives" : "suggestions"; setOptView(n); onPreview(null); document.getElementById(`opt-tab-${n}`)?.focus(); } }}>
              {v === "suggestions" ? "Step-by-step suggestions" : "Alternative layouts"}
            </button>
          ))}
        </div>
      </section>

      <div role="tabpanel" aria-labelledby="opt-tab-suggestions" hidden={optView !== "suggestions"}>
      <section aria-labelledby="opt-find">
        <h2 id="opt-find" className="sr-only">Find step-by-step improvements</h2>
        <label className="field"><span className="field-label">Goal</span>
          <select value={preset} onChange={(e) => setPreset(e.target.value as PresetId)} disabled={running}>
            {(Object.keys(PRESETS) as PresetId[]).map((p) => <option key={p} value={p}>{PRESETS[p].label}</option>)}
          </select>
        </label>
        {altRunning && <p className="hint">Alternatives are being generated; step-by-step suggestions can run when that finishes.</p>}
        {!running ? (
          <button className="btn primary" onClick={start} disabled={dragging || altRunning || !Object.values(moves).some(Boolean)}>Find improvements</button>
        ) : (
          <div className="opt-progress" role="status" aria-live="polite">
            <progress max={progress?.workBudget ?? 1} value={progress?.workUsed ?? 0} aria-label="Search progress" />
            <span>{progress ? `${progress.evaluations} layouts checked · ${found} suggestion${found === 1 ? "" : "s"} · ${progress.phase}` : "Starting…"}</span>
            <button className="btn small" onClick={cancel}>Cancel</button>
          </div>
        )}
        {message && <p className="opt-message" role="status" aria-live="polite">{message}</p>}
      </section>

      {run && (
        <section aria-labelledby="opt-recs">
          <h2 id="opt-recs">Suggestions</h2>
          <p className={`opt-status ${run.status}`}>{STATUS[run.status]}{run.outcome.kind === "done" && !run.outcome.viaWorker ? " Ran in the page (background worker unavailable)." : ""}</p>
          {run.result?.notes.map((n) => <p key={n} className="hint">{n}</p>)}
          <p className="disclaimer">{SUGGESTION_DISCLAIMER}</p>
          {view.stale && (
            <div className="stale" role="alert">
              The layout changed since these suggestions were found (by you, or another layout was opened). They can no longer be applied.
              <button className="btn small" onClick={start} disabled={running || dragging}>Run again</button>
            </div>
          )}
          {!run.recs.length && <p className="empty">No suggestions.</p>}
          {GROUPS.map((g) => {
            const list = run.recs.filter((r) => r.phase === g.phase);
            if (!list.length) return null;
            return (
              <div key={g.phase} className="rec-group">
                <h3>{g.title} <span className="count">({list.length})</span></h3>
                <p className="hint">{g.hint}</p>
                <ol className="recs">
                  {list.map((r) => (
                    <RecCard key={r.id} rec={r} status={view.applied.has(r.id) ? "applied" : rejected.has(r.id) ? "rejected" : "pending"} stale={view.stale}
                      check={checks.get(r.id)} previewing={previewId === r.id} onPreview={() => togglePreview(r)} onApply={() => apply(r)} onReject={() => reject(r)} onRestore={() => setRejected((s) => { const n = new Set(s); n.delete(r.id); return n; })} />
                  ))}
                </ol>
              </div>
            );
          })}
          <p className="hint">Suggestions build on each other in order. Applying one out of order is re-checked on the current layout and refused if it is no longer safe.</p>
        </section>
      )}

      {current && <MetricsSection walkingSpeed={assumptions.walkingSpeed} current={current} original={original} optimized={optimized} J={J} originalScenario={run?.result?.baseline.scenario ?? null} optimizedScenario={run?.result?.final.scenario ?? null} currentScenario={scenario} />}
      </div>

      <div role="tabpanel" aria-labelledby="opt-tab-alternatives" hidden={optView !== "alternatives"}>
        <AlternativesView assumptions={assumptions} visible={visible && optView === "alternatives"} scenario={scenario} dragging={dragging} moves={moves} client={getClient} otherRunning={running}
          onRunningChange={setAltRunning} previewId={previewId} onPreview={onPreview} onOpen={onOpenAlternative} />
      </div>

      <TripEditor scenario={scenario} onChange={onTripsChange} />
    </aside>
  );
}

function DeltaRows({ rows, kind }: { rows: Delta[]; kind: "better" | "worse" }) {
  if (!rows.length) return <p className="hint">{kind === "better" ? "No measured improvement." : "Nothing measured gets worse."}</p>;
  return (
    <table className="delta-table">
      <tbody>
        {rows.map((d) => (
          <tr key={d.key}><th scope="row">{d.label}</th><td className="mono">{fmt(d.before, d.unit)}</td><td aria-hidden>→</td><td className={`mono ${kind}`}>{fmt(d.after, d.unit)}</td></tr>
        ))}
      </tbody>
    </table>
  );
}

function RecCard({ rec, status, stale, check, previewing, onPreview, onApply, onReject, onRestore }: { rec: Recommendation; status: "pending" | "applied" | "rejected"; stale: boolean; check?: Check; previewing: boolean; onPreview: () => void; onApply: () => void; onReject: () => void; onRestore: () => void }) {
  const invalid = check && !check.ok;
  const fresh = check?.ok && check.after;
  return (
    <li className={`rec ${status}${invalid ? " invalid" : ""}`}>
      <article aria-labelledby={`rec-${rec.id}`}>
        <div className="rec-head">
          <span className="rec-num" aria-hidden>{rec.index + 1}</span>
          <h4 id={`rec-${rec.id}`}>{rec.what}</h4>
          {status !== "pending" && <span className={`tag ${status}`}>{status === "applied" ? "Applied" : "Rejected"}</span>}
        </div>
        <p className="rec-why"><b>Why:</b> {rec.why}</p>
        {rec.assumptions.length > 0 && <p className="hint">Based on: {rec.assumptions.join("; ")}.</p>}
        <details>
          <summary>Before / after ({rec.improves.length} better, {rec.worsens.length} worse{fresh ? ", re-checked now" : ", when suggested"})</summary>
          <h5>Improves</h5><DeltaRows rows={fresh ? check!.improves : rec.improves} kind="better" />
          <h5>Could get worse</h5><DeltaRows rows={fresh ? check!.worsens : rec.worsens} kind="worse" />
        </details>
        {invalid && <p className="rec-invalid" role="alert">Not valid on the current layout: {check!.reasons.join("; ")}.</p>}
        {status === "pending" && (
          <div className="rec-actions">
            <button className="btn small" aria-pressed={previewing} onClick={onPreview}>{previewing ? "Hide preview" : "Preview"}</button>
            <button className="btn small primary" onClick={onApply} disabled={stale || !!invalid}>Apply</button>
            <button className="btn small" onClick={onReject}>Reject</button>
          </div>
        )}
        {status === "rejected" && <div className="rec-actions"><button className="btn small" onClick={onRestore}>Restore</button></div>}
      </article>
    </li>
  );
}

// Each row is either a model measurement (geometry on the 0.5 m grid) or an estimate (also depends on
// assumed speeds, frequencies or weights). None is validated against a real habitat. Rows are shared with
// the M7 alternatives comparison (src/optimize/alternatives.ts).
const ROWS = COMPARE_ROWS;

function MetricsSection({ current, original, optimized, J, originalScenario, optimizedScenario, currentScenario, walkingSpeed = ASSUMPTIONS.walkingSpeed }: { walkingSpeed?: number; current: Evaluation; original: Evaluation | null; optimized: Evaluation | null; J: (e: Evaluation) => number; originalScenario: HabitatScenario | null; optimizedScenario: HabitatScenario | null; currentScenario: HabitatScenario }) {
  const cols = [original && { name: "Original", e: original }, { name: "Current", e: current }, optimized && { name: "All applied", e: optimized }].filter(Boolean) as { name: string; e: Evaluation }[];
  return (
    <section aria-labelledby="opt-metrics">
      <h2 id="opt-metrics">{cols.length > 1 ? "Compare layouts" : "Layout metrics"}</h2>
      {originalScenario && optimizedScenario && (
        <div className="thumbs">
          <figure><PlanThumb scenario={originalScenario} /><figcaption>Original</figcaption></figure>
          <figure><PlanThumb scenario={currentScenario} /><figcaption>Current</figcaption></figure>
          <figure><PlanThumb scenario={optimizedScenario} /><figcaption>All suggestions applied</figcaption></figure>
        </div>
      )}
      <table className="cmp-table metrics-table">
        <thead><tr><th scope="col">Metric</th>{cols.map((c) => <th key={c.name} scope="col">{c.name}</th>)}</tr></thead>
        <tbody>
          {ROWS.map((r) => (
            <tr key={r.label}>
              <th scope="row">{r.label}{r.unit ? ` (${r.unit})` : ""} <span className={`mtype ${r.kind}`}>{r.kind === "M" ? "measured" : "estimate"}</span></th>
              {cols.map((c) => {
                const v = r.get(c.e), base = cols[0] !== c ? r.get(cols[0].e) : null;
                const judged = r.lower !== null && base !== null && v !== null && v !== base;
                const better = judged && (r.lower ? v! < base! : v! > base!);
                const worse = judged && !better;
                return <td key={c.name} className={`mono ${better ? "better" : worse ? "worse" : ""}`}>{fmt(v)}{better && <span className="sr-only"> (better)</span>}{worse && <span className="sr-only"> (worse)</span>}</td>;
              })}
            </tr>
          ))}
          <tr>
            <th scope="row">Efficiency cost, relative ({cols[0].name.toLowerCase()} = 1.00; lower is better) <span className="mtype E">estimate</span></th>
            {cols.map((c) => { const j0 = J(cols[0].e); return <td key={c.name} className="mono">{j0 > 0 ? (J(c.e) / j0).toFixed(2) : "—"}</td>; })}
          </tr>
        </tbody>
      </table>
      <p className="hint"><b>Measured</b>: computed from the layout's geometry on the 0.5 m grid model. <b>Estimate</b>: also depends on assumed values (walking speed {walkingSpeed} m/s, response time, daily trip frequencies, goal weights). Neither is validated against a real habitat or crew.</p>
    </section>
  );
}

function TripEditor({ scenario, onChange }: { scenario: HabitatScenario; onChange: (t: DailyTrip[] | undefined) => void }) {
  const trips = scenario.dailyTrips ?? ASSUMPTIONS.dailyTrips;
  return (
    <details className="assumptions trip-editor">
      <summary>Daily trip assumptions (editable)</summary>
      <p className="hint">One-way trips per crew member per day between zone types. These numbers are <b>user-configurable assumptions, not researched data</b>. They only affect the daily-walking estimate. They are saved with this layout.</p>
      <div className="trip-rows">
        {trips.map((t, i) => (
          <NumberField key={`${t.a}-${t.b}`} label={`${t.a} ↔ ${t.b}`} unit="trips/day" value={t.perCrewPerDay} min={0} max={50} step={0.5}
            onCommit={(n) => onChange(trips.map((x, j) => (j === i ? { ...x, perCrewPerDay: n } : x)))} />
        ))}
      </div>
      <button className="btn small" onClick={() => onChange(undefined)} disabled={!scenario.dailyTrips}>Reset to defaults</button>
    </details>
  );
}
