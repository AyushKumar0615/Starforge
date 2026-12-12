import { useMemo, useState } from "react";
import type { HabitatScenario } from "../domain/types";
import { MISSION } from "../mission/mission";
import { SYSTEMS, type SystemKey } from "../sim/lifeSupport";
import { compare, defaultMaint, maintAdvice, MAINT, STRATEGY_LABEL, type MaintSettings } from "../maintenance/maintenance";

// M30b: predictive maintenance. ESTIMATES (wear-out shapes and detection values are team assumptions).
const f1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString();

export function MaintenancePanel({ project }: { project: HabitatScenario }) {
  const [open, setOpen] = useState(false);
  const [set, setSet] = useState<MaintSettings>(() => defaultMaint(Math.max(7, project.missionDurationDays)));
  const rs = useMemo(() => open ? compare(set) : null, [open, set]);
  const num = (label: string, value: number, min: number, max: number, on: (v: number) => void, step = 1) => <label className="field"><span className="field-label">{label}</span>
    <input type="number" min={min} max={max} step={step} value={value} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= min && v <= max) on(v); }} /></label>;

  return <section className={`panel m30b-maint${open ? " open" : ""}`} aria-labelledby="m30b-h">
    <div className="m24-head"><h2 id="m30b-h">Maintenance strategy</h2><button className="btn small ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button></div>
    {!open || !rs ? <p className="m21-ref">Run to failure, fixed schedule or condition monitoring: breakdowns, spares to carry and crew hours over the mission. Estimates.</p> : <>
      <p className="warn-box">Estimates. Mean life is the mission engine's {MISSION.ops.mtbfDays}-day MTBF (team value). How strongly each part wears out, and how well sensors see it coming, are team assumptions.</p>
      <div className="m26-fields">
        {num("Mission days", set.days, 7, 1000, (v) => setSet({ ...set, days: Math.round(v) }))}
        {num("Schedule (% of mean life)", Math.round(set.intervalFrac * 100), 10, 150, (v) => setSet({ ...set, intervalFrac: v / 100 }))}
        {num("Sensor catches (%)", Math.round(set.detectP * 100), 0, 100, (v) => setSet({ ...set, detectP: v / 100 }))}
        {num("Warning (days)", set.leadDays, 0, 60, (v) => setSet({ ...set, leadDays: v }))}
      </div>

      <h3>Strategies over {set.days} days</h3>
      {(() => { const max = Math.max(...rs.map((r) => r.unplanned), 1e-9), W = 300, L = 120, bw = W - L - 36;
        return <svg viewBox={`0 0 ${W} ${rs.length * 18 + 4}`} className="m27-chart" role="img" aria-label="Expected breakdowns per strategy">
          {rs.map((r, i) => <g key={r.strategy} transform={`translate(0 ${i * 18})`}><title>{`${STRATEGY_LABEL[r.strategy]}: ${f1(r.unplanned)} expected breakdowns`}</title>
            <text x={L - 4} y={12} textAnchor="end" className="m27-label">{STRATEGY_LABEL[r.strategy]}</text>
            <rect x={L} y={5} width={Math.max(2, (r.unplanned / max) * bw)} height={8} rx={4} fill="var(--accent)" />
            <text x={L + Math.max(2, (r.unplanned / max) * bw) + 4} y={12} className="m27-label">{f1(r.unplanned)}</text></g>)}
        </svg>; })()}
      <table className="m19-table"><thead><tr><th scope="col">Strategy</th><th scope="col">Break-downs</th><th scope="col">Planned swaps</th><th scope="col">Spares (95 %)</th><th scope="col">Crew h</th><th scope="col">Down h</th></tr></thead>
        <tbody>{rs.map((r) => <tr key={r.strategy}><td>{STRATEGY_LABEL[r.strategy]}</td><td className="m29-num">{f1(r.unplanned)}</td><td className="m29-num">{f1(r.planned)}</td>
          <td className="m29-num">{r.spares95}</td><td className="m29-num">{f1(r.crewH)}</td><td className="m29-num">{f1(r.downH)}</td></tr>)}</tbody></table>
      <p className="m21-ref">Averages of {MAINT.runs.toLocaleString()} simulated missions per system. Spares (95 %) = parts to carry so that 95 % of missions never run out, summed over systems. Down h = unplanned repair time plus {MAINT.waitUnplannedH} h to diagnose; planned work takes {MAINT.plannedFactor * 100} % of the crew time.</p>

      <h3>Per system</h3>
      <table className="m19-table"><thead><tr><th scope="col">System</th><th scope="col">Wear shape</th><th scope="col">Chance it breaks (no plan)</th><th scope="col">Spares: run / schedule / monitor</th></tr></thead>
        <tbody>{SYSTEMS.map((s: SystemKey, i) => <tr key={s}><td>{rs[0].systems[i].label}</td>
          <td><input type="number" min={0.5} max={5} step={0.1} value={set.shapes[s]} aria-label={`Wear shape for ${rs[0].systems[i].label}`} style={{ width: 54 }}
            onChange={(e) => { const v = Number(e.target.value); if (v >= 0.5 && v <= 5) setSet({ ...set, shapes: { ...set.shapes, [s]: v } }); }} /></td>
          <td className="m29-num">{Math.round(rs[0].systems[i].pAnyFailure * 100)} %</td>
          <td className="m29-num">{rs.map((r) => r.systems[i].spares95).join(" / ")}</td></tr>)}</tbody></table>
      <p className="m21-ref">Wear shape: 1 = breaks at random (what the mission simulation assumes), above 1 = wears out with age (fans, pumps). Team values.</p>

      <h3>Suggestions</h3>
      <ul className="m27-recs">{maintAdvice(rs, set).map((t, i) => <li key={i}>{t}</li>)}</ul>
    </>}
  </section>;
}
