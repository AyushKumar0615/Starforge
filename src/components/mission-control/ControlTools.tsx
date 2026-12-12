import { useEffect, useRef, useState } from "react";
import { ASSUMPTIONS } from "../../domain/assumptions";
import type { HabitatScenario } from "../../domain/types";
import { compareMissions } from "../../mission/scenarioAnalysis";
import { readNotes, type OperatorNote } from "../../mission/controlDiagnostics";
import { seriesOf, type TelemetrySample } from "../../mission/controlTelemetry";
import { missionClock, type Mission } from "../../mission/mission";
import { LIMITS_LS, SYSTEM_LABEL, type Environment } from "../../sim/lifeSupport";
import { newId } from "../../scenarioOps";

export const fmt = (n: number | undefined | null, digits = 1) => n == null || !Number.isFinite(n) ? "—" : n.toLocaleString(undefined, { maximumFractionDigits: digits });
export function ConsolePanel({ title, className = "", children }: { title: string; className?: string; children: React.ReactNode }) {
  return <section className={`mc-panel ${className}`}><h2>{title}</h2>{children}</section>;
}

const METRICS = {
  airlock: ["Airlock pressure", "kPa", LIMITS_LS.pressure.caution], pressure: ["Habitat pressure", "kPa", LIMITS_LS.pressure.caution],
  o2: ["Oxygen", "kPa", LIMITS_LS.o2.caution], co2: ["CO₂", "kPa", LIMITS_LS.co2.caution], temp: ["Temperature", "°C", LIMITS_LS.temp.caution[1]],
  batteryKWh: ["Battery energy", "kWh", null], water: ["Water reserves", "kg", null], evacuated: ["Crew evacuated", "people", null],
  available: ["Life-support availability", "systems", null],
} as const;

export function Trends({ samples, reference, source }: { samples: TelemetrySample[]; reference?: TelemetrySample[]; source: string }) {
  const [metric, setMetric] = useState<keyof typeof METRICS>("pressure");
  const [playback, setPlayback] = useState<number | null>(null);
  const [hover, setHover] = useState<number | null>(null);
  const all = seriesOf(samples, metric);
  const end = Math.min(playback ?? all.length - 1, all.length - 1);
  const series = all.slice(0, end + 1);
  const base = seriesOf(reference ?? [], metric).filter((p) => p.t <= (series.at(-1)?.t ?? 0));
  const [label, unit, threshold] = METRICS[metric];
  const loT = series[0]?.t ?? 0, hiT = series.at(-1)?.t ?? 0;
  const points = [...series, ...base];
  const low = Math.min(...points.map((p) => p.value)), high = Math.max(...points.map((p) => p.value));
  const lo = low === high ? low - 1 : low, hi = low === high ? high + 1 : high;
  const x = (t: number) => 38 + (t - loT) / Math.max(1, hiT - loT) * 350;
  const y = (v: number) => 98 - (v - lo) / Math.max(1e-6, hi - lo) * 80;
  const line = (s: typeof series) => s.map((p) => `${x(p.t)},${y(p.value)}`).join(" ");
  const selected = series[Math.min(hover ?? series.length - 1, series.length - 1)];
  return <ConsolePanel title="Trend analysis" className="mc-trends">
    <div className="mc-inline"><label className="sr-only" htmlFor="mc-metric">Trend metric</label><select id="mc-metric" value={metric} onChange={(e) => { setMetric(e.target.value as keyof typeof METRICS); setHover(null); setPlayback(null); }}>
      {Object.entries(METRICS).map(([id, names]) => <option key={id} value={id}>{names[0]}</option>)}</select><small>{source}</small></div>
    {series.length ? <>
      <div className="mc-chart-scroll"><svg viewBox="0 0 400 124" role="img" aria-label={`${label} trend in ${unit}`}
        onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(); const index = Math.round(((e.clientX - r.left) / r.width * 400 - 38) / 350 * (series.length - 1)); setHover(Math.max(0, index)); }}
        onPointerLeave={() => setHover(null)}>
        {[0, 1, 2, 3, 4].map((i) => <path key={i} d={`M38 ${18 + i * 20} H388 M${38 + i * 87.5} 18 V98`} className="mc-chart-grid" />)}
        <text x="2" y="22">{fmt(hi, 2)}</text><text x="2" y="100">{fmt(lo, 2)}</text><text x="39" y="117">{fmt(loT / 60)}m</text><text x="384" y="117" textAnchor="end">{fmt(hiT / 60)}m</text>
        {threshold !== null && threshold >= lo && threshold <= hi && <path d={`M38 ${y(threshold)}H388`} className="mc-threshold" />}
        {base.length > 1 && <polyline className="mc-baseline" points={line(base)} />}
        <polyline className="mc-series" points={line(series)} />
        {selected && <circle cx={x(selected.t)} cy={y(selected.value)} r="3" fill="#45b9e8" />}
      </svg></div>
      {selected && <small>{fmt(selected.value, 3)} {unit} · {missionClock(selected.t)}{base.length ? " · dashed baseline" : ""}{threshold !== null ? ` · caution ${threshold} ${unit}` : ""}</small>}
      {all.length > 1 && <div className="mc-inline"><label>Playback <input aria-label="Trend playback position" type="range" min="0" max={all.length - 1} value={end} onChange={(e) => setPlayback(+e.target.value)} /></label>
        <button className="btn small" onClick={() => setPlayback(null)}>{playback === null ? "Latest sample" : "Return to latest"}</button></div>}
    </> : <p className="mc-empty">No recorded samples for {label.toLowerCase()}. Run a simulation or open a recorded mission.</p>}
  </ConsolePanel>;
}

