import { useMemo, useState } from "react";
import type { HabitatScenario } from "../domain/types";
import type { Environment } from "../sim/lifeSupport";
import { defaultDust, dust, dustAdvice, DUST, MITIGATION, type DustSettings, type Mitigation } from "../dust/dust";

// M27b: lunar dust brought in by EVAs. ESTIMATES: inputs are team assumptions except the exposure limit.
const f1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString();
const f2 = (v: number) => v < 0.01 ? v.toExponential(1) : (Math.round(v * 100) / 100).toLocaleString();
const days = (d: number) => !Number.isFinite(d) ? "never" : d > 730 ? `${f1(d / 365)} years` : `${Math.round(d)} days`;
const Mark = ({ ok }: { ok: boolean }) => <span aria-hidden style={{ color: ok ? "var(--safe)" : "var(--unsafe)" }}>{ok ? "✓" : "✗"}</span>;

export function DustPanel({ project, environment }: { project: HabitatScenario; environment: Environment }) {
  const [open, setOpen] = useState(false);
  const [set, setSet] = useState<DustSettings>(defaultDust);
  const r = useMemo(() => open ? dust(project, environment, set) : null, [open, project, environment, set]);
  const all = useMemo(() => open ? (Object.keys(MITIGATION) as Mitigation[]).map((m) => ({ m, r: dust(project, environment, { ...set, mitigation: m }) })) : [], [open, project, environment, set]);
  const months = project.missionDurationDays / 30;
  const num = (k: "evasPerWeek" | "crewPerEva", min: number, max: number, label: string) => <label className="field"><span className="field-label">{label}</span>
    <input type="number" min={min} max={max} value={set[k]} onChange={(e) => { const v = Math.round(Number(e.target.value)); if (v >= min && v <= max) setSet({ ...set, [k]: v }); }} /></label>;

  return <section className={`panel m27b-dust${open ? " open" : ""}`} aria-labelledby="m27b-h">
    <div className="m24-head"><h2 id="m27b-h">Lunar dust</h2><button className="btn small ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button></div>
    {!open || !r ? <p className="m21-ref">Dust carried in by spacewalks: where it settles, filter life, air near the entry, and what a dust-off station or suitport changes. Estimates.</p>
    : !r.applicable ? <p className="m21-ref">{r.why}</p> : <>
      <p className="warn-box">Estimates. Apart from NASA's {DUST.pelMgM3} mg/m³ lunar dust limit, every number here is a team assumption: there is almost no measured data on dust carried into a habitat.{environment === "mars" ? " Mars dust is finer and less studied; the lunar values are reused." : ""}</p>
      <div className="m26-fields">
        {num("evasPerWeek", 0, 21, "EVAs per week")}{num("crewPerEva", 1, 8, "Crew per EVA")}
        <label className="field"><span className="field-label">Entry</span>
          <select value={set.mitigation} onChange={(e) => setSet({ ...set, mitigation: e.target.value as Mitigation })}>{(Object.keys(MITIGATION) as Mitigation[]).map((m) => <option key={m} value={m}>{MITIGATION[m].label}</option>)}</select></label>
      </div>
      <p className="m21-ref">Entry used: {r.entry}. {MITIGATION[set.mitigation].detail}</p>
      <div className="m30-tiles">
        <div><span className="m21-ref">Dust inside</span><b>{f1(r.gPerWeekInside)} g/week</b></div>
        <div><span className="m21-ref">Filter change</span><b>{days(r.filterDays)}</b></div>
        <div><span className="m21-ref">After an EVA, {r.entryRoom}</span><b><Mark ok={r.entryPeakMgM3 <= DUST.pelMgM3} /> {f2(r.entryPeakMgM3)} mg/m³</b></div>
      </div>
      <p className="m21-ref">After-EVA value: one EVA's respirable dust mixed into the first room for an hour with the filters running. Cabin average over a week: {f2(r.averageMgM3)} mg/m³. Limit {DUST.pelMgM3} mg/m³ (NASA, respirable lunar dust).</p>

      <h3>Entry options</h3>
      <table className="m19-table"><thead><tr><th scope="col">Entry</th><th scope="col">g/week inside</th><th scope="col">After EVA</th><th scope="col">Filter change</th></tr></thead>
        <tbody>{all.map(({ m, r: x }) => <tr key={m} className={m === set.mitigation ? "selected" : undefined}><td>{MITIGATION[m].label}</td><td className="m29-num">{f1(x.gPerWeekInside)}</td>
          <td className="m29-num"><Mark ok={x.entryPeakMgM3 <= DUST.pelMgM3} /> {f2(x.entryPeakMgM3)}</td><td className="m29-num">{days(x.filterDays)}</td></tr>)}</tbody></table>

      <h3>Where it settles (g/week)</h3>
      {(() => { const rows = r.rooms.slice(0, 10), max = Math.max(...rows.map((x) => x.gPerWeek), 1e-9), W = 300, L = 110, bw = W - L - 40, rowH = 16;
        return <svg viewBox={`0 0 ${W} ${rows.length * rowH + 4}`} className="m27-chart" role="img" aria-label="Dust settled per room per week, nearest the entry first">
          {rows.map((x, i) => <g key={x.zoneId} transform={`translate(0 ${i * rowH})`}><title>{`${x.name}: ${f2(x.gPerWeek)} g/week, ${f1(x.distanceM)} m walk from the entry${x.sensitive ? " (needs clean air)" : ""}`}</title>
            <rect x={0} y={0} width={W} height={rowH} fill="transparent" />
            <text x={L - 4} y={11} textAnchor="end" className="m27-label">{x.sensitive ? "● " : ""}{x.name.length > 17 ? x.name.slice(0, 16) + "…" : x.name}</text>
            <rect x={L} y={4} width={Math.max(2, (x.gPerWeek / max) * bw)} height={8} rx={4} fill="var(--accent)" />
            <text x={L + Math.max(2, (x.gPerWeek / max) * bw) + 4} y={11} className="m27-label">{f2(x.gPerWeek)}</text></g>)}
        </svg>; })()}
      <p className="m21-ref">● = room that needs clean air (sleep, medical, galley, hygiene). Deposits fall to 1/e every {DUST.decayM} m of walking from the entry (team assumption).</p>

      <h3>Suggestions</h3>
      <ul className="m27-recs">{dustAdvice(r, set).map((t, i) => <li key={i}>{t}</li>)}</ul>
      <p className="m21-ref">Solar arrays without cleaning: about {f1(r.arrayLossPct(months))} % less power by the end of a {project.missionDurationDays}-day mission ({DUST.arrayLossPerMonth * 100} %/month, team assumption). The Fault diagnosis panel can simulate this as a solar fault.</p>
    </>}
  </section>;
}
