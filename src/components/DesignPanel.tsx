import { Fragment, useEffect, useMemo, useRef, useState, type CSSProperties } from "react";
import { analyse, CURRENT_ID, explainCandidate, type Analysis } from "../design/analysis";
import { DesignClient } from "../design/client";
import { generationKey, STRATEGIES, type Candidate, type GenerationResult, type Progress } from "../design/generate";
import { DEFAULT_PARETO, formatValue, OBJECTIVE, OBJECTIVES, PRIORITY_WEIGHTS, type ObjectiveId } from "../design/objectives";
import { availableVolumeM3, defaultRequirements, designSupport, PRIORITY_LABEL, requirementProblems, SOURCE_LABEL, type DesignPriority, type DesignRequirements, type Source } from "../design/requirements";
import { ASSUMPTIONS, volumeTarget } from "../domain/assumptions";
import { ZONE_TYPES, type Finding, type HabitatScenario } from "../domain/types";
import { DESTINATION_LABEL } from "../mission/mission";
import type { Environment } from "../sim/lifeSupport";
import { ZONE_META } from "../zoneMeta";
import { ParetoChart, ProfileChart, SERIES } from "./DesignCharts";
import { NumberField } from "./NumberField";
import { PlanThumb } from "./PlanThumb";

// DESIGN INTELLIGENCE WORKSPACE. Requirements → generate candidates (worker) → compare (table, Pareto,
// profile) → explain → preview (read-only, 2D and 3D) → apply with confirmation / save as new / restore.
// Nothing here changes the current habitat; App performs apply/save only after the user confirms.

export type DesignPreview = { id: string; label: string; scenario: HabitatScenario; findings: Finding[] };

type Props = {
  hidden: boolean;
  project: HabitatScenario;
  destination: Environment;
  previewId: string | null;
  /** Reports whether candidates exist and whether they were generated for the current design (workflow indicator). */
  onStatus?: (status: { generated: boolean; stale: boolean }) => void;
  onPreview: (p: DesignPreview | null) => void;
  onApply: (c: Candidate) => boolean; // App asks for confirmation; false = the user kept the current design
  onSaveAsNew: (c: Candidate) => void;
  canRestore: boolean;
  onRestore: () => boolean;
};

const Badge = ({ s }: { s: Source }) => <span className={`di-src ${s}`} title={SOURCE_LABEL[s]}>{SOURCE_LABEL[s]}</span>;
const STATUS_TEXT = { frontier: "Pareto-optimal", dominated: "Dominated", infeasible: "Infeasible" } as const;
const pct = (v: number | null) => (v === null ? "n/a" : `${Math.round(v * 100)}`);

