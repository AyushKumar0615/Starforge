import { useEffect, useState } from "react";
import { floorsOf } from "../domain/building";
import type { HabitatScenario } from "../domain/types";
import { DESTINATION_LABEL, MISSION, missionClock, missionEnd, PHASE_LABEL, progress, reserves, SCENARIO_LABEL, timeline, type Destination, type ScenarioKind, type Sample } from "../mission/mission";
import { MISSION_SPEEDS, type MissionRunner } from "../mission/useMission";
import { ACTIVITY_LABEL, activityOf, efficiency, ROLE_LABEL } from "../mission/crew";
import { compareReports, missionReport, reportMarkdown } from "../mission/report";
import { crewRoom, DEFAULT_ALLOC, foodPerDay, type Alloc, type Evacuation, type RoomState } from "../mission/mission";
import { allZones } from "../domain/building";
import { hourOf, type LifeLimits } from "../sim/lifeSupport";
import { SYSTEM_LABEL, SYSTEMS } from "../sim/lifeSupport";

// MISSION CONTROL (M13). Everything shown comes from the mission engine (src/mission/mission.ts): status,
// timeline, simulated crew health, objectives, alerts, reserves, trends over the whole mission and the event
// log; every button is a crew action applied to the simulation. Crew health is a simulated exposure score.

// M21: `snapshot` = the active thresholds a new mission keeps (limits, evacuation timing); absent = defaults.
type Props = { snapshot?: { limits?: LifeLimits; evacuation?: Evacuation }; hidden?: boolean; mission: MissionRunner; layout: HabitatScenario; onOpenLayout: (s: HabitatScenario) => void; onLocate?: (zoneId: string) => void };
// Saves a text file locally (no upload anywhere).
function download(name: string, text: string, type: string) {
  const url = URL.createObjectURL(new Blob([text], { type })), a = document.createElement("a");
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
const fileName = (n: string, ext: string) => `${n.replace(/[^\w-]+/g, "_").slice(0, 60) || "mission"}-report.${ext}`;
const BADGE = { nominal: "safe", caution: "caution", unsafe: "unsafe" } as const;
const SPEED_LABEL: Record<number, string> = { 60: "1 min/s", 600: "10 min/s", 3600: "1 h/s", 21600: "6 h/s", 86400: "1 day/s" };
const SCENARIOS: ScenarioKind[] = ["none", "breach", "power", "o2", "malfunction", "fire", "contamination"];
const fmt = (v: number, d: number) => (Number.isFinite(v) ? v.toFixed(d) : "—");

function Chart({ data, k, label, unit, lo, hi }: { data: Sample[]; k: Exclude<keyof Sample, "batteryKWh" | "available" | "airlock">; label: string; unit: string; lo?: number; hi?: number }) {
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

export function MissionPanel({ snapshot, hidden, mission: M, layout, onOpenLayout, onLocate }: Props) {
  const [form, setForm] = useState({ name: "Mission 1", destination: "lunar" as Destination, crew: layout.crewSize, durationDays: 30, kind: "breach" as ScenarioKind, atHour: 30, seed: 1, ops: true, shifts: "staggered" as "single" | "staggered", resupplyDays: 0, failures: true, spares: 4, autoRepair: true, spatial: true, physics: true });
  const [cmp, setCmp] = useState<[string, string]>(["", ""]);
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
          <form className="m-form" onSubmit={(e) => { e.preventDefault(); M.create({ name: form.name.trim() || "Mission", layout, destination: form.destination, crew: form.crew, durationDays: form.durationDays, emergency: { kind: form.kind, atHour: form.atHour }, seed: form.seed, ...snapshot, ops: form.ops ? { shifts: form.shifts, resupplyDays: form.resupplyDays, failures: form.failures, spares: form.spares, autoRepair: form.autoRepair, spatial: form.spatial, physics: form.spatial && form.physics, evacTransit: form.spatial && form.physics } : undefined }); }}>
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
              <label className="field"><span className="field-label">Emergency scenario</span><select value={form.kind} onChange={(e) => setForm({ ...form, kind: e.target.value as ScenarioKind })}>{SCENARIOS.map((k) => <option key={k} value={k} disabled={k === "contamination" && !(form.ops && form.spatial)}>{SCENARIO_LABEL[k]}{k === "contamination" ? " (room-level model)" : ""}</option>)}</select></label>
              <label className="field"><span className="field-label">… after (hours of operations)</span><input type="number" min={0} max={form.durationDays * 24} value={form.atHour} disabled={form.kind === "none"} onChange={(e) => setForm({ ...form, atHour: Math.max(0, Math.round(Number(e.target.value) || 0)) })} /></label>
            </div>
            <fieldset className="m-ops">
              <legend><label className="toggle"><input type="checkbox" checked={form.ops} onChange={(e) => setForm({ ...form, ops: e.target.checked, kind: !e.target.checked && form.kind === "contamination" ? "none" : form.kind })} /> Crew operations model (M14)</label></legend>
              {form.ops ? <>
                <div className="row2">
                  <label className="field"><span className="field-label">Crew schedule</span><select value={form.shifts} onChange={(e) => setForm({ ...form, shifts: e.target.value as "single" | "staggered" })}><option value="staggered">Two groups, 2 h apart</option><option value="single">One shift</option></select></label>
                  <label className="field"><span className="field-label">Resupply every (days, 0 = none)</span><input type="number" min={0} max={365} value={form.resupplyDays} onChange={(e) => setForm({ ...form, resupplyDays: Math.max(0, Math.min(365, Math.round(Number(e.target.value) || 0))) })} /></label>
                </div>
                <div className="row2">
                  <label className="field"><span className="field-label">Spare repair kits</span><input type="number" min={0} max={50} value={form.spares} onChange={(e) => setForm({ ...form, spares: Math.max(0, Math.min(50, Math.round(Number(e.target.value) || 0))) })} /></label>
                  <label className="toggle"><input type="checkbox" checked={form.failures} onChange={(e) => setForm({ ...form, failures: e.target.checked })} /> Random equipment failures (seeded, MTBF {MISSION.ops.mtbfDays} d per system)</label>
                </div>
                <label className="toggle"><input type="checkbox" checked={form.autoRepair} onChange={(e) => setForm({ ...form, autoRepair: e.target.checked })} /> Standing order: free crew start repairs themselves (untick to make every repair a mission-control decision)</label>
                <label className="toggle"><input type="checkbox" checked={form.spatial} onChange={(e) => setForm({ ...form, spatial: e.target.checked, kind: !e.target.checked && form.kind === "contamination" ? "none" : form.kind })} /> Room-level atmosphere (M15): air, pressure, temperature and contaminants per room, ventilation between rooms, isolation</label>
                {form.spatial && <label className="toggle"><input type="checkbox" checked={form.physics} onChange={(e) => setForm({ ...form, physics: e.target.checked })} /> Room physics (M18): breach orifice flow, airlocks, equipment heat in its room, ducted thermal control, per-room ventilation units, experiments; evacuation takes each person's route time (M20)</label>}
                <p className="hint">Individual simulated crew with a daily schedule, crew-time repairs with spare kits, food and resupply. Unticked: the M13 model (one aggregate crew).</p>
              </> : <p className="hint">M13 model: one aggregate crew, fixed repair times.</p>}
            </fieldset>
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
          {M.missions.length >= 2 && <CompareMissions M={M} cmp={cmp} setCmp={setCmp} />}
        </>
      ) : (
        <ActiveMission M={M} layout={layout} onOpenLayout={onOpenLayout} onLocate={onLocate} />
      )}
    </section>
  );
}

