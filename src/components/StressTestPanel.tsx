import { useEffect, useId, useMemo, useRef, useState } from "react";
import { EVENTS, type SafetyEvent } from "../domain/resilience";
import type { HabitatScenario } from "../domain/types";
import { thresholdFingerprint, type ThresholdProfile } from "../domain/thresholds";
import { DEFAULTS, labelOf, listCases, METRIC_LABEL, STRESS_KINDS, type SensitivityMetric, type SensitivityReport, type StressReport, type StressResult } from "../mission/stressTests";
import type { StressRequest } from "../mission/stressTests.worker";
import type { Environment } from "../sim/lifeSupport";
import "./stressTests.css";

// M19/M20: run the stress-test suite in a worker, show the pass/caution/fail grid, details per case and a
// ±20 % one-at-a-time sensitivity check. Results are tied to the layout and threshold profile they were run on.
const fmt = (v: number | null | undefined, d = 1) => (v === null || v === undefined || !Number.isFinite(v) ? "—" : v.toLocaleString(undefined, { maximumFractionDigits: d }));
const ORDER = { fail: 0, caution: 1, pass: 2 } as const;
type Run = { key: string; report: StressReport };

// onReport (M22): the latest suite result and whether it is out of date, for the audit report.
export function StressTestPanel({ project, profile, environment = "orbit", onReport }: { project: HabitatScenario; profile: ThresholdProfile; environment?: Environment; onReport?: (report: StressReport | null, stale: boolean) => void }) {
  const id = useId();
  const worker = useRef<Worker | null>(null);
  const [kinds, setKinds] = useState<SafetyEvent[]>(STRESS_KINDS);
  const [minutes, setMinutes] = useState(DEFAULTS.minutes);
  const [busy, setBusy] = useState<"suite" | "sensitivity" | null>(null);
  const [progress, setProgress] = useState<{ done: number; total: number } | null>(null);
  const [run, setRun] = useState<Run | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [sens, setSens] = useState<{ key: string; report: SensitivityReport } | null>(null);
  const [error, setError] = useState("");
  // The inputs a result depends on: the layout, the profile and the run options.
  const key = useMemo(() => JSON.stringify(project) + "\u0000" + thresholdFingerprint(profile) + "\u0000" + minutes + kinds.join(",") + environment, [project, profile, minutes, kinds, environment]);
  const caseCount = useMemo(() => listCases(project, kinds).length, [project, kinds]);
  const stale = !!run && run.key !== key;
  const reportTo = useRef(onReport);
  reportTo.current = onReport;
  useEffect(() => { if (run) reportTo.current?.(run.report, stale); }, [run, stale]);

  const stop = () => { worker.current?.terminate(); worker.current = null; };
  useEffect(() => stop, []);
  const start = (req: StressRequest, mode: "suite" | "sensitivity") => {
    stop(); setError(""); setBusy(mode); setProgress(null);
    try {
      const w = new Worker(new URL("../mission/stressTests.worker.ts", import.meta.url), { type: "module" });
      worker.current = w;
      const runKey = key;
      w.onmessage = (e) => {
        if (e.data.progress) { setProgress(e.data.progress); return; }
        if (e.data.report) { setRun({ key: runKey, report: e.data.report }); setSens(null); setSelected(null); }
        if (e.data.sensitivity) setSens({ key: runKey, report: e.data.sensitivity });
        if (e.data.error) setError(e.data.error);
        setBusy(null); stop();
      };
      w.onerror = () => { setError("The stress-test worker could not finish."); setBusy(null); stop(); };
      w.postMessage(req);
    } catch { setBusy(null); setError("Background workers are unavailable in this browser."); }
  };
  const runSuite = () => start({ type: "suite", project, profile, options: { minutes, kinds, environment } }, "suite");
  const runSensitivity = (caseId: string) => start({ type: "sensitivity", project, profile, caseId, minutes, environment }, "sensitivity");

  const report = run?.report;
  const rows = useMemo(() => report ? [...report.cases].sort((a, b) => ORDER[a.verdict] - ORDER[b.verdict] || a.label.localeCompare(b.label)) : [], [report]);
  const chosen = rows.find((r) => r.id === selected) ?? null;
  const download = () => {
    if (!report) return;
    const blob = new Blob([JSON.stringify({ format: "orbital-stress-tests", version: 1, generatedAt: new Date().toISOString(), layout: { id: project.id, name: project.name }, ...report }, null, 2)], { type: "application/json" });
    const a = document.createElement("a");
    a.href = URL.createObjectURL(blob); a.download = `orbital-stress-tests-${new Date().toISOString().slice(0, 10)}.json`; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  return <section className="m19-stress" aria-labelledby={`${id}-h`}>
    <h2 id={`${id}-h`}>Stress tests</h2>
    <p className="hint">Runs each emergency type against every module, exit, passage and room with the timed drill model, then judges the result with the active
      threshold profile ({profile.label}). Surroundings: {environment}. A pass means this model found no problem; it is not a safety certification.</p>
    <fieldset className="m19-kinds"><legend className="hint">Emergency types</legend>
      {STRESS_KINDS.map((k) => <label key={k}><input type="checkbox" checked={kinds.includes(k)}
        onChange={(e) => setKinds((ks) => e.target.checked ? STRESS_KINDS.filter((x) => x === k || ks.includes(x)) : ks.filter((x) => x !== k))} />{EVENTS[k]}</label>)}
    </fieldset>
    <label className="hint">Simulated minutes per case{" "}
      <input type="number" min={1} max={120} step={1} value={minutes} onChange={(e) => setMinutes(Math.max(1, Math.min(120, Math.round(Number(e.target.value) || DEFAULTS.minutes))))} style={{ width: 56 }} />
    </label>
    <p className="hint">{caseCount} case(s){caseCount > DEFAULTS.maxCases ? `; the first ${DEFAULTS.maxCases} run, the rest are counted as not run` : ""}.</p>
    <button className="btn primary" disabled={!!busy || !kinds.length} onClick={runSuite}>{busy === "suite" ? "Running…" : stale ? "Re-run stress tests" : "Run stress tests"}</button>
    {busy && <> <button className="btn small" onClick={() => { stop(); setBusy(null); }}>Cancel</button></>}
    {busy === "suite" && progress && <div className="m19-bar" role="progressbar" aria-valuemin={0} aria-valuemax={progress.total} aria-valuenow={progress.done}
      aria-label="Stress-test progress"><span style={{ width: `${(100 * progress.done) / Math.max(1, progress.total)}%` }} /></div>}
    {error && <p className="m19-error" role="alert">{error}</p>}

    {report && <>
      {stale && <p className="m21-errors" role="status">The layout, thresholds or options changed since this run. Re-run to update.</p>}
      <div className="m19-summary" role="status">
        <span className="verdict fail">{report.counts.fail} fail</span><span className="verdict caution">{report.counts.caution} caution</span>
        <span className="verdict pass">{report.counts.pass} pass</span>
        <span>{Math.round(report.robustness * 100)} % of cases pass</span>
        {report.truncated > 0 && <span>{report.truncated} not run (limit)</span>}
        <span className="hint">Profile {report.profile.fingerprint}</span>
      </div>
      <button className="btn small" onClick={download}>Download results (JSON)</button>
      <table className="m19-table">
        <thead><tr><th scope="col">Result</th><th scope="col">Case</th><th scope="col">Evacuation</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id} className={r.id === selected ? "selected" : undefined}>
          <td><span className={`verdict ${r.verdict}`}>{r.verdict}</span></td>
          <td><button className="linkish" aria-expanded={r.id === selected} onClick={() => setSelected(r.id === selected ? null : r.id)}>{r.label}</button></td>
          <td>{r.evacuation.stranded ? `${r.evacuation.stranded} stranded` : `${fmt(r.evacuation.completionS, 0)} s`}</td>
        </tr>)}</tbody>
      </table>
      {chosen && <CaseDetail r={chosen} busy={!!busy} onSensitivity={() => runSensitivity(chosen.id)}
        sens={sens && sens.report.caseId === chosen.id ? { ...sens.report, stale: sens.key !== key } : null} />}
      <p className="hint">{report.model}</p>
    </>}
  </section>;
}

