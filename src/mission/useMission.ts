import { useEffect, useMemo, useRef, useState } from "react";
import { analyseBuildingEgress } from "../domain/buildingEgress";
import type { HabitatScenario } from "../domain/types";
import { newId } from "../scenarioOps";
import { hoursToUnsafe, overall, ratesPerHour, readings, type Limits, type LifeLimits } from "../sim/lifeSupport";
import { adviseSteps, forecast, type Advice } from "./advisor";
import { advanceMission, airFlows, airLinks, applyAction, createMission, habitatFor, missionMarkers, phaseAt, roomStates, type Destination, type Mission, type Evacuation, type MissionAction, type Ops, type ScenarioKind } from "./mission";
import { commitMissions, duplicateMission, loadMissions, MISSION_KEY } from "./missionStore";
import { ForecastClient, type ForecastResult } from "./forecastClient";
import { logistics } from "./logistics";

// MISSION RUNNER (M13): the saved-missions library and the active mission. Ticks the pure mission engine
// while running (whole fixed steps only, so playback speed never changes results), saves on pause, on close,
// on switching missions and on demand. Evacuation estimates come from the mission's own habitat snapshot.

export const MISSION_SPEEDS = [60, 600, 3600, 21600, 86400] as const; // mission seconds per real second
export const MISSION_TICK_MS = 250;
export const LIVE_FORECAST_MS = 2000;
const initial = (() => { try { return loadMissions(); } catch { return { missions: [] as Mission[], kept: [] as unknown[], warning: "Missions could not be loaded." }; } })();

