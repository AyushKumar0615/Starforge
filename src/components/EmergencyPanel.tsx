import { allZones } from "../domain/building";
import { EVENTS, type Emergency, type SafetyEvent } from "../safety/resilience";
import type { Finding, HabitatScenario } from "../domain/types";
import { EmergencyDrillPanel, type DrillOverlay } from "./EmergencyDrillPanel";
import { FindingItem, formatNumber } from "./safety/FindingItem";
import { useEmergencySetup } from "./safety/useEmergencySetup";
import type { SafetyComparison } from "./SafetyPanel";
import type { Environment } from "../sim/lifeSupport";

type Props = {
  hidden: boolean;
  project: HabitatScenario;
  moduleId: string;
  selectedId: string | null;
  comparison: SafetyComparison | null;
  onCompare: (event: Emergency) => void;
  onClearComparison: () => void;
  onFinding: (finding: Finding) => void;
  onDrillOverlay: (overlay: DrillOverlay | null) => void;
  onLocateRoom: (id: string) => void;
  onShow3D: () => void;
  onWalkthrough?: () => void; // opens the 3D evacuation walk-through
  environment?: Environment; // surroundings used by the drill (default orbit)
};

/**
 * Emergency Simulation workspace: the static emergency comparison and the timed drill, both driven by the
 * same emergency setup (src/components/safety/useEmergencySetup.ts). Moved unchanged from the Safety panel.
 */
export function EmergencyPanel({ hidden, project, moduleId, selectedId, comparison, onCompare, onClearComparison, onFinding, onDrillOverlay, onLocateRoom, onShow3D, onWalkthrough, environment }: Props) {
  const { kind, setKind, modules, focus, zones, targetedRooms, setZoneIds, doors, targetedDoors, setDoorIds, connections, passageId, setPassage, exits, exitId, setExit, disabled, event, chooseModule } = useEmergencySetup(project, moduleId, selectedId);
  const moduleName = (id: string) => modules.find((m) => m.id === id)?.name || id;
  const roomNames = new Map(allZones(project).map((z) => [z.id, z.name]));
  const roomName = (id: string) => roomNames.get(id) ?? id;
  const names = (ids: string[]) => ids.map(roomName).join(", ") || "None";
  return <aside className="panel right safety-panel emergency-panel" hidden={hidden} aria-label="Emergency Simulation">
  <h2>Emergency simulation</h2>
  <section>
    <h3>Emergency comparison</h3>
    <p className="hint">Compares the habitat with and without one emergency: routes lost or rerouted, rooms cut off, affected modules, pressure groups and systems, and new findings. Prototype screening, not a certified analysis.</p>
    <div className="row2">
      <label className="field">Emergency condition<select value={kind} onChange={(e) => setKind(e.target.value as SafetyEvent)}>
        {Object.entries(EVENTS).map(([key, label]) => <option value={key} key={key}>{label}</option>)}
      </select></label>
      {kind !== "power" && kind !== "passage" && <label className="field">Target module<select value={focus.id} onChange={(e) => chooseModule(e.target.value)}>
        {modules.map((m) => <option value={m.id} key={m.id}>{moduleName(m.id)}</option>)}
      </select></label>}
    </div>
    {kind === "fire" && <label className="field">Fire room<select value={targetedRooms[0] ?? ""} onChange={(e) => setZoneIds([e.target.value])}>{zones.map((z) => <option value={z.id} key={z.id}>{z.name}</option>)}</select></label>}
    {kind === "doors" && <label className="field">Doors to fail<select multiple size={Math.min(5, Math.max(2, doors.length))} value={targetedDoors.map((d) => d.id)}
      onChange={(e) => setDoorIds(Array.from(e.target.selectedOptions, (o) => o.value))}>{doors.map((d) => <option value={d.id} key={d.id}>{d.label}</option>)}</select></label>}
    {kind === "exit" && <label className="field">Unavailable exits<select value={exitId} onChange={(e) => setExit(e.target.value)}>
      {exits.map((e, i) => <option value={e.id} key={e.id}>Opening {i + 1} · ({formatNumber(e.position.x)}, {formatNumber(e.position.y)}) m</option>)}<option value="*">All emergency exits</option>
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
            <td>{moduleName(r.moduleId)} · {r.name}</td><td>{formatNumber(r.lossKPa)} kPa</td><td>{formatNumber(comparison.pressure!.isolated[i].lossKPa)} kPa</td>
          </tr>)}
        </tbody></table></div>
      </details>}
      <h4>New findings</h4>
      {comparison.findings.length ? <ul className="safety-findings">{comparison.findings.map((f) => <FindingItem key={f.id} f={f} project={project} roomName={roomName} onFinding={onFinding} />)}</ul> : <p className="hint">No new audit findings.</p>}
      <p><b>Recovery</b> {comparison.recovery}</p>
    </>}
  </section>
  <section>
    <h3>Timed drill</h3>
    <EmergencyDrillPanel project={project} event={event} disabled={disabled} selectedId={selectedId} environment={environment}
      onOverlay={onDrillOverlay} onLocate={onLocateRoom} onShow3D={onShow3D} onWalkthrough={onWalkthrough} />
  </section>
  </aside>;
}
