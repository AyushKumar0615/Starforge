import { LIMITS_LS, type LifeLimits } from "../sim/lifeSupport";
import type { NodeValues } from "../sim/atmosphere";

// ROOM ATMOSPHERE OVERLAY (M15, pure): the colour of a room's floor tint in 3D for the chosen metric.
// Scales run from good (green) through caution (amber) to unsafe (red) at the prototype limits (LIMITS_LS),
// so the 3D colours mean the same as the dashboard's status badges.
export type AirMetric = "status" | "o2" | "co2" | "pressure" | "temp" | "tox";
export const AIR_METRICS: AirMetric[] = ["status", "o2", "co2", "pressure", "temp", "tox"];
export const AIR_METRIC_LABEL: Record<AirMetric, string> = { status: "Status", o2: "O₂", co2: "CO₂", pressure: "Pressure", temp: "Temperature", tox: "Contaminants" };
const GOOD = [63, 182, 139], WARN = [224, 160, 48], BAD = [224, 64, 64];
const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.max(0, Math.min(1, t))));
const hex = (c: number[]) => `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
// 0 = good, 1 = at the caution limit, 2 = at (or beyond) the unsafe limit.
function badness(m: Exclude<AirMetric, "status">, v: NodeValues, L: LifeLimits): number {
  const ramp = (x: number, good: number, caution: number, unsafe: number) => {
    const dir = caution < good ? -1 : 1, d = (x - good) * dir, c = (caution - good) * dir, u = (unsafe - good) * dir;
    return d <= 0 ? 0 : d <= c ? d / c : 1 + Math.min(1, (d - c) / (u - c));
  };
  switch (m) {
    case "o2": return ramp(v.o2, 21.3, L.o2.caution, L.o2.unsafe);
    case "co2": return ramp(v.co2, 0.04, L.co2.caution, L.co2.unsafe);
    case "pressure": return ramp(v.total, 101.3, L.pressure.caution, L.pressure.unsafe);
    case "tox": return ramp(v.tox, 0, L.tox.caution, L.tox.unsafe);
    case "temp": return v.temp >= 22.5 ? ramp(v.temp, 22.5, L.temp.caution[1], L.temp.unsafe[1]) : ramp(v.temp, 22.5, L.temp.caution[0], L.temp.unsafe[0]);
  }
}
// M21: `L` = the limits the colours are scaled to (a mission's own snapshot; default LIMITS_LS).
export function airColor(m: AirMetric, v: NodeValues, status: "nominal" | "caution" | "unsafe", L: LifeLimits = LIMITS_LS): string {
  if (m === "status") return hex(status === "unsafe" ? BAD : status === "caution" ? WARN : GOOD);
  const b = badness(m, v, L);
  return hex(b <= 1 ? mix(GOOD, WARN, b) : mix(WARN, BAD, b - 1));
}

// M18 LAYER CONTROLS: which simulation visuals the 3D view draws (the room tint has its own metric picker).
// Every layer shows simulation state as it is; switching one off only hides it.
export type SimLayer = "airflow" | "vents" | "hazards" | "haze" | "equipment";
export const SIM_LAYERS: SimLayer[] = ["airflow", "vents", "hazards", "haze", "equipment"];
export const SIM_LAYER_LABEL: Record<SimLayer, string> = { airflow: "Airflow", vents: "Vents & hatches", hazards: "Breach & leak", haze: "Smoke & low pressure", equipment: "Equipment faults" };
export type SimLayers = Record<SimLayer, boolean>;
export const ALL_SIM_LAYERS: SimLayers = { airflow: true, vents: true, hazards: true, haze: true, equipment: true };
// The layer a mission marker belongs to (crew and fire are always drawn).
export const markerLayer = (kind: string): SimLayer | null => (kind === "failure" ? "equipment" : kind === "breach" || kind === "leak" ? "hazards" : null);