export function useMission(limits?: Limits) { // limits: M21 threshold profile for the displayed readings (the engine keeps its own)
  const [missions, setMissions] = useState<Mission[]>(initial.missions);
  const [notice, setNotice] = useState<string | undefined>(initial.warning);
  const [active, setActiveRaw] = useState<Mission | null>(null);
  const ref = useRef<Mission | null>(null);
  const setActive = (m: Mission | null) => { ref.current = m; setActiveRaw(m); };
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<(typeof MISSION_SPEEDS)[number]>(3600);
  const [dirty, setDirty] = useState(false);

  // M23: saves merge with what other tabs saved since (missionStore.commitMissions) instead of overwriting it.
  const persist = (list: Mission[]) => {
    const r = commitMissions(missions, list, localStorage, newId);
    if (!r.ok) { setNotice(r.error); return false; }
    setMissions(r.missions);
    if (r.message) setNotice(r.message);
    return r.notes;
  };
  // Another tab saved missions: refresh the library (the open mission keeps running unchanged).
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === MISSION_KEY || e.key === null) { try { setMissions(loadMissions().missions); } catch { /* keep the current list */ } } };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  const saveActive = (m = ref.current) => {
    if (!m) return;
    const stamped = { ...m, updatedAt: new Date().toISOString() };
    const notes = persist(missions.some((x) => x.id === m.id) ? missions.map((x) => (x.id === m.id ? stamped : x)) : [...missions, stamped]);
    if (!notes) return;
    // Changed in another tab too: this tab's version was saved as a copy, which the open mission becomes.
    const conflict = notes.find((n) => n.kind === "conflict" && n.id === m.id);
    setActive(conflict && conflict.kind === "conflict" ? { ...stamped, id: conflict.copyId, name: conflict.name } : stamped);
    setDirty(false);
  };

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const m = ref.current;
      if (!m) return;
      const s = advanceMission(m, m.state, (speed * MISSION_TICK_MS) / 1000);
      setActive({ ...m, state: s });
      setDirty(true);
      if (s.outcome !== "running") setRunning(false);
    }, MISSION_TICK_MS);
    return () => clearInterval(id);
  }, [running, speed]);
  // Pausing saves (so closing the tab later loses at most the run since the last pause).
  const wasRunning = useRef(false);
  useEffect(() => { if (wasRunning.current && !running) saveActive(); wasRunning.current = running; }, [running]); // eslint-disable-line react-hooks/exhaustive-deps

  // M14 decision support; M15 live forecast. While paused the 48 h forecast is computed at once; while running
  // it is refreshed every LIVE_FORECAST_MS in a background worker (stamped with the mission time it started
  // from). The advisor runs on request, yielding to the browser between simulations, and is marked stale once
  // the mission moves on.
  const paused = useMemo(() => (active?.state.ls && !running && active.state.outcome === "running" ? forecast(active, active.state, 48) : null), [active, running]);
  const client = useRef<ForecastClient | null>(null);
  const [live, setLive] = useState<(ForecastResult & { id: string }) | null>(null);
  useEffect(() => {
    if (!running) return;
    client.current ??= new ForecastClient();
    const ask = () => { const m = ref.current; if (m?.state.ls && m.state.outcome === "running") client.current!.run(m, 48, (r) => setLive({ ...r, id: m.id })); };
    ask();
    const id = setInterval(ask, LIVE_FORECAST_MS);
    return () => clearInterval(id);
  }, [running]);
  useEffect(() => () => client.current?.dispose(), []);
  const liveNow = running && live && live.id === active?.id ? live : null;
  const outlook = paused ?? liveNow?.outlook ?? null;
  const [advice, setAdvice] = useState<{ id: string; base: Mission["state"]; result: Advice | null; busy: boolean; done: number } | null>(null);
  const adviceRun = useRef(0);
  const runAdvisor = () => {
    const m = ref.current;
    if (!m) return;
    const token = ++adviceRun.current, g = adviseSteps(m, m.state, { evacuationS });
    setRunning(false);
    setAdvice({ id: m.id, base: m.state, result: null, busy: true, done: 0 });
    let n = 0;
    const tick = () => {
      if (token !== adviceRun.current) return;
      const t0 = performance.now();
      for (;;) {
        const r = g.next();
        if (r.done) { setAdvice({ id: m.id, base: m.state, result: r.value, busy: false, done: n }); return; }
        n++;
        if (performance.now() - t0 > 30) break;
      }
      setAdvice({ id: m.id, base: m.state, result: null, busy: true, done: n });
      setTimeout(tick, 0);
    };
    setTimeout(tick, 0);
  };
  const evacuationS = useMemo(() => (active ? analyseBuildingEgress(active.layout).evacuation.groupEstimateS : null), [active?.id, active?.layout]); // eslint-disable-line react-hooks/exhaustive-deps
  const view = useMemo(() => {
    if (!active) return null;
    const h = habitatFor(active), ls = active.state.ls;
    const rs = ls ? readings(ls, h, active.destination, limits) : null;
    return { phase: phaseAt(active, active.state.t), readings: rs, status: rs ? overall(rs) : ("nominal" as const), rates: ls ? ratesPerHour(ls, h, active.destination) : null, forecasts: ls ? hoursToUnsafe(ls, h, active.destination, limits) : {}, markers: missionMarkers(active), rooms: roomStates(active), links: airLinks(active), flows: airFlows(active), logistics: logistics(active, active.state) };
  }, [active, limits]);

  return {
    missions, notice, setNotice, active, view, running, setRunning, speed, setSpeed, dirty, evacuationS, outlook,
    outlookInfo: paused ? { live: false, at: active!.state.t, viaWorker: false, ms: 0 } : liveNow ? { live: true, at: liveNow.at, viaWorker: liveNow.viaWorker, ms: liveNow.ms } : null,
    advice: advice && active && advice.id === active.id ? { ...advice, stale: advice.base !== active.state } : null, runAdvisor, clearAdvice: () => { adviceRun.current++; setAdvice(null); },
    // Apply the first recommended step; the rest of the plan stays (it was computed assuming this step).
    applyAdvice: () => { const st = advice?.result?.steps[0]; const m = ref.current; if (!st || !m) return; const next = applyAction(m, m.state, st.action, evacuationS); if (next !== m.state) { setActive({ ...m, state: next }); setDirty(true); } setAdvice({ ...advice!, base: next, result: { ...advice!.result!, steps: advice!.result!.steps.slice(1) } }); },
    create: (p: { name: string; layout: HabitatScenario; destination: Destination; crew: number; durationDays: number; emergency: { kind: ScenarioKind; atHour: number }; seed: number; ops?: Ops; limits?: LifeLimits; evacuation?: Evacuation }) => {
      if (ref.current && dirty) saveActive();
      const m = createMission({ ...p, id: newId(), now: new Date().toISOString() });
      setRunning(false);
      if (persist([...missions, m])) setActive(m);
    },
    open: (id: string) => { if (ref.current && dirty) saveActive(); setRunning(false); setActive(missions.find((m) => m.id === id) ?? null); setDirty(false); },
    close: () => { setRunning(false); if (dirty) saveActive(); setActive(null); },
    save: () => saveActive(),
    // Duplicate as-is (same definition and progress) or restart (same definition, from launch).
    duplicate: (id: string) => { const m = missions.find((x) => x.id === id); if (m) persist([...missions, duplicateMission(m, newId(), new Date().toISOString())]); },
    restart: () => {
      const m = ref.current;
      if (!m) return;
      setRunning(false);
      const fresh = createMission({ id: m.id, name: m.name, layout: m.layout, destination: m.destination, crew: m.crew, durationDays: m.durationDays, emergency: m.emergency, seed: m.seed, now: m.createdAt, ops: m.ops });
      setActive({ ...fresh, updatedAt: new Date().toISOString() });
      setDirty(true);
    },
    remove: (id: string) => { if (ref.current?.id === id) { setRunning(false); setActive(null); } persist(missions.filter((m) => m.id !== id)); },
    act: (a: MissionAction) => { const m = ref.current; if (!m) return; const s = applyAction(m, m.state, a, evacuationS); if (s !== m.state) { setActive({ ...m, state: s }); setDirty(true); } },
  };
}
export type MissionRunner = ReturnType<typeof useMission>;
