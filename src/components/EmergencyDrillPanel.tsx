import type { Environment } from "../sim/lifeSupport";
import { useEffect, useId, useMemo, useState } from "react";
import type { Emergency } from "../safety/resilience";
import { EVENTS } from "../safety/resilience";
import type { HabitatScenario } from "../domain/types";
import { ASSUMPTIONS } from "../domain/assumptions";
import { advanceDrill, containRoom, drillFrame, drillRooms, prepareDrill, type DrillFrame, type DrillSetup } from "../safety/emergencyDrill";
import { LS, SYSTEM_LABEL } from "../sim/lifeSupport";
import { NumberField } from "./NumberField";

export type DrillOverlay = { drill: DrillSetup; frame: DrillFrame; history: DrillFrame[] };
type Session = { drill: DrillSetup; run: DrillSetup["initial"]; history: DrillFrame[] };
const format = (value: number) => value.toLocaleString(undefined, { maximumFractionDigits: 2 });
const METRICS = {
  tox: ["Smoke", "mg/m³"], temp: ["Temperature", "°C"], total: ["Pressure", "kPa"], o2: ["Oxygen", "kPa"],
  co2: ["Carbon dioxide", "kPa"], battery: ["Battery energy", "kWh"], systems: ["Available life-support systems", "systems"],
  evacuated: ["Crew evacuated", "people"], evacuating: ["Crew evacuating", "people"], stranded: ["Crew stranded", "people"],
} as const;
type Metric = keyof typeof METRICS;

function values(frame: DrillFrame, metric: Metric, roomId: string): [number, number] | undefined {
  if (metric === "battery") return [frame.battery, frame.baselineBattery];
  if (metric === "systems") return [frame.running.length, frame.baselineRunning.length];
  if (metric === "evacuated" || metric === "evacuating" || metric === "stranded") return [frame.evacuation[metric], frame.baselineEvacuation[metric]];
  const room = frame.rooms.find((r) => r.id === roomId);
  return room?.baseline ? [room.values[metric], room.baseline[metric]] : undefined;
}

function Trend({ history, metric, roomId, frame }: { history: DrillFrame[]; metric: Metric; roomId: string; frame: DrillFrame }) {
  const label = useId();
  const data = (history.at(-1)?.seconds === frame.seconds ? history : [...history, frame]).flatMap((item) => {
    const pair = values(item, metric, roomId);
    return pair ? [{ pair, seconds: item.seconds }] : [];
  });
  if (!data.length) return <p className="hint">Select a room to chart this measurement.</p>;
  const [title, unit] = METRICS[metric];
  const lo = Math.min(...data.flatMap((v) => v.pair)), hi = Math.max(...data.flatMap((v) => v.pair));
  const elapsed = Math.max(1, frame.seconds);
  const line = (index: 0 | 1) => data.map(({ seconds, pair }) => `${6 + seconds / elapsed * 284},${72 - (pair[index] - lo) / Math.max(1e-9, hi - lo) * 60}`).join(" ");
  return <figure className="drill-trend">
    <figcaption id={label}>{title} · {unit}</figcaption>
    <svg viewBox="0 0 296 80" role="img" aria-labelledby={label}>
      <path d="M6 10V73H291" className="drill-axis" />
      <polyline points={line(1)} className="drill-baseline" />
      <polyline points={line(0)} className="drill-emergency" />
    </svg>
    <p className="hint">0–{format(frame.seconds / 60)} min · {format(lo)}–{format(hi)} {unit} · Solid emergency · Dashed baseline</p>
    <p className="hint">Latest · Emergency {format(data.at(-1)!.pair[0])} · Baseline {format(data.at(-1)!.pair[1])} {unit}</p>
  </figure>;
}

