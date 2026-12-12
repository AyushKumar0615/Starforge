import type { Outlook } from "../../mission/advisor";
import { logistics } from "../../mission/logistics";
import { useEffect, useMemo, useState } from "react";
import { ASSUMPTIONS } from "../../domain/assumptions";
import { allZones } from "../../domain/building";
import { footprint, modulesOf, moduleScenario } from "../../domain/modules";
import type { AuditResult, Finding, HabitatScenario } from "../../domain/types";
import { diagnose } from "../../mission/controlDiagnostics";
import { telemetry, type TelemetrySample } from "../../mission/controlTelemetry";
import { DESTINATION_LABEL, habitatFor, missionClock, type Mission, type RoomState } from "../../mission/mission";
import { readiness, type Evidence, type Subsystem } from "../../mission/readiness";
import { generationKW, isRunning, loadKW, SYSTEMS, type Environment, type Reading } from "../../sim/lifeSupport";
import type { LifeSupport } from "../../sim/useLifeSupport";
import type { DrillOverlay } from "../EmergencyDrillPanel";
import { ConsolePanel, fmt, OperatorLog, Scenarios, Trends } from "./ControlTools";
import { MissionBrief } from "./MissionBrief";

export const TWIN_MODES = ["Overview", "Life support", "Power", "Thermal", "Structural", "Environment", "Emergency"] as const;
export type TwinMode = typeof TWIN_MODES[number];
export type Coverage = Record<string, { observed: number; rooms: number }>;
type Destination = "audit" | "safety" | "life" | "mission";
const details: Record<Subsystem, Destination> = {
  life: "life", power: "life", thermal: "life", structure: "safety", pressure: "safety", water: "life", crew: "mission", comms: "mission", environment: "life", evacuation: "safety",
};

export const coverageColor = (entry?: Coverage[string]) => !entry || !entry.rooms || !entry.observed ? "#ed6971" : entry.observed < entry.rooms ? "#eab858" : "#45b9e8";
export function monitoringCoverage(project: HabitatScenario, records: { zoneId: string | null }[]): Coverage {
  const seen = new Set(records.flatMap((r) => r.zoneId ? [r.zoneId] : []));
  return Object.fromEntries(modulesOf(project).map((m) => {
    const rooms = allZones(moduleScenario(project, m));
    return [m.id, { observed: rooms.filter((z) => seen.has(z.id)).length, rooms: rooms.length }];
  }));
}

export function TwinHeader({ project, mode, onMode, coverage, onCoverage, selected, onSelect, onInspect, onReset, safety, onSafety, onZoom }: {
  project: HabitatScenario; mode: TwinMode; onMode: (mode: TwinMode) => void; coverage: boolean; onCoverage: (on: boolean) => void;
  selected: string; onSelect: (id: string) => void; onInspect: () => void; onReset: () => void; onZoom: (factor: number) => void; safety: boolean; onSafety: (on: boolean) => void;
}) {
  // One compact row: visualization mode (segmented), overlays, then module and camera controls.
  return <div className="mc-twin-header">
    <div className="mc-modebar seg" role="group" aria-label="Digital twin visualization mode">{TWIN_MODES.map((name) => <button key={name} className={`btn small${name === mode ? " active" : ""}`}
      aria-pressed={name === mode} onClick={() => onMode(name)}>{name}</button>)}</div>
    <div className="mc-inline mc-twin-controls">
      <fieldset className="mc-overlays"><legend className="sr-only">Overlays</legend>
        <label className="toggle"><input type="checkbox" checked={safety} onChange={(e) => onSafety(e.target.checked)} /> Safety overlays</label>
        <label className="toggle"><input type="checkbox" checked={coverage} onChange={(e) => onCoverage(e.target.checked)} /> Coverage overlay</label>
      </fieldset>
      <span className="mc-spacer" />
      <select aria-label="Digital twin module" value={selected} onChange={(e) => onSelect(e.target.value)} title={`Module of ${project.name || "Untitled habitat"}`}>{modulesOf(project).map((m) => <option key={m.id} value={m.id}>{m.name || m.kind}</option>)}</select>
      <button className="btn small" onClick={onInspect}>Inspect module</button>
      <span className="mc-camera" role="group" aria-label="Camera">
        <button className="btn small" aria-label="Zoom out" onClick={() => onZoom(1.25)}>−</button>
        <button className="btn small" aria-label="Zoom in" onClick={() => onZoom(0.8)}>+</button>
        <button className="btn small" onClick={onReset}>Reset camera</button>
      </span>
    </div>
  </div>;
}

