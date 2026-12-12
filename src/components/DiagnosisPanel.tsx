import { useState } from "react";
import type { HabitatScenario } from "../domain/types";
import { bestProbe, CHANNEL_INFO, FAULT_KINDS, FAULTS, runCase, runProbe, verify, type Case, type FaultKind, type Outcome, type Probe, type Sample } from "../diagnosis/diagnosis";
import { prng } from "../optimize/prng";
import type { Environment } from "../sim/lifeSupport";

// AUTONOMOUS MISSION ENGINEER (M28): detect → diagnose → predict → plan recovery → verify, on simulated telemetry.
// Recommends only: it never changes the live simulation or the layout.
type Props = { project: HabitatScenario; environment: Environment };
type Result = ReturnType<typeof runCase> & { c: Case };
const pct = (p: number) => p > 0.995 ? "> 99 %" : p < 0.005 ? "< 1 %" : `${Math.round(p * 100)} %`;
const hhmm = (s: number) => `${Math.floor(s / 3600)} h ${String(Math.round((s % 3600) / 60)).padStart(2, "0")} min`;

function Spark({ obs, exp, ch }: { obs: Sample[]; exp: Sample[]; ch: keyof typeof CHANNEL_INFO }) {
  const vs = [...obs, ...exp].map((s) => s[ch]), lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1, T = obs[obs.length - 1].t || 1;
  const line = (xs: Sample[]) => xs.map((s) => `${((s.t / T) * 240).toFixed(1)},${(46 - ((s[ch] - lo) / span) * 42).toFixed(1)}`).join(" ");
  return <svg viewBox="0 0 240 48" className="m28-spark" role="img" aria-label={`${CHANNEL_INFO[ch].label}: observed (solid) vs model prediction (dashed)`}>
    <polyline points={line(exp)} fill="none" stroke="var(--muted)" strokeDasharray="3 3" strokeWidth="1.2" />
    <polyline points={line(obs)} fill="none" stroke="var(--accent)" strokeWidth="1.4" />
  </svg>;
}

