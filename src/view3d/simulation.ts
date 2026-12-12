import { emergencyExit } from "../domain/envelope";
import { ASSUMPTIONS } from "../domain/assumptions";
import { floorScenario } from "../domain/building";
import type { HabitatScenario } from "../domain/types";
import { fromScene, toScene, type Vec3 } from "./coords";
import type { DoorMode } from "./doors";
import type { Lighting } from "./environment";

// HABITAT SIMULATION MODES (M11, pure). Scripted operating states for the walkthrough, not physics:
// - normal: everything as configured;
// - power failure: battery emergency lighting, lifts out of service, powered sliding doors fail open;
// - fire drill: emergency lighting, lifts out of service (never use lifts in a fire), doors automatic, and a
//   timed drill: walk to the exterior exit; the time is compared with the evacuation model's estimate for
//   the place where the drill started (its distance along the route ÷ walking speed).
// None of this changes the audit or the evacuation analysis.

export type SimMode = "normal" | "power-failure" | "fire-drill";
export const SIM_LABEL: Record<SimMode, string> = { normal: "Normal operation", "power-failure": "Power failure", "fire-drill": "Fire drill" };
export type SimState = { lighting: Lighting | null; liftsWork: boolean; doorMode: DoorMode | null; drill: boolean; message: string };

export function simState(mode: SimMode): SimState {
  switch (mode) {
    case "normal": return { lighting: null, liftsWork: true, doorMode: null, drill: false, message: "" };
    case "power-failure": return { lighting: "emergency", liftsWork: false, doorMode: "open", drill: false, message: "Power failure: battery lighting, lifts out of service, doors held open." };
    case "fire-drill": return { lighting: "emergency", liftsWork: false, doorMode: "auto", drill: true, message: "Fire drill: walk to the exterior exit. Lifts are out of service; use stairs and ladders." };
  }
}

// Exterior exit points in scene X/Z (on the ground floor).
export const exitPoints = (s: HabitatScenario): Vec3[] => s.exits.filter(emergencyExit).map((e) => toScene(s.habitat, e.position));
export const EXIT_REACH = 1.2; // m from the exit opening's centre counts as "out"
export function atExit(s: HabitatScenario, floorId: string, p: { x: number; z: number }): boolean {
  return floorId === "ground" && exitPoints(s).some((e) => Math.hypot(e.x - p.x, e.z - p.z) <= EXIT_REACH);
}
// Drill result: the walked time against the model's walking time from the start point (null if no route there).
export function drillResult(elapsedS: number, startExitDistanceM: number | null, a = ASSUMPTIONS) {
  const modelS = startExitDistanceM === null ? null : Math.round((startExitDistanceM / a.walkingSpeed) * 10) / 10;
  return { elapsedS: Math.round(elapsedS * 10) / 10, modelS, ratio: modelS ? Math.round((elapsedS / modelS) * 100) / 100 : null };
}

// The room the astronaut stands in on a storey (plan containment), for the room-light switch.
export function roomAt(s: HabitatScenario, floorId: string, p: { x: number; z: number }): string | null {
  const q = fromScene(s.habitat, { x: p.x, y: 0, z: p.z });
  return floorScenario(s, floorId).zones.find((z) => q.x > z.rect.x && q.x < z.rect.x + z.rect.width && q.y > z.rect.y && q.y < z.rect.y + z.rect.length)?.id ?? null;
}

// SUN (M11): a simple daily arc, illustrative (no ephemeris): rises at 06:00 in the east (+X), highest at
// 12:00, sets at 18:00. Returns a unit direction towards the sun and a 0–1 daylight factor.
export function sunAt(hour: number): { dir: Vec3; daylight: number } {
  const t = ((((hour - 6) / 12) % 2) + 2) % 2; // 0..2 over a day; 0..1 = day
  const ang = Math.PI * t; // 0 = east horizon, π/2 = zenith, π = west horizon
  const el = Math.sin(ang), az = Math.cos(ang);
  const y = Math.max(el, -1), len = Math.hypot(az, y, 0.35) || 1;
  return { dir: { x: az / len, y: y / len, z: 0.35 / len }, daylight: Math.max(0, Math.min(1, el * 3)) };
}

// INTERIOR LIGHT POOL (M11): the n ceiling light panels nearest the camera get a real point light each
// (the rest stay emissive), so rooms around the viewer are lit without one light per room.
export function nearestLights<T extends { x: number; y: number; z: number }>(panels: T[], cam: { x: number; y: number; z: number }, n: number): T[] {
  return [...panels].sort((a, b) => Math.hypot(a.x - cam.x, a.y - cam.y, a.z - cam.z) - Math.hypot(b.x - cam.x, b.y - cam.y, b.z - cam.z)).slice(0, n);
}
