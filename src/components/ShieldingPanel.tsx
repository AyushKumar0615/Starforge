import { useMemo, useState } from "react";
import type { HabitatScenario } from "../domain/types";
import type { Environment } from "../sim/lifeSupport";
import { defaultSettings, options, recommendations, roomShielding, SHIELD, SHIELD_KIND, stormDrill, type ShieldSettings } from "../shielding/shielding";

// M27a: radiation shielding and storm shelter. Areal density only (g/cm²), never dose.
const KIND = { physics: "Physics", literature: "Published", prototype: "Team assumption" } as const;
const r0 = (v: number) => Math.round(v).toLocaleString();
const r1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString();
const mmss = (s: number) => `${Math.floor(s / 60)} min ${Math.round(s % 60)} s`;
const Mark = ({ ok }: { ok: boolean }) => <span aria-hidden style={{ color: ok ? "var(--safe)" : "var(--unsafe)" }}>{ok ? "✓" : "✗"}</span>;

type Props = { project: HabitatScenario; environment: Environment; onLocate?: (zoneId: string) => void };

export function ShieldingPanel({ project, environment, onLocate }: Props) {
  const [open, setOpen] = useState(false);
  const [set, setSet] = useState<ShieldSettings>(defaultSettings);
  const [view, setView] = useState<"chart" | "table">("chart");
  const a = useMemo(() => {
    if (!open) return null;
    const rooms = roomShielding(project, environment, set.hullGcm2), opts = options(project, environment, set);
    const chosen = opts.find((o) => o.available && o.meets && o.option !== "hull") ?? opts[0];
    return { rooms: [...rooms].sort((x, y) => y.weakest - x.weakest), opts, chosen, drill: stormDrill(rooms, chosen.shelter, set.warningMin), recs: recommendations(rooms, opts, environment) };
  }, [open, project, environment, set]);
  const num = (k: keyof ShieldSettings, min: number, max: number, step: number, label: string, unit: string) =>
    <label className="field"><span className="field-label">{label} ({unit})</span>
      <input type="number" min={min} max={max} step={step} value={set[k]} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= min && v <= max) setSet({ ...set, [k]: v }); }} /></label>;

  return <section className={`m27-shield${open ? " open" : ""}`} aria-labelledby="m27-h">
    <div className="m24-head"><h2 id="m27-h">Radiation shielding</h2><button className="btn small ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button></div>
    {!open || !a ? <p className="m21-ref">Mass between each room and open space (areal density, g/cm²), a storm shelter, and what water or regolith would add. Not a dose estimate.</p> : <>
      <p className="warn-box">Areal density is not dose. Turning g/cm² into dose needs a particle-transport model (such as NASA's HZETRN/OLTARIS) and a radiation spectrum. NASA-STD-3001 Volume 1 exposure limits are not checked here.</p>
      <div className="m26-fields">
        {num("hullGcm2", 1, 60, 1, "Hull", "g/cm²")}{num("targetGcm2", 5, 200, 1, "Shelter target", "g/cm²")}{num("warningMin", 1, 240, 1, "Warning time", "min")}
        {num("waterCm", 1, 100, 1, "Water wall", "cm")}{num("coverM", 0.1, 5, 0.1, "Regolith cover", "m")}
      </div>

      <h3>Rooms, weakest path</h3>
      <div className="m27-switch" role="group" aria-label="View">
        <button className={`btn small ghost${view === "chart" ? " active" : ""}`} aria-pressed={view === "chart"} onClick={() => setView("chart")}>Chart</button>
        <button className={`btn small ghost${view === "table" ? " active" : ""}`} aria-pressed={view === "table"} onClick={() => setView("table")}>Table</button>
      </div>
      {view === "chart" ? (() => {
        const max = Math.max(set.targetGcm2 * 1.25, ...a.rooms.map((r) => r.weakest)), rowH = 16, W = 300, L = 110, bw = W - L - 34, h = a.rooms.length * rowH + 14;
        const tx = L + (set.targetGcm2 / max) * bw;
        return <svg viewBox={`0 0 ${W} ${h}`} className="m27-chart" role="img" aria-label={`Weakest-path areal density per room against the ${set.targetGcm2} g/cm² shelter target`}>
          {a.rooms.map((r, i) => <g key={r.zoneId} transform={`translate(0 ${i * rowH})`} onClick={() => onLocate?.(r.zoneId)} style={{ cursor: onLocate ? "pointer" : undefined }}>
            <title>{`${r.name} (${r.moduleName}, ${r.floorName}): overhead ${r1(r.overhead)}, side ${r1(r.side)}, below ${r.below === null ? "ground" : r1(r.below)} g/cm²`}</title>
            <rect x={0} y={0} width={W} height={rowH} fill="transparent" />
            <text x={L - 4} y={11} textAnchor="end" className="m27-label">{r.name.length > 18 ? r.name.slice(0, 17) + "…" : r.name}</text>
            <rect x={L} y={4} width={Math.max(2, (r.weakest / max) * bw)} height={8} rx={4} fill="var(--accent)" opacity={r.weakest >= set.targetGcm2 ? 1 : 0.55} />
            <text x={L + Math.max(2, (r.weakest / max) * bw) + 4} y={11} className="m27-label">{r1(r.weakest)}</text>
          </g>)}
          <line x1={tx} x2={tx} y1={0} y2={h - 12} stroke="var(--muted)" strokeDasharray="3 2" />
          <text x={tx} y={h - 2} textAnchor="middle" className="m29-axis">target {set.targetGcm2} g/cm²</text>
        </svg>; })()
        : <div className="m27-scroll"><table className="m19-table"><thead><tr><th scope="col">Room</th><th scope="col">Overhead</th><th scope="col">Side</th><th scope="col">Below</th><th scope="col">Weakest</th></tr></thead>
          <tbody>{a.rooms.map((r) => <tr key={r.zoneId}><td>{onLocate ? <button className="linkish" onClick={() => onLocate(r.zoneId)}>{r.name}</button> : r.name}<div className="m21-ref">{r.moduleName} · {r.floorName}{r.decksAbove ? ` · ${r.decksAbove} deck(s) above` : ""}</div></td>
            <td className="m29-num">{r1(r.overhead)}</td><td className="m29-num">{r1(r.side)}</td><td className="m29-num">{r.below === null ? "ground" : r1(r.below)}</td><td className="m29-num"><Mark ok={r.weakest >= set.targetGcm2} /> {r1(r.weakest)}</td></tr>)}</tbody></table></div>}
      <p className="m21-ref">g/cm². Weakest path = the thinnest of overhead, side and floor. {environment === "lunar" || environment === "mars" ? "On the surface the ground blocks the lower half of the sky." : environment === "orbit" ? "In orbit radiation arrives from every direction." : ""}{environment === "mars" ? ` Overhead includes the Mars atmosphere (~${SHIELD.marsAtmosGcm2} g/cm²).` : ""}</p>

      <h3>Storm shelter options</h3>
      <table className="m19-table"><thead><tr><th scope="col">Option</th><th scope="col">Shelter rooms</th><th scope="col" className="m29-num">m³/crew</th><th scope="col">Added mass</th></tr></thead>
        <tbody>{a.opts.map((o) => <tr key={o.option}><td><Mark ok={o.available && o.meets} /> {o.label}{o.note && <div className="m21-ref">{o.note}</div>}</td>
          {o.available ? <><td>{o.shelter.length ? o.shelter.map((r) => r.name).join(", ") : "None"}{o.shelter.length && !o.shelter.some((r) => r.weakest >= set.targetGcm2) ? <div className="m21-ref">best room only; below target</div> : null}</td>
            <td className="m29-num">{r1(o.shelterM3PerCrew)}</td><td className="m29-num">{o.launchKg ? `${r0(o.launchKg)} kg launched` : o.regolithT ? `${r0(o.regolithT)} t regolith` : "0"}</td></>
            : <td colSpan={3} className="m21-ref">{o.why}</td>}</tr>)}</tbody></table>
      <p className="m21-ref">A shelter passes when it reaches {set.targetGcm2} g/cm² on its weakest path and gives at least {SHIELD.shelterM3PerCrew} m³ per crew member (team target) for an event of up to {SHIELD.eventHours} h.</p>

      <h3>Solar storm drill ({a.chosen.label})</h3>
      {a.drill.legs.length ? <table className="m19-table"><thead><tr><th scope="col">From</th><th scope="col">To shelter</th><th scope="col">Time (estimate)</th></tr></thead>
        <tbody>{a.drill.legs.map((l, i) => <tr key={i}><td>{l.from}</td><td>{l.to}</td><td className="m29-num"><Mark ok={l.ok} /> {mmss(l.seconds)}</td></tr>)}</tbody></table>
        : <p className="m21-ref">No sleep rooms in the layout.</p>}
      <p className="m21-ref">{a.drill.legs.length ? (a.drill.ok ? `Every crew member reaches the shelter inside the ${set.warningMin} min warning.` : `Some crew cannot reach the shelter inside the ${set.warningMin} min warning.`) + " " : ""}
        Estimate: {SHIELD.detour}× straight-line distance, climbs count double, walking at the app's speed, plus the crew response time.</p>

      {a.recs.length > 0 && <><h3>Suggestions</h3><ul className="m27-recs">{a.recs.map((t, i) => <li key={i}>{t}</li>)}</ul></>}

      <details className="m27-notes"><summary>Values and sources</summary>
        <table className="m19-table"><tbody>{(Object.keys(SHIELD) as (keyof typeof SHIELD)[]).map((k) => <tr key={k}><td>{k}</td><td className="m29-num">{SHIELD[k]}</td><td>{KIND[SHIELD_KIND[k]]}</td></tr>)}</tbody></table>
        <p className="m21-ref">Published values: lunar regolith bulk density ~1.5 g/cm³ (Lunar Sourcebook, Carrier et al. 1991); Mars atmosphere ~20 g/cm² overhead at Gale crater (Hassler et al. 2014, MSL RAD). Everything else is a team assumption for a first-order comparison.</p>
      </details>
    </>}
  </section>;
}
