import { ENVIRONMENTS, LS, SYSTEMS, SYSTEM_LABEL, type Environment, type Reading } from "../sim/lifeSupport";
import { SPEEDS, type LifeSupport, type Sample } from "../sim/useLifeSupport";

// SIMULATION DASHBOARD (M12). Every number here comes from the life-support model (src/sim/lifeSupport.ts):
// readings with their thresholds, trends of the last samples, net rates, time to an unsafe limit at the
// current rates, the crew's switches and emergency controls. It is a simplified prototype model.

type Props = { hidden?: boolean; ls: LifeSupport; env: Environment };
const STATUS = { nominal: "Nominal", caution: "Caution", unsafe: "Unsafe" } as const;
const BADGE = { nominal: "safe", caution: "caution", unsafe: "unsafe" } as const;
const TREND: Record<string, keyof Sample> = { o2: "o2", co2: "co2", pressure: "pressure", temp: "temp", power: "battery", water: "water" };
const ENV_LABEL: Record<Environment, string> = { lunar: "Lunar surface", mars: "Mars surface", orbit: "Orbit", earth: "Earth analog site" };
const fmtH = (h: number) => (h >= 48 ? `${Math.round(h / 24)} days` : h >= 1 ? `${Math.round(h * 10) / 10} h` : `${Math.round(h * 60)} min`);
const signed = (v: number, d = 2) => `${v >= 0 ? "+" : ""}${v.toFixed(d)}`;

function Spark({ data, k }: { data: Sample[]; k: keyof Sample }) {
  if (data.length < 2) return <svg className="spark" viewBox="0 0 100 24" aria-hidden />;
  const vs = data.map((d) => d[k]), lo = Math.min(...vs), hi = Math.max(...vs), span = hi - lo || 1;
  const pts = vs.map((v, i) => `${(i / (vs.length - 1)) * 100},${22 - ((v - lo) / span) * 20}`).join(" ");
  return <svg className="spark" viewBox="0 0 100 24" role="img" aria-label={`trend from ${lo} to ${hi}`}><polyline points={pts} /></svg>;
}

