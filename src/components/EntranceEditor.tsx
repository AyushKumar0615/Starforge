import { openingFits, openingsOverlap, radialAngle, radialPoint } from "../domain/envelope";
import type { Exit, HabitatScenario, OperationalState, Side } from "../domain/types";
import { exitSpec, newId, placeExit } from "../scenarioOps";
import { NumberField } from "./NumberField";

export function EntranceEditor({ scenario: s, onChange, reserved = [] }: { scenario: HabitatScenario; reserved?: Exit[]; onChange: (s: HabitatScenario) => void }) {
  const h = s.habitat;
  const edit = (exit: Exit, patch: Partial<Exit>) => {
    const next = { ...exit, ...patch };
    if (!openingFits(h, next) || s.exits.some((other) => other.id !== exit.id && openingsOverlap(h, next, other)) || reserved.some((other) => openingsOverlap(h, next, other))) {
      alert("The opening must fit on the hull without overlapping an entrance or passage junction.");
      return;
    }
    onChange({ ...s, exits: s.exits.map((e) => e.id === exit.id ? next : e) });
  };
  const relocate = (e: Exit, wall: Side, offset: number, width: number) => edit(e, placeExit({ ...s, exits: [e] }, wall, offset, width)[0]);
  const add = () => {
    const id = newId();
    const angles = [0, Math.PI, -Math.PI / 2, Math.PI / 2, Math.PI / 4, -Math.PI / 4];
    const options = h.shape === "cylinder"
      ? angles.map((angle): Exit => ({ id, width: Math.min(h.width, 1), position: radialPoint(h, angle) }))
      : (["east", "west", "north", "south"] as const).map((side) => placeExit({ ...s, exits: [{ id, width: 1, position: { x: 0, y: 0 } }] }, side, (side === "east" || side === "west" ? h.length : h.width) / 2, 1)[0]);
    const next = options.find((p) => [...s.exits, ...reserved].every((e) => !openingsOverlap(h, e, p)));
    if (next) onChange({ ...s, exits: [...s.exits, next] });
    else alert("No clear default opening. Move or narrow an existing entrance to make room.");
  };
  return <>
    <h3>Exterior entrances</h3>
    {s.exits.map((e, i) => {
      const spec = exitSpec(s, e);
      return <details key={e.id} open={i === 0 || undefined}>
        <summary>Opening {i + 1} · {e.emergency === false ? "Entrance" : "Emergency exit"} · {e.state ?? "open"}</summary>
        <div className="row2">
          {h.shape === "cylinder" ? <NumberField label="Angle clockwise from east" unit="°" min={-180} max={180} value={radialAngle(h, e.position) * 180 / Math.PI} onCommit={(n) => edit(e, { position: radialPoint(h, n * Math.PI / 180) })} /> : <>
            <label className="field">Wall<select value={spec.wall} onChange={(event) => relocate(e, event.target.value as Side, spec.offset, e.width)}>
              {["north", "south", "east", "west"].map((side) => <option key={side}>{side}</option>)}
            </select></label>
            <NumberField label="Centre at" unit="m" value={spec.offset} min={e.width / 2} max={(spec.wall === "east" || spec.wall === "west" ? h.length : h.width) - e.width / 2} onCommit={(n) => relocate(e, spec.wall, n, e.width)} />
          </>}
          <NumberField label="Opening width" unit="m" value={e.width} min={0.1} max={Math.min(10, h.shape === "cylinder" ? h.width : spec.wall === "east" || spec.wall === "west" ? h.length : h.width)} onCommit={(n) => h.shape === "cylinder" ? edit(e, { width: n }) : relocate(e, spec.wall, spec.offset, n)} />
          <NumberField label="Opening height" unit="m" value={e.height ?? Math.min(2, h.clearHeight)} min={0.1} max={h.clearHeight} onCommit={(height) => edit(e, { height })} />
          <label className="field">Opening type<select value={e.kind ?? "entrance"} onChange={(event) => edit(e, { kind: event.target.value as Exit["kind"], hatches: event.target.value === "airlock" ? e.hatches : undefined })}>
            <option value="entrance">Entrance</option><option value="airlock">Airlock</option>
          </select></label>
          <label className="field">Opening state<select value={e.state ?? "open"} onChange={(event) => edit(e, { state: event.target.value as OperationalState })}>
            {["open", "closed", "locked", "disabled", "failed"].map((state) => <option key={state}>{state}</option>)}
          </select></label>
        </div>
        {e.kind === "airlock" && <fieldset><legend>Safety baseline hatch positions</legend>
          {(["inner", "outer"] as const).map((hatch) => <label className="toggle" key={hatch}>
            <input type="checkbox" checked={e.hatches?.[hatch] ?? false} onChange={(event) => edit(e, { hatches: { inner: e.hatches?.inner ?? false, outer: e.hatches?.outer ?? false, [hatch]: event.target.checked } })} /> {hatch === "inner" ? "Inner" : "Outer"} hatch open
          </label>)}
        </fieldset>}
        <label className="toggle"><input type="checkbox" checked={e.emergency !== false} onChange={(event) => edit(e, { emergency: event.target.checked })} /> Emergency exit</label>
        <button className="btn small" onClick={() => onChange({ ...s, exits: s.exits.filter((exit) => exit.id !== e.id) })}>Remove opening {i + 1}</button>
      </details>;
    })}
    <button className="btn small" disabled={s.exits.length >= 32} onClick={add}>Add exterior entrance</button>
  </>;
}
