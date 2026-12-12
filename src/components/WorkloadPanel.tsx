import { useMemo, useState } from "react";
import type { HabitatScenario } from "../domain/types";
import type { Environment } from "../sim/lifeSupport";
import { STRATEGY_LABEL, type Strategy } from "../maintenance/maintenance";
import { budget, workAdvice, WORK, type WorkSettings } from "../workload/workload";

// M30d: crew time budget per week. ESTIMATES. Colours: fixed needs = neutral, operations = orange, mission work = blue
// (validated pair from the dataviz palette, dark mode); off duty = empty track.
const COLOR = { fixed: "#5b6780", ops: "#e76624", free: "#338ced" } as const;
const GROUP_LABEL = { fixed: "Sleep, exercise, personal", ops: "Operations", free: "Mission work" } as const;
const h1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString();

export function WorkloadPanel({ project, environment }: { project: HabitatScenario; environment: Environment }) {
  const [open, setOpen] = useState(false);
  const [set, setSet] = useState<WorkSettings>(() => ({ crew: Math.max(1, project.crewSize), evasPerWeek: 2, crewPerEva: 2, strategy: "predictive", days: Math.max(7, project.missionDurationDays) }));
  const b = useMemo(() => open ? budget(project, environment, set) : null, [open, project, environment, set]);
  const num = (k: "crew" | "evasPerWeek" | "crewPerEva", label: string, min: number, max: number) => <label className="field"><span className="field-label">{label}</span>
    <input type="number" min={min} max={max} value={set[k]} onChange={(e) => { const v = Math.round(Number(e.target.value)); if (v >= min && v <= max) setSet({ ...set, [k]: v }); }} /></label>;

  return <section className={`panel m30d-work${open ? " open" : ""}`} aria-labelledby="m30d-h">
    <div className="m24-head"><h2 id="m30d-h">Crew workload</h2><button className="btn small ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button></div>
    {!open || !b ? <p className="m21-ref">A week in hours per crew member: fixed needs, maintenance, EVAs, walking, and what is left for mission work. Estimates.</p> : <>
      <p className="warn-box">Estimates. Sleep and exercise follow typical ISS schedules; maintenance comes from the Maintenance strategy model and walking from the Optimize metric. Other values are team assumptions. This is a time budget, not a fatigue model.</p>
      <div className="m26-fields">
        {num("crew", "Crew", 1, 20)}{num("evasPerWeek", "EVAs per week", 0, 14)}{num("crewPerEva", "Crew per EVA", 1, 6)}
        <label className="field"><span className="field-label">Maintenance</span>
          <select value={set.strategy} onChange={(e) => setSet({ ...set, strategy: e.target.value as Strategy })}>{(Object.keys(STRATEGY_LABEL) as Strategy[]).map((s) => <option key={s} value={s}>{STRATEGY_LABEL[s]}</option>)}</select></label>
      </div>

      <h3>One week, per crew member (168 h)</h3>
      {(() => { const W = 300; let x = 0;
        const groups = (["fixed", "ops", "free"] as const).map((g) => ({ g, h: b.items.filter((i) => i.kind === g && i.id !== "off").reduce((t, i) => t + i.hWeek, 0) }));
        return <svg viewBox={`0 0 ${W} 22`} className="m29-stack" role="img" aria-label={groups.map((g) => `${GROUP_LABEL[g.g]} ${h1(g.h)} h`).join(", ")}>
          <rect x={0} y={2} width={W} height={18} rx={4} fill="var(--surface-2)"><title>Off duty and unscheduled</title></rect>
          {groups.map(({ g, h }) => { const w = (h / 168) * W, el = w > 0 ? <rect key={g} x={x} y={2} width={Math.max(0, w - 2)} height={18} rx={3} fill={COLOR[g]}><title>{`${GROUP_LABEL[g]}: ${h1(h)} h`}</title></rect> : null; x += w; return el; })}
        </svg>; })()}
      <div className="m30d-legend">{(["fixed", "ops", "free"] as const).map((g) => <span key={g}><i style={{ background: COLOR[g] }} />{GROUP_LABEL[g]}</span>)}<span><i style={{ background: "var(--surface-2)" }} />Off duty</span></div>

      <table className="m19-table"><thead><tr><th scope="col">Item</th><th scope="col">h/week</th><th scope="col">Source</th></tr></thead>
        <tbody>{b.items.map((i) => <tr key={i.id}><td><i className="m30d-dot" style={{ background: i.kind === "fixed" && i.id === "off" ? "var(--surface-2)" : COLOR[i.kind] }} />{i.label}</td>
          <td className="m29-num">{h1(i.hWeek)}</td><td className="m21-ref">{i.source}</td></tr>)}</tbody></table>
      <p className="m21-ref">Planned work time: {h1(b.workAvailHWeek)} h/week ({WORK.maxWorkHPerDay} h × {7 - WORK.weekendOffDays} days). Operations take {h1(b.opsHWeek)} h of it.</p>

      <h3>Suggestions</h3>
      <ul className="m27-recs">{workAdvice(b, set).map((t, i) => <li key={i}>{t}</li>)}</ul>
    </>}
  </section>;
}