function CoverageMap({ project, coverage, onSelect }: { project: HabitatScenario; coverage: Coverage; onSelect: (id: string) => void }) {
  const modules = modulesOf(project), bounds = modules.map(footprint);
  const x = Math.min(...bounds.map((b) => b.x)) - 1, y = Math.min(...bounds.map((b) => b.y)) - 1;
  const w = Math.max(...bounds.map((b) => b.x + b.width)) - x + 1, h = Math.max(...bounds.map((b) => b.y + b.length)) - y + 1;
  return <ConsolePanel title="Monitoring coverage" className="mc-coverage">
    <svg viewBox={`${x} ${y} ${w} ${h}`} role="img" aria-label="Monitoring coverage by habitat module">
      {modules.map((m, i) => {
        const c = coverage[m.id], color = coverageColor(c);
        return <g key={m.id} onClick={() => onSelect(m.id)}>
          <title>{m.name} · {c.observed}/{c.rooms} room readings</title>
          {m.habitat.shape === "cylinder" ? <circle cx={m.position.x + m.habitat.width / 2} cy={m.position.y + m.habitat.length / 2} r={m.habitat.width / 2} fill={color} />
            : <rect {...m.position} width={m.habitat.width} height={m.habitat.length} fill={color} />}
          <text x={m.position.x + m.habitat.width / 2} y={m.position.y + m.habitat.length / 2} textAnchor="middle" dominantBaseline="central" fontSize={Math.min(m.habitat.width, m.habitat.length) / 4}>{i + 1}</text>
        </g>;
      })}
    </svg>
    <div className="mc-coverage-key"><span>Observed</span><span>Partial</span><span>Unobserved</span></div>
    <p className="hint">Modelled room readings only. Coverage indicates data availability.</p>
    <div className="mc-inline">{modules.map((m, i) => <button className="btn small" key={m.id} onClick={() => onSelect(m.id)}>{i + 1}. {m.name || m.kind} · {coverage[m.id].observed}/{coverage[m.id].rooms}</button>)}</div>
  </ConsolePanel>;
}

