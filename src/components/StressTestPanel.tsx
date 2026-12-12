import { useEffect, useMemo, useRef, useState } from "react";
import { allZones } from "../domain/building";
import type { HabitatScenario } from "../domain/types";
import { DESTINATION_LABEL, type Destination } from "../mission/mission";
import type { Assumptions } from "../domain/assumptions";
import { RATING_LABEL, representativeRooms, STRESS, STRESS_LABEL, stressKey, stressProblems, stressTestSteps, windowFor, type StressConfig, type StressOptions, type StressResult } from "../safety/stressTest";
import type { LifeLimits, Status } from "../sim/lifeSupport";
import type { StressSummary } from "../report/auditReport";
import type { SavedStress } from "../results";

// HABITAT STRESS TEST (M19, hardened in M20): one click runs every emergency on the current layout with the
// mission engine (src/safety/stressTest.ts). Work is split into short slices so the page stays responsive; the
// run can be cancelled; a result is stale when the layout or the options it depends on change (M20: by content,
// not by object identity). Affected rooms can be highlighted on the plan.

// M21: config, limits and assumptions come from the thresholds panel (absent = defaults).
// M23: `saved` is the result stored with this layout (src/results.ts), restored when the layout is opened.
type Props = { layout: HabitatScenario; destination: Destination; onHighlight: (ids: string[]) => void; onSelect: (zoneId: string) => void; config?: Partial<StressConfig>; limits?: LifeLimits; assumptions?: Assumptions; saved?: SavedStress | null; onResult?: (s: StressSummary | null, key?: string) => void };
const BADGE: Record<Status, string> = { nominal: "safe", caution: "caution", unsafe: "unsafe" };
const bar = (score: number, C: StressConfig) => (score >= C.ratings.resilient ? "ok" : score >= C.ratings.degraded ? "mid" : "bad");
const SLICE_MS = 30, TYPES = "__types";
const sign = (v: number) => (v >= 0 ? `+${v}` : `${v}`);
const PROJ = { o2: "O₂", co2: "CO₂", pressure: "pressure", battery: "battery", water: "water" } as const;

