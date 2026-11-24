import { useEffect, useState } from "react";
import { floorsOf } from "../domain/building";
import type { HabitatScenario } from "../domain/types";
import { DESTINATION_LABEL, MISSION, missionClock, missionEnd, PHASE_LABEL, progress, reserves, SCENARIO_LABEL, timeline, type Destination, type ScenarioKind, type Sample } from "../mission/mission";
import { MISSION_SPEEDS, type MissionRunner } from "../mission/useMission";
import { SYSTEM_LABEL, SYSTEMS } from "../sim/lifeSupport";

// MISSION CONTROL (M13). Everything shown comes from the mission engine (src/mission/mission.ts): status,
// timeline, simulated crew health, objectives, alerts, reserves, trends over the whole mission and the event
// log; every button is a crew action applied to the simulation. Crew health is a simulated exposure score.

type Props = { hidden?: boolean; mission: MissionRunner; layout: HabitatScenario; onOpenLayout: (s: HabitatScenario) => void };
const BADGE = { nominal: "safe", caution: "caution", unsafe: "unsafe" } as const;
const SPEED_LABEL: Record<number, string> = { 60: "1 min/s", 600: "10 min/s", 3600: "1 h/s", 21600: "6 h/s", 86400: "1 day/s" };
const SCENARIOS: ScenarioKind[] = ["none", "breach", "power", "o2", "malfunction", "fire"];

function Chart({ data, k, label, unit, lo, hi }: { data: Sample[]; k: keyof Sample; label: string; unit: string; lo?: number; hi?: number }) {
  if (data.length < 2) return null;
  const t0 = data[0].t, t1 = data[data.length - 1].t, vs = data.map((d) => d[k]);
  const min = Math.min(lo ?? Infinity, ...vs), max = Math.max(hi ?? -Infinity, ...vs), span = max - min || 1;
  const x = (t: number) => ((t - t0) / (t1 - t0 || 1)) * 200, y = (v: number) => 46 - ((v - min) / span) * 42;
  return (
    <figure className="m-chart">
      <figcaption>{label} <span className="mono">{vs[vs.length - 1]} {unit}</span></figcaption>
      <svg viewBox="0 0 200 50" role="img" aria-label={`${label} from ${Math.min(...vs)} to ${Math.max(...vs)} ${unit} over ${((t1 - t0) / 86400).toFixed(1)} days`}>
        <polyline points={data.map((d) => `${x(d.t)},${y(d[k])}`).join(" ")} />
      </svg>
    </figure>
  );
}