function CaseDetail({ r, sens, busy, onSensitivity }: { r: StressResult; sens: (SensitivityReport & { stale: boolean }) | null; busy: boolean; onSensitivity: () => void }) {
  return <div className="m19-detail">
    <strong>{r.label}</strong> · <span className={`verdict ${r.verdict}`}>{r.verdict}</span>
    {r.reasons.length ? <ul>{r.reasons.map((x) => <li key={x}>{x}</li>)}</ul> : <p>No problem found by this model.</p>}
    <p>Evacuation: {r.evacuation.completionS === null ? "not everyone can leave" : `${fmt(r.evacuation.completionS, 0)} s`} (no event: {fmt(r.evacuation.baselineS, 0)} s) ·
      {" "}{r.evacuation.lostRoutes} room(s) without a route · {r.evacuation.changedRoutes} rerouted · {r.evacuation.bottlenecks} queue(s)</p>
    {r.evacuation.exposed.length > 0 && <p>Exposed before leaving: {r.evacuation.exposed.join("; ")}</p>}
    {r.originNames.length > 0 && <p>Origin (conditions expected to be bad): {r.originNames.join(", ")}</p>}
    <table className="m19-table"><thead><tr><th scope="col">Worst outside origin</th><th scope="col">Value</th><th scope="col">Where</th><th scope="col">Status</th></tr></thead>
      <tbody>{r.outside.map((e) => <tr key={e.key}><th scope="row">{labelOf(e.key)}</th>
        <td>{fmt(e.value, e.key === "co2" ? 3 : 1)} {e.key === "temp" ? "°C" : e.key === "tox" ? "mg/m³" : "kPa"}{e.averaged ? ` (${e.averaged.windowS / 60}-min average judged${e.averaged.complete ? "" : " on run mean"})` : ""}</td>
        <td>{e.where}</td><td><span className={`verdict ${e.status === "nominal" ? "pass" : e.status === "caution" ? "caution" : "fail"}`}>{e.status}</span></td></tr>)}</tbody></table>
    {r.firstUnsafeS !== null && <p>First unsafe reading outside the origin after {fmt(r.firstUnsafeS, 0)} s.</p>}
    <button className="btn small" disabled={busy} onClick={onSensitivity}>{busy ? "Working…" : "Sensitivity ±20 %"}</button>
    {sens && <Sensitivity s={sens} />}
  </div>;
}

