import { useMemo, useState } from "react";
import type { HabitatScenario } from "../domain/types";
import type { Environment } from "../sim/lifeSupport";
import { autonomyNeeds, blackoutDays, events, GROUND_RESPONSE_MIN, judge, link, marsGeometry, AU_LIGHT_S, SUN_EXCLUSION_DEG, SYNODIC_D, VERDICT_LABEL, type Verdict } from "../comms/comms";

// M30a: communication delay and crew autonomy.
const DEST: Record<Environment, string> = { lunar: "Moon", mars: "Mars", orbit: "Low Earth orbit", earth: "Earth analog" };
const dur = (s: number | null) => s === null ? "> 72 h" : !Number.isFinite(s) ? "no contact" : s < 1 ? `${Math.round(s * 1000)} ms` : s < 90 ? `${Math.round(s * 10) / 10} s` : s < 5400 ? `${Math.round(s / 6) / 10} min` : `${Math.round(s / 360) / 10} h`;
const ICON: Record<Verdict, [string, string]> = { ground: ["✓", "var(--safe)"], advise: ["!", "var(--caution)"], crew: ["✗", "var(--unsafe)"] };

export function CommsPanel({ project, environment }: { project: HabitatScenario; environment: Environment }) {
  const [open, setOpen] = useState(false);
  const [dest, setDest] = useState<Environment>(environment);
  const [day, setDay] = useState(200);
  const [ground, setGround] = useState(GROUND_RESPONSE_MIN);
  const ev = useMemo(() => open ? events(project, dest) : null, [open, project, dest]);
  const l = link(dest, day), rows = ev ? judge(ev.list, l, ground) : [], needs = ev ? autonomyNeeds(rows, l) : [];

  return <section className={`panel m30-comms${open ? " open" : ""}`} aria-labelledby="m30-h">
    <div className="m24-head"><h2 id="m30-h">Communication delay</h2><button className="btn small ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button></div>
    {!open ? <p className="m21-ref">Light-time delay to Earth, and which emergencies the crew must handle without mission control.</p> : <>
      <div className="m26-fields">
        <label className="field"><span className="field-label">Destination</span>
          <select value={dest} onChange={(e) => setDest(e.target.value as Environment)}>{(Object.keys(DEST) as Environment[]).map((d) => <option key={d} value={d}>{DEST[d]}</option>)}</select></label>
        <label className="field"><span className="field-label">Ground response (min)</span>
          <input type="number" min={0} max={240} value={ground} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= 0 && v <= 240) setGround(v); }} /></label>
      </div>
      {dest === "mars" && <label className="field"><span className="field-label">Days since Mars opposition: {day}</span>
        <input type="range" min={0} max={Math.floor(SYNODIC_D)} value={day} onChange={(e) => setDay(Number(e.target.value))} /></label>}
      <div className="m30-tiles">
        <div><span className="m21-ref">One way</span><b>{l.blackout ? "No contact" : dur(l.oneWayS)}</b></div>
        <div><span className="m21-ref">Question and answer</span><b>{l.blackout ? "No contact" : dur(2 * l.oneWayS + ground * 60)}</b></div>
        <div><span className="m21-ref">Distance</span><b>{l.distanceKm >= 1e6 ? `${(l.distanceKm / 1e6).toFixed(0)} million km` : `${Math.round(l.distanceKm).toLocaleString()} km`}</b></div>
      </div>
      {dest === "mars" && <MarsCycle day={day} />}
      <p className="m21-ref">{l.note}{l.blackout ? ` Mars is within ${SUN_EXCLUSION_DEG}° of the Sun (solar conjunction): no commanding.` : ""} Question and answer = twice the one-way delay plus the ground response time (team value).</p>

      <h3>Who handles each emergency</h3>
      {ev && <table className="m19-table"><thead><tr><th scope="col">Event</th><th scope="col">Time to unsafe</th><th scope="col">Verdict</th></tr></thead>
        <tbody>{rows.map((r) => <tr key={r.id}><td>{r.label}<div className="m21-ref">{r.source}</div></td><td className="m29-num">{dur(r.timeToUnsafeS)}</td>
          <td><span aria-hidden style={{ color: ICON[r.verdict][1] }}>{ICON[r.verdict][0]}</span> {VERDICT_LABEL[r.verdict]}</td></tr>)}</tbody></table>}
      <p className="m21-ref">Ground can direct: the round trip fits four times into the time available. Advise: it fits once. Otherwise the crew acts alone.
        {ev?.baselineUnsafeH != null ? ` Note: with healthy equipment this layout already turns unsafe after ${ev.baselineUnsafeH} h here (system sizing), so the fault times above are capped by that.` : ""}</p>
      <h3>Autonomy the crew needs</h3>
      <ul className="m27-recs">{needs.map((t, i) => <li key={i}>{t}</li>)}</ul>
      <p className="m21-ref">Physics: speed of light, orbital sizes. Mars uses circular orbits ({(0.524 * AU_LIGHT_S / 60).toFixed(1)}–{(2.524 * AU_LIGHT_S / 60).toFixed(1)} min; real 3–22 min). Conjunction gap in this model: {Math.round(blackoutDays())} days per {Math.round(SYNODIC_D)}-day cycle. Ground response and verdict rules are team assumptions.</p>
    </>}
  </section>;
}

// One-way delay over a Mars synodic cycle, with the conjunction gap and the chosen day.
function MarsCycle({ day }: { day: number }) {
  const W = 300, H = 70, P = 24, maxMin = 22, pts: string[] = [], gap: number[] = [];
  for (let d = 0; d <= SYNODIC_D; d += 5) { const g = marsGeometry(d); pts.push(`${P + (d / SYNODIC_D) * (W - P - 4)},${H - 14 - ((g.au * AU_LIGHT_S) / 60 / maxMin) * (H - 22)}`); if (g.elongationDeg < SUN_EXCLUSION_DEG) gap.push(d); }
  const x = (d: number) => P + (d / SYNODIC_D) * (W - P - 4), cur = (marsGeometry(day).au * AU_LIGHT_S) / 60;
  return <svg viewBox={`0 0 ${W} ${H}`} className="m29-hist" role="img" aria-label={`One-way delay over the Mars cycle; now ${cur.toFixed(1)} min`}>
    {gap.length > 0 && <rect x={x(gap[0]) - 2} y={4} width={x(gap[gap.length - 1]) - x(gap[0]) + 4} height={H - 18} fill="var(--line)"><title>Solar conjunction: no contact</title></rect>}
    <polyline points={pts.join(" ")} fill="none" stroke="var(--accent)" strokeWidth={2} />
    <line x1={x(day)} x2={x(day)} y1={4} y2={H - 14} stroke="var(--muted)" strokeDasharray="3 2" />
    <circle cx={x(day)} cy={H - 14 - (cur / maxMin) * (H - 22)} r={4} fill="var(--accent)" stroke="var(--surface-2)" strokeWidth={2}><title>{`Day ${day}: ${cur.toFixed(1)} min one way`}</title></circle>
    <text x={P - 3} y={12} textAnchor="end" className="m29-axis">22</text><text x={P - 3} y={H - 14} textAnchor="end" className="m29-axis">0</text>
    <text x={P} y={H - 2} className="m29-axis">opposition</text><text x={W - 4} y={H - 2} textAnchor="end" className="m29-axis">min one way · day {Math.round(SYNODIC_D)}</text>
  </svg>;
}
