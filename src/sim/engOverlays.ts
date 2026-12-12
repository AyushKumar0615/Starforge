import { allZones, floorOfZone, floorsOf, GROUND_ID } from "../domain/building";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import { ATMOS, orificeRate, PHYS, type NodeValues } from "./atmosphere";
import { habitatOf, LIMITS_LS, LS, M, pressures, R, type Environment, type LsState } from "./lifeSupport";

// ENGINEERING OVERLAYS (P1, pure). One value per room for a 3D floor tint, each tagged with WHERE IT COMES FROM:
//  - "simulated":   read from the app's running room-level atmosphere simulation (a mission with rooms).
//  - "calculated":  a closed-form estimate from the app's own prototype models and assumptions (lifeSupport.ts /
//                   atmosphere.ts): the inputs and formula are stated in `method`. Not validated engineering.
//  - "illustrative": a relative index from geometry only (no physical units). For discussion, not for design.
// Nothing here is a validated engineering calculation; the UI says so for every overlay.

export type EngKind = "temperature" | "radiation" | "oxygen" | "pressure";
export const ENG_KINDS: EngKind[] = ["temperature", "radiation", "oxygen", "pressure"];
export const ENG_LABEL: Record<EngKind, string> = { temperature: "Temperature", radiation: "Radiation exposure", oxygen: "Oxygen availability", pressure: "Pressure-loss zones" };
export type Source = "simulated" | "calculated" | "illustrative";
export const SOURCE_LABEL: Record<Source, string> = { simulated: "SIMULATED", calculated: "ESTIMATE (prototype model)", illustrative: "ILLUSTRATIVE (relative index)" };
// level: 0 = good … 1 = caution … 2 = unsafe (drives the colour)
export type RoomValue = { zoneId: string; floorId: string; name: string; value: number; text: string; level: number };
export type Overlay = { kind: EngKind; source: Source; unit: string; rooms: RoomValue[]; method: string; scale: [string, string, string] };

// Assumed internal heat load per room type (W): crew metabolic load and equipment. PROTOTYPE ASSUMPTION.
export const ROOM_HEAT_W: Record<ZoneType, number> = { sleep: LS.heatPerCrewW, exercise: 400, hygiene: 150, food: 600, work: 350, medical: 200, storage: 150 };

const ramp = (x: number, good: number, caution: number, unsafe: number) => {
  const dir = caution < good ? -1 : 1, d = (x - good) * dir, c = (caution - good) * dir, u = (unsafe - good) * dir;
  return d <= 0 ? 0 : d <= c ? d / c : 1 + Math.min(1, (d - c) / (u - c));
};
const r1 = (v: number) => Math.round(v * 10) / 10;
const volumeOf = (s: HabitatScenario, z: HabitatZone) => {
  const f = floorsOf(s).find((x) => x.id === (floorOfZone(s, z.id) ?? GROUND_ID));
  return z.rect.width * z.rect.length * (f?.clearHeight ?? s.habitat.clearHeight);
};

// Fraction of a room's perimeter on the hull (its storey's outer boundary).
export function hullShare(s: HabitatScenario, z: HabitatZone): number {
  const f = floorsOf(s).find((x) => x.id === (floorOfZone(s, z.id) ?? GROUND_ID))!;
  const { x, y, width: w, length: l } = z.rect, e = 0.05;
  const onHull = (x <= e ? l : 0) + (x + w >= f.width - e ? l : 0) + (y <= e ? w : 0) + (y + l >= f.length - e ? w : 0);
  return onHull / (2 * (w + l));
}
// Storeys above a room that overlap it in plan (mass overhead).
function decksAbove(s: HabitatScenario, z: HabitatZone): number {
  const fs = floorsOf(s), me = fs.find((f) => f.id === (floorOfZone(s, z.id) ?? GROUND_ID))!;
  return fs.filter((f) => f.elevation > me.elevation && z.rect.x < f.width && z.rect.y < f.length).length;
}

export type OverlayInput = { scenario: HabitatScenario; life: LsState; env: Environment; rooms?: { zoneId: string | null; values: NodeValues }[] | null };