function CompareMissions({ M, cmp, setCmp }: { M: MissionRunner; cmp: [string, string]; setCmp: (c: [string, string]) => void }) {
  const a = M.missions.find((m) => m.id === cmp[0]), b = M.missions.find((m) => m.id === cmp[1]);
  const rows = a && b ? compareReports(missionReport(a), missionReport(b)) : null;
  const pick = (i: 0 | 1) => <select value={cmp[i]} onChange={(e) => setCmp(i ? [cmp[0], e.target.value] : [e.target.value, cmp[1]])} aria-label={`Mission ${i ? "B" : "A"}`}><option value="">Choose…</option>{M.missions.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>;
  return (
    <>
      <h3>Compare missions</h3>
      <div className="row2">{pick(0)}{pick(1)}</div>
      {rows ? (
        <table className="lib-table m-compare">
          <thead><tr><th>From the saved state</th><th>A</th><th>B</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.label}><td>{r.label}</td><td className={r.better === "a" ? "m-better" : ""}>{r.a}</td><td className={r.better === "b" ? "m-better" : ""}>{r.b}</td></tr>)}</tbody>
        </table>
      ) : <p className="hint">Choose two saved missions (e.g. the same mission with different decisions, schedules or seeds).</p>}
    </>
  );
}

function ActiveMission({ M, layout, onOpenLayout, onLocate }: { M: MissionRunner; layout: HabitatScenario; onOpenLayout: (s: HabitatScenario) => void; onLocate?: (zoneId: string) => void }) {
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

      {s.crew && <CrewTable M={M} canLocate={!snapshotDiffers && !!onLocate} onLocate={onLocate} />}

      {!ls ? <p className="empty">{v.phase === "complete" ? "Mission complete." : `Habitat not yet occupied: ${PHASE_LABEL[v.phase].toLowerCase()}. Habitat operations start at ${missionClock(timeline(a)[3].start)}.`}</p> : (
        <>
          <h3>Alerts and emergency actions</h3>
          {v.readings!.filter((x) => x.status !== "nominal").map((x) => <p key={x.key} className={`m-alert ls-${x.status}`}>{x.status === "unsafe" ? "UNSAFE" : "Caution"}: {x.label} {x.value} {x.unit}</p>)}
          {s.fire?.active && <p className="m-alert ls-unsafe">FIRE in {a.ops?.spatial ? allZones(a.layout).find((z) => z.id === s.fire!.zoneId)?.name : "the habitat"}{s.fire.outAt !== null ? " (suppression running)" : ""}</p>}
          {ls.events.leak && <p className="m-alert ls-unsafe">CHEMICAL LEAK: contaminants entering the air</p>}
          {s.refuge && <p className="m-alert ls-caution">Crew sheltering in {allZones(a.layout).find((z) => z.id === s.refuge)?.name} <button className="btn small" onClick={() => act({ type: "shelter", zoneId: null })}>End sheltering</button></p>}
          {s.evacuated && s.stranded && Object.keys(s.stranded).length > 0 && <p className="m-alert ls-unsafe">No route to the exit for {s.crew!.filter((c) => c.id in s.stranded!).map((c) => c.name).join(", ")}: they stay inside</p>}
          <div className="m-actions">
            {ls.events.breach && <button className="btn small danger" disabled={!!repairing("breach")} onClick={() => act({ type: "repair", target: "breach" })}>{repairing("breach") ? `Sealing breach… ${missionClock(repairing("breach")!.doneAt)}` : `Seal hull breach (${MISSION.repairH.breach} h)`}</button>}
            {ls.events.powerFailure && <button className="btn small danger" disabled={!!repairing("power")} onClick={() => act({ type: "repair", target: "power" })}>{repairing("power") ? "Repairing power…" : `Repair power system (${MISSION.repairH.power} h)`}</button>}
            {ls.events.leak && <button className="btn small danger" disabled={!!repairing("leak")} onClick={() => act({ type: "repair", target: "leak" })}>{repairing("leak") ? "Stopping leak…" : `Stop chemical leak (${MISSION.repairH.leak} h)`}</button>}
            {failed.map((k) => <button key={k} className="btn small danger" disabled={!!repairing(k)} onClick={() => act({ type: "repair", target: k })}>{repairing(k) ? `Repairing ${SYSTEM_LABEL[k]}…` : `Repair ${SYSTEM_LABEL[k]} (${MISSION.repairH[k]} h)`}</button>)}
            {s.fire?.active && s.fire.outAt === null && <button className="btn small danger" onClick={() => act({ type: "suppress-fire" })}>Activate fire suppression</button>}
            {!s.evacuated ? <button className="btn small" onClick={() => act({ type: "evacuate" })}>Evacuate crew{M.evacuationS !== null ? ` (~${Math.round(M.evacuationS)} s)` : ""}</button> : <button className="btn small" disabled={!!s.fire?.active} onClick={() => act({ type: "return" })} title={s.fire?.active ? "Not while the fire burns" : ""}>Crew back inside</button>}
            <button className="btn small" disabled={ls.reserveO2Kg <= 0 || ls.events.releasing} onClick={() => act({ type: "release-o2" })}>Release emergency O₂ ({ls.reserveO2Kg.toFixed(1)} kg)</button>
            <button className="btn small" disabled={s.reserveN2Kg <= 0 || ls.events.breach || s.repressurizing} onClick={() => act({ type: "repressurize" })} title={ls.events.breach ? "Seal the breach first" : ""}>{s.repressurizing ? "Repressurising…" : `Repressurise (N₂ ${s.reserveN2Kg.toFixed(1)} kg)`}</button>
          </div>

          {(v.rooms ?? []).length > 0 && <Rooms M={M} rooms={v.rooms} canLocate={!snapshotDiffers && !!onLocate} onLocate={onLocate} />}
          {(v.rooms ?? []).length > 0 && <Experiments M={M} rooms={v.rooms} />}
          <h3>Resources and reserves{a.ops?.spatial ? <span className="hint"> (gas and temperature rows: the worst habitable room)</span> : null}</h3>
          <table className="lib-table ls-table"><tbody>{v.readings!.map((x) => <tr key={x.key} className={`ls-${x.status}`}><td>{x.label}</td><td className="mono">{x.key === "ventilation" ? (x.value ? "On" : "Off") : `${x.value} ${x.unit}`}</td><td><span className={`status-badge small ${BADGE[x.status]}`}>{x.status}</span></td></tr>)}</tbody></table>
          {r && <ul className="ls-rates">
            <li>Water lasts {r.waterDays.toFixed(1)} days at the current net use ({a.durationDays} d mission, {r.opsDaysLeft.toFixed(1)} d left){r.waterDays < r.opsDaysLeft ? " — SHORTAGE before the end" : ""}</li>
            <li>Emergency O₂ reserve: {r.reserveO2Hours.toFixed(1)} h of crew breathing · N₂ reserve {r.reserveN2Kg.toFixed(1)} kg</li>
            {v.rates && <li>Per hour: O₂ {v.rates.o2KPa.toFixed(3)} kPa · CO₂ {v.rates.co2KPa.toFixed(3)} kPa · water {v.rates.waterKg.toFixed(2)} kg · battery {v.rates.batteryKWh.toFixed(2)} kWh</li>}
            {Object.entries(v.forecasts).map(([k, hrs]) => <li key={k} className={hrs! < 24 ? "ls-unsafe" : ""}>Unsafe {k} in {hrs! < 48 ? `${hrs} h` : `${(hrs! / 24).toFixed(1)} days`} at the current rate{a.ops?.spatial ? " (habitat average)" : ""}</li>)}
          </ul>}
          {v.logistics && a.ops?.spatial && <Logistics M={M} />}
          {s.foodKg !== undefined && !a.ops?.spatial && <>
            <h3>Supplies</h3>
            <ul className="ls-rates">
              <li className={r && r.foodDays! < r.opsDaysLeft ? "ls-unsafe" : ""}>Food {s.foodKg.toFixed(0)} kg: {(s.foodKg / foodPerDay(a.crew)).toFixed(1)} days{r && r.foodDays! < r.opsDaysLeft ? " — SHORTAGE before the end" : ""}</li>
              <li>Spare repair kits {s.spares} (none left: repairs are improvised at {MISSION.ops.improviseFactor}× the work)</li>
              <li>{a.ops!.resupplyDays > 0 ? `Resupply every ${a.ops!.resupplyDays} days · ${s.resupplies} delivered` : "No resupply planned"} · equipment failures so far {s.stats?.failures ?? 0}{a.plan?.length ? ` (${a.plan.length} planned by the reliability model, hidden until they happen)` : ""}</li>
            </ul>
          </>}
          <Forecast M={M} />
          <Advisor M={M} />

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
      <h3>Mission report</h3>
      <p className="hint">Computed from the saved state (simulated values, prototype model). {s.outcome === "running" ? "The mission is still running: the report covers it so far." : ""}</p>
      <div className="m-actions">
        <button className="btn small" onClick={() => download(fileName(a.name, "md"), reportMarkdown(missionReport(a)), "text/markdown")}>Download report (Markdown)</button>
        <button className="btn small" onClick={() => download(fileName(a.name, "json"), JSON.stringify(missionReport(a), null, 2), "application/json")}>Download report (JSON)</button>
      </div>
      <h3>Event timeline</h3>
      <ol className="m-log" reversed>{[...s.log].reverse().slice(0, 80).map((l, i) => <li key={i} className={`m-${l.severity}`}><span className="mono">{missionClock(l.t)}</span> {l.text}</li>)}</ol>
    </>
  );
}

function CrewTable({ M, canLocate, onLocate }: { M: MissionRunner; canLocate: boolean; onLocate?: (zoneId: string) => void }) {
  const a = M.active!, s = a.state, hour = s.ls ? hourOf(s.ls) : null, zones = allZones(a.layout);
  return (
    <>
      <h3>Crew <span className="hint">(simulated; role affects repair speed only)</span></h3>
      <table className="lib-table m-crew">
        <thead><tr><th>Crew member</th><th>Activity</th><th>Room</th><th>Health</th><th>Fatigue</th></tr></thead>
        <tbody>{s.crew!.map((c, i) => {
          const act = hour === null ? null : activityOf(c, hour, s.evacuated, !!s.refuge), room = act ? crewRoom(a, c, i, act) : null;
          const zone = room ? zones.find((z) => z.id === room.zoneId) : null, stuck = s.stranded?.[c.id] !== undefined;
          return (
            <tr key={c.id}>
              <td>{c.name}{c.group ? <span className="hint"> · group B</span> : ""}</td>
              <td>{act ? ACTIVITY_LABEL[act] : "In transit"}{c.task && <span className="hint"> ({c.task})</span>}</td>
              <td>{zone ? (canLocate ? <button className="btn small link" onClick={() => onLocate!(zone.id)} title="Select this room in the editor and 3D view">{zone.name}</button> : zone.name) : room ? "Circulation" : act === "sheltering" ? "Exit" : "—"}{stuck && <span className="ls-unsafe"> (no route out)</span>}</td>
              <td className={c.health >= MISSION.impaired ? "" : c.health >= MISSION.critical ? "ls-caution" : "ls-unsafe"}>{c.health.toFixed(1)} %</td>
              <td title={`work efficiency ${(efficiency(c) * 100).toFixed(0)} %`}>{c.fatigue.toFixed(0)}</td>
            </tr>
          );
        })}</tbody>
      </table>
      <p className="hint">Rooms follow the daily schedule (06:00 hygiene … 15:00 exercise … 22:00 sleep{a.ops?.shifts === "staggered" ? "; group B 2 h later" : ""}); activity sets each person's O₂ use, CO₂ and heat. Roles: {Object.values(ROLE_LABEL).join(", ")}.</p>
    </>
  );
}

function Forecast({ M }: { M: MissionRunner }) {
  const f = M.outlook, info = M.outlookInfo;
  return (
    <>
      <h3>Forecast (next 48 h, no further action){info?.live && <span className="hint"> · live, from {missionClock(info.at)}{info.viaWorker ? "" : " (in the page)"}</span>}</h3>
      {!f ? <p className="hint">{M.running ? "Computing the live forecast…" : "No forecast (habitat not occupied or mission finished)."}</p> : (
        <ul className="ls-rates">
          <li className={f.lost ? "ls-unsafe" : ""}>{f.lost ? `Crew lost at ${missionClock(f.samples.at(-1)!.t)} (simulated)` : `Lowest crew health ${f.minHealth.toFixed(1)} % (simulated)`}</li>
          <li className={f.firstUnsafe ? "ls-unsafe" : ""}>{f.firstUnsafe ? `First unsafe reading at ${missionClock(f.firstUnsafe.t)}: ${f.firstUnsafe.what.join(", ").toLowerCase()}${f.firstUnsafe.where ? ` (${f.firstUnsafe.where})` : ""}` : "No unsafe reading"} · {f.unsafeH.toFixed(1)} h unsafe, {f.cautionH.toFixed(1)} h in caution</li>
          {f.samples.length > 1 && <li>At the end: O₂ {f.samples.at(-1)!.o2} kPa · CO₂ {f.samples.at(-1)!.co2} kPa · pressure {f.samples.at(-1)!.pressure} kPa · {f.samples.at(-1)!.temp} °C{f.samples.at(-1)!.tox !== undefined ? ` · contaminants ${f.samples.at(-1)!.tox} mg/m³` : ""} · battery {f.batteryEnd} %</li>}
          {f.shortages?.map((q) => <li key={q.what} className="ls-unsafe">Shortage: {q.what} at {missionClock(q.t)}</li>)}
          {f.fatigue && <li className={f.fatigue.max >= 80 ? "ls-caution" : ""}>Most tired: {f.fatigue.name}, fatigue up to {f.fatigue.max} at {missionClock(f.fatigue.t)}{f.fatigue.max > 50 ? " (work slows above 50)" : ""}</li>}
          {f.failureRisk && <li>Random equipment failure risk in the horizon: {(f.failureRisk.pAny * 100).toFixed(0)} % (expected {f.failureRisk.expected.toFixed(2)}; from the reliability model, not foreseen)</li>}
        </ul>
      )}
    </>
  );
}

// M15: conditions per room; isolate or reopen a room (its door and dampers) or a vertical hatch; shelter here.
function Rooms({ M, rooms, canLocate, onLocate }: { M: MissionRunner; rooms: RoomState[]; canLocate: boolean; onLocate?: (zoneId: string) => void }) {
  const a = M.active!, s = a.state, hatches = [...new Map((M.view!.links ?? []).filter((l) => l.kind === "stair" || l.kind === "shaft").map((l) => [l.ref, l])).values()];
  const name = (ref: string) => a.layout.building?.connections.find((c) => c.id === ref)?.name ?? ref;
  return (
    <>
      <h3>Rooms <span className="hint">(zonal model: each room well mixed; prototype)</span></h3>
      <div className="m-rooms-wrap">
        <table className="lib-table m-rooms">
          <thead><tr><th>Room</th><th>O₂ kPa</th><th>CO₂ kPa</th><th>Pressure</th><th>°C</th><th>mg/m³</th><th>Crew</th><th /></tr></thead>
          <tbody>{rooms.map((r) => (
            <tr key={r.node} className={`ls-${r.status}${r.isolated ? " m-isolated" : ""}`}>
              <td>{r.zoneId && canLocate ? <button className="btn small link" onClick={() => onLocate!(r.zoneId!)}>{r.name}</button> : r.name}{r.isolated && <span className="status-badge small caution">Isolated</span>}{r.ventOff && <span className="status-badge small caution">Vent off</span>}{r.hatches && <span className="hint"> inner {r.hatches.inner ? "open" : "shut"} · outer {r.hatches.outer ? "open" : "shut"}</span>}{r.status !== "nominal" && <span className={`status-badge small ${BADGE[r.status]}`} title={r.worst.join(", ")}>{r.status}</span>}</td>
              <td className="mono">{fmt(r.values.o2, 1)}</td><td className="mono">{fmt(r.values.co2, 2)}</td><td className="mono">{fmt(r.values.total, 0)}</td><td className="mono">{fmt(r.values.temp, 1)}</td><td className="mono">{fmt(r.values.tox, 1)}</td><td>{r.crew || ""}</td>
              <td>{r.zoneId && <span className="row-actions">
                <button className="btn small" disabled={s.outcome !== "running"} onClick={() => M.act({ type: "isolate", ref: r.zoneId! })}>{r.isolated ? "Reopen" : "Isolate"}</button>
                {!r.isolated && <button className="btn small" disabled={s.outcome !== "running" || s.evacuated || s.refuge === r.zoneId} onClick={() => M.act({ type: "shelter", zoneId: r.zoneId })} title="Move the crew (except those repairing) into this room">Shelter</button>}
                <button className="btn small" disabled={s.outcome !== "running"} aria-pressed={!!r.ventOff} onClick={() => M.act({ type: "vent", ref: r.zoneId! })} title="This room's ventilation unit (duct exchange and ducted heating/cooling)">{r.ventOff ? "Vent on" : "Vent off"}</button>
              </span>}</td>
            </tr>
          ))}</tbody>
        </table>
      </div>
      {hatches.length > 0 && <div className="m-actions">{hatches.map((h) => <button key={h.ref} className="btn small" disabled={s.outcome !== "running"} onClick={() => M.act({ type: "isolate", ref: h.ref })}>{h.open ? `Close ${name(h.ref)} hatches` : `Open ${name(h.ref)} hatches`}</button>)}</div>}
      <p className="hint">Isolating closes the room's door and ventilation dampers: what is inside stays inside (air, smoke, a leak; a fire there runs out of O₂), and the crew avoid the room. Rooms exchange air through ducts while the fans run and through open doors; status and alerts above use the worst habitable (not isolated) room.</p>
    </>
  );
}

// M18 CONTROLLED EXPERIMENTS: every button is a mission action on the same simulation the dashboard and 3D
// view show. A watched room is compared with a baseline taken when an experiment starts (or on demand), so the
// effect is observed in the simulation, not predicted.
const BREACH_SIZES = [0.5, 2, 10]; // cm² (prototype choices: pinhole, ≈ 16 mm, ≈ 36 mm hole)
function Experiments({ M, rooms }: { M: MissionRunner; rooms: RoomState[] }) {
  const a = M.active!, s = a.state, ls = s.ls!, running = s.outcome === "running", physics = !!a.ops?.physics;
  const living = rooms.filter((r) => r.kind === "room");
  const [watch, setWatch] = useState<number>(() => living[0]?.node ?? 0);
  const [hole, setHole] = useState({ zoneId: living[0]?.zoneId ?? "", cm2: 2 });
  const [base, setBase] = useState<{ id: string; t: number; what: string; values: RoomState["values"][] } | null>(null);
  const mark = (what: string) => setBase({ id: a.id, t: s.t, what, values: rooms.map((r) => r.values) });
  const run = (what: string, x: Parameters<MissionRunner["act"]>[0]) => { mark(what); M.act(x); };
  const on = (k: (typeof SYSTEMS)[number]) => ls.systems[k];
  const w = rooms.find((r) => r.node === watch) ?? rooms[0], b = base && base.id === a.id ? base.values[w.node] : null;
  const flows = (M.view!.flows ?? []).filter((f) => f.from === w.node || f.to === w.node);
  const d = (k: keyof RoomState["values"], dg: number) => (b ? `${w.values[k] - b[k] >= 0 ? "+" : ""}${fmt(w.values[k] - b[k], dg)}` : "");
  const sysState = (k: (typeof SYSTEMS)[number]) => (ls.failed ?? []).includes(k) ? "failed" : ls.shed.includes(k) ? "no power (shed)" : ls.systems[k] ? "running" : "off";
  const airlocks = rooms.filter((r) => r.kind === "airlock");
  return (
    <>
      <h3>Experiments <span className="hint">(same simulation as the dashboard and 3D view{physics ? "" : "; M15 model: create a mission with Room physics for breach sizes and airlocks"})</span></h3>
      <div className="m-actions" role="group" aria-label="Life-support experiments">
        <button className="btn small" disabled={!running || !!(ls.failed ?? []).includes("fans")} aria-pressed={!on("fans")} onClick={() => run(on("fans") ? "Ventilation off" : "Ventilation on", { type: "toggle", system: "fans" })}>{on("fans") ? "Disable ventilation" : "Restore ventilation"}</button>
        <button className="btn small" disabled={!running || !!(ls.failed ?? []).includes("scrubber")} aria-pressed={!on("scrubber")} onClick={() => run(on("scrubber") ? "CO₂ scrubber off" : "CO₂ scrubber on", { type: "toggle", system: "scrubber" })}>{on("scrubber") ? "Disable CO₂ scrubber" : "Restore CO₂ scrubber"}</button>
        <button className="btn small" disabled={!running || !!(ls.failed ?? []).includes("thermal")} aria-pressed={!on("thermal")} onClick={() => run(on("thermal") ? "Thermal control off" : "Thermal control on", { type: "toggle", system: "thermal" })}>{on("thermal") ? "Disable thermal control" : "Restore thermal control"}</button>
        <button className="btn small" disabled={!running} aria-pressed={ls.events.powerFailure} onClick={() => run(ls.events.powerFailure ? "Power restored" : "Power cut", { type: "experiment", event: "power", on: !ls.events.powerFailure })}>{ls.events.powerFailure ? "Restore power generation" : "Cut power generation"}</button>
      </div>
      {physics && <div className="m-actions">
        {!ls.events.breach ? <>
          <label className="toggle">Breach in <select value={hole.zoneId} onChange={(e) => setHole({ ...hole, zoneId: e.target.value })}>{living.map((r) => <option key={r.zoneId!} value={r.zoneId!}>{r.name}</option>)}</select></label>
          <label className="toggle">hole <select value={hole.cm2} onChange={(e) => setHole({ ...hole, cm2: Number(e.target.value) })}>{BREACH_SIZES.map((c) => <option key={c} value={c}>{c} cm²</option>)}</select></label>
          <button className="btn small danger" disabled={!running || !hole.zoneId} onClick={() => { setWatch(rooms.find((r) => r.zoneId === hole.zoneId)?.node ?? watch); run(`Breach ${hole.cm2} cm²`, { type: "experiment", event: "breach", on: true, zoneId: hole.zoneId, cm2: hole.cm2 }); }}>Simulate hull breach</button>
        </> : <button className="btn small" disabled={!running} onClick={() => run("Breach sealed", { type: "experiment", event: "breach", on: false })}>Seal breach now (patch)</button>}
        {airlocks.map((r) => <span key={r.node} className="row-actions">{r.name} ({fmt(r.values.total, 1)} kPa):
          {(["inner", "outer"] as const).map((h) => <button key={h} className="btn small" disabled={!running || (!r.hatches![h] && r.hatches![h === "inner" ? "outer" : "inner"])} title={!r.hatches![h] && r.hatches![h === "inner" ? "outer" : "inner"] ? "Interlock: close the other hatch first" : ""} onClick={() => { setWatch(r.node); run(`${r.name} ${h} hatch ${r.hatches![h] ? "closed" : "opened"}`, { type: "airlock", exitId: r.exitId!, hatch: h, open: !r.hatches![h] }); }}>{r.hatches![h] ? `Close ${h}` : `Open ${h}`}</button>)}
        </span>)}
      </div>}
      <div className="m-actions">
        <label className="toggle">Watch <select value={w.node} onChange={(e) => setWatch(Number(e.target.value))}>{rooms.map((r) => <option key={r.node} value={r.node}>{r.name}</option>)}</select></label>
        <button className="btn small" onClick={() => mark("Baseline")}>Mark baseline</button>
      </div>
      <table className="lib-table m-watch" aria-label={`Watched room ${w.name}`}>
        <thead><tr><th /><th>Pressure kPa</th><th>O₂ kPa</th><th>CO₂ kPa</th><th>°C</th></tr></thead>
        <tbody>
          <tr className={`ls-${w.status}`}><td>Now</td><td className="mono">{fmt(w.values.total, 1)}</td><td className="mono">{fmt(w.values.o2, 2)}</td><td className="mono">{fmt(w.values.co2, 3)}</td><td className="mono">{fmt(w.values.temp, 1)}</td></tr>
          {b && <tr><td>Change since “{base!.what}” at {missionClock(base!.t)}</td><td className="mono">{d("total", 1)}</td><td className="mono">{d("o2", 2)}</td><td className="mono">{d("co2", 3)}</td><td className="mono">{d("temp", 1)}</td></tr>}
        </tbody>
      </table>
      <p className="hint">Air through {w.name}'s openings now: {flows.length ? flows.map((f) => `${f.name} ${(f.q * 1000).toFixed(0)} L/s${f.dir ? ((f.dir > 0) === (f.from === w.node) ? " out" : " in") : " mixing"}${f.open ? "" : " (shut)"}`).join("; ") : "none"}.</p>
      <p className="hint">Equipment (simulation state{ls.out ? ", output in the last step" : ""}): {SYSTEMS.map((k) => `${SYSTEM_LABEL[k]} ${sysState(k)}`).join(" · ")}{ls.out ? ` · O₂ made ${ls.out.o2KgH.toFixed(3)} kg/h · CO₂ removed ${ls.out.co2KgH.toFixed(3)} kg/h · cold plates ${(ls.out.coldW / 1000).toFixed(1)} kW` : ""}.</p>
    </>
  );
}

// M15: inventory with projected shortages (resupply schedule included) and allocation priorities.
function Logistics({ M }: { M: MissionRunner }) {
  const a = M.active!, s = a.state, items = M.view!.logistics!, al: Alloc = s.alloc ?? DEFAULT_ALLOC;
  const set = (x: Partial<Alloc>) => M.act({ type: "allocate", alloc: x });
  return (
    <>
      <h3>Logistics <span className="hint">(daily use from the model's averages; shortages to the end of the mission)</span></h3>
      <table className="lib-table m-logistics">
        <thead><tr><th>Item</th><th>Stock</th><th>Use / day</th><th>Lasts</th></tr></thead>
        <tbody>{items.map((x) => (
          <tr key={x.key} className={x.shortageAt !== null ? "ls-unsafe" : ""}>
            <td>{x.label}<div className="hint">{x.note}</div></td><td className="mono">{fmt(x.stock, x.unit === "kits" ? 0 : 1)} {x.unit}</td><td className="mono">{x.usePerDay ? fmt(x.usePerDay, 2) : "—"}</td>
            <td>{x.shortageAt !== null ? `SHORTAGE at ${missionClock(x.shortageAt)}` : x.daysLeft === null ? "not in use" : x.key === "power" ? `${fmt(x.daysLeft * 24, 1)} h` : `to the end (${fmt(x.daysLeft, 1)} d of stock)`}</td>
          </tr>
        ))}</tbody>
      </table>
      <p className="hint">{a.ops!.resupplyDays > 0 ? `Resupply every ${a.ops!.resupplyDays} days · ${s.resupplies} delivered` : "No resupply planned"} · equipment failures so far {s.stats?.failures ?? 0}{a.plan?.length ? " (the reliability model's failures stay hidden until they happen)" : ""}</p>
      <div className="row2 m-alloc">
        <label className="field"><span className="field-label">Water priority</span><select value={al.water} disabled={s.outcome !== "running"} onChange={(e) => set({ water: e.target.value as Alloc["water"] })}><option value="oxygen">O₂ generation first</option><option value="crew">Keep 3 days for the crew</option></select></label>
        <label className="field"><span className="field-label">Power priority (load shedding)</span><select value={al.power} disabled={s.outcome !== "running"} onChange={(e) => set({ power: e.target.value as Alloc["power"] })}><option value="air">Protect air (shed thermal early)</option><option value="thermal">Protect temperature</option></select></label>
      </div>
      <label className="toggle"><input type="checkbox" checked={al.ration < 1} disabled={s.outcome !== "running"} onChange={(e) => set({ ration: e.target.checked ? 0.75 : 1 })} /> Ration food to 75 % (stretches food; awake crew tire faster, simulated)</label>
      {s.stats?.perCrew && Object.keys(s.stats.perCrew).length > 0 && (
        <details className="m-percrew"><summary>Consumption per crew member (so far)</summary>
          <table className="lib-table"><thead><tr><th>Crew member</th><th>Food kg</th><th>Water kg</th><th>O₂ kg</th></tr></thead>
            <tbody>{s.crew!.map((c) => { const u = s.stats!.perCrew![c.id]; return <tr key={c.id}><td>{c.name}</td><td className="mono">{fmt(u?.foodKg ?? 0, 1)}</td><td className="mono">{fmt(u?.waterKg ?? 0, 1)}</td><td className="mono">{fmt(u?.o2Kg ?? 0, 2)}</td></tr>; })}</tbody>
          </table>
        </details>
      )}
    </>
  );
}

function Advisor({ M }: { M: MissionRunner }) {
  const a = M.active!, ad = M.advice, res = ad?.result, stale = res && ad.stale;
  return (
    <>
      <h3>Decision support</h3>
      <p className="hint">Simulates every action available now 24 h ahead with the mission engine and ranks them: crew survives, then lowest crew health, unsafe hours, caution hours, emergency resolved, battery. Future random failures and a drill that has not started are not foreseen. A forecast of a prototype model, not a safety decision.</p>
      <div className="m-actions">
        <button className="btn small" disabled={ad?.busy || a.state.outcome !== "running"} onClick={M.runAdvisor}>{ad?.busy ? `Evaluating… (${ad.done})` : "Evaluate options"}</button>
        {res && <button className="btn small" onClick={M.clearAdvice}>Clear</button>}
      </div>
      {res && (
        stale ? <p className="hint">The mission state has changed since this evaluation ({missionClock(res.at)}); evaluate again.</p> :
        !res.steps.length ? <p className="ok-box">No available action improves the 24 h forecast ({res.evaluated} options simulated).</p> : (
          <ol className="m-advice">
            {res.steps.map((st, i) => (
              <li key={i}>
                <b>{st.label}</b> <button className="btn small primary" disabled={i > 0} title={i > 0 ? "Apply the steps in order" : ""} onClick={M.applyAdvice}>Apply</button>
                <div className="hint">{i === 0 ? "vs doing nothing" : "vs the steps above"}: {st.reasons.join("; ")}</div>
                {st.consequences && st.consequences.length > 0 && <div className="hint">Expected: {st.consequences.join("; ")}</div>}
              </li>
            ))}
            <li className="hint">{res.evaluated} options simulated; doing nothing: {res.baseline.lost ? "crew lost" : `lowest health ${res.baseline.minHealth.toFixed(1)} %`}, {res.baseline.unsafeH.toFixed(1)} h unsafe.</li>
            {res.alternatives && res.alternatives.length > 0 && <li className="hint">Other first steps considered: {res.alternatives.map((x) => `${x.label} (${x.summary})`).join("; ")}.</li>}
          </ol>
        )
      )}
    </>
  );
}
