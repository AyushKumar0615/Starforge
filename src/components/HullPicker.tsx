import { HULL_KINDS, HULL_LABEL, HULL_LIMITS, HULL_SOURCES, isRound, type HullKind } from "../domain/hull";
import { fitHull, HULL_EXAMPLES, roundDeck, tubeCentreHeadroom } from "../domain/hullPresets";
import type { HabitatScenario } from "../domain/types";
import { NumberField } from "./NumberField";

// Scenario setup: the habitat's shell shape (box, cylinder, linked modules, inflatable, dome) and
// ready-made real-world-inspired examples. `s` is the floor view being edited.
export function HullPicker({ scenario: s, onChange, onLoadExample, upperStorey }: { scenario: HabitatScenario; onChange: (s: HabitatScenario) => void; onLoadExample?: (s: HabitatScenario) => void; upperStorey?: boolean }) {
  const h = s.hull;
  const setHull = (patch: Partial<NonNullable<typeof h>>) => h && onChange({ ...s, hull: { ...h, ...patch } });
  return (
    <div className="hull-picker">
      <h3>Curved pressure shell</h3>
      <p className="hint">Optional roof profile over the footprint above. A horizontal tube sits on a rectangular deck; a dome or inflatable shell switches the footprint to circular. To join separate modules with corridors or airlocks, use Modules instead.</p>
      {upperStorey ? <p className="hint">{h ? `${HULL_LABEL[h.kind]}, ${h.diameter} m. ` : ""}Change the shell shape on the ground floor.</p> : <>
        <label className="field"><span className="field-label">Pressure shell</span>
          <select value={h?.kind ?? "box"} onChange={(e) => onChange(fitHull(s, e.target.value as HullKind | "box"))}>
            <option value="box">None (flat ceiling, straight walls)</option>
            {HULL_KINDS.map((k) => <option key={k} value={k}>{HULL_LABEL[k]}</option>)}
          </select>
        </label>
        {h && (
          <div className="row2">
            <NumberField label="Shell diameter" unit="m" value={h.diameter} min={HULL_LIMITS.diameter[0]} max={HULL_LIMITS.diameter[1]} step={0.1} onCommit={(n) => (isRound(h) ? onChange(roundDeck(s, n)) : setHull({ diameter: n }))} />
            {h.kind === "modules" && <NumberField label="Modules" value={h.modules ?? 3} integer min={HULL_LIMITS.modules[0]} max={HULL_LIMITS.modules[1]} onCommit={(n) => setHull({ modules: n })} />}
            {h.kind === "inflatable" && <NumberField label="Wall height" unit="m" value={h.wallHeight ?? 6} min={HULL_LIMITS.wall[0]} max={HULL_LIMITS.wall[1]} step={0.1} onCommit={(n) => setHull({ wallHeight: n })} />}
          </div>
        )}
        {h && <p className="hint">
          {h.kind === "cylinder" || h.kind === "modules" ? `The flat deck spans the ${s.habitat.length} m chord of the tube; headroom is ${tubeCentreHeadroom(h, s.habitat.length)} m at the centre and falls towards the sides (amber on the plan). ` : `Only the floor inside the circle is usable (the shaded corners are outside the shell). `}
          {h.kind === "modules" ? "Rooms must stay within one module; crew pass between modules through the hatches. " : ""}
          {HULL_SOURCES[h.kind]} Schematic, not engineering data.
        </p>}
      </>}
      {onLoadExample && (
        <details className="hull-examples">
          <summary>Real-world-inspired examples</summary>
          <ul style={{ listStyle: "none", padding: 0, margin: "6px 0 0", display: "grid", gap: 6 }}>
            {HULL_EXAMPLES.map((ex) => (
              <li key={ex.kind}>
                <button className="btn ghost" style={{ width: "100%", textAlign: "left" }} title={HULL_SOURCES[ex.kind]} onClick={() => onLoadExample(ex.make())}>
                  <b>{ex.label}</b> <span className="hint">· {ex.summary}</span>
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
