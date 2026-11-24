import { useEffect, useMemo, useRef, useState } from "react";
import { ASSUMPTIONS } from "../domain/assumptions";
import { addFloor, CONNECTION_LABEL, CONNECTION_SIZE, floorScenario, floorsOf, floorSummary, GROUND_ID, MAX_FLOORS, removeConnection, removeFloor, servedFloors, updateFloor, upsertConnection, UTILITY_KINDS, UTILITY_LABEL, validateBuilding } from "../domain/building";
import type { BuildingEgress } from "../domain/buildingEgress";
import type { ConnectionKind, HabitatScenario, UtilityKind, VerticalConnection } from "../domain/types";
import { LIMITS } from "../domain/validate";
import { newId } from "../scenarioOps";
import { NumberField } from "./NumberField";
import { PlanThumb } from "./PlanThumb";

type Props = {
  open: boolean;
  onClose: () => void;
  scenario: HabitatScenario;
  egress: BuildingEgress;
  floorId: string;
  onChange: (s: HabitatScenario) => void; // floor/connection edits (not undoable; removing asks first)
  onGoTo: (floorId: string) => void;
  onLoadDemo: () => void;
};
const KINDS: ConnectionKind[] = ["stair", "elevator", "ladder", "shaft"];

// FLOOR NAVIGATOR AND VERTICAL CONNECTIONS (M9): add/remove/rename storeys, set elevations and sizes,
// compare two storeys, and add/edit stairs, elevators, ladders and utility shafts.
export function FloorsDialog({ open, onClose, scenario: s, egress, floorId, onChange, onGoTo, onLoadDemo }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => { const d = ref.current!; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  const floors = floorsOf(s);
  const top = [...floors].reverse();
  const [compare, setCompare] = useState<string[]>([]);
  const [edit, setEdit] = useState<VerticalConnection | null>(null);
  useEffect(() => setCompare((c) => c.filter((id) => floors.some((f) => f.id === id))), [s]); // eslint-disable-line react-hooks/exhaustive-deps
  const checks = useMemo(() => (open ? validateBuilding(s) : []), [open, s]);
  const full = floors.length >= MAX_FLOORS;

  const reach = (id: string) => { const eg = egress.floors.get(id); return eg ? `${eg.reachable.size}/${floorScenario(s, id).zones.length}` : "–"; };
  const longest = (id: string) => { const eg = egress.floors.get(id); return eg?.routes.length ? `${Math.max(...eg.routes.map((r) => r.distanceM))} m` : "–"; };
  const newConnection = (): VerticalConnection => {
    const [w, l] = CONNECTION_SIZE.stair;
    const i = floors.findIndex((f) => f.id === floorId);
    const pair = floors[i + 1] ? [floors[i], floors[i + 1]] : [floors[i - 1] ?? floors[i], floors[i]];
    return { id: newId(), name: `Stair ${(s.building?.connections.length ?? 0) + 1}`, kind: "stair", rect: { x: 0, y: 0, width: w, length: l }, floorIds: pair.map((f) => f.id) };
  };
  const range = (c: VerticalConnection) => { const sf = servedFloors(s, c); return sf.length ? `${sf[0].name} → ${sf[sf.length - 1].name}` : "no storeys"; };
  const issues = (key: string) => checks.filter((f) => f.id.includes(key));

  return (
    <dialog ref={ref} className="library floors" onClose={onClose} aria-labelledby="floors-title">
      <div className="dialog-head">
        <h2 id="floors-title">Floors &amp; vertical connections</h2>
        <button className="btn ghost" onClick={onClose} aria-label="Close">✕</button>
      </div>
      <div className="lib-tools">
        <button className="btn small" disabled={full} onClick={() => onChange(addFloor(s, newId(), "above"))} title={full ? `At most ${MAX_FLOORS} storeys` : "Add an empty storey above the top one"}>+ Floor above</button>
        <button className="btn small" disabled={full} onClick={() => onChange(addFloor(s, newId(), "below"))} title={full ? `At most ${MAX_FLOORS} storeys` : "Add an empty storey below the lowest one"}>+ Floor below</button>
        <button className="btn small" onClick={onLoadDemo} title="Replace the canvas with a three-storey demo building">Load 3-deck demo</button>
      </div>
      <p className="hint">Storeys share the ground floor's origin and units (metres). Elevation is the floor surface above the ground floor; floor-to-floor height is the distance to the next storey up. The ground floor holds the exterior exit; other storeys evacuate by stairs and ladders. {floors.length}/{MAX_FLOORS} storeys.</p>

      <table className="lib-table floors-table">
        <thead><tr><th>Compare</th><th>Storey</th><th>Elevation</th><th>Clear height</th><th>Size</th><th>Rooms</th><th>Reach exit</th><th>Plan</th><th><span className="sr-only">Actions</span></th></tr></thead>
        <tbody>
          {top.map((f) => {
            const sum = floorSummary(s, f.id);
            const above = floors[floors.findIndex((x) => x.id === f.id) + 1];
            return (
              <tr key={f.id} className={f.id === floorId ? "is-open" : ""}>
                <td><input type="checkbox" checked={compare.includes(f.id)} onChange={() => setCompare((c) => (c.includes(f.id) ? c.filter((x) => x !== f.id) : [...c, f.id].slice(-2)))} aria-label={`Compare ${f.name}`} /></td>
                <td>
                  <input className="floor-name" value={f.name} maxLength={200} aria-label={`Name of ${f.name}`} onChange={(e) => onChange(updateFloor(s, f.id, { name: e.target.value }))} />
                  {f.id === floorId && <span className="tag">editing</span>}
                  <div className="hint">{above ? `floor-to-floor ${Math.round((above.elevation - f.elevation) * 100) / 100} m` : "top storey"} · {sum.connections} connection(s)</div>
                </td>
                <td>{f.isGround ? <span className="mono">0 m</span> : <NumberField label="Elevation" unit="m" value={f.elevation} min={-LIMITS.elevation} max={LIMITS.elevation} step={0.1} onCommit={(n) => onChange(updateFloor(s, f.id, { elevation: n }))} />}</td>
                <td><NumberField label="Clear height" unit="m" value={f.clearHeight} min={1} max={LIMITS.clearHeight} step={0.1} onCommit={(n) => onChange(updateFloor(s, f.id, { clearHeight: n }))} /></td>
                <td className="row2 tight">
                  <NumberField label="W" unit="m" value={f.width} min={2} max={LIMITS.habitatSide} onCommit={(n) => onChange(updateFloor(s, f.id, { width: n }))} />
                  <NumberField label="L" unit="m" value={f.length} min={2} max={LIMITS.habitatSide} onCommit={(n) => onChange(updateFloor(s, f.id, { length: n }))} />
                </td>
                <td className="mono">{sum.zones}<div className="hint">{sum.occupied}/{sum.floorArea} m²</div></td>
                <td className="mono">{reach(f.id)}</td>
                <td className="floor-thumb"><PlanThumb scenario={floorScenario(s, f.id)} /></td>
                <td className="row-actions">
                  <button className="btn small" onClick={() => { onGoTo(f.id); onClose(); }}>Edit</button>
                  {!f.isGround && <button className="btn small danger" onClick={() => { if (confirm(`Remove “${f.name}” and its ${sum.zones} room(s)? Connections lose this storey. This is not undoable (use the layout's last save to recover).`)) onChange(removeFloor(s, f.id)); }}>Remove</button>}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>

      {compare.length === 2 ? (
        <section className="floor-compare" aria-label="Storey comparison">
          <h3>Compare storeys</h3>
          <div className="thumbs two">
            {compare.map((id) => { const f = floors.find((x) => x.id === id)!; return <figure key={id}><PlanThumb scenario={floorScenario(s, id)} /><figcaption>{f.name} · {f.elevation} m</figcaption></figure>; })}
          </div>
          <table className="cmp-table">
            <thead><tr><th>Metric</th>{compare.map((id) => <th key={id}>{floors.find((f) => f.id === id)!.name}</th>)}</tr></thead>
            <tbody>
              {([["Rooms", (id: string) => floorSummary(s, id).zones], ["Occupied area", (id: string) => `${floorSummary(s, id).occupied} m²`], ["Floor area", (id: string) => `${floorSummary(s, id).floorArea} m²`], ["Rooms reaching the exit", reach], ["Longest route to exit", longest], ["Vertical connections", (id: string) => floorSummary(s, id).connections]] as const).map(([label, fn]) => (
                <tr key={label}><td>{label}</td>{compare.map((id) => <td key={id} className="mono">{fn(id)}</td>)}</tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : <p className="empty">Tick two storeys to compare them side by side.</p>}

      <h3>Vertical connections</h3>
      <p className="hint">Stairs and emergency ladders are evacuation routes (prototype costs: {ASSUMPTIONS.stairDistancePerMetre} m / {ASSUMPTIONS.ladderDistancePerMetre} m of walking per metre climbed). Elevators and utility shafts are never evacuation routes and block the floor they stand on. A connection has the same footprint on every storey it serves.</p>
      {!s.building?.connections.length ? <p className="empty">No vertical connections yet.</p> : (
        <table className="lib-table">
          <thead><tr><th>Name</th><th>Type</th><th>Storeys</th><th>Footprint</th><th>Utilities</th><th>Checks</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>
            {s.building.connections.map((c) => {
              const bad = issues(c.id);
              return (
                <tr key={c.id}>
                  <td>{c.name}</td>
                  <td>{CONNECTION_LABEL[c.kind]}</td>
                  <td>{range(c)}</td>
                  <td className="mono">x {c.rect.x}, y {c.rect.y} · {c.rect.width} × {c.rect.length} m</td>
                  <td>{c.utilities?.map((u) => UTILITY_LABEL[u]).join(", ") || "–"}</td>
                  <td>{bad.length ? <span className="status-badge small unsafe" title={bad.map((b) => b.title).join("\n")}>{bad.length} issue(s)</span> : <span className="status-badge small safe">OK</span>}</td>
                  <td className="row-actions">
                    <button className="btn small" onClick={() => setEdit(c)}>Edit</button>
                    <button className="btn small danger" onClick={() => { if (confirm(`Delete “${c.name}”?`)) onChange(removeConnection(s, c.id)); }}>Delete</button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
      {floors.length < 2 ? <p className="hint">Add a second storey to connect floors.</p> : !edit && <button className="btn small" onClick={() => setEdit(newConnection())}>+ Add connection</button>}
      {edit && <ConnectionForm s={s} value={edit} onCancel={() => setEdit(null)} onSave={(c) => { onChange(upsertConnection(s, c)); setEdit(null); }} />}

      <h3>Consistency checks</h3>
      <p className="hint">Rule-based checks of the floor and connection geometry (prototype). They are not structural, load or pressure calculations and do not certify anything.</p>
      {!checks.length ? <p className="ok-box">No floor or connection issues found.</p> : (
        <ul className="checks">{checks.map((f) => <li key={f.id} className={`sev-${f.severity}`}><b>{f.severity === "error" ? "Error" : "Warning"} · {f.ruleId}</b> {f.title}. <span className="hint">{f.recommendation}</span></li>)}</ul>
      )}
    </dialog>
  );
}

function ConnectionForm({ s, value, onSave, onCancel }: { s: HabitatScenario; value: VerticalConnection; onSave: (c: VerticalConnection) => void; onCancel: () => void }) {
  const [c, setC] = useState(value);
  const floors = floorsOf(s);
  const served = floors.filter((f) => c.floorIds.includes(f.id));
  const lo = served[0]?.id ?? floors[0].id, hi = served[served.length - 1]?.id ?? floors[0].id;
  // A connection always serves a continuous range of storeys (from–to), never skipping one.
  const setRange = (from: string, to: string) => {
    let i = floors.findIndex((f) => f.id === from), j = floors.findIndex((f) => f.id === to);
    if (i > j) [i, j] = [j, i];
    setC({ ...c, floorIds: floors.slice(i, j + 1).map((f) => f.id) });
  };
  const setKind = (kind: ConnectionKind) => { const [w, l] = CONNECTION_SIZE[kind]; setC({ ...c, kind, rect: { ...c.rect, width: w, length: l }, utilities: kind === "shaft" ? c.utilities ?? ["power"] : undefined }); };
  const toggleUtility = (u: UtilityKind) => setC({ ...c, utilities: c.utilities?.includes(u) ? c.utilities.filter((x) => x !== u) : [...(c.utilities ?? []), u] });
  const ground = floors.find((f) => f.id === GROUND_ID)!;
  return (
    <form className="conn-form" onSubmit={(e) => { e.preventDefault(); onSave({ ...c, name: c.name.trim() || CONNECTION_LABEL[c.kind] }); }} aria-label="Vertical connection">
      <div className="row3">
        <label className="field"><span className="field-label">Name</span><input value={c.name} maxLength={200} onChange={(e) => setC({ ...c, name: e.target.value })} /></label>
        <label className="field"><span className="field-label">Type</span>
          <select value={c.kind} onChange={(e) => setKind(e.target.value as ConnectionKind)}>{KINDS.map((k) => <option key={k} value={k}>{CONNECTION_LABEL[k]}</option>)}</select>
        </label>
        <label className="field"><span className="field-label">From storey</span>
          <select value={lo} onChange={(e) => setRange(e.target.value, hi)}>{floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        </label>
        <label className="field"><span className="field-label">To storey</span>
          <select value={hi} onChange={(e) => setRange(lo, e.target.value)}>{floors.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>
        </label>
      </div>
      <div className="row3">
        <NumberField label="X" unit="m" value={c.rect.x} min={0} max={LIMITS.habitatSide} onCommit={(n) => setC({ ...c, rect: { ...c.rect, x: n } })} />
        <NumberField label="Y" unit="m" value={c.rect.y} min={0} max={LIMITS.habitatSide} onCommit={(n) => setC({ ...c, rect: { ...c.rect, y: n } })} />
        <NumberField label="Width" unit="m" value={c.rect.width} min={0.5} max={10} onCommit={(n) => setC({ ...c, rect: { ...c.rect, width: n } })} />
        <NumberField label="Length" unit="m" value={c.rect.length} min={0.5} max={10} onCommit={(n) => setC({ ...c, rect: { ...c.rect, length: n } })} />
      </div>
      {c.kind === "shaft" && (
        <fieldset className="utilities"><legend>Utilities carried</legend>
          {UTILITY_KINDS.map((u) => <label key={u} className="toggle"><input type="checkbox" checked={!!c.utilities?.includes(u)} onChange={() => toggleUtility(u)} /> {UTILITY_LABEL[u]}</label>)}
        </fieldset>
      )}
      <p className="hint">Footprint in metres from the top-left corner ({ground.width} × {ground.length} m on the ground floor). {served.length < 2 ? "Choose two different storeys." : `Serves ${served.length} storeys.`}</p>
      <div className="row-actions">
        <button className="btn small primary" type="submit" disabled={served.length < 2}>Save connection</button>
        <button className="btn small" type="button" onClick={onCancel}>Cancel</button>
      </div>
    </form>
  );
}
