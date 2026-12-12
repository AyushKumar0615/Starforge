import { ASSUMPTIONS } from "../domain/assumptions";
import { floorsOf, GROUND_ID } from "../domain/building";
import { CREW_RESPONSE_S } from "../domain/hazards";
import { modulesOf, moduleScenario } from "../domain/modules";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import type { Environment } from "../sim/lifeSupport";

// RADIATION SHIELDING (M27a, pure). Reports AREAL DENSITY (g/cm² of material between a room and open sky),
// NOT dose. Dose needs a particle-transport model (HZETRN / OLTARIS) and a spectrum (GCR, solar particle event);
// neither is in this app. Areal density is still the standard first-order design number for comparing rooms,
// shelters and shielding options. Every value below is labelled with its kind, as in the M24 registry.
//  physics:    water 1 g/cm³.
//  literature: lunar regolith bulk density ~1.5 g/cm³ (Lunar Sourcebook, Carrier et al. 1991, top ~30 cm);
//              Mars atmosphere column ~20 g/cm² at Gale crater (Hassler et al. 2014, MSL RAD).
//  prototype:  hull, deck and partition values; shelter target; warning time; shelter volume per crew.
export const SHIELD = {
  hullGcm2: 10,          // prototype: pressure shell + MMOD layers + outfitting, one wall
  deckGcm2: 3,           // prototype: one floor slab with racks/equipment, per storey above
  partitionGcm2: 1,      // prototype: interior wall between a room and the hull
  regolithGcm3: 1.5,     // literature (Lunar Sourcebook); used for Mars too (no better single value here)
  waterGcm3: 1,          // physics
  marsAtmosGcm2: 20,     // literature (Hassler et al. 2014): overhead column at Gale crater
  shelterTargetGcm2: 20, // prototype: team target for a storm shelter (weakest path)
  shelterM3PerCrew: 2.5, // prototype: team target, enough to lie down for a long event
  warningMin: 30,        // prototype: team value for warning time before a solar particle event peaks
  eventHours: 24,        // prototype: team value for a long event (real events last hours to a few days)
  detour: 1.3,           // prototype: real route ÷ straight line
  verticalFactor: 2,     // prototype: 1 m of climb counts as 2 m of walking
} as const;
export const SHIELD_KIND: Record<keyof typeof SHIELD, "physics" | "literature" | "prototype"> = {
  hullGcm2: "prototype", deckGcm2: "prototype", partitionGcm2: "prototype", regolithGcm3: "literature", waterGcm3: "physics",
  marsAtmosGcm2: "literature", shelterTargetGcm2: "prototype", shelterM3PerCrew: "prototype", warningMin: "prototype",
  eventHours: "prototype", detour: "prototype", verticalFactor: "prototype",
};

export type ShieldSettings = { hullGcm2: number; waterCm: number; coverM: number; targetGcm2: number; warningMin: number };
export const defaultSettings = (): ShieldSettings => ({ hullGcm2: SHIELD.hullGcm2, waterCm: 10, coverM: 0.5, targetGcm2: SHIELD.shelterTargetGcm2, warningMin: SHIELD.warningMin });

export type Option = "hull" | "water" | "cover";
export type RoomShield = {
  zoneId: string; name: string; type: ZoneType; moduleName: string; floorName: string;
  overhead: number; side: number; below: number | null; weakest: number;   // g/cm²; below null = solid ground
  onHull: boolean; decksAbove: number; volumeM3: number; centre: { x: number; y: number; z: number };
};
export type OptionResult = {
  option: Option; label: string; available: boolean; why?: string;
  shelter: RoomShield[]; shelterM3PerCrew: number; meets: boolean;
  launchKg: number; regolithT: number; note: string;
};

const surface = (env: Environment) => env === "lunar" || env === "mars";
const r0 = (v: number) => Math.round(v);

function zonesOfFloor(ms: HabitatScenario, floorId: string): HabitatZone[] {
  return floorId === GROUND_ID ? ms.zones : ms.building?.floors.find((f) => f.id === floorId)?.zones ?? [];
}