export function EmergencyDrillPanel({ project, event, disabled, selectedId, environment, onOverlay, onLocate, onShow3D, onWalkthrough }: {
  project: HabitatScenario; event: Emergency; disabled: boolean; selectedId: string | null; environment?: Environment;
  onOverlay: (overlay: DrillOverlay | null) => void; onLocate: (id: string) => void; onShow3D: () => void;
  onWalkthrough?: () => void; // opens the 3D evacuation walk-through (crew agents, blocked exits, what-if exit)
}) {
  const [session, setSession] = useState<Session | null>(null);
  const [playing, setPlaying] = useState(false);
  const [minutes, setMinutes] = useState(15);
  const [startingRooms, setStartingRooms] = useState<string[]>([]);
  const [batteryPercent, setBatteryPercent] = useState(LS.initialBattery * 100);
  const [inspectRoom, setInspectRoom] = useState("");
  const [metric, setMetric] = useState<Metric>("tox");
  const rooms = useMemo(() => drillRooms(project), [project]);
  const active = session?.drill.project === project && session.drill.env === (environment ?? "orbit") ? session : null;
  const frame = useMemo(() => active ? drillFrame(active.drill, active.run) : null, [active]);
  const inspectId = rooms.find((r) => r.id === inspectRoom)?.id ?? rooms.find((r) => r.id === selectedId)?.id ?? event.zoneIds?.[0] ?? rooms[0]?.id ?? "";
  const inspected = frame?.rooms.find((r) => r.id === inspectId);

  const advance = () => setSession((previous) => {
    if (!previous || previous.drill.project !== project) return previous;
    const run = advanceDrill(previous.drill, previous.run);
    if (run === previous.run) return previous;
    const sampleLimit = Math.max(8, Math.min(120, Math.floor(24_000 / Math.max(1, previous.drill.net.room.size))));
    const sampleEvery = Math.max(previous.drill.a.drill.stepS, previous.drill.durationS / sampleLimit);
    const history = run.seconds - previous.history.at(-1)!.seconds >= sampleEvery
      ? [...previous.history, drillFrame(previous.drill, run)] : previous.history;
    return { ...previous, run, history };
  });
  const finished = !!active && active.run.seconds >= active.drill.durationS;
  useEffect(() => {
    if (!playing || !active || finished) return;
    const timer = window.setInterval(advance, 170);
    return () => window.clearInterval(timer);
  }, [playing, !!active, finished, project]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { onOverlay(active && frame ? { drill: active.drill, frame, history: active.history } : null); }, [active, frame, onOverlay]);
  useEffect(() => () => onOverlay(null), [onOverlay]);

  const start = () => {
    const chosen = rooms.filter((r) => startingRooms.includes(r.id));
    const pool = chosen.length ? chosen : rooms;
    const assignments = Array.from({ length: project.crewSize }, (_, i) => pool[i % pool.length]?.id ?? "");
    const drill = prepareDrill(project, { event, minutes, assignments, batteryPercent: event.kind === "power" ? batteryPercent : undefined, environment });
    setSession({ drill, run: drill.initial, history: [drillFrame(drill, drill.initial)] });
    setPlaying(true);
  };
  const toggleIsolation = () => {
    if (!active || !inspectId) return;
    setSession({ ...active, run: containRoom(active.run, inspectId) });
  };

  return <section className="emergency-drill" aria-label="Timed emergency simulation">
    <h3>Timed emergency simulation</h3>
    <p className="hint">Uses the emergency condition and targets selected above. The prototype assigns crew to rooms, then models walking and queues at shared bottlenecks.</p>
    <NumberField label="Simulation duration" unit="min" integer min={1} max={ASSUMPTIONS.drill.maxMinutes} value={minutes} onCommit={setMinutes} />
    <label className="field">Crew starting rooms<select multiple size={Math.max(2, Math.min(4, rooms.length))} value={startingRooms}
      onChange={(e) => setStartingRooms(Array.from(e.target.selectedOptions, (option) => option.value))}>
      {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
    </select></label>
    <p className="hint">Crew are distributed among selected rooms. With an empty selection they are distributed across the habitat.</p>
    {event.kind === "power" && <NumberField label="Starting battery charge" unit="%" min={0} max={100} value={batteryPercent} onCommit={setBatteryPercent} />}
    {onWalkthrough && <p className="hint">To watch each crew member walk out in 3D, or test a blocked exit, a blocked stair or an extra exit, use the <button className="btn small" onClick={onWalkthrough}>3D evacuation walk-through</button></p>}
    <div className="drill-controls">
      <button className="btn primary" disabled={disabled} onClick={start}>Start simulation</button>
      <button className="btn small" disabled={!active || finished} onClick={() => setPlaying(!playing)}>{playing && !finished && active ? "Pause" : "Resume"}</button>
      <button className="btn small" disabled={!active || finished} onClick={() => { setPlaying(false); advance(); }}>Advance {ASSUMPTIONS.drill.stepS} s</button>
      <button className="btn small" disabled={!active} onClick={() => { setPlaying(false); setSession(null); }}>Reset simulation</button>
    </div>
    {active && frame && <>
      <p className="hint" role="status">{EVENTS[active.drill.options.event.kind]} · {format(frame.seconds)} / {format(active.drill.durationS)} s{finished ? " · Complete" : ""}{frame.fireRoom ? frame.burning ? " · Fire active" : " · Fire extinguished" : ""}</p>
      <button className="btn small" onClick={onShow3D}>Show simulation in 3D</button>
      <dl className="safety-evidence">
        <div><dt>Evacuated / total</dt><dd>{frame.evacuation.evacuated} / {frame.evacuation.total}</dd></div>
        <div><dt>Still evacuating</dt><dd>{frame.evacuation.evacuating}</dd></div>
        <div><dt>Stranded</dt><dd>{frame.evacuation.stranded}</dd></div>
        <div><dt>Completion estimate</dt><dd>{frame.evacuation.completionS === null ? "No complete evacuation" : `${format(frame.evacuation.completionS)} s`}</dd></div>
        <div><dt>Baseline completion</dt><dd>{frame.baselineEvacuation.completionS === null ? "No complete evacuation" : `${format(frame.baselineEvacuation.completionS)} s`}</dd></div>
        <div><dt>Routes changed / lost</dt><dd>{active.drill.changed.length} / {active.drill.blocked.length}</dd></div>
        <div><dt>Rooms exposed to smoke</dt><dd>{frame.rooms.filter((r) => r.exposed).length}</dd></div>
        <div><dt>Battery</dt><dd>{format(frame.battery)} kWh</dd></div>
        <div><dt>Available systems</dt><dd>{frame.running.map((key) => SYSTEM_LABEL[key]).join(", ") || "None"}</dd></div>
      </dl>
      <details><summary>Bottlenecks and inaccessible rooms</summary>
        <ul>{active.drill.evacuation.bottlenecks.map((b) => <li key={b.id}>{b.label} · {b.moduleId}, {b.floorId} · ({format(b.at.x)}, {format(b.at.y)}) m · peak wait {format(b.peakWaitS)} s</li>)}</ul>
        <p>{active.drill.evacuation.inaccessible.map((id) => rooms.find((r) => r.id === id)?.name ?? id).join(", ") || "No inaccessible rooms"}</p>
      </details>
      <details><summary>Crew assignments and arrival times</summary><ol>
        {active.drill.evacuation.crew.map((member, index) => <li key={index}>{rooms.find((room) => room.id === member.roomId)?.name ?? "Unassigned"} · {Number.isFinite(member.finishS) ? member.finishS <= frame.seconds ? `Evacuated at ${format(member.finishS)} s` : `En route · ${format(member.finishS)} s estimated` : "Stranded"}</li>)}
      </ol></details>
      <label className="field">Inspect room<select value={inspectId} onChange={(e) => { setInspectRoom(e.target.value); onLocate(e.target.value); }}>
        {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select></label>
      {inspected && <>
        <p>{inspected.name} · {format(inspected.values.tox)} mg/m³ smoke · {format(inspected.values.temp)} °C · {inspected.exposed ? "Exposed" : "Below threshold"} · {inspected.containment}{inspected.exposedAt !== undefined ? ` · first exposure at ${inspected.exposedAt} s` : ""}</p>
        <button className="btn small" onClick={toggleIsolation}>{active.run.contained.includes(inspectId) ? "Reopen doors and dampers" : "Close doors and dampers"}</button>
        <p className="hint">Containment changes airflow from the next step. The evacuation drill uses the routes computed at launch.</p>
      </>}
      <label className="field">Time series<select value={metric} onChange={(e) => setMetric(e.target.value as Metric)}>
        {Object.entries(METRICS).map(([key, [name]]) => <option key={key} value={key}>{name}</option>)}
      </select></label>
      <Trend history={active.history} frame={frame} metric={metric} roomId={inspectId} />
    </>}
  </section>;
}
