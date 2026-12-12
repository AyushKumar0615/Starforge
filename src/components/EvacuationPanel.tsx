import { ASSUMPTIONS } from "../domain/assumptions";
import { ESCAPE_KINDS } from "../domain/building";
import { agentAt, drillProgress, type DrillConfig, type DrillPlan } from "../domain/evacSim";
import type { HabitatScenario, Side } from "../domain/types";

// P0: controls and live progress for the emergency evacuation drill shown in the 3D view.
type Props = {
  scenario: HabitatScenario;
  plan: DrillPlan;
  t: number; end: number; firstMove: number;
  playing: boolean; rate: number; lights: boolean;
  config: DrillConfig;
  onConfig: (c: DrillConfig) => void;
  onPlay: (p: boolean) => void; onSeek: (t: number) => void; onRate: (r: number) => void; onLights: (on: boolean) => void;
  onClose: () => void;
};

const fmt = (s: number) => `${Math.floor(s / 60)}:${(s % 60).toFixed(1).padStart(4, "0")}`;
const PHASE_LABEL = { waiting: "responding to alarm", moving: "moving", queueing: "at exit (queue)", out: "out", stranded: "NO ROUTE" } as const;

export default function EvacuationPanel({ scenario, plan, t, end, firstMove, playing, rate, lights, config, onConfig, onPlay, onSeek, onRate, onLights, onClose }: Props) {
  const pr = drillProgress(plan, t);
  const done = t >= end - 0.01 || (pr.out + pr.stranded === pr.total && pr.total > 0);
  const status = pr.total === 0 ? "No crew to evacuate" : t < firstMove ? `Alarm sounded · crew responding (assumed ${ASSUMPTIONS.responseTime} s)` : done ? (plan.stranded ? "Drill finished · crew trapped" : "All crew evacuated") : "Evacuating";
  const escape = (scenario.building?.connections ?? []).filter((c) => ESCAPE_KINDS.includes(c.kind));
  const toggle = (list: string[], id: string) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]);
  const zoneName = (id: string) => plan.agents.find((a) => a.zoneId === id)?.zoneName ?? [...scenario.zones, ...(scenario.building?.floors.flatMap((f) => f.zones) ?? [])].find((z) => z.id === id)?.name ?? id;
  return (
    <aside className="evac-panel" aria-label="Emergency evacuation drill">
      <header>
        <b className="evac-title">⚠ Evacuation walk-through</b>
        <button className="btn small" onClick={onClose} title="End the walk-through and restore normal lighting and doors">End walk-through</button>
      </header>
      <p className="evac-status" role="status"><span className="mono">T+{fmt(t)}</span> · {status}</p>
      <div className="evac-progress" role="progressbar" aria-valuemin={0} aria-valuemax={pr.total} aria-valuenow={pr.out} aria-label="Crew evacuated">
        <span style={{ width: `${pr.total ? (pr.out / pr.total) * 100 : 0}%` }} />
        {pr.stranded > 0 && <span className="trapped" style={{ width: `${(pr.stranded / pr.total) * 100}%` }} />}
      </div>
      <p className="evac-counts">{pr.out}/{pr.total} out · {pr.moving} moving · {pr.waiting} responding{pr.stranded ? <> · <b className="ls-unsafe">{pr.stranded} trapped</b></> : null}</p>
      <div className="evac-controls">
        <button className="btn small primary" onClick={() => { if (done) onSeek(0); onPlay(!playing || done); }}>{playing && !done ? "Pause" : done ? "Replay" : "Play"}</button>
        <button className="btn small" onClick={() => { onSeek(0); onPlay(true); }}>Restart</button>
        <label>Speed <select value={rate} onChange={(e) => onRate(Number(e.target.value))}>{[1, 2, 4, 8].map((r) => <option key={r} value={r}>{r}×</option>)}</select></label>
      </div>
      <input type="range" className="evac-scrub" min={0} max={end} step={0.1} value={Math.min(t, end)} onChange={(e) => { onPlay(false); onSeek(Number(e.target.value)); }} aria-label="Drill time" />

      <div className="evac-result">
        {plan.completionS !== null
          ? <>Last crew member out at <b>{plan.completionS.toFixed(1)} s</b> (simulated: {ASSUMPTIONS.responseTime} s response, {ASSUMPTIONS.walkingSpeed} m/s, {ASSUMPTIONS.exitHeadway} s per person at an exit).{plan.engineEstimateS !== null && <> The audit's conservative group estimate for this drill is {plan.engineEstimateS.toFixed(0)} s{plan.engineEstimateS > ASSUMPTIONS.evacuationTarget ? <b className="ls-unsafe"> (over the {ASSUMPTIONS.evacuationTarget} s target)</b> : null}.</>}</>
          : pr.total ? <b className="ls-unsafe">{plan.stranded} of {pr.total} crew have no route out under these conditions.</b> : null}
      </div>

      <fieldset className="evac-hazards"><legend>Hazards and what-if (drill only; the layout is not changed)</legend>
        {scenario.exits.map((e, i) => <label key={e.id}><input type="checkbox" checked={config.blockedExits.includes(e.id)} onChange={() => onConfig({ ...config, blockedExits: toggle(config.blockedExits, e.id) })} /> Block Exit {i + 1}</label>)}
        {escape.map((c) => <label key={c.id}><input type="checkbox" checked={config.blockedConnections.includes(c.id)} onChange={() => onConfig({ ...config, blockedConnections: toggle(config.blockedConnections, c.id) })} /> Block {c.name}</label>)}
        <label>What-if extra exit <select value={config.extraExit ?? ""} onChange={(e) => onConfig({ ...config, extraExit: (e.target.value || null) as Side | null })}>
          <option value="">None</option><option value="north">North wall (centre)</option><option value="south">South wall (centre)</option><option value="east">East wall (centre)</option><option value="west">West wall (centre)</option>
        </select></label>
        <label><input type="checkbox" checked={lights} onChange={(e) => onLights(e.target.checked)} /> Emergency lighting</label>
      </fieldset>

      <div className="evac-legend">
        <span><i style={{ background: "#22c55e" }} /> route</span><span><i style={{ background: "#f59e0b" }} /> alternative route</span><span><i className="dash" /> normal route (now unusable or longer)</span><span><i style={{ background: "#ef4444" }} /> blocked / trapped</span>
      </div>
      <ul className="evac-exits">
        {plan.exitUse.map((u) => <li key={u.id} className={u.blocked ? "ls-unsafe" : undefined}>{u.label}: {u.blocked ? "blocked" : `${u.count} crew`}</li>)}
      </ul>
      {plan.divertedZones.length > 0 && <p className="hint">Rerouted: {plan.divertedZones.map(zoneName).join(", ")}.</p>}
      {plan.strandedZones.length > 0 && <p className="hint ls-unsafe">No way out from: {plan.strandedZones.map(zoneName).join(", ")}.</p>}
      <details className="evac-crew"><summary>Crew ({pr.total})</summary>
        <table><tbody>{plan.agents.map((a) => { const ph = agentAt(a, t).phase; return <tr key={a.id}><td>{a.name}</td><td>{a.zoneName}</td><td className={ph === "stranded" ? "ls-unsafe" : ph === "out" ? "ls-nominal" : undefined}>{PHASE_LABEL[ph]}</td><td className="mono">{Number.isFinite(a.outS) ? `${a.outS.toFixed(1)} s` : "—"}</td></tr>; })}</tbody></table>
      </details>
      <details><summary>About this simulation</summary><p className="hint">Simulation. Routes come from the app's evacuation engine (grid Dijkstra over the real rooms, corridors, stairs and ladders). Starting rooms are illustrative (crew dealt round-robin to occupied rooms). Not modelled: smoke, corridor crowding, injuries. Not a validated egress analysis.</p></details>
    </aside>
  );
}
