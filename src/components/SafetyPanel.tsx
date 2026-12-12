import { useState, type ReactNode } from "react";
import { allZones } from "../domain/building";
import { modulesOf } from "../domain/modules";
import { categoryOf, compareEmergency } from "../safety/resilience";
import type { structuralSafety } from "../domain/structuralSafety";
import type { AuditResult, Finding, HabitatScenario, Point, SafetyCategory, Severity } from "../domain/types";
import { FindingItem, formatNumber as format, severityLabel } from "./safety/FindingItem";
import type { pressureSafety } from "../sim/pressureSafety";
import { ASSUMPTIONS } from "../domain/assumptions";
import { NumberField } from "./NumberField";

export type SafetyComparison = ReturnType<typeof compareEmergency>;
const categories: SafetyCategory[] = ["Structural Integrity", "Pressure Integrity", "Emergency Evacuation", "Module Connectivity", "Life Support"];

type Props = {
  project: HabitatScenario;
  view: HabitatScenario;
  moduleId: string;
  floorId: string;
  result: AuditResult | null;
  stale: boolean;
  running: boolean;
  onRun: () => void;
  onFinding: (finding: Finding) => void;
  onEmergency?: () => void;
  /** Structural and pressure results, computed once by the application for the safety panel and the inspector. */
  engineering: { structure: ReturnType<typeof structuralSafety>; pressure: ReturnType<typeof pressureSafety> };
  onSupports: (supports: Point[] | undefined) => void;
  extra?: ReactNode; // M19–M21: thresholds and stress tests, rendered at the end
};

export function SafetyPanel({ project, view, moduleId, floorId, result, stale, running, onRun, onFinding, onEmergency, onSupports, engineering, extra }: Props) {
  const [severity, setSeverity] = useState<Severity | "all">("all");
  const [category, setCategory] = useState<SafetyCategory | "all">("all");
  const modules = modulesOf(project);
  const { pressure, structure } = engineering;
  const moduleName = (id: string) => modules.find((m) => m.id === id)?.name || id;
  const floor = structure.floors.find((f) => f.moduleId === moduleId && f.floorId === floorId);
  const findings = result?.findings.filter(categoryOf) ?? [];
  const visible = findings.filter((f) => (severity === "all" || f.severity === severity) && (category === "all" || categoryOf(f) === category));
  const count = (type: Severity) => result?.findings.filter((f) => f.severity === type).length ?? 0;
  const roomNames = new Map(allZones(project).map((z) => [z.id, z.name]));
  const names = (ids: string[]) => ids.map((id) => roomNames.get(id) ?? id).join(", ") || "None";
  return <aside className="panel right safety-panel" role="tabpanel" aria-labelledby="tab-safety">
    <section>
      <h2>Habitat safety</h2>
      <p className="hint">Preliminary layout screening: findings, floor loading and pressure networks. Structural thresholds and life-support coefficients are prototype assumptions.</p>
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
      <p className="hint">Layout score {result ? `${result.score}/100` : "pending"}. Structural, pressure and module findings cost points in the Structure & pressure category, and the score is capped at {ASSUMPTIONS.unsafeScoreCap} while the status is unsafe. Emergency simulation results change the scenario status, not the layout score.</p>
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
      {visible.length ? <ul className="safety-findings">{visible.map((f) => <FindingItem key={f.id} f={f} project={project} roomName={(id) => roomNames.get(id) ?? id} onFinding={onFinding} />)}</ul> : <p className="hint">{result ? "No findings match these filters." : "Run safety analysis to review findings."}</p>}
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

    <section className="safety-next">
      <p className="hint">Emergency comparisons and timed drills (fire, pressure loss, blocked exits, failed passages and doors, power loss) are in <b>Emergency Simulation</b>.</p>
      {onEmergency && <button className="btn small" onClick={onEmergency}>Open Emergency Simulation</button>}
    </section>
    {extra}
  </aside>;
}
