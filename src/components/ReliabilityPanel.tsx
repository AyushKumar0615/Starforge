import { useEffect, useRef, useState } from "react";
import type { HabitatScenario } from "../domain/types";
import { DESTINATION_LABEL, type Destination } from "../mission/mission";
import { OBJECTIVE_LABEL, parameters, runOne, summarize, type RunResult, type Settings } from "../reliability/monteCarlo";
import type { McRequest } from "../reliability/reliability.worker";

// MISSION RELIABILITY (M29): many seeded mission runs with uncertain inputs → probabilities with 95 % intervals,
// when things go wrong, and which assumption matters most.
type Props = { project: HabitatScenario; destination: Destination };
const pct = (p: number) => `${Math.round(p * 100)} %`;
const ci = (c: [number, number]) => `${Math.round(c[0] * 100)}–${Math.round(c[1] * 100)} %`;

export function ReliabilityPanel({ project, destination }: Props) {
  const [open, setOpen] = useState(false);
  const [runs, setRuns] = useState(200);
  const [days, setDays] = useState(Math.min(30, Math.max(3, project.missionDurationDays)));
  const [dest, setDest] = useState<Destination>(destination);
  const [results, setResults] = useState<RunResult[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [ranFor, setRanFor] = useState<string | null>(null);
  const workers = useRef<Worker[]>([]);
  const stop = () => { workers.current.forEach((w) => w.terminate()); workers.current = []; setBusy(false); };
  useEffect(() => () => workers.current.forEach((w) => w.terminate()), []);
  const key = JSON.stringify([project, dest, days, runs]);

  const start = () => {
    stop(); setResults([]); setError(null); setBusy(true); setRanFor(key);
    const settings: Settings = { destination: dest, days, crew: project.crewSize, runs, resupplyDays: 30, spares: 4, baseSeed: 1 };
    const all = Array.from({ length: runs }, (_, i) => i);
    if (typeof Worker === "undefined") { // fallback: run on this thread (tests, old browsers)
      setResults(all.map((i) => runOne(project, settings, i))); setBusy(false); return;
    }
    const k = Math.max(1, Math.min(4, (navigator.hardwareConcurrency || 2) - 1));
    let finished = 0;
    for (let w = 0; w < k; w++) {
      const worker = new Worker(new URL("../reliability/reliability.worker.ts", import.meta.url), { type: "module" });
      workers.current.push(worker);
      worker.onmessage = (e: MessageEvent<{ result?: RunResult; done?: boolean; error?: string }>) => {
        if (e.data.result) { const r = e.data.result; setResults((xs) => [...xs, r]); }
        if (e.data.error) { setError(e.data.error); stop(); }
        if (e.data.done && ++finished === k) { workers.current.forEach((x) => x.terminate()); workers.current = []; setBusy(false); }
      };
      worker.onerror = () => { setError("A worker stopped unexpectedly."); stop(); };
      worker.postMessage({ project, settings, indices: all.filter((i) => i % k === w) } satisfies McRequest);
    }
  };

  const s = results.length ? summarize([...results].sort((a, b) => a.i - b.i)) : null;
  const stale = ranFor !== null && ranFor !== key;
  const maxEffect = s ? Math.max(0.01, ...s.sensitivity.map((x) => Math.abs(x.effect))) : 1;
  const days10 = s && s.failureDays.length ? Array.from({ length: 10 }, (_, b) => s.failureDays.filter((d) => Math.min(9, Math.floor((d / days) * 10)) === b).length) : null;
  const top = days10 ? Math.max(1, ...days10) : 1;

  return (
    <section className={`panel m29-mc${open ? " open" : ""}`} aria-labelledby="mc-title">
      <div className="m24-head"><h2 id="mc-title">Mission reliability</h2><button className="btn small ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button></div>
      {!open ? <p className="m21-ref">Run the mission many times with random equipment failures and uncertain inputs: chance of success, when it fails, and which assumption matters most.</p> : <>
        <div className="m26-fields">
          <label className="field"><span className="field-label">Destination</span>
            <select value={dest} onChange={(e) => setDest(e.target.value as Destination)}>{(Object.keys(DESTINATION_LABEL) as Destination[]).map((d) => <option key={d} value={d}>{DESTINATION_LABEL[d]}</option>)}</select></label>
          <label className="field"><span className="field-label">Days</span><input type="number" min={3} max={90} value={days} onChange={(e) => { const v = Math.round(Number(e.target.value)); if (v >= 3 && v <= 90) setDays(v); }} /></label>
          <label className="field"><span className="field-label">Runs</span>
            <select value={runs} onChange={(e) => setRuns(Number(e.target.value))}>{[50, 100, 200, 400].map((n) => <option key={n} value={n}>{n}</option>)}</select></label>
        </div>
        <button className="btn small" onClick={busy ? stop : start}>{busy ? `Stop (${results.length}/${runs})` : "Run Monte Carlo"}</button>
        {busy && <div className="m19-bar" aria-label="progress"><span style={{ width: `${(results.length / runs) * 100}%` }} /></div>}
        {error && <p className="error-box">{error}</p>}
        {stale && <p className="warn-box">Layout or settings changed since this run.</p>}
        {s && <>
          <h3>Outcome of {s.n} runs{busy ? " (so far)" : ""}</h3>
          <svg viewBox="0 0 300 22" className="m29-stack" role="img" aria-label={`All objectives met ${pct(s.allMet.p)}, completed with problems ${pct(s.degraded.p)}, crew lost ${pct(s.lost.p)}`}>
            {(() => { let x = 0; return [["allMet", s.allMet.p, "var(--safe)", "All objectives met"], ["degraded", s.degraded.p, "var(--caution)", "Completed with problems"], ["lost", s.lost.p, "var(--unsafe)", "Crew lost"]].map(([k, p, c, l]) => {
              const w = (p as number) * 300, el = w > 0 ? <rect key={k as string} x={x} y={2} width={Math.max(0, w - 2)} height={18} rx={3} fill={c as string}><title>{`${l}: ${pct(p as number)}`}</title></rect> : null; x += w; return el; }); })()}
          </svg>
          <table className="m19-table"><tbody>
            <tr><td><span className="m29-key" style={{ color: "var(--safe)" }}>●</span> All objectives met</td><td className="m29-num">{pct(s.allMet.p)}</td><td className="m21-ref">95 % CI {ci(s.allMet.ci)}</td></tr>
            <tr><td><span className="m29-key" style={{ color: "var(--caution)" }}>▲</span> Completed with problems</td><td className="m29-num">{pct(s.degraded.p)}</td><td className="m21-ref">95 % CI {ci(s.degraded.ci)}</td></tr>
            <tr><td><span className="m29-key" style={{ color: "var(--unsafe)" }}>■</span> Crew lost</td><td className="m29-num">{pct(s.lost.p)}</td><td className="m21-ref">95 % CI {ci(s.lost.ci)}</td></tr>
          </tbody></table>
          <h3>Objectives missed</h3>
          <table className="m19-table"><tbody>{s.objectives.map((o) => <tr key={o.id}><td>{OBJECTIVE_LABEL[o.id] ?? o.id}</td><td className="m29-num">{pct(o.pFailed)}</td><td className="m21-ref">{ci(o.ci)}</td></tr>)}</tbody></table>
          {days10 && <>
            <h3>When crews were lost (day of the mission)</h3>
            <svg viewBox="0 0 300 70" className="m29-hist" role="img" aria-label={`Crew lost in ${s.failureDays.length} runs, earliest day ${s.failureDays[0]}, median day ${s.failureDays[Math.floor(s.failureDays.length / 2)]}`}>
              {days10.map((v, b) => <rect key={b} x={b * 30 + 1} y={56 - (v / top) * 50} width={28} height={(v / top) * 50} rx={3} fill="var(--accent)"><title>{`Day ${(b * days / 10).toFixed(0)}–${((b + 1) * days / 10).toFixed(0)}: ${v} runs`}</title></rect>)}
              <line x1={0} x2={300} y1={56.5} y2={56.5} stroke="var(--line)" />
              <text x={0} y={68} className="m29-axis">day 0</text><text x={300} y={68} textAnchor="end" className="m29-axis">day {days}</text>
            </svg>
            <p className="m21-ref">Earliest day {s.failureDays[0]}, median day {s.failureDays[Math.floor(s.failureDays.length / 2)]}.</p>
          </>}
          <h3>What drives failure</h3>
          <p className="m21-ref">Chance of not meeting every objective when an input is in the upper half of its range minus the lower half. Faded bars could be chance (under 2.9 standard errors, which keeps false alarms near 5 % across all inputs).</p>
          <table className="m19-table m29-tornado"><tbody>{s.sensitivity.slice(0, 6).map((x) => <tr key={x.id}>
            <td>{x.label}</td>
            <td className="m29-bar-cell"><div className="m29-axis-mid" /><span className={`m29-bar${x.significant ? "" : " weak"}`} style={{ width: `${(Math.abs(x.effect) / maxEffect) * 50}%`, [x.effect >= 0 ? "left" : "right"]: "50%" }} title={`${x.effect >= 0 ? "+" : "−"}${Math.round(Math.abs(x.effect) * 100)} points`} /></td>
            <td className="m21-ref">{x.effect >= 0 ? "+" : "−"}{Math.round(Math.abs(x.effect) * 100)} pts when high{x.significant ? "" : " (within sampling noise)"}</td></tr>)}</tbody></table>
          {!s.sensitivity.some((x) => x.significant) && <p className="hint">No input stands out beyond sampling noise yet: run more missions for a clearer ranking.</p>}
          <details className="m26-notes"><summary>What is varied, and the limits</summary><ul>
            <li>Each run: new equipment-failure timing (MTBF model), {parameters().length} inputs drawn uniformly in their ranges from the Evidence → Assumptions list, resupply 0–50 % late. Crew repair automatically with 4 spare kits; resupply every 30 days.</li>
            <li>Ranges for team assumptions are chosen bands, not measured uncertainty, so these are “what if our assumptions are this uncertain” probabilities, not predictions. The intervals cover sampling error only.</li>
            <li>Same simplified mission engine as the Mission tab (no emergencies injected).</li>
          </ul></details>
        </>}
      </>}
    </section>
  );
}
