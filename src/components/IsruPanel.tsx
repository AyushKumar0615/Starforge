import { useMemo, useState } from "react";
import type { HabitatScenario } from "../domain/types";
import { ENVIRONMENTS, type Environment } from "../sim/lifeSupport";
import { ISRU, plan, processesFor, type IsruSettings } from "../isru/isru";

// M30c: in-situ resource utilisation planning. ESTIMATES.
const f1 = (v: number) => (Math.round(v * 10) / 10).toLocaleString();
const kg = (v: number) => v >= 10000 ? `${f1(v / 1000)} t` : `${Math.round(v).toLocaleString()} kg`;

export function IsruPanel({ project, environment }: { project: HabitatScenario; environment: Environment }) {
  const [open, setOpen] = useState(false);
  const procs = processesFor(environment);
  const [s, setS] = useState<Omit<IsruSettings, "waterProcess" | "o2Process">>(() => ({ crew: Math.max(1, project.crewSize), days: Math.max(7, project.missionDurationDays), evasPerWeek: 3, coverage: 1 }));
  const [choice, setChoice] = useState<Record<string, string | null>>({});
  const water = choice[`${environment}.water`] !== undefined ? choice[`${environment}.water`] : procs.find((p) => p.product === "water")?.id ?? null;
  const o2 = choice[`${environment}.o2`] ?? null;
  const p = useMemo(() => open && procs.length ? plan(environment, { ...s, waterProcess: water, o2Process: o2 }) : null, [open, environment, s, water, o2, procs.length]);
  const num = (k: keyof typeof s, label: string, min: number, max: number, scale = 1) => <label className="field"><span className="field-label">{label}</span>
    <input type="number" min={min} max={max} value={Math.round(s[k] * scale)} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= min && v <= max) setS({ ...s, [k]: v / scale }); }} /></label>;
  const pick = (product: "water" | "o2", value: string | null, label: string) => <label className="field"><span className="field-label">{label}</span>
    <select value={value ?? ""} onChange={(e) => setChoice({ ...choice, [`${environment}.${product}`]: e.target.value || null })}>
      <option value="">None (bring from Earth)</option>{procs.filter((x) => x.product === product).map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>;

  return <section className={`panel m30c-isru${open ? " open" : ""}`} aria-labelledby="m30c-h">
    <div className="m24-head"><h2 id="m30c-h">Local resources (ISRU)</h2><button className="btn small ghost" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Hide" : "Show"}</button></div>
    {!open ? <p className="m21-ref">Oxygen and water the crew must make up, and what a plant using local ice, soil or air would need to supply it. Estimates.</p>
    : !p ? <p className="m21-ref">{environment === "orbit" ? "No local resources in orbit: everything comes from Earth." : "Earth analog: resources are local by definition."}</p> : <>
      <p className="warn-box">Estimates. Water chemistry and the LCROSS ice grade and MOXIE output are published; plant energy, mass and yields are team values. Treat results as order of magnitude.</p>
      <div className="m26-fields">
        {num("crew", "Crew", 1, 20)}{num("days", "Days", 7, 2000)}{num("evasPerWeek", "EVAs per week", 0, 21)}{num("coverage", "Made locally (%)", 0, 100, 100)}
      </div>
      <div className="m26-fields">{pick("water", water, "Water from")}{pick("o2", o2, "Oxygen from")}</div>

      <h3>Daily need</h3>
      <div className="m30-tiles">
        <div><span className="m21-ref">Oxygen</span><b>{f1(p.demand.o2KgDay)} kg/day</b></div>
        <div><span className="m21-ref">Water makeup</span><b>{f1(p.demand.waterMakeupKgDay)} kg/day</b></div>
        <div><span className="m21-ref">Water to split for O₂</span><b>{f1(p.demand.waterForO2KgDay)} kg/day</b></div>
      </div>
      <p className="m21-ref">O₂: {p.demand.o2Parts.map((x) => `${x.label.toLowerCase()} ${x.kg < 1 ? (Math.round(x.kg * 100) / 100).toString() : f1(x.kg)}`).join(", ")} kg/day. Water makeup = what the recycler does not recover. Leak and airlock losses are team values.</p>

      {p.plants.length > 0 && <><h3>Plant</h3>
        <table className="m19-table"><thead><tr><th scope="col">Process</th><th scope="col">Makes</th><th scope="col">Soil dug</th><th scope="col">Power</th><th scope="col">Hardware</th><th scope="col">Pays back</th></tr></thead>
          <tbody>{p.plants.map((r) => <tr key={r.process.id}><td>{r.process.label}<div className="m21-ref">{r.process.source}</div></td>
            <td className="m29-num">{f1(r.productKgDay)} kg/day</td><td className="m29-num">{!r.soilTDay ? "air" : r.soilTDay < 1 ? `${Math.round(r.soilTDay * 1000)} kg/day` : `${f1(r.soilTDay)} t/day`}</td>
            <td className="m29-num">{f1(r.kW)} kW<div className="m21-ref">array {f1(r.arrayKW)} kW</div></td><td className="m29-num">{kg(r.plantKg + r.powerKg)}</td>
            <td className="m29-num">{Math.round(r.paybackDays)} days</td></tr>)}</tbody></table>
        <p className="m21-ref">Power is continuous; the array is sized for {Math.round(ENVIRONMENTS[environment].sunlitFraction * 100)} % sunlight here ({ISRU.powerKgPerKW} kg per kW with storage, team value). Pays back = days of Earth supply the hardware mass equals.</p></>}

      <h3>Mass from Earth over {s.days} days</h3>
      {(() => { const a = p.carriedNoIsruKg, b = p.carriedWithIsruKg + p.isruHardwareKg, max = Math.max(a, b, 1), W = 300, L = 100, bw = W - L - 50;
        const bar = (y: number, label: string, v: number, parts?: [number, number]) => <g transform={`translate(0 ${y})`}><title>{`${label}: ${kg(v)}`}</title>
          <text x={L - 4} y={12} textAnchor="end" className="m27-label">{label}</text>
          {parts ? <><rect x={L} y={5} width={Math.max(2, (parts[0] / max) * bw)} height={8} rx={4} fill="var(--accent)" />
            {parts[1] > 0 && <rect x={L + (parts[0] / max) * bw + 2} y={5} width={Math.max(2, (parts[1] / max) * bw - 2)} height={8} rx={4} fill="var(--muted)" />}</>
            : <rect x={L} y={5} width={Math.max(2, (v / max) * bw)} height={8} rx={4} fill="var(--accent)" />}
          <text x={L + Math.max(2, (v / max) * bw) + 4} y={12} className="m27-label">{kg(v)}</text></g>;
        return <svg viewBox={`0 0 ${W} 40`} className="m27-chart" role="img" aria-label={`Without ISRU ${kg(a)}, with ISRU ${kg(b)}`}>
          {bar(0, "No ISRU", a)}{bar(20, "With ISRU", b, [p.carriedWithIsruKg, p.isruHardwareKg])}</svg>; })()}
      <p className="m21-ref">With ISRU: <span style={{ color: "var(--accent)" }}>■</span> supplies still carried, <span style={{ color: "var(--muted)" }}>■</span> plant + power hardware.{" "}
        {p.plants.length ? (p.savedKg > 0 ? `Saves about ${kg(p.savedKg)} over this mission.` : `Costs ${kg(-p.savedKg)} more than carrying supplies for a mission this short.`) : "Pick a process to compare."} {p.note}</p>
    </>}
  </section>;
}