export function engOverlay(kind: EngKind, inp: OverlayInput): Overlay {
  const s = inp.scenario, zs = allZones(s);
  const live = new Map((inp.rooms ?? []).filter((r) => r.zoneId).map((r) => [r.zoneId!, r.values]));
  const row = (z: HabitatZone, value: number, text: string, level: number): RoomValue => ({ zoneId: z.id, floorId: floorOfZone(s, z.id) ?? GROUND_ID, name: z.name, value, text, level: Math.max(0, Math.min(2, level)) });
  const hab = habitatOf(s), p = pressures(inp.life, hab);

  if (kind === "temperature") {
    if (live.size) return { kind, source: "simulated", unit: "°C", scale: ["22 °C", `${LIMITS_LS.temp.caution[1]} °C`, `${LIMITS_LS.temp.unsafe[1]} °C`], method: "Room air temperature from the running room-level atmosphere simulation (zonal model, prototype coefficients).",
      rooms: zs.filter((z) => live.has(z.id)).map((z) => { const t = live.get(z.id)!.temp; return row(z, t, `${r1(t)} °C`, t >= 22.5 ? ramp(t, 22.5, LIMITS_LS.temp.caution[1], LIMITS_LS.temp.unsafe[1]) : ramp(t, 22.5, LIMITS_LS.temp.caution[0], LIMITS_LS.temp.unsafe[0])); }) };
    const flowHeat = ATMOS.airJPerM3K * ATMOS.fanM3s; // W per K carried away by one room's duct exchange
    return { kind, source: "calculated", unit: "°C", scale: ["22 °C", `${LIMITS_LS.temp.caution[1]} °C`, `${LIMITS_LS.temp.unsafe[1]} °C`],
      method: `Cabin air ${r1(inp.life.tempC)} °C (life-support simulation) + steady-state rise ΔT = Q ÷ (${ATMOS.airJPerM3K} J/m³K × ${ATMOS.fanM3s} m³/s duct flow), with assumed room heat loads Q (sleep ${ROOM_HEAT_W.sleep} W, galley ${ROOM_HEAT_W.food} W, gym ${ROOM_HEAT_W.exercise} W, lab ${ROOM_HEAT_W.work} W…). Fans assumed running.`,
      rooms: zs.map((z) => { const t = inp.life.tempC + ROOM_HEAT_W[z.type] / flowHeat; return row(z, t, `${r1(t)} °C`, t >= 22.5 ? ramp(t, 22.5, LIMITS_LS.temp.caution[1], LIMITS_LS.temp.unsafe[1]) : ramp(t, 22.5, LIMITS_LS.temp.caution[0], LIMITS_LS.temp.unsafe[0])); }) };
  }

  if (kind === "oxygen") {
    if (live.size) return { kind, source: "simulated", unit: "kPa", scale: ["21.3 kPa", `${LIMITS_LS.o2.caution} kPa`, `${LIMITS_LS.o2.unsafe} kPa`], method: "O₂ partial pressure per room from the running room-level atmosphere simulation (zonal model, prototype coefficients).",
      rooms: zs.filter((z) => live.has(z.id)).map((z) => { const o = live.get(z.id)!.o2; return row(z, o, `${r1(o)} kPa`, ramp(o, 21.3, LIMITS_LS.o2.caution, LIMITS_LS.o2.unsafe)); }) };
    // Hours one occupant can stay in the room if it is sealed (doors and ducts closed) before O2 falls to the unsafe limit.
    const molPerS = LS.o2PerCrewKgDay / M.o2 / 86400, T = inp.life.tempC + 273.15;
    return { kind, source: "calculated", unit: "h", scale: ["≥ 48 h", "24 h", "≤ 8 h"],
      method: `O₂ reserve if the room is sealed with one occupant: (room pO₂ ${r1(p.o2)} kPa − unsafe ${LIMITS_LS.o2.unsafe} kPa) × V ÷ RT, divided by ${LS.o2PerCrewKgDay} kg O₂ per person per day. Mass balance only (no generator, no leaks).`,
      rooms: zs.map((z) => { const h = Math.max(0, ((p.o2 - LIMITS_LS.o2.unsafe) * 1000 * volumeOf(s, z)) / (R * T) / molPerS / 3600); return row(z, h, `${h >= 100 ? Math.round(h) : r1(h)} h`, h >= 48 ? 0 : h >= 24 ? (48 - h) / 24 : 1 + (24 - Math.max(8, h)) / 16); }) };
  }

  if (kind === "pressure") {
    if (live.size) return { kind, source: "simulated", unit: "kPa", scale: ["101 kPa", `${LIMITS_LS.pressure.caution} kPa`, `${LIMITS_LS.pressure.unsafe} kPa`], method: "Total pressure per room from the running room-level atmosphere simulation (rooms losing pressure show here).",
      rooms: zs.filter((z) => live.has(z.id)).map((z) => { const v = live.get(z.id)!.total; return row(z, v, `${r1(v)} kPa`, ramp(v, 101.3, LIMITS_LS.pressure.caution, LIMITS_LS.pressure.unsafe)); }) };
    // Minutes to the unsafe pressure after a breach of PHYS.breachCm2 in this room's hull wall, room sealed.
    const out = PHYS.ambientKPa[inp.env] ?? 0, hole = PHYS.breachCm2 / 1e4, p0 = Math.max(p.total, 1);
    const minutes = (v: number) => {
      let kPa = p0, t = 0;
      while (kPa > LIMITS_LS.pressure.unsafe && t < 24 * 3600) { const k = orificeRate(hole, v, kPa, out, inp.life.tempC); if (k <= 0) return Infinity; kPa *= Math.exp(-k * 5); t += 5; }
      return kPa > LIMITS_LS.pressure.unsafe ? Infinity : t / 60;
    };
    return { kind, source: "calculated", unit: "min", scale: ["≥ 30 min / interior", "10 min", "≤ 3 min"],
      method: `Rooms with a hull wall (or under the roof) are breach-exposed. Time for the sealed room to fall from ${r1(p0)} to ${LIMITS_LS.pressure.unsafe} kPa through a ${PHYS.breachCm2} cm² hole (the app's compressible orifice model, outside ${out} kPa). Interior rooms: no hull wall.`,
      rooms: zs.map((z) => {
        const exposed = hullShare(s, z) > 0 || decksAbove(s, z) === 0 && floorsOf(s).length > 1;
        if (!exposed) return row(z, Infinity, "interior", 0);
        const m = minutes(volumeOf(s, z));
        return row(z, m, Number.isFinite(m) ? `${r1(m)} min` : "no loss", !Number.isFinite(m) || m >= 30 ? 0.3 : m >= 10 ? (30 - m) / 20 : 1 + (10 - Math.max(3, m)) / 7);
      }) };
  }

  // Radiation: relative exposure index 0–100 from geometry only.
  return { kind, source: "illustrative", unit: "index", scale: ["shielded", "partly exposed", "most exposed"],
    method: "Relative index from geometry only: 60 % sky view (roof directly above: 1; each storey above halves it) + 40 % share of the room's walls on the hull. No dose, no materials, no regolith cover. Use it to compare rooms (e.g. where to put sleep quarters), not as a radiation analysis.",
    rooms: zs.map((z) => { const idx = Math.round(100 * (0.6 * 0.5 ** decksAbove(s, z) + 0.4 * hullShare(s, z))); return row(z, idx, `${idx}`, idx / 50); }) };
}

// The legend colour for a 0–2 level (green → amber → red), shared by the 3D tint and the panel.
export function levelColor(level: number): string {
  const G = [52, 211, 153], A = [251, 191, 36], B = [239, 68, 68];
  const mix = (a: number[], b: number[], t: number) => a.map((v, i) => Math.round(v + (b[i] - v) * Math.max(0, Math.min(1, t))));
  const c = level <= 1 ? mix(G, A, level) : mix(A, B, level - 1);
  return `#${c.map((v) => v.toString(16).padStart(2, "0")).join("")}`;
}
