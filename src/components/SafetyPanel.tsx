import { EmergencyDrillPanel, type DrillOverlay } from "./EmergencyDrillPanel";
import { roomDoors } from "../domain/egress";
import { useMemo, useState, type ReactNode } from "react";
import { allZones, floorInfo } from "../domain/building";
import { emergencyExit } from "../domain/envelope";
import { modulesOf, moduleScenario } from "../domain/modules";
import { categoryOf, compareEmergency, EVENTS, type Emergency, type SafetyEvent } from "../domain/resilience";
import { structuralSafety } from "../domain/structuralSafety";
import type { AuditResult, Finding, HabitatScenario, Point, SafetyCategory, Severity } from "../domain/types";
import { pressureSafety } from "../sim/pressureSafety";
import type { Environment } from "../sim/lifeSupport";
import { NumberField } from "./NumberField";
import { ASSUMPTIONS } from "../domain/assumptions";

export type SafetyComparison = ReturnType<typeof compareEmergency>;
const categories: SafetyCategory[] = ["Structural Integrity", "Pressure Integrity", "Emergency Evacuation", "Module Connectivity", "Life Support"];
const severityLabel: Record<Severity, string> = { error: "Critical", warning: "Warning", info: "Informational" };
const format = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

type Props = {
  project: HabitatScenario;
  view: HabitatScenario;
  moduleId: string;
  floorId: string;
  selectedId: string | null;
  result: AuditResult | null;
  stale: boolean;
  running: boolean;
  comparison: SafetyComparison | null;
  onRun: () => void;
  onDrillOverlay: (overlay: DrillOverlay | null) => void;
  onLocateRoom: (id: string) => void;
  onShow3D: () => void;
  onWalkthrough?: () => void;
  onCompare: (event: Emergency) => void;
  environment?: Environment; // P0-3: surroundings used by the drill (default orbit)
  onClearComparison: () => void;
  onFinding: (finding: Finding) => void;
  onSupports: (supports: Point[] | undefined) => void;
  extra?: ReactNode; // M19–M21: thresholds and stress tests, rendered after the drill
};

