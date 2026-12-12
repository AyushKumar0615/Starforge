import { ASSUMPTIONS } from "../domain/assumptions";
import { defaultDoor } from "../domain/egress";
import type { DoorState, HabitatScenario, Rect, Side, ZoneType } from "../domain/types";
import { ZONE_TYPES } from "../domain/types";
import { LIMITS } from "../domain/validate";
import { exitSpec, placeExit, type Wall } from "../scenarioOps";
import { ZONE_META } from "../zoneMeta";
import { HullPicker } from "./HullPicker";
import { NumberField } from "./NumberField";

type Props = {
  scenario: HabitatScenario;
  onChange: (s: HabitatScenario) => void;
  onAddZone: (t: ZoneType) => void;
  canAdd: boolean;
  selectedId: string | null;
  onRectChange: (id: string, r: Rect) => void;
  onDelete: (id: string) => void;
  onLoadExample?: (s: HabitatScenario) => void; // real-world hull examples (replace the whole layout)
  storeyName?: string; // M9: set when the layout has several storeys; size/height/exit fields then apply to this storey
};

export function ScenarioPanel({ scenario: s, onChange, onAddZone, canAdd, selectedId, onRectChange, onDelete, storeyName, onLoadExample }: Props) {
  // Upper storeys have no exterior exit (they evacuate by stairs and ladders).
  const ex = s.exits.length ? exitSpec(s) : null;
  const setHabitat = (patch: Partial<HabitatScenario["habitat"]>) => {
    const next = { ...s, habitat: { ...s.habitat, ...patch } };
    onChange({ ...next, exits: ex ? placeExit(next, ex.wall, ex.offset, ex.width) : [] });
  };
  const zone = s.zones.find((z) => z.id === selectedId);
  // Door centre as the engine uses it: clamped so the opening stays on the side (e.g. after a resize).
  const horizontalDoor = zone?.door?.side === "north" || zone?.door?.side === "south";
  const doorSide = zone ? (horizontalDoor ? zone.rect.width : zone.rect.length) : 0;
  const doorHalf = Math.min(zone?.door?.width ?? ASSUMPTIONS.doorWidth, doorSide) / 2;
  const doorCentre = zone?.door ? Math.round(Math.min(Math.max(zone.door.offset, doorHalf), doorSide - doorHalf) * 100) / 100 : 0;
  const updateZone = (patch: Partial<NonNullable<typeof zone>>) => onChange({ ...s, zones: s.zones.map((z) => (z.id === selectedId ? { ...z, ...patch } : z)) });

  return (
    <aside className="panel left" aria-label="Scenario and zones">
      <section>
        <h2>Mission scenario</h2>
        <label className="field"><span className="field-label">Scenario name</span>
          <input value={s.name} maxLength={LIMITS.textLength} onChange={(e) => onChange({ ...s, name: e.target.value })} />
        </label>
        <div className="row2">
          <NumberField label="Crew" value={s.crewSize} integer min={1} max={100} onCommit={(n) => onChange({ ...s, crewSize: n })} />
          <NumberField label="Mission" unit="days" value={s.missionDurationDays} min={1} max={10000} step={1} onCommit={(n) => onChange({ ...s, missionDurationDays: n })} />
        </div>
        <div className="row3">
          <NumberField label="Width" unit="m" value={s.habitat.width} min={2} max={60} onCommit={(n) => setHabitat({ width: n })} />
          <NumberField label="Length" unit="m" value={s.habitat.length} min={2} max={60} onCommit={(n) => setHabitat({ length: n })} />
          <NumberField label="Height" unit="m" value={s.habitat.clearHeight} min={1} max={20} step={0.1} onCommit={(n) => setHabitat({ clearHeight: n })} />
        </div>
        <p className="hint">{storeyName ? <>Width, length and height of <b>{storeyName}</b>. All storeys share the ground floor's origin (top-left corner). </> : null}{s.hull ? "The plan is the flat deck inside the shell." : "Shape: rectangular box."} Units are metres; origin is the top-left corner.</p>
        <HullPicker scenario={s} onChange={onChange} onLoadExample={onLoadExample} upperStorey={!!storeyName && !s.exits.length} />
        <h3>Emergency exit</h3>
        {!ex ? <p className="hint">{storeyName} has no exterior exit: its rooms evacuate by stairs and emergency ladders to the ground floor exit (Floors…).</p> : <div className="row3">
          <label className="field"><span className="field-label">Wall</span>
            <select value={ex.wall} onChange={(e) => onChange({ ...s, exits: placeExit(s, e.target.value as Wall, ex.offset, ex.width) })}>
              <option value="north">North</option><option value="south">South</option><option value="west">West</option><option value="east">East</option>
            </select>
          </label>
          <NumberField label="Centre at" unit="m" value={ex.offset} min={ex.width / 2} max={(ex.wall === "west" || ex.wall === "east" ? s.habitat.length : s.habitat.width) - ex.width / 2} onCommit={(n) => onChange({ ...s, exits: placeExit(s, ex.wall, n, ex.width) })} />
          <NumberField label="Width" unit="m" value={ex.width} min={0.5} max={10} onCommit={(n) => onChange({ ...s, exits: placeExit(s, ex.wall, ex.offset, n) })} />
        </div>}
      </section>

      <section>
        <h2>Add zone</h2>
        <div className="palette">
          {ZONE_TYPES.map((t) => (
            <button key={t} className="palette-btn" disabled={!canAdd} onClick={() => onAddZone(t)} title={`Add a ${ZONE_META[t].label} zone`}>
              <span className="swatch" style={{ background: ZONE_META[t].color }}>{ZONE_META[t].code}</span>+ {ZONE_META[t].label}
            </button>
          ))}
        </div>
        {!canAdd && <p className="hint">Zone limit reached ({LIMITS.zones}). Delete a zone to add another.</p>}
      </section>

      <section>
        <h2>Selected zone</h2>
        {!zone ? <p className="empty">Click a zone on the canvas to edit it. Drag to move, drag the corner handle to resize. Keyboard: Tab to a zone, arrows move, Shift+arrows resize, Delete removes.</p> : (
          <div className="inspector">
            <label className="field"><span className="field-label">Name</span><input value={zone.name} maxLength={LIMITS.textLength} onChange={(e) => updateZone({ name: e.target.value })} /></label>
            <label className="field"><span className="field-label">Type</span>
              <select value={zone.type} onChange={(e) => updateZone({ type: e.target.value as ZoneType })}>
                {ZONE_TYPES.map((t) => <option key={t} value={t}>{ZONE_META[t].label}</option>)}
              </select>
            </label>
            <div className="row2">
              <label className="field"><span className="field-label">Door side</span>
                <select value={zone.door?.side ?? ""} onChange={(e) => updateZone({ door: e.target.value ? { ...zone.door, ...defaultDoor(zone.rect, e.target.value as Side) } : undefined })}>
                  <option value="">Not set (any side)</option><option value="north">North</option><option value="south">South</option><option value="west">West</option><option value="east">East</option>
                </select>
              </label>
              {zone.door ? (
                <NumberField label={horizontalDoor ? "Door centre from left" : "Door centre from top"} unit="m" value={doorCentre} min={doorHalf} max={doorSide - doorHalf}
                  onCommit={(n) => updateZone({ door: { ...zone.door!, offset: n } })} />
              ) : <p className="hint">Without a door the route may leave from any side (older layouts).</p>}
            </div>
            {zone.door && (
              <div className="row2">
                <NumberField label="Door clear width" unit="m" value={zone.door.width ?? ASSUMPTIONS.doorWidth} min={0.5} max={Math.min(3, doorSide)} step={0.05}
                  onCommit={(n) => updateZone({ door: { ...zone.door!, width: n } })} />
                <label className="field"><span className="field-label">Door in an emergency</span>
                  <select value={zone.door.state ?? "normal"} onChange={(e) => { const { state: _s, ...d } = zone.door!; updateZone({ door: e.target.value === "normal" ? d : { ...d, state: e.target.value as DoorState } }); }}>
                    <option value="normal">Normal (opens)</option><option value="self-closing">Self-closing (+{ASSUMPTIONS.selfClosingDelay} s)</option><option value="locked">Locked (no evacuation)</option>
                  </select>
                </label>
              </div>
            )}
            <div className="row2">
              <NumberField label="X" unit="m" value={zone.rect.x} min={-1000} max={1000} onCommit={(n) => onRectChange(zone.id, { ...zone.rect, x: n })} />
              <NumberField label="Y" unit="m" value={zone.rect.y} min={-1000} max={1000} onCommit={(n) => onRectChange(zone.id, { ...zone.rect, y: n })} />
              <NumberField label="Width" unit="m" value={zone.rect.width} min={0.5} max={100} onCommit={(n) => onRectChange(zone.id, { ...zone.rect, width: n })} />
              <NumberField label="Length" unit="m" value={zone.rect.length} min={0.5} max={100} onCommit={(n) => onRectChange(zone.id, { ...zone.rect, length: n })} />
            </div>
            <label className="toggle lock-toggle"><input type="checkbox" checked={!!zone.locked} onChange={(e) => updateZone({ locked: e.target.checked || undefined })} /> Locked: the optimizer never changes this zone</label>
            <label className="field"><span className="field-label">Notes</span><textarea rows={2} value={zone.notes ?? ""} maxLength={LIMITS.textLength} onChange={(e) => updateZone({ notes: e.target.value })} /></label>
            <button className="btn danger" onClick={() => onDelete(zone.id)}>Delete zone</button>
          </div>
        )}
      </section>
    </aside>
  );
}
