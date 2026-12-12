import { useEffect, useMemo, useRef, useState } from "react";
import type { HabitatScenario } from "../domain/types";
import { advance, ENVIRONMENTS, habitatOf, hourOf, hoursToUnsafe, initialState, solarHourOf, isRunning, SYSTEMS, overall, ratesPerHour, readings, type Environment, type Limits, type LsState, type SystemKey } from "./lifeSupport";

// LIFE-SUPPORT RUNNER (M12): owns the simulation state for the App, ticks it while running, keeps a short
// history for the dashboard's trend lines, and exposes the crew's controls. One instance is shared by the
// dashboard and the 3D view (equipment, helmet readout, alarm lighting), so both always show the same state.

export const SPEEDS = [1, 60, 600, 3600] as const; // simulated seconds per real second
export const TICK_MS = 250;
export const HISTORY = 240;
export type Sample = { t: number; o2: number; co2: number; pressure: number; temp: number; battery: number; batteryKWh: number; available: number; water: number };

export function useLifeSupport(scenario: HabitatScenario, env: Environment, hour: number, limits?: Limits) { // limits: M21 threshold profile (classification only)
  // M21: the status limits come from the thresholds panel (absent = defaults); changing them does not restart the run.
  // M24 merge: scenario.modules joins the dependency list, so a module change re-derives the habitat too.
  const h = useMemo(() => ({ ...habitatOf(scenario), ...(limits ? { limits } : {}) }), [scenario.crewSize, scenario.habitat, scenario.building, scenario.modules, limits]); // eslint-disable-line react-hooks/exhaustive-deps
  const key = `${h.crew}|${h.volumeM3}|${h.floorAreaM2}|${h.hullAreaM2}`;
  const [state, setStateRaw] = useState<LsState>(() => initialState(h, hour, env));
  // The latest state lives in a ref too, so ticks and crew actions never race (no side effects in updaters).
  const ref = useRef(state);
  const setState = (next: LsState | ((s: LsState) => LsState)) => { ref.current = typeof next === "function" ? next(ref.current) : next; setStateRaw(ref.current); };
  const [running, setRunning] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(60);
  const [history, setHistory] = useState<Sample[]>([]);
  const [resetNote, setResetNote] = useState<string | null>(null);
  const envRef = useRef(env);
  envRef.current = env;

  // A different habitat (crew, size, storeys) starts a fresh simulation: its gas amounts are per volume.
  const firstKey = useRef(key);
  useEffect(() => {
    if (firstKey.current === key) return;
    firstKey.current = key;
    setState(initialState(h, hour, envRef.current));
    setHistory([]);
    setResetNote("Simulation restarted because the habitat changed (crew, size or storeys).");
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (!running) return;
    const id = setInterval(() => {
      const n = advance(ref.current, h, envRef.current, (speed * TICK_MS) / 1000);
      const r = readings(n, h, envRef.current);
      const v = (k: string) => r.find((x) => x.key === k)!.value;
      setState(n);
      setHistory((hs) => [...hs, { t: n.t, o2: v("o2"), co2: v("co2"), pressure: v("pressure"), temp: v("temp"), battery: v("power"), batteryKWh: n.batteryKWh, available: SYSTEMS.filter((k) => isRunning(n, k)).length, water: v("water") }].slice(-HISTORY));
    }, TICK_MS);
    return () => clearInterval(id);
  }, [running, speed, h]);

  const rs = useMemo(() => readings(state, h, env, limits), [state, h, env, limits]);
  const actions = {
    toggleSystem: (k: SystemKey) => setState((s) => ({ ...s, systems: { ...s.systems, [k]: !s.systems[k] } })),
    setSetpoint: (c: number) => setState((s) => ({ ...s, setpointC: c })),
    setEvent: (k: "breach" | "powerFailure", on: boolean) => setState((s) => ({ ...s, events: { ...s.events, [k]: on } })),
    releaseO2: () => setState((s) => (s.reserveO2Kg > 0 ? { ...s, events: { ...s.events, releasing: true } } : s)),
    // Paused: the time-of-day slider moves the Sun (P0-3: the environment's own cycle; same as the clock on Earth).
    setHour: (hr: number) => setState((s) => ({ ...s, startHour: ((((hr / 24 - s.t / 3600 / ENVIRONMENTS[envRef.current].sunCycleH) % 1) + 1) % 1) * 24 })),
    reset: () => { setState(initialState(h, hour, envRef.current)); setHistory([]); setResetNote(null); },
  };
  return {
    habitat: h, state, readings: rs, status: overall(rs), hour: hourOf(state), solarHour: solarHourOf(state, env),
    rates: useMemo(() => ratesPerHour(state, h, env), [state, h, env]),
    forecasts: useMemo(() => hoursToUnsafe(state, h, env, limits), [state, h, env, limits]),
    running, setRunning, speed, setSpeed, history, resetNote, ...actions,
  };
}
export type LifeSupport = ReturnType<typeof useLifeSupport>;