export function SafetyPanel({ project, view, moduleId, floorId, selectedId, result, stale, running, comparison, environment, onRun, onCompare, onClearComparison, onFinding, onSupports, onDrillOverlay, onLocateRoom, onShow3D, onWalkthrough, extra }: Props) {
  const [severity, setSeverity] = useState<Severity | "all">("all");
  const [category, setCategory] = useState<SafetyCategory | "all">("all");
  const [kind, setKind] = useState<SafetyEvent>("primary");
  const [targetModule, setTargetModule] = useState("");
  const [zoneIds, setZoneIds] = useState<string[]>([]);
  const [doorIds, setDoorIds] = useState<string[]>([]);
  const [passage, setPassage] = useState("");
  const [exit, setExit] = useState("");
  const modules = modulesOf(project);
  const focus = modules.find((m) => m.id === targetModule) ?? modules.find((m) => m.id === moduleId) ?? modules[0];
  const zones = allZones(moduleScenario(project, focus));
  const selectedZones = zoneIds.filter((id) => zones.some((z) => z.id === id));
  const targetedRooms = selectedZones.length ? selectedZones : [zones.find((z) => z.id === selectedId)?.id ?? zones[0]?.id].filter(Boolean);
  const doors = zones.flatMap((zone) => {
    const openings = roomDoors(zone);
    return (openings.length ? openings : [null]).map((door, index) => ({
      id: JSON.stringify([zone.id, index]), zoneId: zone.id, index, label: `${zone.name} · ${door?.side ?? "assumed opening"}${openings.length > 1 ? ` · door ${index + 1}` : ""}`,
    }));
  });
  const selectedDoors = doors.filter((d) => doorIds.includes(d.id));
  const targetedDoors = selectedDoors.length ? selectedDoors : doors.slice(0, 1);
  const connections = project.moduleConnections ?? [];
  const passageId = connections.some((c) => c.id === passage) ? passage : connections[0]?.id ?? "";
  const exits = focus.exits.filter(emergencyExit);
  const exitId = exit === "*" || exits.some((e) => e.id === exit) ? exit : exits[0]?.id ?? "";
  const disabled = (kind === "doors" && !targetedDoors.length) || (kind === "fire" && !targetedRooms.length) || (kind === "passage" && !passageId) || (kind === "primary" && !exits.length) || (kind === "exit" && !exitId);
  const event: Emergency = { kind, moduleId: focus.id, zoneIds: kind === "fire" ? targetedRooms.slice(0, 1) : [],
    doors: kind === "doors" ? targetedDoors : undefined, passageId, exitId };
  const pressure = useMemo(() => pressureSafety(project), [project]);
  const structure = useMemo(() => structuralSafety(project), [project]);
  const moduleName = (id: string) => modules.find((m) => m.id === id)?.name || id;
  const floor = structure.floors.find((f) => f.moduleId === moduleId && f.floorId === floorId);
  const findings = result?.findings.filter(categoryOf) ?? [];
  const visible = findings.filter((f) => (severity === "all" || f.severity === severity) && (category === "all" || categoryOf(f) === category));
  const count = (type: Severity) => result?.findings.filter((f) => f.severity === type).length ?? 0;
  const roomNames = new Map(allZones(project).map((z) => [z.id, z.name]));
  const names = (ids: string[]) => ids.map((id) => roomNames.get(id) ?? id).join(", ") || "None";
  const renderFinding = (f: Finding) => {
    const m = modules.find((m) => m.id === f.location?.moduleId);
    const location = m ? [moduleName(m.id), f.location?.floorId ? floorInfo(moduleScenario(project, m), f.location.floorId).name : null].filter(Boolean).join(" · ")
      : f.affectedZoneIds.length ? names(f.affectedZoneIds) : "Habitat";
    return <li key={f.id} className={`safety-finding ${f.severity}`}>
      <button className="btn small" onClick={() => onFinding(f)}>{f.ruleId} · {f.title}</button>
      <p className="hint">{severityLabel[f.severity]} · {categoryOf(f)} · {location}</p>
      <p>{f.message}</p>
      {f.evidence && <dl className="safety-evidence">{Object.entries(f.evidence).map(([key, value]) => <div key={key}><dt>{key}</dt><dd>{typeof value === "number" ? format(value) : String(value)}</dd></div>)}</dl>}
      <p><b>Recommended action</b> {f.recommendation}</p>
    </li>;
  };

  return <aside className="panel right safety-panel" role="tabpanel" aria-labelledby="tab-safety">
    <section>
      <h2>Habitat safety</h2>
      <p className="hint">Preliminary layout screening and simulated emergencies. Structural thresholds and life-support coefficients are prototype assumptions.</p>
      <button className="btn primary" disabled={running} onClick={onRun}>{running ? "Analyzing…" : "Run safety analysis"}</button>
      {result && <div className={`safety-status ${result.overallStatus}${stale ? " is-stale" : ""}`} role="status">
        <strong>{stale ? "Results need a rerun" : result.overallStatus.toUpperCase()}</strong>
        <span className="sr-only">{count("error")} critical · {count("warning")} warnings · {count("info")} informational</span>
        <div className="kpis" aria-hidden>
          <div className={count("error") ? "bad" : "ok"}><b>{count("error")}</b><small>Critical</small></div>
          <div className={count("warning") ? "warn" : "ok"}><b>{count("warning")}</b><small>Warnings</small></div>
          <div><b>{count("info")}</b><small>Informational</small></div>
          <div className={result.metrics.reachableZoneCount === result.metrics.totalZoneCount ? "ok" : "bad"}><b>{result.metrics.reachableZoneCount}/{result.metrics.totalZoneCount}</b><small>Rooms reach an exit</small></div>
        </div>
      </div>}
      <div className="safety-summary">
        {categories.map((c) => <button className="btn small" key={c} onClick={() => setCategory(category === c ? "all" : c)} aria-pressed={category === c}>{c}{result ? ` · ${findings.filter((f) => categoryOf(f) === c).length}` : ""}</button>)}
      </div>
      <p className="hint">Summary totals include all layout-audit findings. The filters below show safety-related findings.</p>
      <p className="hint">Layout score {result ? `${result.score}/100` : "pending"}. Structural, pressure and module findings cost points in the Structure & pressure category, and the score is capped at {ASSUMPTIONS.unsafeScoreCap} while the status is unsafe. Emergency scenario results below change the scenario status, not the layout score.</p>
    </section>

    <details className="disclosure" open={!!result && findings.length > 0}>
      <summary>Findings{result && <span className={`count${findings.some((f) => f.severity === "error") ? " bad" : findings.length ? " warn" : ""}`}>{findings.length}</span>}</summary>
      <div className="disclosure-body">
      <div className="row2">
        <label className="field">Filter severity<select value={severity} onChange={(e) => setSeverity(e.target.value as typeof severity)}>
          <option value="all">All severities</option>{Object.entries(severityLabel).map(([id, label]) => <option value={id} key={id}>{label}</option>)}
        </select></label>
        <label className="field">Filter category<select value={category} onChange={(e) => setCategory(e.target.value as typeof category)}>
          <option value="all">All categories</option>{categories.map((c) => <option key={c}>{c}</option>)}
        </select></label>
      </div>
      {visible.length ? <ul className="safety-findings">{visible.map(renderFinding)}</ul> : <p className="hint">{result ? "No findings match these filters." : "Run safety analysis to review findings."}</p>}
      </div>
    </details>

    <details className="disclosure">
      <summary>Floor loading and supports{floor && <span className="count">{format(floor.loadKgM2)} kg/m²</span>}</summary>
      <div className="disclosure-body">
      <p className="hint">{floor ? `${floor.moduleName} · ${floor.name} · ${format(floor.occupiedM2)} m² occupied · ${format(floor.equipmentKg)} kg equipment · ${format(floor.loadKgM2)} kg/m² average` : "Select a module and floor."}</p>
      <details>
        <summary>Configure support points</summary>
        <p className="hint">Coordinates use the selected floor plan. Assign equipment mass in the selected zone inspector.</p>
        {(view.habitat.supports ?? []).map((point, i, list) => <div className="row2" key={i}>
          <NumberField label={`Support ${i + 1} X`} unit="m" value={point.x} min={0} max={view.habitat.width} onCommit={(x) => onSupports(list.map((p, j) => i === j ? { ...p, x } : p))} />
          <NumberField label={`Support ${i + 1} Y`} unit="m" value={point.y} min={0} max={view.habitat.length} onCommit={(y) => onSupports(list.map((p, j) => i === j ? { ...p, y } : p))} />
          <button className="btn small" onClick={() => onSupports(list.filter((_, j) => j !== i))}>Remove support {i + 1}</button>
        </div>)}
        <button className="btn small" disabled={(view.habitat.supports?.length ?? 0) >= 32} onClick={() => onSupports([...(view.habitat.supports ?? []), { x: view.habitat.width / 2, y: view.habitat.length / 2 }])}>Add support point</button>
        {view.habitat.supports !== undefined && <button className="btn small" onClick={() => onSupports(undefined)}>Mark supports unspecified</button>}
      </details>
      </div>
    </details>

    <details className="disclosure">
      <summary>Pressure networks<span className="count">{pressure.zones.length} groups</span></summary>
      <div className="disclosure-body">
      <p className="hint">{pressure.zones.length} connected pressure groups. Room doors can leak or share ventilated air. Hatch positions come from the entrance editor.</p>
      <details><summary>Pressure groups and boundary states</summary>
        <ul>{pressure.zones.map((z) => <li key={z.id}>Group {z.id} · {z.moduleIds.map(moduleName).join(", ")} · {z.roomIds.length} rooms{z.leakToExterior ? " · outer hatch open" : ""}{z.roomIds.length ? ` · ${names(z.roomIds)}` : ""}</li>)}</ul>
        <ul>{pressure.boundaries.map((b, i) => <li key={i}>{b.link.name} · {b.from !== b.to ? `${moduleName(b.from)} / ${moduleName(b.to)} · ` : ""}{b.state}</li>)}</ul>
      </details>
      </div>
    </details>

    <details className="disclosure" open={!!comparison}>
      <summary>Emergency resilience and drills{comparison && <span className={`count${comparison.lostRoutes.length ? " bad" : ""}`}>{comparison.lostRoutes.length} routes lost</span>}</summary>
      <div className="disclosure-body">
    <section>
      <h3>Emergency comparison</h3>
      <div className="row2">
        <label className="field">Emergency condition<select value={kind} onChange={(e) => setKind(e.target.value as SafetyEvent)}>
          {Object.entries(EVENTS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
        </select></label>
        {kind !== "power" && kind !== "passage" && <label className="field">Target module<select value={focus.id} onChange={(e) => { setTargetModule(e.target.value); setZoneIds([]); setDoorIds([]); setExit(""); }}>
          {modules.map((m) => <option value={m.id} key={m.id}>{moduleName(m.id)}</option>)}
        </select></label>}
      </div>
      {kind === "fire" && <label className="field">Fire room<select value={targetedRooms[0] ?? ""} onChange={(e) => setZoneIds([e.target.value])}>{zones.map((z) => <option value={z.id} key={z.id}>{z.name}</option>)}</select></label>}
      {kind === "doors" && <label className="field">Doors to fail<select multiple size={Math.min(5, Math.max(2, doors.length))} value={targetedDoors.map((d) => d.id)}
        onChange={(e) => setDoorIds(Array.from(e.target.selectedOptions, (o) => o.value))}>{doors.map((d) => <option value={d.id} key={d.id}>{d.label}</option>)}</select></label>}
      {kind === "exit" && <label className="field">Unavailable exits<select value={exitId} onChange={(e) => setExit(e.target.value)}>
        {exits.map((e, i) => <option value={e.id} key={e.id}>Opening {i + 1} · ({format(e.position.x)}, {format(e.position.y)}) m</option>)}<option value="*">All emergency exits</option>
      </select></label>}
      {kind === "passage" && <label className="field">Passage<select value={passageId} onChange={(e) => setPassage(e.target.value)}>
        {connections.map((c) => <option value={c.id} key={c.id}>{moduleName(c.from)} / {moduleName(c.to)} · {c.state}</option>)}
      </select></label>}
      <button className="btn primary" disabled={disabled} onClick={() => onCompare(event)}>Compare emergency</button>
      {comparison && <>
        <button className="btn small" onClick={onClearComparison}>Clear comparison</button>
        <div className="safety-status" role="status"><strong>Baseline {comparison.baseline.overallStatus} → Emergency {comparison.status}</strong>
          <span>{comparison.lostRoutes.length} routes lost · {comparison.alternatives.length} alternate routes</span></div>
        <dl className="safety-evidence">
          <div><dt>Routes lost</dt><dd>{names(comparison.lostRoutes)}</dd></div>
          <div><dt>Alternate routes</dt><dd>{names(comparison.alternatives)}</dd></div>
          <div><dt>Inaccessible rooms</dt><dd>{names(comparison.inaccessible)}</dd></div>
          <div><dt>Affected modules</dt><dd>{comparison.affectedModules.map(moduleName).join(", ") || "None"}</dd></div>
          <div><dt>Isolated / disconnected</dt><dd>{[...new Set([...comparison.isolated, ...comparison.disconnected])].map(moduleName).join(", ") || "None"}</dd></div>
          <div><dt>Affected pressure groups</dt><dd>{comparison.affectedPressureZones.join(", ") || "None"}</dd></div>
          <div><dt>Unavailable systems</dt><dd>{comparison.unavailableSystems.join(", ") || "None"}</dd></div>
        </dl>
        {comparison.pressure && <details open><summary>Pressure loss with and without isolation</summary>
          <p className="hint">Change from an intact run after {comparison.pressure.seconds / 60} minutes. Highlight threshold {comparison.pressure.exposureKPa} kPa.</p>
          <div className="safety-table"><table><thead><tr><th>Compartment</th><th>Current loss</th><th>With isolation</th></tr></thead><tbody>
            {comparison.pressure.current.map((r, i) => <tr key={i} className={r.lossKPa >= comparison.pressure!.exposureKPa ? "safety-exposed" : undefined}>
              <td>{moduleName(r.moduleId)} · {r.name}</td><td>{format(r.lossKPa)} kPa</td><td>{format(comparison.pressure!.isolated[i].lossKPa)} kPa</td>
            </tr>)}
          </tbody></table></div>
        </details>}
        <h4>New findings</h4>
        {comparison.findings.length ? <ul className="safety-findings">{comparison.findings.map(renderFinding)}</ul> : <p className="hint">No new audit findings.</p>}
        <p><b>Recovery</b> {comparison.recovery}</p>
      </>}
    </section>
    <EmergencyDrillPanel project={project} event={event} disabled={disabled} selectedId={selectedId} environment={environment}
      onOverlay={onDrillOverlay} onLocate={onLocateRoom} onShow3D={onShow3D} onWalkthrough={onWalkthrough} />
      </div>
    </details>
    {extra}
  </aside>;
}