export function OperatorLog({ mission, scope, auditAt, sampleAt }: { mission: Mission | null; scope: string; auditAt?: string; sampleAt?: number }) {
  const key = `orbital:control-notes:${scope}`;
  const [notes, setNotes] = useState<OperatorNote[]>(() => { try { return readNotes(localStorage.getItem(key)); } catch { return []; } });
  const [draft, setDraft] = useState("");
  const [edit, setEdit] = useState<string>();
  const [error, setError] = useState("");
  const save = (next: OperatorNote[]) => {
    try { localStorage.setItem(key, JSON.stringify(next)); setNotes(next); setError(""); return true; }
    catch { setError("Local storage could not save the notes."); return false; }
  };
  const text = draft.trim();
  const add = () => {
    if (!text) return;
    const time = new Date().toISOString();
    const next = edit ? notes.map((note) => note.id === edit ? { ...note, text, edited: time } : note)
      : [...notes, { id: newId(), time, text }].slice(-100);
    if (save(next)) { setDraft(""); setEdit(undefined); }
  };
  return <ConsolePanel title="Operator notes & log" className="mc-log">
    <ol className="mc-events" aria-label="System events">
      {mission?.state.log.slice(-12).map((event, i) => <li key={i}><time>{missionClock(event.t)}</time><span className={`mc-${event.severity}`}>{event.text}</span></li>)}
      {auditAt && <li><time>{new Date(auditAt).toLocaleTimeString()}</time><span>Habitat audit completed</span></li>}
      {sampleAt !== undefined && !mission && <li><time>{missionClock(sampleAt)}</time><span>Latest sandbox sample recorded</span></li>}
    </ol>
    <ul className="mc-notes" aria-label="Operator notes">{notes.map((note) => <li key={note.id}><small>{new Date(note.time).toLocaleString()}{note.edited ? " · edited" : ""}</small><p>{note.text}</p>
      <button className="btn small" onClick={() => { setEdit(note.id); setDraft(note.text); }}>Edit</button>
      <button className="btn small" onClick={() => { if (confirm("Delete this operator note?")) save(notes.filter((n) => n.id !== note.id)); }}>Delete</button>
    </li>)}</ul>
    <form className="mc-inline" onSubmit={(e) => { e.preventDefault(); add(); }}>
      <input aria-label="Operator note" placeholder="Add operator note" value={draft} maxLength={600} onChange={(e) => setDraft(e.target.value)} />
      <button className="btn small" disabled={!text}>{edit ? "Save edit" : "Add"}</button>
      {edit && <button type="button" className="btn small" onClick={() => { setEdit(undefined); setDraft(""); }}>Cancel</button>}
    </form>
    {error && <p role="alert">{error}</p>}
  </ConsolePanel>;
}

export function Scenarios({ project, env, target }: { project: HabitatScenario; env: Environment; target?: string }) {
  const worker = useRef<Worker | null>(null);
  const [result, setResult] = useState<ReturnType<typeof compareMissions> | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const stop = () => { worker.current?.terminate(); worker.current = null; };
  useEffect(() => { stop(); setResult(null); setBusy(false); return stop; }, [project, env, target]);
  const start = () => {
    stop(); setBusy(true); setError("");
    try {
      const w = new Worker(new URL("../../mission/scenarioAnalysis.worker.ts", import.meta.url), { type: "module" });
      worker.current = w;
      w.onmessage = (e) => { setResult(e.data.rows ?? null); setError(e.data.error ?? ""); setBusy(false); stop(); };
      w.onerror = () => { setError("Scenario worker could not finish."); setBusy(false); stop(); };
      w.postMessage([project, env, ASSUMPTIONS.control.comparisonHours, target]);
    } catch { setBusy(false); setError("Scenario worker is unavailable."); }
  };
  return <ConsolePanel title="Scenario comparison" className="mc-scenarios">
    <p className="hint">Eight deterministic cases · {ASSUMPTIONS.control.comparisonHours} h of habitat operations · identical starting reserves. Fire case issues an evacuation order after 60 s.</p>
    <button className="btn small" disabled={busy} onClick={start}>{busy ? "Comparing…" : "Run mission scenarios"}</button>
    {busy && <button className="btn small" onClick={() => { stop(); setBusy(false); }}>Cancel</button>}
    {error && <p role="alert">{error}</p>}
    {result && <div className="mc-table"><table><thead><tr>{["Scenario", "Outcome", "Crew", "Pressure min", "Water", "Food", "Battery", "Unavailable", "Evacuation", "Recovery"].map((v) => <th key={v}>{v}</th>)}</tr></thead><tbody>
      {result.map((row) => <tr key={row.label}><th>{row.label}</th><td>{row.outcome === "running" ? "Operating at horizon" : row.outcome} · {row.status}</td>
        <td>{fmt(row.health)}%</td><td>{fmt(row.pressureMin)} kPa</td><td>{fmt(row.water)} kg</td><td>{fmt(row.food)} kg</td><td>{fmt(row.battery)} kWh</td>
        <td>{row.unavailable.map((system) => SYSTEM_LABEL[system]).join(", ") || "None"}</td><td>{row.evacuated ? `${row.stranded} stranded` : "No order"}</td><td>{row.recoveryS === null ? "—" : `${fmt(row.recoveryS / 60)} min`}</td></tr>)}
    </tbody></table></div>}
  </ConsolePanel>;
}