export function DesignPanel({ hidden, project, destination, previewId, onPreview, onStatus, onApply, onSaveAsNew, canRestore, onRestore }: Props) {
  const client = useRef<DesignClient | null>(null);
  useEffect(() => () => client.current?.dispose(), []);
  const unsupported = designSupport(project);
  const [req, setReq] = useState<DesignRequirements>(() => defaultRequirements(project, destination));
  const [result, setResult] = useState<GenerationResult | null>(null);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [message, setMessage] = useState("");
  // Fields whose box shows something the app has not accepted (NumberField keeps invalid text but does not
  // commit it). Generating while one is open would silently use the last accepted value instead.
  const [badFields, setBadFields] = useState<Record<string, true>>({});
  const fieldValidity = (name: string) => (ok: boolean) => setBadFields((b) => { if (ok === !b[name]) return b; const n = { ...b }; if (ok) delete n[name]; else n[name] = true; return n; });
  const unusedEdits = Object.keys(badFields).sort();
  const [objectives, setObjectives] = useState<ObjectiveId[]>(DEFAULT_PARETO);
  const [selected, setSelected] = useState<string | null>(null);
  const [view, setView] = useState<"table" | "pareto" | "profile">("table");
  const [axes, setAxes] = useState<{ x: ObjectiveId; y: ObjectiveId }>({ x: "nominalPower", y: "evacTime" });
  const [reqOpen, setReqOpen] = useState(true);

  const problems = unsupported ? [] : requirementProblems(req, project);
  const set = <K extends keyof DesignRequirements>(k: K, v: DesignRequirements[K]) => setReq((r) => ({ ...r, [k]: v }));
  const stale = !!result && result.key !== generationKey(project, req);
  useEffect(() => { onStatus?.({ generated: !!result, stale }); }, [!!result, stale]); // eslint-disable-line react-hooks/exhaustive-deps
  const analysis: Analysis | null = useMemo(() => (result && objectives.length ? analyse(result, objectives, req.priority) : null), [result, objectives, req.priority]);
  const candidate = result?.candidates.find((c) => c.id === selected) ?? null;
  const explanation = useMemo(() => (candidate && analysis ? explainCandidate(candidate, analysis) : null), [candidate, analysis]);

  const generate = async (seed = req.seed) => {
    const r = { ...req, seed };
    setReq(r);
    onPreview(null);
    setRunning(true); setProgress(null); setMessage("");
    const o = await (client.current ??= new DesignClient()).generate(project, r, setProgress);
    setRunning(false);
    if (o.kind === "cancelled") { setMessage("Generation cancelled. Previous results (if any) are kept; nothing was changed."); return; }
    if (o.kind === "failed") { setMessage(`Generation failed: ${o.message}`); return; }
    setResult(o.result);
    const rec = analyse(o.result, objectives.length ? objectives : DEFAULT_PARETO, r.priority).recommended;
    setSelected(rec ?? o.result.candidates[0]?.id ?? null);
    setMessage(`${o.result.candidates.length} candidate design(s) generated and evaluated${o.fromCache ? " (identical request — reused cached result)" : o.viaWorker ? " in the background worker" : " in the page"}. The current habitat is unchanged.`);
  };
  const cancel = () => client.current?.cancel();
  const preview = (c: Candidate) => {
    const id = `design:${c.id}`;
    onPreview(previewId === id ? null : { id, label: `Candidate ${c.id} · ${c.name}`, scenario: c.scenario, findings: c.evaluation.findings });
  };

  if (unsupported) return (
    <aside className="panel right di" hidden={hidden} aria-label="Design Intelligence">
      <h2>Design Intelligence</h2>
      <p className="empty">{unsupported}</p>
    </aside>
  );

  const row = (id: string) => analysis?.rows.find((r) => r.id === id);
  const volTarget = volumeTarget(req.missionDurationDays);
  return (
    <aside className="panel right di" hidden={hidden} aria-label="Design Intelligence">
      <header className="di-head">
        <h2>Design Intelligence</h2>
        <ol className="di-steps" aria-label="Workflow">
          <li className={result ? "done" : "now"}><b>1</b>Define mission</li>
          <li className={running ? "now" : result ? "done" : ""}><b>2</b>Generate designs</li>
          <li className={result && !running ? "now" : ""}><b>3</b>Compare &amp; choose</li>
        </ol>
      </header>

      {/* A. Mission requirements */}
      <section className="di-section">
        <button className="di-collapse" aria-expanded={reqOpen} onClick={() => setReqOpen(!reqOpen)}><h3><span className="di-n">1</span>Define mission</h3><span>{reqOpen ? "▾" : "▸"}</span></button>
        {!reqOpen && <p className="hint">{req.crewSize} crew · {req.missionDurationDays} days · {DESTINATION_LABEL[req.destination]} · ≤ {req.maxWidthM} × {req.maxLengthM} m · {PRIORITY_LABEL[req.priority]}</p>}
        {reqOpen && <>
          <fieldset className="di-fs"><legend>Mission parameters <Badge s="requirement" /></legend>
            <div className="row3">
              <NumberField onValidity={fieldValidity("Crew size")} label="Crew size" value={req.crewSize} integer min={1} max={1000} onCommit={(v) => set("crewSize", v)} />
              <NumberField onValidity={fieldValidity("Duration")} label="Duration" unit="days" value={req.missionDurationDays} integer min={1} max={100000} onCommit={(v) => set("missionDurationDays", v)} />
              <label className="field"><span className="field-label">Destination</span>
                <select value={req.destination} onChange={(e) => set("destination", e.target.value as Environment)}>
                  {(["lunar", "mars", "orbit", "earth"] as Environment[]).map((d) => <option key={d} value={d}>{DESTINATION_LABEL[d]}</option>)}
                </select></label>
            </div>
            <div className="row3">
              <NumberField onValidity={fieldValidity("Available width")} label={project.habitat.shape === "cylinder" ? "Max diameter" : "Available width"} unit="m" value={req.maxWidthM} min={2} max={60} onCommit={(v) => setReq((r) => ({ ...r, maxWidthM: v, ...(project.habitat.shape === "cylinder" ? { maxLengthM: v } : {}) }))} />
              {project.habitat.shape === "rectangle" ? <NumberField onValidity={fieldValidity("Available length")} label="Available length" unit="m" value={req.maxLengthM} min={2} max={60} onCommit={(v) => set("maxLengthM", v)} /> : <span />}
              <NumberField onValidity={fieldValidity("Clear height")} label="Clear height" unit="m" value={req.clearHeightM} min={1.8} max={20} step={0.1} onCommit={(v) => set("clearHeightM", v)} />
            </div>
            <dl className="di-facts">
              <dt>Geometry</dt><dd>{project.habitat.shape === "cylinder" ? "Cylindrical hull" : "Rectangular hull"} (from the current design)</dd>
              <dt>Habitat modules</dt><dd>1 pressurised module — module count is not varied by the generator</dd>
              <dt>Available volume</dt><dd className="mono">{availableVolumeM3(project.habitat.shape, req)} m³</dd>
            </dl>
          </fieldset>

          <fieldset className="di-fs"><legend>Design priority <Badge s="preference" /></legend>
            <div className="di-seg" role="radiogroup" aria-label="Design priority">
              {(Object.keys(PRIORITY_LABEL) as DesignPriority[]).map((p) => (
                <button key={p} role="radio" aria-checked={req.priority === p} className={`btn small${req.priority === p ? " active" : ""}`} onClick={() => set("priority", p)}>{PRIORITY_LABEL[p]}</button>
              ))}
            </div>
            <p className="hint">Chooses which feasible, Pareto-optimal candidate is recommended. Weights: {Object.entries(PRIORITY_WEIGHTS[req.priority]).filter(([, w]) => w).map(([id, w]) => `${OBJECTIVE[id as ObjectiveId].short} ×${w}`).join(", ")}. Changing it does not regenerate.</p>
          </fieldset>

          <fieldset className="di-fs"><legend>Engineering constraints <Badge s="hard" /></legend>
            <div className="row2">
              <NumberField onValidity={fieldValidity("Min. volume per crew")} label="Min. volume per crew" unit="m³" value={req.minVolumePerCrewM3} min={0} max={1000} onCommit={(v) => set("minVolumePerCrewM3", v)} />
              <NumberField onValidity={fieldValidity("Max. group evacuation")} label="Max. group evacuation" unit="s" value={req.maxGroupEvacuationS} min={1} max={3600} step={5} onCommit={(v) => set("maxGroupEvacuationS", v)} />
            </div>
            <p className="hint"><Badge s="assumption" /> defaults: {volTarget} m³ per crew for a {req.missionDurationDays}-day mission; {ASSUMPTIONS.evacuationTarget} s evacuation target.{req.minVolumePerCrewM3 !== volTarget && <button className="btn small ghost" onClick={() => set("minVolumePerCrewM3", volTarget)}>Use {volTarget} m³</button>}</p>
            <div className="field"><span className="field-label">Required functional zones</span>
              <div className="di-chips">{ZONE_TYPES.map((t) => (
                <label key={t} className={`di-chip${req.requiredZones.includes(t) ? " on" : ""}`}><input type="checkbox" checked={req.requiredZones.includes(t)} onChange={(e) => set("requiredZones", e.target.checked ? [...req.requiredZones, t] : req.requiredZones.filter((x) => x !== t))} />{ZONE_META[t].label}</label>
              ))}</div>
            </div>
            <ul className="di-fixed">
              <li>Every room reaches an exit; no overlap, out-of-hull or blocked-exit errors <Badge s="hard" /></li>
              <li>No structural-integrity errors (floor-load screening limit {ASSUMPTIONS.safety.floorLoadLimitKgM2} kg/m²) <Badge s="assumption" /></li>
              <li>No pressure-integrity errors; life support never unsafe over a simulated day at the destination <Badge s="hard" /></li>
            </ul>
            <label className="toggle"><input type="checkbox" checked={req.enforceSeparation} onChange={(e) => set("enforceSeparation", e.target.checked)} /> Treat noise and neighbour conflicts as hard constraints</label>
            <div className="row2">
              <OptionalLimit label="Power limit" unit="kW" value={req.maxPowerKW} onChange={(v) => set("maxPowerKW", v)} />
              <OptionalLimit label="Water limit" unit="kg/day" value={req.maxWaterKgDay} onChange={(v) => set("maxWaterKgDay", v)} />
            </div>
          </fieldset>

          <fieldset className="di-fs"><legend>Generation</legend>
            <label className="toggle"><input type="checkbox" checked={req.allowSecondaryExit} onChange={(e) => set("allowSecondaryExit", e.target.checked)} /> Allow adding a secondary emergency exit</label>
            <div className="row2"><NumberField onValidity={fieldValidity("Seed")} label="Seed" value={req.seed} integer min={0} max={1000000} onCommit={(v) => set("seed", v)} />
              <div className="field"><span className="field-label">&nbsp;</span><button className="btn small" onClick={() => setReq(defaultRequirements(project, destination))}>Reset to current design</button></div></div>
            <p className="hint">Same layout, requirements and seed → identical candidates.</p>
          </fieldset>
          {problems.length > 0 && <ul className="di-problems" role="alert">{problems.map((p) => <li key={p}>{p}</li>)}</ul>}
          {unusedEdits.length > 0 && <p className="di-problems" role="alert">Not used yet: {unusedEdits.join(", ")}. The box shows a value outside its range, so the design still uses the last accepted one. Fix it before generating.</p>}
        </>}
      </section>

      {/* B. Generation controls */}
      <section className="di-section di-gen">
        <h3><span className="di-n">2</span>Generate designs</h3>
        <p className="hint">Each candidate is evaluated with the same audit, egress, structural, pressure, emergency-resilience and life-support engines as the editor. Prototype assumptions throughout — not a certified design tool.</p>
        <div className="alt-actions">
          {!running && <button className="btn primary" disabled={problems.length > 0 || unusedEdits.length > 0} onClick={() => generate()}>{result ? "Generate" : "Generate candidate designs"}</button>}
          {!running && result && <button className="btn" disabled={problems.length > 0 || unusedEdits.length > 0} onClick={() => generate(req.seed + 1)} title="Regenerate with the next seed">Regenerate (seed {req.seed + 1})</button>}
          {running && <button className="btn danger" onClick={cancel}>Cancel</button>}
        </div>
        {running && <div className="di-progress" role="status" aria-live="polite">
          <progress max={Math.max(1, progress?.total ?? 1)} value={progress?.done ?? 0} />
          <span>{progress ? `${progress.label} (${Math.min(progress.done + 1, progress.total)}/${progress.total})` : "Starting background worker…"}</span>
        </div>}
        {message && <p className="hint" role="status">{message}</p>}
        {stale && !running && <p className="di-stale" role="alert">The layout or requirements changed after these candidates were generated. They are shown for reference; generate again before applying.</p>}
        {canRestore && <p className="hint">A candidate was applied to the current design. <button className="btn small" onClick={() => { if (onRestore()) setMessage(""); }}>Restore original design…</button></p>}
      </section>

      {result && analysis && <>
        {/* C. Candidate cards */}
        <section className="di-section">
          <h3><span className="di-n">3</span>Compare &amp; choose</h3>
          <p className={`di-rec${analysis.recommended ? "" : " none"}`}>{analysis.recommended ? "★ " : "⚠ "}{analysis.recommendation}</p>
          <ul className="di-cards">
            {result.candidates.map((c) => {
              const r = row(c.id)!, ex = explainCandidate(c, analysis);
              return (
                <li key={c.id} className={`di-card${selected === c.id ? " sel" : ""}${c.evaluation.feasible ? "" : " infeasible"}`} style={{ "--series": SERIES[c.id] } as CSSProperties}>
                  <button className="di-card-hit" onClick={() => setSelected(c.id)} aria-pressed={selected === c.id} aria-label={`Select Candidate ${c.id}, ${c.name}`} />
                  <div className="di-card-head">
                    <span className="di-letter">{c.id}</span>
                    <div><h4>{c.name}</h4><small>{c.provenance.envelope.width} × {c.provenance.envelope.length} m · {c.provenance.secondaryExit ? "2 exits" : `${c.scenario.exits.length} exit${c.scenario.exits.length > 1 ? "s" : ""}`}</small></div>
                    {analysis.recommended === c.id && <span className="di-star" title="Recommended">★</span>}
                  </div>
                  <div className="di-tags">
                    <span className={`di-tag ${c.evaluation.feasible ? "ok" : "bad"}`}>{c.evaluation.feasible ? "Feasible" : `Infeasible · ${c.evaluation.failed.length} failed`}</span>
                    <span className={`di-tag ${r.pareto!.status}`}>{STATUS_TEXT[r.pareto!.status]}</span>
                  </div>
                  <PlanThumb scenario={c.scenario} />
                  <dl className="alt-kpis">
                    {(["safetyScore", "evacTime", "volumePerCrew", "nominalPower"] as ObjectiveId[]).map((id) => <Fragment key={id}><dt>{OBJECTIVE[id].short}</dt><dd>{formatValue(OBJECTIVE[id], c.evaluation.raw[id])}</dd></Fragment>)}
                    <dt>{PRIORITY_LABEL[req.priority]} score</dt><dd>{pct(r.score)}</dd>
                  </dl>
                  {ex.strengths[0] && <p className="di-plus">+ {ex.strengths[0]}</p>}
                  {(ex.failed[0] || ex.weaknesses[0]) && <p className="di-minus">− {ex.failed[0] ? `${ex.failed[0].label}: ${ex.failed[0].detail}` : ex.weaknesses[0]}</p>}
                  <div className="rec-actions">
                    <button className={`btn small${previewId === `design:${c.id}` ? " active" : ""}`} aria-pressed={previewId === `design:${c.id}`} onClick={() => preview(c)}>{previewId === `design:${c.id}` ? "Exit preview" : "Preview"}</button>
                  </div>
                </li>
              );
            })}
          </ul>
          {result.notes.length > 0 && <details className="di-notes"><summary>Generation notes ({result.notes.length})</summary><ul>{result.notes.map((n) => <li key={n}>{n}</li>)}</ul>
            <p className="hint">Design pool: {result.pool.length} variants ({result.pool.filter((p) => p.feasible).length} feasible).</p></details>}
        </section>

        {/* D. Comparison workspace */}
        <section className="di-section">
          <h3>Detailed comparison</h3>
          <details className="di-objs"><summary>Objectives in the Pareto analysis ({objectives.length} of {OBJECTIVES.length})</summary>
            <div className="di-chips">{OBJECTIVES.map((o) => (
              <label key={o.id} className={`di-chip${objectives.includes(o.id) ? " on" : ""}`} title={`${o.description} Source: ${o.source}. ${o.direction === "max" ? "Higher" : "Lower"} is better.`}>
                <input type="checkbox" checked={objectives.includes(o.id)} onChange={(e) => setObjectives(e.target.checked ? OBJECTIVES.filter((x) => x.id === o.id || objectives.includes(x.id)).map((x) => x.id) : objectives.filter((x) => x !== o.id))} />
                {o.short} {o.direction === "max" ? "↑" : "↓"}
              </label>))}</div>
            {!objectives.length && <p className="di-stale">Select at least one objective.</p>}
          </details>
          <div className="subtabs" role="tablist" aria-label="Comparison view">
            {(["table", "pareto", "profile"] as const).map((v) => <button key={v} role="tab" aria-selected={view === v} className={`tab${view === v ? " active" : ""}`} onClick={() => setView(v)}>{v === "table" ? "Table" : v === "pareto" ? "Pareto frontier" : "Profile"}</button>)}
          </div>
          {view === "table" && <CompareTable analysis={analysis} result={result} selected={selected} onSelect={setSelected} />}
          {view === "pareto" && <>
            <div className="row2 di-axes">
              {(["x", "y"] as const).map((k) => (
                <label key={k} className="field"><span className="field-label">{k === "x" ? "Horizontal axis" : "Vertical axis"}</span>
                  <select value={axes[k]} onChange={(e) => setAxes({ ...axes, [k]: e.target.value as ObjectiveId })}>
                    {OBJECTIVES.map((o) => <option key={o.id} value={o.id} disabled={o.id === axes[k === "x" ? "y" : "x"]}>{o.label}</option>)}
                  </select></label>))}
            </div>
            <ParetoChart analysis={analysis} x={axes.x} y={axes.y} selected={selected} onSelect={setSelected} />
          </>}
          {view === "profile" && <ProfileChart analysis={analysis} selected={selected} onSelect={setSelected} />}
          {analysis.currentDominatedBy.length > 0 && <p className="hint">The current design is dominated by {analysis.currentDominatedBy.map((id) => `Candidate ${id}`).join(", ")} on the selected objectives.</p>}
        </section>

        {/* E + F. Explainability and selection */}
        {candidate && explanation && (
          <section className="di-section di-explain" aria-label={`Candidate ${candidate.id} explanation`}>
            <h3><span className="di-letter" style={{ background: SERIES[candidate.id] }}>{candidate.id}</span> {candidate.name}{analysis.recommended === candidate.id ? " — recommended" : ""}</h3>
            <p className="hint">{STRATEGIES.find((s) => s.id === candidate.strategy)!.summary}</p>
            <h4>How it was generated</h4>
            <ul className="di-list">{explanation.provenance.map((t) => <li key={t}>{t}</li>)}</ul>
            <h4>Pareto status</h4>
            <p className="di-p">{row(candidate.id)!.pareto!.reason}</p>
            {explanation.strengths.length > 0 && <><h4>Why it performs well</h4><ul className="di-list plus">{explanation.strengths.map((t) => <li key={t}>{t}</li>)}</ul></>}
            {explanation.weaknesses.length > 0 && <><h4>Weaknesses</h4><ul className="di-list minus">{explanation.weaknesses.map((t) => <li key={t}>{t}</li>)}</ul></>}
            <h4>Requirements</h4>
            <ul className="di-cons">
              {explanation.failed.map((c) => <li key={c.id} className="fail"><b>✕ {c.label}</b> — {c.detail} <small>({c.source})</small></li>)}
              {explanation.satisfied.map((c) => <li key={c.id} className="pass"><b>✓ {c.label}</b> — {c.detail}</li>)}
            </ul>
            {explanation.tradeoffs && (explanation.tradeoffs.better.length > 0 || explanation.tradeoffs.worse.length > 0) && <>
              <h4>Trade-offs against {explanation.tradeoffs.against}</h4>
              <div className="row2 di-trade">
                <div><b className="plus">Better</b><ul className="di-list">{explanation.tradeoffs.better.map((t) => <li key={t}>{t}</li>)}{!explanation.tradeoffs.better.length && <li>—</li>}</ul></div>
                <div><b className="minus">Worse</b><ul className="di-list">{explanation.tradeoffs.worse.map((t) => <li key={t}>{t}</li>)}{!explanation.tradeoffs.worse.length && <li>—</li>}</ul></div>
              </div></>}
            {explanation.contributions.length > 0 && <><h4>Largest contributions to its {PRIORITY_LABEL[req.priority].toLowerCase()} score</h4>
              <ul className="di-bars">{explanation.contributions.map((x) => <li key={x.label}><span>{x.label} ×{x.weight}</span><meter min={0} max={1} value={x.value} /><span className="mono">{Math.round(x.value * 100)}</span></li>)}</ul></>}
            {explanation.assumptions.length > 0 && <details><summary>Assumptions that influence these differences ({explanation.assumptions.length})</summary>
              <ul className="di-list">{explanation.assumptions.map((x) => <li key={x.label}><b>{x.label}</b>: {x.value} — {x.affects}</li>)}</ul></details>}
            {explanation.notes.length > 0 && <ul className="di-list hint">{explanation.notes.map((t) => <li key={t}>{t}</li>)}</ul>}
            <div className="alt-actions di-select">
              <button className={`btn${previewId === `design:${candidate.id}` ? " active" : ""}`} onClick={() => preview(candidate)}>{previewId === `design:${candidate.id}` ? "Exit preview" : "Preview in 2D / 3D"}</button>
              <button className="btn primary" disabled={stale || running} title={stale ? "Generate again first: the layout or requirements changed" : undefined} onClick={() => { if (onApply(candidate)) setMessage(`Candidate ${candidate.id} applied to the current design. Save to keep it, or restore the original.`); }}>Apply to current design…</button>
              <button className="btn" disabled={running} onClick={() => onSaveAsNew(candidate)}>Save as new layout</button>
            </div>
            {!candidate.evaluation.feasible && <p className="di-stale">This candidate fails hard constraints. You can still inspect or save it for study, but it is not recommended.</p>}
          </section>
        )}
      </>}
    </aside>
  );
}