// Per-room areal density with the hull only (no added water or cover). `extraTop`/`extraSide` add cover.
export function roomShielding(s: HabitatScenario, env: Environment, hull: number = SHIELD.hullGcm2, extra?: { top: number; side: number; topFloorOnly?: boolean }): RoomShield[] {
  const out: RoomShield[] = [], atmos = env === "mars" ? SHIELD.marsAtmosGcm2 : 0;
  for (const m of modulesOf(s)) {
    const ms = moduleScenario(s, m), fs = floorsOf(ms), e = 0.05;
    for (const f of fs) {
      for (const z of zonesOfFloor(ms, f.id)) {
        const { x, y, width: w, length: l } = z.rect;
        const above = fs.filter((g) => g.elevation > f.elevation && x < g.width && y < g.length).length;
        const onHull = x <= e || y <= e || x + w >= f.width - e || y + l >= f.length - e;
        const top = !extra?.topFloorOnly || above === 0 ? (extra?.top ?? 0) : 0;
        const overhead = atmos + hull + above * SHIELD.deckGcm2 + top;
        // Side: the weakest horizontal path. A room on the hull sees open horizon through one wall; an interior room has at least one partition too.
        // On a planet's surface the horizon is low, so the side path is still to open sky; cover/berm adds to it.
        const side = hull + (onHull ? 0 : SHIELD.partitionGcm2) + (extra?.side ?? 0);
        const below = surface(env) ? (f.elevation <= 0.01 ? null : hull + SHIELD.deckGcm2 * fs.filter((g) => g.elevation < f.elevation).length) : hull + SHIELD.deckGcm2 * fs.filter((g) => g.elevation < f.elevation).length;
        const weakest = Math.min(overhead, side, below ?? Infinity);
        out.push({ zoneId: z.id, name: z.name, type: z.type, moduleName: m.name, floorName: f.name, overhead, side, below, weakest, onHull, decksAbove: above,
          volumeM3: w * l * f.clearHeight, centre: { x: m.position.x + x + w / 2, y: m.position.y + y + l / 2, z: f.elevation } });
      }
    }
  }
  return out;
}

// The rooms that would form the shelter: all rooms meeting the target, else the single best room.
function shelterRooms(rooms: RoomShield[], target: number): RoomShield[] {
  const ok = rooms.filter((r) => r.weakest >= target - 1e-9);
  if (ok.length) return ok;
  const best = [...rooms].sort((a, b) => b.weakest - a.weakest || b.volumeM3 - a.volumeM3)[0];
  return best ? [best] : [];
}

// Best room to wrap with water: highest hull-only weakest path, then larger volume.
export function bestRoom(rooms: RoomShield[]): RoomShield | null {
  return [...rooms].sort((a, b) => b.weakest - a.weakest || b.volumeM3 - a.volumeM3)[0] ?? null;
}

export function options(s: HabitatScenario, env: Environment, set: ShieldSettings): OptionResult[] {
  const crew = Math.max(1, s.crewSize);
  const base = roomShielding(s, env, set.hullGcm2);
  const mk = (option: Option, label: string, rooms: RoomShield[], launchKg: number, regolithT: number, note: string): OptionResult => {
    const shelter = shelterRooms(rooms, set.targetGcm2), vol = shelter.reduce((t, r) => t + r.volumeM3, 0);
    return { option, label, available: true, shelter, shelterM3PerCrew: vol / crew, meets: shelter.some((r) => r.weakest >= set.targetGcm2 - 1e-9) && vol / crew >= SHIELD.shelterM3PerCrew, launchKg, regolithT, note };
  };
  const res: OptionResult[] = [mk("hull", "Hull only", base, 0, 0, "No added mass.")];

  // Water wall: line the best room's walls and ceiling with a water layer (tanks or bags). Mass is launched from Earth
  // (or is the mission's own water stored there, which is free mass if the water is needed anyway).
  const b = bestRoom(base);
  if (b) {
    const add = set.waterCm * SHIELD.waterGcm3;
    const z = findZone(s, b.zoneId)!, h = b.volumeM3 / (z.rect.width * z.rect.length);
    const areaM2 = 2 * (z.rect.width + z.rect.length) * h + z.rect.width * z.rect.length;
    const kg = areaM2 * set.waterCm * 10; // 1 cm of water over 1 m² = 10 kg
    const rooms = base.map((r) => r.zoneId === b.zoneId ? withExtra(r, add, add) : r);
    res.push(mk("water", `Water wall ${set.waterCm} cm around ${b.name}`, rooms, kg, 0, `${r0(areaM2)} m² of walls and ceiling × ${set.waterCm} cm. Stored mission water counts.`));
  }

  // Regolith cover over the whole habitat (surface only): overhead and a berm on the sides of ground-floor rooms.
  if (surface(env)) {
    const add = set.coverM * 100 * SHIELD.regolithGcm3;
    const rooms = roomShielding(s, env, set.hullGcm2, { top: add, side: 0, topFloorOnly: true }).map((r) => r.below === null ? { ...r, side: r.side + add, weakest: Math.min(r.overhead, r.side + add) } : r);
    let t = 0;
    for (const m of modulesOf(s)) {
      const ms = moduleScenario(s, m), fs = floorsOf(ms), top = Math.max(...fs.map((f) => f.elevation + f.clearHeight)), d = set.coverM;
      const W = ms.habitat.width, L = ms.habitat.length;
      t += ((W + 2 * d) * (L + 2 * d) * d + 2 * (W + L + 2 * d) * top * d) * SHIELD.regolithGcm3; // m³ × t/m³
    }
    res.push(mk("cover", `Regolith cover ${set.coverM} m`, rooms, 0, t, "Local soil moved by machines: no launch mass, but needs a regolith mover and a structure that carries the load."));
  } else res.push({ option: "cover", label: `Regolith cover ${set.coverM} m`, available: false, why: env === "orbit" ? "No regolith in orbit." : "Earth analog: the atmosphere already shields the crew.", shelter: [], shelterM3PerCrew: 0, meets: false, launchKg: 0, regolithT: 0, note: "" });
  return res;
}