export function LifeSupportPanel({ hidden, ls, env }: Props) {
  const s = ls.state, day = Math.floor((s.startHour * 3600 + s.t) / 86400) + 1, hr = ls.hour;
  const clock = `Day ${day}, ${String(Math.floor(hr)).padStart(2, "0")}:${String(Math.floor((hr % 1) * 60)).padStart(2, "0")}`;
  const r = ls.rates, f = ls.forecasts;
  const row = (x: Reading) => (
    <tr key={x.key} className={`ls-${x.status}`}>
      <td>{x.label}<div className="hint">{x.note}</div></td>
      <td className="mono">{x.key === "ventilation" ? (x.value ? "On" : "Off") : `${x.value} ${x.unit}`}</td>
      <td><span className={`status-badge small ${BADGE[x.status]}`}>{STATUS[x.status]}</span></td>
      <td>{TREND[x.key] && <Spark data={ls.history} k={TREND[x.key]} />}</td>
    </tr>
  );
  return (
    <section className="panel right ls-panel" hidden={hidden} aria-label="Life support">
      <div className="ls-head">
        <h2>Life support</h2>
        <span className={`status-badge ${BADGE[ls.status]}`}>{STATUS[ls.status]}</span>
      </div>
      <p className="hint">{clock} · {ENV_LABEL[env]} · {ls.habitat.crew} crew · {Math.round(ls.habitat.volumeM3)} m³ pressurised (all storeys, one well-mixed volume)</p>
      <div className="ls-controls">
        <button className={`btn small${ls.running ? "" : " primary"}`} onClick={() => ls.setRunning(!ls.running)}>{ls.running ? "Pause" : "Run"}</button>
        <label className="toggle">Speed <select value={ls.speed} onChange={(e) => ls.setSpeed(Number(e.target.value) as (typeof SPEEDS)[number])}>
          {SPEEDS.map((v) => <option key={v} value={v}>{v === 1 ? "real time" : v === 60 ? "1 min/s" : v === 600 ? "10 min/s" : "1 h/s"}</option>)}
        </select></label>
        <button className="btn small" onClick={ls.reset}>Reset</button>
      </div>
      {ls.resetNote && <p className="warn-box">{ls.resetNote}</p>}

      <table className="lib-table ls-table">
        <thead><tr><th>Condition</th><th>Value</th><th>Status</th><th>Trend</th></tr></thead>
        <tbody>{ls.readings.map(row)}</tbody>
      </table>

      <h3>Resources (net, per hour)</h3>
      <ul className="ls-rates">
        <li>O₂ {signed(r.o2KPa, 3)} kPa · CO₂ {signed(r.co2KPa, 3)} kPa · pressure {signed(r.pressureKPa, 2)} kPa</li>
        <li>Water {signed(r.waterKg, 2)} kg · battery {signed(r.batteryKWh, 2)} kWh · cabin {signed(r.tempC, 2)} °C</li>
        <li>Emergency O₂ reserve {s.reserveO2Kg.toFixed(1)} kg</li>
      </ul>
      <h3>Time to an unsafe limit (at current rates)</h3>
      {Object.keys(f).length ? (
        <ul className="ls-rates">{Object.entries(f).map(([k, v]) => <li key={k} className={v! < 24 ? "ls-unsafe" : ""}>{({ o2: "O₂ below 16 kPa", co2: "CO₂ above 1 kPa", pressure: "Pressure below 70 kPa", battery: "Battery below 5 %", water: "Water below 1 day" } as Record<string, string>)[k]}: {fmtH(v!)}</li>)}</ul>
      ) : <p className="ok-box">No reading is heading towards an unsafe limit.</p>}

      <h3>Systems</h3>
      <ul className="ls-systems">
        {SYSTEMS.map((k) => {
          const shed = s.shed.includes(k);
          return (
            <li key={k}>
              <label className="toggle"><input type="checkbox" checked={s.systems[k]} onChange={() => ls.toggleSystem(k)} /> {SYSTEM_LABEL[k]}</label>
              {shed && <span className="status-badge small unsafe" title="Switched off automatically: battery empty and generation below the load">Load-shed</span>}
            </li>
          );
        })}
      </ul>
      <label className="toggle">Thermal set point <input type="number" min={15} max={30} step={0.5} value={s.setpointC} onChange={(e) => { const v = Number(e.target.value); if (v >= 15 && v <= 30) ls.setSetpoint(v); }} /> °C</label>

      <h3>Events and emergency systems</h3>
      <ul className="ls-systems">
        <li><label className="toggle"><input type="checkbox" checked={s.events.breach} onChange={(e) => ls.setEvent("breach", e.target.checked)} /> Hull breach (gas loss {LS.breachFractionPerHour * 100} %/h)</label></li>
        <li><label className="toggle"><input type="checkbox" checked={s.events.powerFailure} onChange={(e) => ls.setEvent("powerFailure", e.target.checked)} /> Power failure (no generation; battery only)</label></li>
        <li><button className="btn small danger" onClick={ls.releaseO2} disabled={s.reserveO2Kg <= 0 || s.events.releasing}>{s.events.releasing ? "Releasing emergency O₂…" : "Release emergency O₂"}</button></li>
      </ul>
      <details className="assumptions">
        <summary>Model and assumptions</summary>
        <p className="hint">One well-mixed volume; ideal-gas partial pressures; crew use {LS.o2PerCrewKgDay} kg O₂, make {LS.co2PerCrewKgDay} kg CO₂ and use {LS.waterPerCrewKgDay} kg water per day; electrolysis uses {LS.waterPerKgO2} kg water per kg O₂; recycler recovers {LS.recyclerRecovery * 100} %; solar array {LS.solarPeakFactor}× nominal load (Mars {LS.marsSolarFactor}×), energy storage for {ENVIRONMENTS[env].storageHours} h of nominal load; Sun cycle {Math.round(ENVIRONMENTS[env].sunCycleH * 100) / 100} h ({ENVIRONMENTS[env].source}); thermal control up to {LS.thermalMaxWPerM3} W/m³; hull conductance {LS.hullUA_WPerM2K} W/m²K; proportional thermal control (settles slightly off the set point). Every number is a prototype assumption for plausible orders of magnitude. This is not a certified life-support model and must not be used for real crew safety.</p>
      </details>
    </section>
  );
}