export function StressTestPanel({ layout, destination: envDestination, onHighlight, onSelect, config, limits, assumptions, saved, onResult }: Props) {
  const C: StressConfig = { ...STRESS, ...config, ratings: { ...STRESS.ratings, ...config?.ratings } };
  const [destination, setDestination] = useState<Destination>(envDestination);
  const [where, setWhere] = useState(""); // "" = most-occupied room; TYPES = one room of each type; else a zone id
  const [run, setRun] = useState<{ progress: number; label: string } | null>(null);
  const [result, setResult] = useState<{ key: string; r: StressResult } | null>(saved ? { key: saved.key, r: saved.result } : null);
  const [showAll, setShowAll] = useState(false);
  const token = useRef(0);
  useEffect(() => () => { token.current++; }, []); // stop a running test when the panel goes away
  useEffect(() => setDestination(envDestination), [envDestination]);
  // M23: another layout was opened — show its saved result, or nothing if it has none.
  useEffect(() => { token.current++; setResult(saved ? { key: saved.key, r: saved.result } : null); }, [saved]);
  const zones = allZones(layout);
  useEffect(() => { if (where && where !== TYPES && !zones.some((z) => z.id === where)) setWhere(""); }, [layout]); // eslint-disable-line react-hooks/exhaustive-deps
  const opts: StressOptions = { destination, ...(where === TYPES ? { mode: "types" as const } : where ? { zoneId: where } : {}), ...(config && Object.keys(config).length ? { config } : {}), ...(limits ? { limits } : {}), ...(assumptions ? { assumptions } : {}) };
  const key = useMemo(() => stressKey(layout, opts), [layout, destination, where, config, limits, assumptions]); // eslint-disable-line react-hooks/exhaustive-deps

  const start = () => {
    const my = ++token.current, g = stressTestSteps(layout, opts), k = key;
    setRun({ progress: 0, label: "Starting" }); setShowAll(false); onHighlight([]);
    const tick = () => {
      if (my !== token.current) return;
      const t0 = performance.now();
      for (;;) {
        const n = g.next();
        if (n.done) { setRun(null); setResult({ key: k, r: n.value }); return; }
        if (performance.now() - t0 > SLICE_MS) { setRun(n.value); break; }
      }
      setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  };
  const cancel = () => { token.current++; setRun(null); };
  const problems = useMemo(() => stressProblems(layout), [layout]); // M23: validated once per layout, not per render
  const r = result?.r, stale = !!result && result.key !== key;
  const types = where === TYPES ? representativeRooms(layout).length : 0;
  useEffect(() => { onResult?.(result ? { result: result.r, stale, config: C } : null, result?.key); }, [result, stale]); // eslint-disable-line react-hooks/exhaustive-deps -- M22: for the audit report, M23: with its key, to save with the layout

  return (
    <section className="stress" aria-labelledby="stress-h">
      <h2 id="stress-h">Habitat stress test</h2>
      <p className="hint">Runs a hull breach, fire and chemical leak ({C.windowH} simulated hours) and a power and O₂ generator failure ({C.slowWindowH} h) on this layout with the mission engine (room-level physics). Each is run with nobody responding, then with a standard crew response; room-based emergencies also test an evacuation. Deterministic: the same layout and options give the same result.</p>
      <div className="stress-controls">
        <label className="field"><span className="field-label">Emergency room</span>
          <select value={where} onChange={(e) => setWhere(e.target.value)} disabled={!!run}>
            <option value="">Most-occupied room (automatic)</option>
            <option value={TYPES}>Each room type (worst case)</option>
            {zones.map((z) => <option key={z.id} value={z.id}>{z.name}</option>)}
          </select>
        </label>
        <label className="field"><span className="field-label">Site</span>
          <select value={destination} onChange={(e) => setDestination(e.target.value as Destination)} disabled={!!run}>
            {(Object.keys(DESTINATION_LABEL) as Destination[]).map((d) => <option key={d} value={d}>{DESTINATION_LABEL[d]}</option>)}
          </select>
        </label>
      </div>
      {types > 0 && <p className="hint">Tests {types} emergency rooms (one per room type); takes about {types}× longer.</p>}
      {problems.length > 0 && <p className="warn-box" role="alert">{problems.join(" ")}</p>}
      <div className="ls-controls">
        {!run ? <button className="btn primary" onClick={start} disabled={problems.length > 0}>{r ? "Re-run stress test" : "Run stress test"}</button>
          : <button className="btn" onClick={cancel}>Cancel</button>}
      </div>
      {run && (
        <div className="bar-row" role="status" aria-live="polite">
          <div className="bar-head"><span>{run.label}</span><span className="mono">{Math.round(run.progress * 100)} %</span></div>
          <div className="bar"><div className="bar-fill mid" style={{ width: `${run.progress * 100}%` }} /></div>
        </div>
      )}
      {r && !r.ok && <p className="warn-box" role="alert">{r.reason}</p>}
      {r && r.ok && (
        <div className={stale ? "is-stale" : undefined}>
          {stale && <div className="stale" role="status">The layout, the test options or the thresholds changed since this result. <button className="btn small" onClick={start} disabled={!!run || problems.length > 0}>Re-run</button></div>}
          <div className={`status-card ${BADGE[r.status]}`}>
            <div>
              <div className={`status-badge ${BADGE[r.status]}`}>{RATING_LABEL[r.status]}</div>
              <div className="status-sub">Habitat resilience · {DESTINATION_LABEL[r.destination]} · prototype heuristic</div>
            </div>
            <div className="score"><span className="score-num">{r.score}</span><span className="score-max">/100</span></div>
          </div>

          {/* D-08: emergencies that change the way out. Guarded on `r.egress` because a result saved before
              M24 does not have the block; an old result simply shows no section. */}
          {r.egress && <>
            <h3>Way out of the habitat</h3>
            <div className={`status-card ${BADGE[r.egress.status]}`}>
              <div>
                <div className={`status-badge ${BADGE[r.egress.status]}`}>{RATING_LABEL[r.egress.status]}</div>
                <div className="status-sub">Worst egress emergency · not included in the habitat score above</div>
              </div>
              <div className="score"><span className="score-num">{r.egress.score}</span><span className="score-max">/100</span></div>
            </div>
            <table className="cmp-table stress-egress">
              <thead><tr><th>Emergency</th><th>Rooms still reaching an exit</th><th>Result</th></tr></thead>
              <tbody>
                {/* A room can be stranded before the emergency (a door saved locked, no stair to the ground).
                    Such a room is not counted against this scenario, so the cell says who was already cut
                    off rather than reading "0 stranded" beside a caution badge. */}
                {r.egress.scenarios.map((e) => (
                  <tr key={e.kind}>
                    <td title={e.what}>{e.label}</td>
                    <td className="mono">{e.reachable}/{e.totalRooms}{e.baselineReachable < e.totalRooms ? ` (${e.baselineReachable}/${e.totalRooms} before)` : ""}</td>
                    <td><span className={`status-badge small ${BADGE[e.status]}`}>{e.stranded.length ? `${e.stranded.length} stranded` : e.reachable < e.totalRooms ? `${e.totalRooms - e.reachable} already stranded` : "no room stranded"}</span></td>
                  </tr>
                ))}
              </tbody>
            </table>
            <ul className="hint stress-notes">{r.egress.scenarios.map((e) => <li key={e.kind}><strong>{e.label}:</strong> {e.what} {e.recommendation}</li>)}</ul>
          </>}

          <h3>Scenarios</h3>
          {r.scenarios.map((s) => {
            const proj = (Object.entries(s.impact.projectedH) as [keyof typeof PROJ, number][]).filter(([, v]) => v < 7 * 24).sort((a, b) => a[1] - b[1]);
            return (
              <details key={s.kind} className="stress-scenario">
                <summary>
                  <div className="bar-row">
                    <div className="bar-head"><span>{s.label}{s.target ? ` · ${s.target.name}` : ""} <span className={`status-badge small ${BADGE[s.status]}`}>{s.status === "nominal" ? "no unsafe room" : s.status}</span></span><span className="mono">{s.score}/100</span></div>
                    <div className="bar"><div className={`bar-fill ${bar(s.score, C)}`} style={{ width: `${s.score}%` }} /></div>
                  </div>
                </summary>
                <ul className="stress-impact">
                  <li>Without a response, over {windowFor(s.kind, C)} h: rooms affected {s.affected.length} of {s.rooms.length}{s.affected.length > 0 && <> <button className="btn small" onClick={() => onHighlight(s.affected)}>Show on plan</button></>}</li>
                  <li>Lowest crew health {s.impact.lowestHealth}{"\u00a0"}% (simulated){s.impact.crewLost ? ` · crew lost after ${s.impact.crewLostH}\u00a0h` : ""} · {s.impact.recoveredH !== null ? `recovered after ${s.impact.recoveredH}\u00a0h` : "not recovered"}</li>
                  <li>At the end (worst room): O₂ {s.impact.end.o2}{"\u00a0"}kPa · CO₂ {s.impact.end.co2}{"\u00a0"}kPa · pressure {s.impact.end.pressure}{"\u00a0"}kPa · {s.impact.end.temp}{"\u00a0"}°C{s.impact.shed.length ? ` · load-shed: ${s.impact.shed.join(", ")}` : ""}</li>
                  <li>Resources: battery {sign(s.impact.batteryPct)} % · water {sign(s.impact.waterKg)} kg · O₂ reserve −{s.impact.o2ReserveKg} kg · N₂ reserve −{s.impact.n2ReserveKg} kg · spare kits {s.impact.sparesUsed}</li>
                  {proj.length > 0 && <li>Projected (habitat average, current rate): {proj.map(([k, v]) => `${PROJ[k]} unsafe in ${v}\u00a0h`).join(" · ")}</li>}
                  {s.evacuation && <li>Evacuation after {C.responseDelayS / 60} min: lowest crew health {s.evacuation.lowestHealth}{"\u00a0"}%{s.evacuation.lastOutS !== null ? ` · last person out ≈ ${s.evacuation.lastOutS}\u00a0s after the order` : ""}{s.evacuation.stranded ? ` · ${s.evacuation.stranded} without a route` : ""}</li>}
                </ul>
                {s.locations.length > 1 && (
                  <div className="m-rooms-wrap">
                    <table className="lib-table stress-locs" aria-label={`${s.label}: emergency rooms tested`}>
                      <thead><tr><th>Emergency room</th><th>No response</th><th>With response</th><th>Unsafe rooms</th></tr></thead>
                      <tbody>{s.locations.map((l) => <tr key={l.zoneId}><td>{l.name}</td><td className="mono">{l.score}</td><td className="mono">{l.responseScore}</td><td className="mono">{l.unsafeRooms}</td></tr>)}</tbody>
                    </table>
                  </div>
                )}
                {s.recommendations.length > 0 && <ul className="stress-recs">{s.recommendations.map((t, i) => <li key={i}>→ {t}</li>)}</ul>}
              </details>
            );
          })}

          <h3>Rooms <span className="hint">(mean over scenarios; worst first)</span></h3>
          <div className="m-rooms-wrap">
            <table className="lib-table">
              <thead><tr><th>Room</th><th>Score</th><th>Rating</th><th>Hurt most by</th></tr></thead>
              <tbody>{(showAll ? r.rooms : r.rooms.slice(0, 12)).map((x) => (
                <tr key={x.zoneId}>
                  <td><button className="btn small link" onClick={() => onSelect(x.zoneId)} title="Select this room on the plan">{x.name}</button></td>
                  <td className="mono">{x.score}</td>
                  <td><span className={`status-badge small ${BADGE[x.status]}`}>{RATING_LABEL[x.status]}</span></td>
                  <td>{STRESS_LABEL[x.worstScenario]}</td>
                </tr>
              ))}</tbody>
            </table>
          </div>
          {r.rooms.length > 12 && <button className="btn small" onClick={() => setShowAll((v) => !v)}>{showAll ? "Show fewer" : `Show all ${r.rooms.length} rooms`}</button>}

          {r.recommendations.length > 0 && <>
            <h3>Recommended corrective actions</h3>
            <ul className="stress-recs">{r.recommendations.map((t, i) => <li key={i}>→ {t}</li>)}</ul>
          </>}
          <ul className="hint stress-notes">{r.notes.map((t, i) => <li key={i}>{t}</li>)}</ul>
          <details className="assumptions">
            <summary>Stress-test assumptions</summary>
            <ul>
              <li>The emergency starts {C.startOpsH} h into habitat operations. Breach, fire and leak are simulated for {C.windowH} h; power and O₂ failures for {C.slowWindowH} h (10 s steps, conditions read every {C.sampleS / 60} min). Crew follow their daily schedule. Random equipment failures are off; seed {C.seed}.</li>
              <li>Baseline: nobody responds and nothing is repaired. Tested response: the crew's standing order to repair plus one action after {C.responseDelayS / 60} min (isolate the room for breach and leak, fire suppression, emergency O₂ release). Evacuation (breach, fire, leak): crew leave after the response time and their route's walking time, queueing at the exit; until then they are exposed in their room.</li>
              <li>Room score = 100 × (1 − (unsafe hours + {C.cautionWeight} × caution hours) ÷ window hours), using the mission dashboard's life-support limits. Scenario score = {C.roomWeight} × mean room score + {C.crewWeight} × lowest simulated crew health. Habitat resilience = mean of the scenario scores. Rating: ≥ {C.ratings.resilient} resilient, ≥ {C.ratings.degraded} degraded, else fragile.</li>
              <li>If the simulated crew is lost, the simulation continues so room conditions keep evolving; the time of the loss is reported. "Each room type" tests up to {C.maxLocations} rooms and reports the worst one per scenario.</li>
            </ul>
            <p className="hint">Prototype assumptions, not certified limits. Change them in the Thresholds panel. {r.ms} ms on this device.</p>
          </details>
        </div>
      )}
    </section>
  );
}