function OptionalLimit({ label, unit, value, onChange }: { label: string; unit: string; value: number | null; onChange: (v: number | null) => void }) {
  return (
    <div className="di-optional">
      <label className="toggle"><input type="checkbox" checked={value !== null} onChange={(e) => onChange(e.target.checked ? (unit === "kW" ? 6 : 10) : null)} /> {label}</label>
      {value !== null && <NumberField label={`Max.`} unit={unit} value={value} min={0.1} max={100000} step={0.1} onCommit={onChange} />}
    </div>
  );
}

function CompareTable({ analysis, result, selected, onSelect }: { analysis: Analysis; result: GenerationResult; selected: string | null; onSelect: (id: string) => void }) {
  const cols = analysis.rows;
  const best = (id: ObjectiveId) => {
    const o = OBJECTIVE[id];
    const vs = cols.map((r) => r.evaluation.raw[id]);
    const present = vs.filter((v): v is number => v !== null);
    if (present.length < 2 || Math.max(...present) - Math.min(...present) <= o.tolerance) return null;
    return o.direction === "max" ? Math.max(...present) : Math.min(...present);
  };
  const constraintIds = result.current.evaluation.constraints.map((c) => c.id);
  return (
    <div className="table-scroll">
      <table className="cmp-table di-table">
        <thead><tr><th scope="col">Objective</th>{cols.map((r) => (
          <th key={r.id} scope="col" className={selected === r.id ? "sel" : ""}>
            {r.id === CURRENT_ID ? "Current" : <button className="linklike" onClick={() => onSelect(r.id)} style={{ color: SERIES[r.id] }}>{r.id}{analysis.recommended === r.id ? " ★" : ""}</button>}
          </th>))}</tr></thead>
        <tbody>
          {OBJECTIVES.map((o) => { const b = best(o.id); return (
            <tr key={o.id} className={analysis.objectives.includes(o.id) ? "in-pareto" : ""}>
              <th scope="row" title={`${o.description} Source: ${o.source}.`}>{o.short} <span className="unit">{o.direction === "max" ? "↑" : "↓"}{o.unit && o.unit !== "/100" ? ` ${o.unit}` : ""}</span></th>
              {cols.map((r) => { const v = r.evaluation.raw[o.id]; return <td key={r.id} className={`${b !== null && v !== null && Math.abs(v - b) <= o.tolerance ? "better" : ""}${v === null ? " na" : ""}`}>{v === null ? "n/a" : v.toFixed(o.digits)}</td>; })}
            </tr>); })}
          <tr className="di-sep"><th scope="row" colSpan={cols.length + 1}>Hard constraints</th></tr>
          {constraintIds.map((id) => (
            <tr key={id}>
              <th scope="row">{result.current.evaluation.constraints.find((c) => c.id === id)!.label}</th>
              {cols.map((r) => { const c = r.evaluation.constraints.find((x) => x.id === id)!; return <td key={r.id} className={`di-c ${c.status}`} title={c.detail}>{c.status === "pass" ? "✓" : c.status === "fail" ? "✕" : c.status === "unavailable" ? "?" : "—"}</td>; })}
            </tr>
          ))}
          <tr className="di-sep"><th scope="row" colSpan={cols.length + 1}>Result</th></tr>
          <tr><th scope="row">Feasible</th>{cols.map((r) => <td key={r.id} className={r.evaluation.feasible ? "di-c pass" : "di-c fail"}>{r.evaluation.feasible ? "yes" : "no"}</td>)}</tr>
          <tr><th scope="row">Pareto status</th>{cols.map((r) => <td key={r.id}>{r.pareto ? STATUS_TEXT[r.pareto.status] : "reference"}</td>)}</tr>
          <tr><th scope="row">{PRIORITY_LABEL[analysis.priority]} score</th>{cols.map((r) => <td key={r.id}>{pct(r.score)}{r.coverage < 1 ? "*" : ""}</td>)}</tr>
        </tbody>
      </table>
      <p className="hint">Raw measurements in their own units; ▲ marks the best value in a row (ties within the source's precision are all marked). Highlighted rows are in the Pareto analysis. Scores are 0–100 after min–max normalization within this set{cols.some((r) => r.coverage < 1) ? "; * = some weighted measurements unavailable, score renormalized over the rest" : ""}. — = limit not set, ? = cannot be verified (counts as not satisfied).</p>
    </div>
  );
}
