import { contains, openingsOverlap, radialAngle, radialPoint } from "../domain/envelope";
import { EntranceEditor } from "./EntranceEditor";
import { ASSUMPTIONS } from "../domain/assumptions";
import { defaultDoor, doorSegment, roomDoors } from "../domain/egress";
import type { Exit, Door, DoorState, HabitatScenario, Rect, Side, ZoneType } from "../domain/types";
import { ZONE_TYPES } from "../domain/types";
import { LIMITS } from "../domain/validate";
import { exitSpec, newId, placeExit } from "../scenarioOps";
import { ZONE_META } from "../zoneMeta";
import { HullPicker } from "./HullPicker";
import { isRound } from "../domain/hull";
import { NumberField } from "./NumberField";
import { TextField } from "./TextField";

type Props = {
  reservedOpenings?: Exit[];
  scenario: HabitatScenario;
  onChange: (s: HabitatScenario) => void;
  onAddZone: (t: ZoneType) => void;
  canAdd: boolean;
  upperStorey?: boolean;
  moduleSelected?: boolean;
  moduleControls?: React.ReactNode;
  onLoadExample?: (s: HabitatScenario) => void; // real-world hull examples (replace the whole layout)
  storeyName?: string; // M9: set when the layout has several storeys; size/height/exit fields then apply to this storey
};

export function ScenarioPanel({ scenario: s, onChange, onAddZone, canAdd, storeyName, upperStorey, moduleSelected, moduleControls, reservedOpenings, onLoadExample }: Props) {
  const setHabitat = (patch: Partial<HabitatScenario["habitat"]>) => {
    const habitat = { ...s.habitat, ...patch };
    if (habitat.shape === "cylinder") habitat.length = habitat.width;
    const changedShape = habitat.shape !== s.habitat.shape;
    const zones = [...s.zones, ...(s.building?.floors.flatMap((f) => f.zones) ?? [])];
    const invalidates = zones.some((z) => !contains(habitat, z.rect))
      || s.building?.connections.some((c) => !contains(habitat, c.rect));
    if (changedShape && invalidates && !confirm("Some rooms or stair footprints will extend beyond the new hull. Keep them in place and switch shape?")) return;
    if (!changedShape && habitat.shape === "cylinder" && habitat.width !== s.habitat.width && invalidates) {
      alert("Move or resize the rooms and stairs before reducing the diameter.");
      return;
    }
    // Keep the curved shell consistent with the footprint: a horizontal tube needs a rectangular deck, a dome or
    // inflatable shell needs the circular one (and follows its diameter).
    const hull = !s.hull ? undefined
      : habitat.shape === "cylinder" ? (isRound(s.hull) ? { ...s.hull, diameter: habitat.width } : undefined)
      : isRound(s.hull) ? undefined : s.hull;
    const { hull: _old, ...rest } = s;
    const next = { ...rest, habitat, ...(hull ? { hull } : {}) };
    const exits = s.exits.map((e) => {
      const width = Math.min(habitat.width, e.width);
      const adjusted = { ...e, height: e.height === undefined ? undefined : Math.min(e.height, habitat.clearHeight) };
      if (habitat.shape === "cylinder") return { ...adjusted, width, position: radialPoint(habitat, radialAngle(s.habitat, e.position)) };
      const spec = exitSpec(s, e);
      return placeExit({ ...next, exits: [adjusted] }, spec.wall, spec.offset, spec.width)[0];
    });
    if (exits.some((exit, i) => exits.slice(0, i).some((other) => openingsOverlap(habitat, exit, other)))) {
      alert("Move or narrow the exterior entrances before applying this hull change.");
      return;
    }
    onChange({ ...next, exits });
  };
  return (
    <aside className="panel left" aria-label="Scenario and zones">
      <details className="disclosure" open>
        <summary>Add zone{!canAdd && <span className="count warn">limit reached</span>}</summary>
        <div className="disclosure-body">
        <div className="palette">
          {ZONE_TYPES.map((t) => (
            <button key={t} className="palette-btn" disabled={!canAdd} onClick={() => onAddZone(t)} title={`Add a ${ZONE_META[t].label} zone`}>
              <span className="swatch" style={{ background: ZONE_META[t].color }}>{ZONE_META[t].code}</span>{ZONE_META[t].label}
            </button>
          ))}
        </div>
        {!canAdd && <p className="hint">Zone limit reached ({LIMITS.zones}). Delete a zone to add another.</p>}
        <p className="hint">Click a room on the plan to edit it in <b>Properties</b>. Drag to move, drag the corner handle to resize.</p>
        </div>
      </details>
      <details className="disclosure" open>
        <summary>{moduleSelected ? "Module layout" : "Habitat"}{storeyName && <span className="count">{storeyName}</span>}</summary>
        <div className="disclosure-body">
        <label className="field"><span className="field-label">{moduleSelected ? "Module name" : "Scenario name"}</span>
          <input value={s.name} maxLength={LIMITS.textLength} onChange={(e) => onChange({ ...s, name: e.target.value })} />
        </label>
        <div className="row2">
          <NumberField label="Crew" value={s.crewSize} integer min={1} max={100} onCommit={(n) => onChange({ ...s, crewSize: n })} />
          <NumberField label="Mission" unit="days" value={s.missionDurationDays} min={1} max={10000} step={1} onCommit={(n) => onChange({ ...s, missionDurationDays: n })} />
        </div>
        {!upperStorey && <label className="field">Habitat geometry
          <select value={s.habitat.shape} onChange={(e) => setHabitat({ shape: e.target.value as HabitatScenario["habitat"]["shape"] })}>
            <option value="rectangle">Rectangular</option><option value="cylinder">Circular (round module)</option>
          </select>
        </label>}
        <div className="row3">
          {(!upperStorey || s.habitat.shape === "rectangle") && <NumberField label={s.habitat.shape === "cylinder" ? "Internal diameter" : "Width"} unit="m" value={s.habitat.width} min={2} max={60} onCommit={(n) => setHabitat({ width: n })} />}
          {s.habitat.shape === "rectangle" && <NumberField label="Length" unit="m" value={s.habitat.length} min={2} max={60} onCommit={(n) => setHabitat({ length: n })} />}
          <NumberField label="Internal clear height" unit="m" value={s.habitat.clearHeight} min={1} max={20} step={0.1} onCommit={(n) => setHabitat({ clearHeight: n })} />
          {!upperStorey && <NumberField label="Structural wall thickness" unit="m" value={s.habitat.wallThickness ?? 0.18} min={0} max={2} step={0.01} onCommit={(wallThickness) => setHabitat({ wallThickness })} />}
          {!upperStorey && <NumberField label="New storey floor pitch" unit="m" value={s.habitat.floorPitch ?? s.habitat.clearHeight + 0.4} min={s.habitat.clearHeight + 0.1} max={25} step={0.1} onCommit={(floorPitch) => setHabitat({ floorPitch })} />}
        </div>
        {upperStorey && <p className="hint">{storeyName} evacuates through the ground storey via stairs or ladders.</p>}
        {!moduleSelected && <HullPicker scenario={s} onChange={onChange} onLoadExample={onLoadExample} upperStorey={!!upperStorey} />}
        </div>
      </details>
      {!upperStorey && <details className="disclosure">
        <summary>Entrances<span className="count">{s.exits.length}</span></summary>
        <div className="disclosure-body"><EntranceEditor reserved={reservedOpenings} scenario={s} onChange={onChange} /></div>
      </details>}
      {moduleControls && <details className="disclosure">
        <summary>Modules</summary>
        <div className="disclosure-body">{moduleControls}</div>
      </details>}
    </aside>
  );
}