export function MissionPanel({ hidden, mission: M, layout, onOpenLayout }: Props) {
  const [form, setForm] = useState({ name: "Mission 1", destination: "lunar" as Destination, crew: layout.crewSize, durationDays: 30, kind: "breach" as ScenarioKind, atHour: 30, seed: 1 });
  // The crew default follows the current layout until the user edits it.
  const [crewTouched, setCrewTouched] = useState(false);
  useEffect(() => { if (!crewTouched) setForm((f) => ({ ...f, crew: layout.crewSize })); }, [layout.crewSize, crewTouched]);
  const a = M.active;
  return (
    <section className="panel right m-panel" hidden={hidden} aria-label="Mission control">
      <h2>Mission control</h2>
      {M.notice && <p className="warn-box">{M.notice} <button className="btn small" onClick={() => M.setNotice(undefined)}>Dismiss</button></p>}
      {!a ? (
        <>
          <h3>New mission</h3>
          <form className="m-form" onSubmit={(e) => { e.preventDefault(); M.create({ name: form.name.trim() || "Mission", layout, destination: form.destination, crew: form.crew, durationDays: form.durationDays, emergency: { kind: form.kind, atHour: form.atHour }, seed: form.seed }); }}>
            <label className="field"><span className="field-label">Name</span><input value={form.name} maxLength={200} onChange={(e) => setForm({ ...form, name: e.target.value })} /></label>
            <div className="row2">
              <label className="field"><span className="field-label">Destination</span><select value={form.destination} onChange={(e) => setForm({ ...form, destination: e.target.value as Destination })}>{(Object.keys(DESTINATION_LABEL) as Destination[]).map((d) => <option key={d} value={d}>{DESTINATION_LABEL[d]} (transit {MISSION.transitDays[d]} d)</option>)}</select></label>
              <label className="field"><span className="field-label">Crew</span><input type="number" min={1} max={100} value={form.crew} onChange={(e) => { setCrewTouched(true); setForm({ ...form, crew: Math.max(1, Math.min(100, Math.round(Number(e.target.value) || 1))) }); }} /></label>
            </div>
            <div className="row2">
              <label className="field"><span className="field-label">Surface/orbit stay (days)</span><input type="number" min={1} max={3650} value={form.durationDays} onChange={(e) => setForm({ ...form, durationDays: Math.max(1, Math.min(3650, Math.round(Number(e.target.value) || 1))) })} /></label>
              <label className="field"><span className="field-label">Seed (same seed = same mission)</span><input type="number" value={form.seed} onChange={(e) => setForm({ ...form, seed: Math.round(Number(e.target.value) || 0) })} /></label>
            </div>
            <div className="row2">
              <label className="field"><span className="field-label">Emergency scenario</span><select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as ScenarioKind })}>{SCENARIOS.map((k) => <option key={k} value={k}>{SCENARIO_LABEL[k]}</option>)}</select></label>
              <label className="field"><span className="field-label">… after (hours of operations)</span><input type="number" min={0} max={form.durationDays * 24} value={form.atHour} disabled={form.kind === "none"} onChange={(e) => setForm({ ...form, atHour: Math.max(0, Math.round(Number(e.target.value) || 0)) })} /></label>
            </div>
            <p className="hint">Uses a snapshot of the current layout “{layout.name}” ({floorsOf(layout).length} storey(s)). The mission keeps its own copy; later layout edits do not change it.</p>
            <button className="btn primary small" type="submit">Create mission</button>
          </form>
          <h3>Saved missions</h3>
          {!M.missions.length ? <p className="empty">No missions yet.</p> : (
            <ul className="m-list">
              {M.missions.map((m) => (
                <li key={m.id}>
                  <div><b>{m.name}</b> · {DESTINATION_LABEL[m.destination]} · {m.crew} crew · {m.durationDays} d · {SCENARIO_LABEL[m.emergency.kind]}<div className="hint">{m.state.outcome === "running" ? `${Math.round(progress(m) * 100)} % · ${missionClock(m.state.t)}` : m.state.outcome === "complete" ? "Complete" : "Failed"} · {m.layoutName}</div></div>
                  <div className="row-actions">
                    <button className="btn small" onClick={() => M.open(m.id)}>Open</button>
                    <button className="btn small" onClick={() => M.duplicate(m.id)}>Duplicate</button>
                    <button className="btn small danger" onClick={() => { if (confirm(`Delete mission “${m.name}”? This cannot be undone.`)) M.remove(m.id); }}>Delete</button>
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      ) : (
        <ActiveMission M={M} layout={layout} onOpenLayout={onOpenLayout} />
      )}
    </section>
  );
}

function ActiveMission({ M, layout, onOpenLayout }: { M: MissionRunner; layout: HabitatScenario; onOpenLayout: (s: HabitatScenario) => void }) {
  const a = M.active!, v = M.view!, s = a.state, ls = s.ls;
  const r = reserves(a, s);
  const end = missionEnd(a);
  const outcome = s.outcome === "complete" ? "Complete" : s.outcome === "failed" ? "Failed" : PHASE_LABEL[v.phase];
  const snapshotDiffers = JSON.stringify(layout.zones) !== JSON.stringify(a.layout.zones) || JSON.stringify(layout.building ?? null) !== JSON.stringify(a.layout.building ?? null);
  const failed = ls?.failed ?? [];
  const repairing = (t: string) => s.repairs.find((x) => x.target === t);
  const act = M.act;
  const healthClass = s.health >= MISSION.impaired ? "safe" : s.health >= MISSION.critical ? "caution" : "unsafe";
  return (
    <>
      <div className="m-head">
        <div><b>{a.name}</b><div className="hint">{DESTINATION_LABEL[a.destination]} · {a.crew} crew · {SCENARIO_LABEL[a.emergency.kind]} · seed {a.seed}</div></div>
        <span className={`status-badge ${s.outcome === "failed" ? "unsafe" : s.outcome === "complete" ? "safe" : BADGE[v.status]}`}>{outcome}</span>
      </div>
      <p className="mono m-clock">{missionClock(s.t)} of {missionClock(end)}</p>
      <div className="m-timeline" role="img" aria-label={`Mission ${Math.round(progress(a) * 100)} % complete`}>
        {timeline(a).map((p) => <span key={p.kind} className={`m-phase${v.phase === p.kind ? " now" : ""}`} style={{ flexGrow: Math.max(p.end - p.start, end * 0.04) }} title={`${PHASE_LABEL[p.kind]}: ${((p.end - p.start) / 86400).toFixed(2)} d`}>{PHASE_LABEL[p.kind]}</span>)}
        <span className="m-progress" style={{ width: `${progress(a) * 100}%` }} />
      </div>
      <div className="ls-controls">
        <button className={`btn small${M.running ? "" : " primary"}`} disabled={s.outcome !== "running"} onClick={() => M.setRunning(!M.running)}>{M.running ? "Pause" : "Run"}</button>
        <label className="toggle">Speed <select value={M.speed} onChange={(e) => M.setSpeed(Number(e.target.value) as (typeof MISSION_SPEEDS)[number])}>{MISSION_SPEEDS.map((x) => <option key={x} value={x}>{SPEED_LABEL[x]}</option>)}</select></label>
        <button className="btn small" onClick={M.save} disabled={!M.dirty}>Save</button>
        <button className="btn small" onClick={() => { if (confirm("Restart this mission from launch? Progress since the last save is replaced (saved when you press Save).")) M.restart(); }}>Restart</button>
        <button className="btn small" onClick={M.close}>Close</button>
      </div>
      {snapshotDiffers && <p className="hint">The editor's layout differs from this mission's habitat snapshot; markers and equipment refer to the snapshot. <button className="btn small" onClick={() => onOpenLayout(a.layout)}>Open the mission's habitat</button></p>}

      <h3>Crew health <span className="hint">(simulated exposure score, not a medical model)</span></h3>
      <div className={`m-health ${healthClass}`}><span style={{ width: `${s.health}%` }} /><b>{s.health.toFixed(1)} %</b></div>
      <p className="hint">Lowest {s.lowestHealth.toFixed(1)} % · {s.evacuated ? "crew evacuated (sheltered at the exit)" : "crew inside"}</p>

      <h3>Objectives</h3>
      <ul className="m-objectives">{s.objectives.map((o) => <li key={o.id} className={`m-${o.status}`}><b>{o.status === "met" ? "✓" : o.status === "failed" ? "✕" : "…"}</b> {o.label}{o.detail && <span className="hint"> · {o.detail}</span>}</li>)}</ul>

      {!ls ? <p className="empty">{v.phase === "complete" ? "Mission complete." : `Habitat not yet occupied: ${PHASE_LABEL[v.phase].toLowerCase()}. Habitat operations start at ${missionClock(timeline(a)[3].start)}.`}</p> : (
        <>
          <h3>Alerts and emergency actions</h3>
          {v.readings!.filter((x) => x.status !== "nominal").map((x) => <p key={x.key} className={`m-alert ls-${x.status}`}>{x.status === "unsafe" ? "UNSAFE" : "Caution"}: {x.label} {x.value} {x.unit}</p>)}
          {s.fire?.active && <p className="m-alert ls-unsafe">FIRE in the habitat{s.fire.outAt !== null ? " (suppression running)" : ""}</p>}
          <div className="m-actions">
            {ls.events.breach && <button className="btn small danger" disabled={!!repairing("breach")} onClick={() => act({ type: "repair", target: "breach" })}>{repairing("breach") ? `Sealing breach… ${missionClock(repairing("breach")!.doneAt)}` : `Seal hull breach (${MISSION.repairH.breach} h)`}</button>}
            {ls.events.powerFailure && <button className="btn small danger" disabled={!!repairing("power")} onClick={() => act({ type: "repair", target: "power" })}>{repairing("power") ? "Repairing power…" : `Repair power system (${MISSION.repairH.power} h)`}</button>}
            {failed.map((k) => <button key={k} className="btn small danger" disabled={!!repairing(k)} onClick={() => act({ type: "repair", target: k })}>{repairing(k) ? `Repairing ${SYSTEM_LABEL[k]}…` : `Repair ${SYSTEM_LABEL[k]} (${MISSION.repairH[k]} h)`}</button>)}
            {s.fire?.active && s.fire.outAt === null && <button className="btn small danger" onClick={() => act({ type: "suppress-fire" })}>Activate fire suppression</button>}
            {!s.evacuated ? <button className="btn small" onClick={() => act({ type: "evacuate" })}>Evacuate crew{M.evacuationS !== null ? ` (~${Math.round(M.evacuationS)} s)` : ""}</button> : <button className="btn small" disabled={!!s.fire?.active} onClick={() => act({ type: "return" })} title={s.fire?.active ? "Not while the fire burns" : ""}>Crew back inside</button>}
            <button className="btn small" disabled={ls.reserveO2Kg <= 0 || ls.events.releasing} onClick={() => act({ type: "release-o2" })}>Release emergency O₂ ({ls.reserveO2Kg.toFixed(1)} kg)</button>
            <button className="btn small" disabled={s.reserveN2Kg <= 0 || ls.events.breach || s.repressurizing} onClick={() => act({ type: "repressurize" })} title={ls.events.breach ? "Seal the breach first" : ""}>{s.repressurizing ? "Repressurising…" : `Repressurise (N₂ ${s.reserveN2Kg.toFixed(1)} kg)`}</button>
          </div>

          <h3>Resources and reserves</h3>
          <table className="lib-table ls-table"><tbody>{v.readings!.map((x) => <tr key={x.key} className={`ls-${x.status}`}><td>{x.label}</td><td className="mono">{x.key === "ventilation" ? (x.value ? "On" : "Off") : `${x.value} ${x.unit}`}</td><td><span className={`status-badge small ${BADGE[x.status]}`}>{x.status}</span></td></tr>)}</tbody></table>
          {r && <ul className="ls-rates">
            <li>Water lasts {r.waterDays.toFixed(1)} days at the current net use ({a.durationDays} d mission, {r.opsDaysLeft.toFixed(1)} d left){r.waterDays < r.opsDaysLeft ? " — SHORTAGE before the end" : ""}</li>
            <li>Emergency O₂ reserve: {r.reserveO2Hours.toFixed(1)} h of crew breathing · N₂ reserve {r.reserveN2Kg.toFixed(1)} kg</li>
            {v.rates && <li>Per hour: O₂ {v.rates.o2KPa.toFixed(3)} kPa · CO₂ {v.rates.co2KPa.toFixed(3)} kPa · water {v.rates.waterKg.toFixed(2)} kg · battery {v.rates.batteryKWh.toFixed(2)} kWh</li>}
            {Object.entries(v.forecasts).map(([k, hrs]) => <li key={k} className={hrs! < 24 ? "ls-unsafe" : ""}>Unsafe {k} in {hrs! < 48 ? `${hrs} h` : `${(hrs! / 24).toFixed(1)} days`} at the current rate</li>)}
          </ul>}
          <h3>Systems</h3>
          <ul className="ls-systems">{SYSTEMS.map((k) => <li key={k}><label className="toggle"><input type="checkbox" checked={ls.systems[k]} disabled={failed.includes(k)} onChange={() => act({ type: "toggle", system: k })} /> {SYSTEM_LABEL[k]}</label>{failed.includes(k) && <span className="status-badge small unsafe">Failed</span>}{ls.shed.includes(k) && <span className="status-badge small caution">Load-shed</span>}</li>)}</ul>
        </>
      )}
      <h3>Trends (whole mission)</h3>
      {s.history.length < 2 ? <p className="empty">Trends appear once habitat operations start.</p> : (
        <div className="m-charts">
          <Chart data={s.history} k="o2" label="O₂" unit="kPa" lo={16} hi={21.3} />
          <Chart data={s.history} k="co2" label="CO₂" unit="kPa" lo={0} hi={0.5} />
          <Chart data={s.history} k="pressure" label="Pressure" unit="kPa" lo={70} hi={101.3} />
          <Chart data={s.history} k="temp" label="Temperature" unit="°C" lo={18} hi={27} />
          <Chart data={s.history} k="battery" label="Battery" unit="%" lo={0} hi={100} />
          <Chart data={s.history} k="water" label="Water" unit="kg" lo={0} />
          <Chart data={s.history} k="health" label="Crew health (simulated)" unit="%" lo={0} hi={100} />
        </div>
      )}
      <h3>Event timeline</h3>
      <ol className="m-log" reversed>{[...s.log].reverse().slice(0, 80).map((l, i) => <li key={i} className={`m-${l.severity}`}><span className="mono">{missionClock(l.t)}</span> {l.text}</li>)}</ol>
    </>
  );
}