const METRICS: SensitivityMetric[] = ["evacuationS", "outsideTox", "outsidePressure", "outsideO2", "outsideTemp"];
function Sensitivity({ s }: { s: SensitivityReport & { stale: boolean } }) {
  const shown = METRICS.filter((m) => s.rows.some((r) => r.metrics[m].low !== r.metrics[m].high));
  return <div>
    <h4>Sensitivity: each assumption at ×{1 - s.delta} and ×{1 + s.delta}</h4>
    {s.stale && <p className="m21-errors">Inputs changed since this check.</p>}
    <p className="hint">How much this case depends on assumptions the team chose (base verdict: {s.baseVerdict}). A property of the model, not an uncertainty range for a real habitat.</p>
    <p>Base: {shown.map((m) => `${METRIC_LABEL[m]} ${fmt(s.base[m])}`).join(" · ") || "—"} · verdict {s.baseVerdict}</p>
    <ul className="m20-list">{s.rows.map((r) => {
      const moved = shown.filter((m) => r.metrics[m].low !== r.metrics[m].high);
      return <li key={r.param}><strong>{r.label}</strong> <span className="m21-ref">{fmt(r.low, 3)} → {fmt(r.high, 3)} {r.unit}</span>
        {moved.length ? <ul>{moved.map((m) => <li key={m}>{METRIC_LABEL[m]}: {fmt(r.metrics[m].low)} → {fmt(r.metrics[m].high)}</li>)}</ul> : <span className="m21-ref"> · no output changed</span>}
        {r.verdicts.low !== r.verdicts.high || r.verdicts.low !== s.baseVerdict ? <div>Verdict {r.verdicts.low} → {r.verdicts.high}</div> : null}</li>;
    })}</ul>
    {!shown.length && <p className="hint">No output changed within ±{s.delta * 100} %.</p>}
  </div>;
}