export function DiagnosisPanel({ project, environment }: Props) {
  const [open, setOpen] = useState(false);
  const [choice, setChoice] = useState<FaultKind | "random">("random");
  const [severity, setSeverity] = useState(0.5);
  const [run, setRun] = useState(0);
  const [busy, setBusy] = useState(false);
  const [res, setRes] = useState<Result | null>(null);
  const [probe, setProbe] = useState<{ probe: Probe; a: number; b: number } | null>(null);
  const [checked, setChecked] = useState<Outcome | null>(null);
  const [revealed, setRevealed] = useState(false);

  const start = () => {
    setBusy(true); setProbe(null); setChecked(null); setRevealed(false);
    const n = run + 1; setRun(n);
    setTimeout(() => {
      const rnd = prng(1000 + n);
      const kind = choice === "random" ? FAULT_KINDS[Math.floor(rnd() * FAULT_KINDS.length)] : choice;
      const sev = choice === "random" ? 0.35 + 0.5 * rnd() : severity;
      const c: Case = { fault: { kind, severity: Math.round(sev * 100) / 100 }, hours: 12, onsetH: 2, seed: n, environment };
      try { setRes({ ...runCase(project, c), c }); } catch { setRes(null); }
      setBusy(false);
    }, 20);
  };
  const top = res?.hypotheses[0], second = res?.hypotheses[1];
  const ambiguous = !!res && !!top && !!second && top.probability < 0.8 && res.anomalies.length > 0;
  const suggestion = ambiguous && res && top && second ? bestProbe(res.h, environment, res.truthEnd, top, second) : null;

  return (
    <section className={`panel m28-dx${open ? " open" : ""}`} aria-labelledby="dx-title">
      <div className="m24-head"><h2 id="dx-title">Fault diagnosis</h2><button className="btn small ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button></div>
      {!open ? <p className="m21-ref">Inject a hidden equipment fault; the engine finds it from the readings, predicts the impact and tests recovery options. Recommends only.</p> : <>
        <p className="m21-ref">Simulated telemetry of this habitat ({environment}): 12 h, the fault starts after 2 h. Nothing here changes the live simulation.</p>
        <div className="m28-controls">
          <label className="field"><span className="field-label">Hidden fault</span>
            <select value={choice} onChange={(e) => setChoice(e.target.value as FaultKind | "random")}>
              <option value="random">Random (revealed at the end)</option>
              {FAULT_KINDS.map((k) => <option key={k} value={k}>{FAULTS[k].label}</option>)}
            </select></label>
          {choice !== "random" && <label className="field"><span className="field-label">Severity {Math.round(severity * 100)} %</span>
            <input type="range" min={0.1} max={0.9} step={0.05} value={severity} onChange={(e) => setSeverity(Number(e.target.value))} /></label>}
        </div>
        <button className="btn small" onClick={start} disabled={busy}>{busy ? "Running…" : res ? "Run a new case" : "Run 12 h of telemetry"}</button>
        {res && top && <>
          <h3>1 · Anomaly</h3>
          {res.anomalies.length ? <ul className="m28-list">{res.anomalies.map((a) => <li key={a.channel}>
            <b>{CHANNEL_INFO[a.channel].label}</b> {a.residual > 0 ? "+" : ""}{a.residual.toFixed(a.channel === "co2" || a.channel === "loadKW" ? 3 : 2)} {CHANNEL_INFO[a.channel].unit} vs the model ({Math.abs(a.meanZ).toFixed(0)}× noise){a.firstS !== null ? `, first seen at ${hhmm(a.firstS)}` : ""}
            <Spark obs={res.observed} exp={res.expected} ch={a.channel} /></li>)}</ul>
            : <p className="hint">No reading is outside its expected range by more than 3× the sensor noise over the last hour.</p>}
          <h3>2 · Root cause</h3>
          {res.unexplained && <p className="warn-box">No hypothesis explains the readings well: the cause is probably not in the fault list.</p>}
          <table className="m19-table"><tbody>{res.hypotheses.slice(0, 4).map((x) => <tr key={x.kind}>
            <td>{x.label}{x.kind !== "none" && <div className="m21-ref">best fit at {Math.round(x.severity * 100)} % severity{x.explains.length ? ` · explains ${x.explains.join(", ")}` : ""}</div>}</td>
            <td className="m28-prob"><div className="m19-bar"><span style={{ width: `${Math.max(2, x.probability * 100)}%` }} /></div>{pct(x.probability)}</td></tr>)}</tbody></table>
          {ambiguous && second && (suggestion ? <div className="m19-detail">
            <b>Two explanations fit.</b> Discriminating test: {suggestion.probe.label} (reversible). Predicted difference: {Math.round(Math.sqrt(2 * suggestion.separation))}× noise.
            {probe ? <p>Result: {top.label} {pct(probe.a)}, {second.label} {pct(probe.b)}.</p>
              : <div><button className="btn small" onClick={() => setProbe({ probe: suggestion.probe, ...runProbe(res.h, environment, res.truthEnd, res.c.fault, top, second, suggestion.probe, res.c.seed + 77) })}>Run the test</button></div>}
          </div> : <p className="hint">The top explanations cannot be told apart with the available readings or tests.</p>)}
          {top.kind === "none" && res.anomalies.length === 0 && <p className="hint">No fault can be seen yet. A fault that does not change any reading (for example a small loss of spare capacity) is invisible to this method until it does.</p>}
          {res.impact && <>
            <h3>3 · Impact if nothing is done (72 h)</h3>
            <p><span className={`verdict ${res.impact.worst === "nominal" ? "pass" : res.impact.worst === "caution" ? "caution" : "fail"}`}>{res.impact.worst}</span>{res.impact.firstUnsafeH !== null ? ` · first unsafe reading after ${res.impact.firstUnsafeH} h` : ""} · CO₂ peak {res.impact.peakCo2} kPa · O₂ min {res.impact.minO2} kPa · {res.impact.tempRange[0]}–{res.impact.tempRange[1]} °C · battery min {res.impact.minBattery} %</p>
            {res.baseline.worst === res.impact.worst && (res.baseline.firstUnsafeH ?? -1) >= 0 && Math.abs((res.baseline.firstUnsafeH ?? 0) - (res.impact.firstUnsafeH ?? 0)) < 1
              ? <p className="hint">The no-fault baseline reaches the same result at about the same time ({res.baseline.worst} after {res.baseline.firstUnsafeH} h), so this fault does not change the 72 h outcome; the model's own limit does.</p>
              : res.baseline.worst !== "nominal" ? <p className="hint">Without any fault the model reaches “{res.baseline.worst}”{res.baseline.firstUnsafeH !== null ? ` after ${res.baseline.firstUnsafeH} h` : ""} too (see the baseline row).</p> : null}
            <h3>4 · Recovery options (simulated, best first)</h3>
            <table className="m19-table"><thead><tr><th>Action</th><th>72 h result</th><th></th></tr></thead><tbody>
              {res.options.map((o, i) => <tr key={o.id}><td>{i === 0 && <span className="origin standard">recommended</span>} {o.label}<div className="m21-ref">{o.detail}{o.crewHours ? ` · ${o.crewHours} crew-h` : ""}{o.readingBiased ? " · the CO₂ reading stays wrong" : ""}</div></td>
                <td><span className={`verdict ${o.worst === "nominal" ? "pass" : o.worst === "caution" ? "caution" : "fail"}`}>{o.worst}</span>{o.firstUnsafeH !== null ? <div className="m21-ref">unsafe after {o.firstUnsafeH} h</div> : null}<div className="m21-ref">CO₂ ≤ {o.peakCo2} · {o.tempRange[1]} °C max</div></td>
                <td><button className="btn small ghost" onClick={() => setChecked(verify(project, res.c, o.id, res.truthEnd))}>Verify</button></td></tr>)}
              <tr><td className="m21-ref">{res.baseline.label}</td><td><span className={`verdict ${res.baseline.worst === "nominal" ? "pass" : res.baseline.worst === "caution" ? "caution" : "fail"}`}>{res.baseline.worst}</span>{res.baseline.firstUnsafeH !== null ? <div className="m21-ref">unsafe after {res.baseline.firstUnsafeH} h even without a fault</div> : null}</td><td /></tr>
            </tbody></table>
            {checked && <div className="m19-detail"><h3>5 · Verify</h3>
              <p>“{checked.label}” applied to the <b>real hidden fault</b>: <span className={`verdict ${checked.worst === "nominal" ? "pass" : checked.worst === "caution" ? "caution" : "fail"}`}>{checked.worst}</span>{checked.firstUnsafeH !== null ? ` (unsafe after ${checked.firstUnsafeH} h)` : ""}. {checked.worst === "nominal" ? "Hazard controlled in the simulation." : "Hazard not fully controlled: consider the next option."}{checked.readingBiased ? " The CO₂ reading is still wrong." : ""}</p>
            </div>}
          </>}
          <button className="btn small ghost" onClick={() => setRevealed(true)} disabled={revealed}>{revealed ? `Hidden fault: ${FAULTS[res.c.fault.kind].label}, ${Math.round(res.c.fault.severity * 100)} %` : "Reveal the hidden fault"}</button>
        </>}
        <details className="m26-notes"><summary>How it works and its limits</summary><ul>
          <li>Readings come from the lumped life-support model plus random sensor noise (prototype noise levels). The same model is used to explain them, so it fits better than it would on real hardware.</li>
          <li>Probabilities compare only the {FAULT_KINDS.length} listed faults and “no fault” (equal priors). A cause outside the list shows up as a poor fit.</li>
          <li>Recovery results are simulated counterfactuals with prototype assumptions (backup at 80 %, repair after 4 h). The engine recommends; a person decides.</li>
        </ul></details>
      </>}
    </section>
  );
}