function withExtra(r: RoomShield, top: number, side: number): RoomShield {
  const overhead = r.overhead + top, s2 = r.side + side, below = r.below === null ? null : r.below + side;
  return { ...r, overhead, side: s2, below, weakest: Math.min(overhead, s2, below ?? Infinity) };
}
function findZone(s: HabitatScenario, id: string): HabitatZone | undefined {
  for (const m of modulesOf(s)) { const ms = moduleScenario(s, m); for (const f of floorsOf(ms)) { const z = zonesOfFloor(ms, f.id).find((x) => x.id === id); if (z) return z; } }
}

// Solar particle event drill: from each sleep room to the nearest shelter room. ESTIMATE: straight line × detour,
// climbs × verticalFactor, at the walking speed, plus the crew response time.
export type StormLeg = { from: string; to: string; seconds: number; ok: boolean };
export function stormDrill(rooms: RoomShield[], shelter: RoomShield[], warningMin: number): { legs: StormLeg[]; worstS: number; ok: boolean } {
  const sleep = rooms.filter((r) => r.type === "sleep");
  const legs = sleep.map((r) => {
    let best = Infinity, to = "";
    for (const sh of shelter) {
      const d = Math.hypot(r.centre.x - sh.centre.x, r.centre.y - sh.centre.y) * SHIELD.detour + Math.abs(r.centre.z - sh.centre.z) * SHIELD.verticalFactor;
      const sec = CREW_RESPONSE_S + d / ASSUMPTIONS.walkingSpeed;
      if (sec < best) { best = sec; to = sh.name; }
    }
    return { from: r.name, to, seconds: best, ok: best <= warningMin * 60 };
  });
  const worstS = legs.length ? Math.max(...legs.map((l) => l.seconds)) : 0;
  return { legs, worstS, ok: legs.every((l) => l.ok) };
}

// Plain-language suggestions.
export function recommendations(rooms: RoomShield[], opts: OptionResult[], env: Environment): string[] {
  const out: string[] = [], best = bestRoom(rooms);
  if (!best) return ["Add rooms to analyse shielding."];
  const sleep = rooms.filter((r) => r.type === "sleep");
  if (sleep.length && !sleep.some((r) => r.zoneId === best.zoneId) && best.weakest > Math.max(...sleep.map((r) => r.weakest)) + 0.5)
    out.push(`${best.name} has the most mass around it (${r0(best.weakest)} g/cm²). Sleep quarters there, or next to it, cut the time spent in weakly shielded rooms (crew sleep about a third of the day).`);
  const hull = opts.find((o) => o.option === "hull")!;
  if (!hull.meets) {
    const cheapest = opts.filter((o) => o.available && o.meets && o.option !== "hull");
    if (cheapest.some((o) => o.option === "cover")) out.push("A regolith cover gives the shelter target over every top-floor room with no launch mass.");
    else if (cheapest.some((o) => o.option === "water")) out.push("Store mission water around the best room to make a storm shelter.");
    else out.push("None of the options reaches the shelter target with enough room per crew member. Try a thicker water wall, deeper cover or a larger best room.");
  }
  if (env === "orbit") out.push("In orbit, radiation comes from all directions, so the floor matters as much as the ceiling.");
  if (env === "earth") out.push("Earth analog site: the atmosphere (~1000 g/cm²) shields the crew; these numbers only show the habitat structure.");
  return out;
}