type Props = {
  project: HabitatScenario; audit?: AuditResult | null; auditing: boolean; readings: Reading[]; mission: Mission | null; rooms: RoomState[];
  sandbox: LifeSupport; outlook?: Outlook | null; outlookAt?: number; env: Environment; running: boolean; drill: DrillOverlay | null; coverage: Coverage; selectedId: string | null;
  onRun: () => void; onPlay: () => void; onNavigate: (tab: Destination) => void; onFinding: (finding: Finding) => void;
  onSelectModule: (id: string) => void;
  /** Quick access: the other workspaces and the most recently saved layouts. */
  workflows?: { id: string; label: string; hint: string }[]; onWorkspace?: (id: string) => void;
  /** Called with the readiness status whenever it or the assessed design changes (workflow indicator). */
  onReadiness?: (status: string) => void;
  recent?: HabitatScenario[]; currentId?: string; onOpenLayout?: (layout: HabitatScenario) => void; onLibrary?: () => void;
};
export function MissionControl({ project, audit, auditing, readings, mission, rooms, sandbox, env, running, drill, coverage,
  selectedId, outlook, outlookAt, onRun, onPlay, onNavigate, onFinding, onSelectModule, workflows = [], onWorkspace, onReadiness, recent = [], currentId, onOpenLayout, onLibrary }: Props) {
  const control = ASSUMPTIONS.control;
  const ls = mission ? mission.state.ls : sandbox.state, h = mission ? habitatFor(mission) : sandbox.habitat;
  const [margin, setMargin] = useState(control.reserveMarginDays);
  const [anomaly, setAnomaly] = useState<string>();
  const [receipt, setReceipt] = useState<{ at: number; key: string }>();
  const [wall, setWall] = useState(0);
  const history = mission ? mission.state.history : sandbox.history;
  const seconds = mission?.state.t ?? ls?.t ?? 0;
  const dataKey = `${mission?.id ?? project.id}:${drill?.frame.seconds ?? seconds}`;
  useEffect(() => {
    if (history.length || drill) { const at = Date.now(); setReceipt({ at, key: dataKey }); setWall(at); }
  }, [dataKey, history.length, !!drill]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!running) return;
    const timer = setInterval(() => setWall(Date.now()), 750);
    return () => clearInterval(timer);
  }, [running]);
  const drillEvidence = useMemo((): Evidence[] => {
    if (!drill) return [];
    const { frame } = drill;
    const list: Evidence[] = [];
    const fire = frame.rooms.find((r) => r.id === frame.fireRoom);
    if (fire && frame.burning) list.push({ id: "drill:fire", subsystem: "environment", severity: "error", title: `Active drill fire · ${fire.name}`,
      detail: `${fmt(fire.values.tox, 2)} mg/m³ smoke · ${fmt(fire.values.temp)} °C`, source: "Timed drill", at: frame.seconds, moduleId: fire.moduleId,
      action: "Inspect the fire compartment and compare containment in the Safety drill." });
    for (const room of frame.rooms) {
      if (room.pressureLoss < ASSUMPTIONS.safety.pressureExposureKPa || drill.drill.options.event.kind !== "pressure") continue;
      list.push({ id: `drill:pressure:${room.id}`, subsystem: "pressure", severity: "warning", title: `Pressure loss · ${room.name}`,
        detail: `${fmt(room.pressureLoss)} kPa below the matched baseline`, source: "Timed drill", at: frame.seconds, moduleId: room.moduleId,
        action: "Inspect the affected module and compare isolation in Safety." });
    }
    if (frame.evacuation.stranded) list.push({ id: "drill:stranded", subsystem: "evacuation", severity: "error", title: "Drill predicts stranded crew",
      detail: `${frame.evacuation.stranded} of ${frame.evacuation.total} assigned crew have no route`, source: "Timed drill", at: frame.seconds,
      action: "Review lost paths and restore an available evacuation route." });
    return list;
  }, [drill]);
  const assessed = useMemo(() => readiness({ project, audit, readings, mission, additional: drillEvidence, failed: ls?.failed, simulationTime: ls ? seconds : undefined,
    crewHealthCritical: control.crewHealthCritical, crewHealthWarning: control.crewHealthWarning,
    fatigueWarning: control.fatigueWarning, reserveMarginDays: margin }), [project, audit, readings, mission, ls, seconds, margin, control, drillEvidence]);
  useEffect(() => { onReadiness?.(assessed.status); }, [assessed.status, project]); // eslint-disable-line react-hooks/exhaustive-deps
  const active = assessed.findings.find((f) => f.id === anomaly) ?? assessed.blockers[0] ?? assessed.warnings[0];
  const diagnosis = active ? diagnose(active) : null;
  const feed = telemetry(readings, receipt?.key === dataKey ? receipt.at : null, wall, running);
  const draftRoom = drill?.frame.rooms.find((r) => r.id === selectedId) ?? drill?.frame.rooms.find((r) => r.id === drill.frame.fireRoom) ?? drill?.frame.rooms[0];
  const samples: TelemetrySample[] = history.map((p) => ({ t: p.t, values: { ...p } }));
  const reference: TelemetrySample[] = [];
  if (drill) {
    samples.length = 0;
    for (const f of [...drill.history, drill.frame]) {
      const r = f.rooms.find((r) => r.id === draftRoom?.id);
      samples.push({ t: f.seconds, values: { ...r?.values, pressure: r?.values.total, batteryKWh: f.battery, available: f.running.length, evacuated: f.evacuation.evacuated } });
      reference.push({ t: f.seconds, values: { ...r?.baseline, pressure: r?.baseline?.total, batteryKWh: f.baselineBattery, available: f.baselineRunning.length, evacuated: f.baselineEvacuation.evacuated } });
    }
  }
  const name = (id: string) => modulesOf(project).find((m) => m.id === id)?.name || id;
  const open = (item: Evidence) => item.finding ? onFinding(item.finding) : onNavigate(details[item.subsystem]);
  const stock = mission && ls ? mission.state.foodKg : undefined;
  const load = ls ? loadKW(ls, h) : undefined, generation = ls ? generationKW(ls, h, env) : undefined;
  const water = readings.find((r) => r.key === "water");
  const airlocks = rooms.filter((r) => r.kind === "airlock");
  const modelledRooms = Object.values(coverage).reduce((n, c) => n + c.observed, 0);

  return <>
    {(workflows.length > 0 || onLibrary) && <nav className="mc-quick" aria-label="Quick access">
      <span className="mc-quick-label">Workflows</span>
      {workflows.map((w) => <button key={w.id} className="btn small" title={w.hint} onClick={() => onWorkspace?.(w.id)}>{w.label}</button>)}
      {onLibrary && <>
        <span className="mc-quick-label">Recent layouts</span>
        {recent.length ? recent.map((l) => <button key={l.id} className={`btn small ghost${l.id === currentId ? " active" : ""}`} title={`Last saved ${new Date(l.updatedAt).toLocaleString()}`}
          disabled={l.id === currentId} onClick={() => onOpenLayout?.(l)}>{l.name || "Untitled"}</button>) : <span className="hint">No saved layouts yet</span>}
        <button className="btn small ghost" onClick={onLibrary}>All layouts…</button>
      </>}
    </nav>}
    <div className="mc-left">
      <MissionBrief project={project} env={env} onEdit={onWorkspace ? () => onWorkspace("designer") : undefined} />
      <ConsolePanel title="Mission status">
        <div className={`mc-readiness ${assessed.blockers.length ? "critical" : assessed.warnings.length ? "warning" : audit ? "nominal" : ""}`}>{assessed.status}</div>
        <dl className="mc-data">
          <div><dt>Habitat health</dt><dd>{audit?.overallStatus ?? "Awaiting audit"}</dd></div>
          <div><dt>Risk level</dt><dd>{assessed.blockers.length ? "Critical" : assessed.warnings.length ? "Elevated" : audit ? "Low" : "Unassessed"}</dd></div>
          <div><dt>Mission elapsed</dt><dd>{mission ? missionClock(seconds) : "No active mission"}</dd></div>
          <div><dt>Duration / crew</dt><dd>{mission?.durationDays ?? project.missionDurationDays} d / {mission?.crew ?? project.crewSize}</dd></div>
          <div><dt>Simulation</dt><dd>{running ? "In progress" : "Paused"}</dd></div>
          <div><dt>Communications</dt><dd>Unmodelled</dd></div>
          <div><dt>Data link</dt><dd>Local model</dd></div>
          <div><dt>Latest update</dt><dd>{receipt ? missionClock(drill?.frame.seconds ?? seconds) : "Initial state"}</dd></div>
        </dl>
        <div className="mc-inline"><button className="btn small" disabled={auditing} onClick={onRun}>{auditing ? "Auditing…" : "Run readiness audit"}</button>
          <button className="btn small" onClick={onPlay}>{running ? "Pause simulation" : "Run simulation"}</button></div>
      </ConsolePanel>
      <ConsolePanel title="System health overview" className="mc-system-panel">
        <ul className="mc-systems">{assessed.subsystems.map((system) => <li key={system.id}>
          <button onClick={() => onNavigate(details[system.id])}><i className={system.status} /><span>{system.label}<small>{system.reading ? `${fmt(system.reading.value, 2)} ${system.reading.unit} · ${missionClock(system.at ?? 0)}` : system.id === "structure" || system.id === "evacuation" ? audit ? "Layout audit" : "Awaiting audit" : ""}</small></span>
            <span className={system.status}>{system.findings.filter((f) => f.severity !== "info").length || (system.status === "unknown" ? "—" : "OK")}</span></button>
        </li>)}</ul>
      </ConsolePanel>
    </div>
    <div className="mc-right">
      <ConsolePanel title="Anomaly insight">
        {active && diagnosis ? <>
          <strong className={active.severity === "error" ? "critical" : "warning"}>{active.severity === "error" ? "Critical finding" : "Warning"}</strong>
          <h3>{active.title}</h3>
          <p className="hint">{active.source}{active.moduleId ? ` · ${name(active.moduleId)}` : " · Habitat"} · {active.at !== undefined ? missionClock(active.at) : audit ? new Date(audit.auditedAt).toLocaleTimeString() : "Current model"}</p>
          <p>{active.detail}</p>
          <select aria-label="Select anomaly" value={active.id} onChange={(e) => setAnomaly(e.target.value)}>
            {assessed.findings.filter((f) => f.severity !== "info" || f.id === active.id).map((f) => <option key={f.id} value={f.id}>{f.title}</option>)}</select>
          <h3>Diagnostic evidence</h3>
          <p>{diagnosis.cause ?? "Available evidence identifies the condition. Its cause is undetermined."}</p>
          <small title={diagnosis.assumption}>{diagnosis.strength}</small>
          {diagnosis.evidence.length > 0 && <dl className="mc-data">{diagnosis.evidence.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{String(value)}</dd></div>)}</dl>}
        </> : <p className="mc-empty">{audit ? "No critical or warning conditions detected by the available checks." : "Run the readiness audit to check this layout."}</p>}
      </ConsolePanel>
      <ConsolePanel title="Recommended actions">
        {active && diagnosis ? <><p>{diagnosis.action}</p><div className="mc-inline">
          <button className="btn small" onClick={() => open(active)}>{active.finding ? "Open finding" : "Open system"}</button>
          {active.moduleId && <button className="btn small" onClick={() => onSelectModule(active.moduleId!)}>Inspect module</button>}
          <button className="btn small" onClick={() => onNavigate("safety")}>Open diagnostic drills</button>
        </div><details><summary>More findings · {assessed.blockers.length} critical / {assessed.warnings.length} warnings</summary>
          <ul className="mc-action-list">{assessed.findings.filter((f) => f.severity !== "info").map((f) => <li key={f.id}><button className="btn small" onClick={() => { setAnomaly(f.id); }}>{f.title}</button></li>)}</ul></details></>
          : <p className="hint">The panel prioritizes measured issues and audit findings by severity.</p>}
      </ConsolePanel>
    </div>
    <div className="mc-bottom">
      <CoverageMap project={project} coverage={coverage} onSelect={onSelectModule} />
      <ConsolePanel title="Telemetry & sensing" className="mc-telemetry">
        <div className="mc-meters"><div><strong>{feed.available}/{feed.streams.length}</strong><span>Available channels</span></div><div><strong>{modelledRooms}</strong><span>Rooms observed</span></div></div>
        <dl className="mc-data"><div><dt>Streams</dt><dd>{feed.status}</dd></div><div><dt>Missing channels</dt><dd>{feed.missing}</dd></div>
          <div><dt>High priority</dt><dd>{feed.streams.filter((s) => s.priority === "High").length}</dd></div>
          <div><dt>Elevated</dt><dd>{feed.streams.filter((s) => s.priority === "Elevated").length}</dd></div></dl>
        <details><summary>Channel priorities</summary><ul>{feed.streams.map((s) => <li key={s.key}>{s.reading?.label ?? s.key} · {s.priority}</li>)}</ul></details>
        <p className="hint">Simulated values. Severity changes priority labels. Network bandwidth and physical sensors are unmodelled.</p>
      </ConsolePanel>
      <Trends samples={samples} reference={reference} source={drill ? `Drill · ${draftRoom?.name ?? "Habitat"}` : mission ? "Mission history" : "Sandbox history"} />
      <OperatorLog key={mission?.id ?? project.id} scope={mission?.id ?? project.id} mission={mission} auditAt={audit?.auditedAt} sampleAt={samples.at(-1)?.t} />
    </div>
    <div className="mc-footer">
      <ConsolePanel title="Mission environment">
        <div className="mc-inline"><span>{DESTINATION_LABEL[env]}</span><span>Cabin {fmt(readings.find((r) => r.key === "temp")?.value)} °C</span>
          <span>Battery {fmt(ls?.batteryKWh)} kWh</span><span>{ls ? SYSTEMS.filter((id) => isRunning(ls, id)).length : "—"}/{SYSTEMS.length} systems running</span></div>
        <p className="hint">{airlocks.length ? `Airlock pressure ${fmt(airlocks[0].values.total)} kPa (first simulated airlock).` : "Airlock readings require an active spatial physics mission."}</p>
      </ConsolePanel>
      <ConsolePanel title="Autonomy level"><strong>Assisted operation</strong><p className="hint">Operator-controlled layout, drills and mission actions.</p></ConsolePanel>
      <ConsolePanel title="Active capabilities"><p>Digital twin · Safety analysis · Coverage mapping · Explainable diagnostics · Priority labels · Emergency drills</p></ConsolePanel>
    </div>
    <div className="mc-extra">
      <ConsolePanel title="Resource forecast">
        <label className="mc-inline">Reserve margin <input aria-label="Reserve margin in days" type="number" min="0" max="365" value={margin} onChange={(e) => { if (e.target.value !== "") setMargin(Math.max(0, Math.min(365, Number(e.target.value)))); }} /> days</label>
        <dl className="mc-data">
          <div><dt>Generation / draw</dt><dd>{fmt(generation)} / {fmt(load)} kW</dd></div>
          <div><dt>Water stock</dt><dd>{fmt(ls?.waterKg)} kg</dd></div>
          <div><dt>Food stock</dt><dd>{fmt(stock)} kg</dd></div>
          <div><dt>O₂ reserve</dt><dd>{fmt(ls?.reserveO2Kg)} kg</dd></div>
          <div><dt>Spare kits</dt><dd>{fmt(mission?.state.spares, 0)}</dd></div>
          <div><dt>Battery endurance (no generation)</dt><dd>{fmt(ls && load ? ls.batteryKWh / load : undefined)} h</dd></div>
        </dl>
        {water && <p className="hint">{water.note}</p>}
        {!mission && sandbox.forecasts.water !== undefined && <p className="hint">Estimated time to unsafe water level · {fmt(sandbox.forecasts.water)} h at current rates.</p>}
        {!mission && sandbox.forecasts.battery !== undefined && <p className="hint">Estimated time to unsafe battery level · {fmt(sandbox.forecasts.battery)} h at current rates.</p>}
        {mission && outlook?.end && <p className="hint">Projected after {outlook.hours} h · water {fmt(outlook.end.waterKg)} kg · food {fmt(outlook.end.foodKg)} kg · O₂ reserve {fmt(outlook.end.o2ReserveKg)} kg · battery {fmt(outlook.batteryEnd)}%{outlookAt !== undefined ? ` · forecast from ${missionClock(outlookAt)}` : ""}.</p>}
        {mission ? <MissionReserves mission={mission} margin={margin} /> : <p className="hint">Open a mission for food, resupply and logistics projections.</p>}
      </ConsolePanel>
      <Scenarios project={project} env={env} target={selectedId ?? undefined} />
    </div>
  </>;
}

function MissionReserves({ mission, margin }: { mission: Mission; margin: number }) {
  const reserve = useMemo(() => logistics(mission, mission.state), [mission]);
  if (!reserve) return <p className="hint">Logistics projections require active habitat operations and mission logistics.</p>;
  return <ul className="mc-reserves">{reserve.map((item) => <li key={item.key}>
    <strong>{item.label}</strong> · {item.daysLeft === null ? "No current draw" : `${fmt(item.daysLeft)} d at current use`}
    {item.shortageAt !== null ? ` · shortage ${missionClock(item.shortageAt)}` : ""}
    {item.daysLeft !== null && item.daysLeft < margin && item.key !== "power" && <span className="warning"> · Review resupply</span>}
  </li>)}</ul>;
}