type InspectorProps = {
  scenario: HabitatScenario;
  selectedId: string | null;
  onChange: (s: HabitatScenario) => void;
  onRectChange: (id: string, r: Rect) => void;
  onDelete: (id: string) => void;
};

/** The selected-zone inspector, shown in the Habitat Designer's Properties tab. */
export function ZoneInspector({ scenario: s, selectedId, onChange, onRectChange, onDelete }: InspectorProps) {
  const zone = s.zones.find((z) => z.id === selectedId);
  // Door centre as the engine uses it: clamped so the opening stays on the side (e.g. after a resize).
  const horizontalDoor = zone?.door?.side === "north" || zone?.door?.side === "south";
  const doorSide = zone ? (horizontalDoor ? zone.rect.width : zone.rect.length) : 0;
  const doorHalf = Math.min(zone?.door?.width ?? ASSUMPTIONS.doorWidth, doorSide) / 2;
  const doorCentre = zone?.door ? Math.round(Math.min(Math.max(zone.door.offset, doorHalf), doorSide - doorHalf) * 100) / 100 : 0;
  const updateZone = (patch: Partial<NonNullable<typeof zone>>) => onChange({ ...s, zones: s.zones.map((z) => (z.id === selectedId ? { ...z, ...patch } : z)) });

  return (
      <section className="inspector-panel">
        <h2>{zone ? `${ZONE_META[zone.type].label} · ${zone.name || "Unnamed room"}` : "Properties"}</h2>
        {!zone ? <div className="empty-state"><p className="empty">No room selected.</p><p className="hint">Click a room on the plan to edit its name, type, doors, size and equipment. Drag to move, drag the corner handle to resize. Keyboard: Tab to a room, arrows move, Shift+arrows resize, Delete removes.</p></div> : (
          <div className="inspector">
            <TextField key={zone.id} label="Name" value={zone.name} maxLength={LIMITS.textLength} required onCommit={(name) => updateZone({ name })} />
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
                    <option value="normal">Normal (opens)</option><option value="self-closing">Self-closing (+{ASSUMPTIONS.selfClosingDelay} s)</option>{["open", "closed", "locked", "disabled", "failed"].map((state) => <option key={state}>{state}</option>)}
                  </select>
                </label>
              </div>
            )}
            {zone.additionalDoors?.map((door, index) => {
              const wallLength = door.side === "north" || door.side === "south" ? zone.rect.width : zone.rect.length;
              const width = Math.min(door.width ?? ASSUMPTIONS.doorWidth, wallLength);
              const updateDoor = (patch: Partial<Door>) => {
                const next = { ...door, ...patch };
                const segment = doorSegment(zone.rect, next);
                const coordinate = next.side === "north" || next.side === "south" ? "x" : "y";
                if (roomDoors(zone).some((other) => {
                  if (other === door || other.side !== next.side) return false;
                  const range = doorSegment(zone.rect, other);
                  return Math.min(segment[1][coordinate], range[1][coordinate]) > Math.max(segment[0][coordinate], range[0][coordinate]);
                })) { alert("This opening overlaps another door on the same wall."); return; }
                updateZone({ additionalDoors: zone.additionalDoors!.map((entry) => entry === door ? next : entry) });
              };
              return <details key={door.id}>
                <summary>Internal door {index + 2} · {door.side} · {door.state ?? "open"}</summary>
                <div className="row2">
                  <label className="field">Wall<select value={door.side} onChange={(e) => updateDoor(defaultDoor(zone.rect, e.target.value as Side))}>
                    {["north", "south", "east", "west"].map((side) => <option key={side}>{side}</option>)}
                  </select></label>
                  <NumberField label="Centre at" value={Math.max(width / 2, Math.min(wallLength - width / 2, door.offset))} unit="m" min={width / 2} max={wallLength - width / 2} onCommit={(offset) => updateDoor({ offset })} />
                  <NumberField label="Clear width" value={width} unit="m" min={0.5} max={Math.min(3, wallLength)} onCommit={(width) => updateDoor({ width })} />
                  <NumberField label="Clear height" value={door.height ?? Math.min(2, s.habitat.clearHeight)} unit="m" min={0.1} max={s.habitat.clearHeight} onCommit={(height) => updateDoor({ height })} />
                  <label className="field">Door state<select value={door.state ?? "open"} onChange={(e) => updateDoor({ state: e.target.value as DoorState })}>
                    {["open", "self-closing", "closed", "locked", "disabled", "failed"].map((state) => <option key={state}>{state}</option>)}
                  </select></label>
                </div>
                <button className="btn small" onClick={() => updateZone({ additionalDoors: zone.additionalDoors!.filter((entry) => entry !== door) })}>Remove internal door {index + 2}</button>
              </details>;
            })}
            <button className="btn small" disabled={roomDoors(zone).length >= 4} onClick={() => {
              const side = (["north", "south", "east", "west"] as const).find((side) => !roomDoors(zone).some((door) => door.side === side));
              if (!side) return;
              const door = { ...defaultDoor(zone.rect, side), id: newId() };
              if (zone.door) updateZone({ additionalDoors: [...zone.additionalDoors ?? [], door] });
              else updateZone({ door });
            }}>Add internal door</button>
            <div className="row2">
              <NumberField label="X" unit="m" value={zone.rect.x} min={-1000} max={1000} onCommit={(n) => onRectChange(zone.id, { ...zone.rect, x: n })} />
              <NumberField label="Y" unit="m" value={zone.rect.y} min={-1000} max={1000} onCommit={(n) => onRectChange(zone.id, { ...zone.rect, y: n })} />
              <NumberField label="Width" unit="m" value={zone.rect.width} min={0.5} max={100} onCommit={(n) => onRectChange(zone.id, { ...zone.rect, width: n })} />
              <NumberField label="Length" unit="m" value={zone.rect.length} min={0.5} max={100} onCommit={(n) => onRectChange(zone.id, { ...zone.rect, length: n })} />
            </div>
            <NumberField label="Equipment mass" value={zone.equipmentKg ?? 0} min={0} max={1e6} unit="kg" onCommit={(equipmentKg) => updateZone({ equipmentKg })} />
            <label className="toggle"><input type="checkbox" checked={!!zone.crewExcluded} onChange={(e) => updateZone({ crewExcluded: e.target.checked || undefined })} /> Exclude this compartment from normal crew occupancy</label>
            <label className="toggle lock-toggle"><input type="checkbox" checked={!!zone.locked} onChange={(e) => updateZone({ locked: e.target.checked || undefined })} /> Locked: the optimizer never changes this zone</label>
            <label className="field"><span className="field-label">Notes</span><textarea rows={2} value={zone.notes ?? ""} maxLength={LIMITS.textLength} onChange={(e) => updateZone({ notes: e.target.value })} /></label>
            <button className="btn danger" onClick={() => onDelete(zone.id)}>Delete zone</button>
          </div>
        )}
      </section>
  );
}
