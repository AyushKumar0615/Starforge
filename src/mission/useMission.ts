import { useEffect, useMemo, useRef, useState } from "react";
import { analyseBuildingEgress } from "../domain/buildingEgress";
import type { HabitatScenario } from "../domain/types";
import { newId } from "../scenarioOps";
import { hoursToUnsafe, overall, ratesPerHour, readings } from "../sim/lifeSupport";
import { advanceMission, applyAction, createMission, habitatFor, missionMarkers, phaseAt, type Destination, type Mission, type MissionAction, type ScenarioKind } from "./mission";
import { duplicateMission, loadMissions, saveMissions } from "./missionStore";

// MISSION RUNNER (M13): the saved-missions library and the active mission. Ticks the pure mission engine
// while running (whole fixed steps only, so playback speed never changes results), saves on pause, on close,
// on switching missions and on demand. Evacuation estimates come from the mission's own habitat snapshot.

export const MISSION_SPEEDS = [60, 600, 3600, 21600, 86400] as const; // mission seconds per real second
export const MISSION_TICK_MS = 250;
const initial = (() => { try { return loadMissions(); } catch { return { missions: [] as Mission[], kept: [] as unknown[], warning: "Missions could not be loaded." }; } })();

export function useMission() {
  const [missions, setMissions] = useState<Mission[]>(initial.missions);
  const [notice, setNotice] = useState<string | undefined>(initial.warning);
  const [active, setActiveRaw] = useState<Mission | null>(null);
  const ref = useRef<Mission | null>(null);
  const setActive = (m: Mission | null) => { ref.current = m; setActiveRaw(m); };
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<(typeof MISSION_SPEEDS)[number]>(3600);
  const [dirty, setDirty] = useState(false);

  const persist = (list: Mission[]) => {
    const err = saveMissions(list, localStorage, initial.kept);
    if (err) { setNotice(err); return false; }
    setMissions(list); return true;
  };
  const saveActive = (m = ref.current) => {
    if (!m) return;
    const stamped = { ...m, updatedAt: new Date().toISOString() };
    if (persist(missions.some((x) => x.id === m.id) ? missions.map((x) => (x.id === m.id ? stamped : x)) : [...missions, stamped])) { setActive(stamped); setDirty(false); }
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

  const evacuationS = useMemo(() => (active ? analyseBuildingEgress(active.layout).evacuation.groupEstimateS : null), [active?.id, active?.layout]); // eslint-disable-line react-hooks/exhaustive-deps
  const view = useMemo(() => {
    if (!active) return null;
    const h = habitatFor(active), ls = active.state.ls;
    const rs = ls ? readings(ls, h, active.destination) : null;
    return { phase: phaseAt(active, active.state.t), readings: rs, status: rs ? overall(rs) : ("nominal" as const), rates: ls ? ratesPerHour(ls, h, active.destination) : null, forecasts: ls ? hoursToUnsafe(ls, h, active.destination) : {}, markers: missionMarkers(active) };
  }, [active]);

  return {
    missions, notice, setNotice, active, view, running, setRunning, speed, setSpeed, dirty, evacuationS,
    create: (p: { name: string; layout: HabitatScenario; destination: Destination; crew: number; durationDays: number; emergency: { kind: ScenarioKind; atHour: number }; seed: number }) => {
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
      const fresh = createMission({ id: m.id, name: m.name, layout: m.layout, destination: m.destination, crew: m.crew, durationDays: m.durationDays, emergency: m.emergency, seed: m.seed, now: m.createdAt });
      setActive({ ...fresh, updatedAt: new Date().toISOString() });
      setDirty(true);
    },
    remove: (id: string) => { if (ref.current?.id === id) { setRunning(false); setActive(null); } persist(missions.filter((m) => m.id !== id)); },
    act: (a: MissionAction) => { const m = ref.current; if (!m) return; const s = applyAction(m, m.state, a, evacuationS); if (s !== m.state) { setActive({ ...m, state: s }); setDirty(true); } },
  };
}
export type MissionRunner = ReturnType<typeof useMission>;
