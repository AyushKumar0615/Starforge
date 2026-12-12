import { floorsOf, GROUND_ID } from "../domain/building";
import { modulesOf, moduleScenario } from "../domain/modules";
import type { HabitatScenario, ZoneType } from "../domain/types";
import type { Environment } from "../sim/lifeSupport";

// LUNAR DUST (M27b, pure). ESTIMATES. Almost no measured data exists for dust carried into a habitat per EVA,
// so every input except the exposure limit is a TEAM ASSUMPTION for comparing layouts and mitigation options.
//  literature: NASA lunar dust exposure limit 0.3 mg/m³ respirable dust, episodic exposure up to 6 months
//              (LADTAG; James et al. 2014; NASA-STD-3001 Vol 2 cites it).
//  prototype:  everything else below.
export const DUST = {
  pelMgM3: 0.3,          // literature (LADTAG): respirable lunar dust limit
  airborne: 0.1,         // prototype: share of tracked-in dust lifted into the air and caught by the filters
  respirable: 0.01,      // prototype: share of tracked-in dust that is airborne AND respirable (part of `airborne`)
  decayM: 5,             // prototype: walking distance over which deposits fall to 1/e
  airflowM3s: 0.1,       // prototype: cabin air-revitalization flow through the HEPA filters
  filterCapG: 500,       // prototype: dust a HEPA filter set holds before replacement
  detour: 1.3,           // prototype: route ÷ straight line (same as M27a)
  arrayLossPerMonth: 0.01, // prototype: solar-array power lost to settled dust per month without cleaning
} as const;
export type Mitigation = "airlock" | "dustoff" | "suitport";
export const MITIGATION: Record<Mitigation, { label: string; gPerSuit: number; detail: string }> = {
  airlock: { label: "Airlock, no cleaning", gPerSuit: 50, detail: "Suits come inside and are taken off in the airlock." },
  dustoff: { label: "Airlock + dust-off", gPerSuit: 10, detail: "Brushing / vacuum / airflow before entry (team guess: −80 %)." },
  suitport: { label: "Suitport", gPerSuit: 1, detail: "Suits stay docked outside; crew enter through the back (team guess: −98 %)." },
};
export const SENSITIVE: ZoneType[] = ["sleep", "medical", "food", "hygiene"];

export type DustSettings = { evasPerWeek: number; crewPerEva: number; mitigation: Mitigation };
export const defaultDust = (): DustSettings => ({ evasPerWeek: 3, crewPerEva: 2, mitigation: "airlock" });

export type RoomDust = { zoneId: string; name: string; type: ZoneType; distanceM: number; gPerWeek: number; sensitive: boolean };
export type DustResult = {
  applicable: boolean; why?: string; entry: string | null;
  gPerWeekInside: number; filterDays: number; entryRoom: string | null; entryPeakMgM3: number; averageMgM3: number;
  rooms: RoomDust[]; arrayLossPct: (months: number) => number;
};

type Pt = { x: number; y: number; z: number };
function entryPoint(s: HabitatScenario): { p: Pt; name: string } | null {
  const ms = modulesOf(s), where = (m: (typeof ms)[number]) => ms.length > 1 ? ` of ${m.name}` : "";
  for (const m of ms) {
    const e = m.exits.find((x) => x.kind === "airlock") ?? null;
    if (e) return { p: { x: m.position.x + e.position.x, y: m.position.y + e.position.y, z: 0 }, name: `airlock${where(m)}` };
  }
  const m = ms[0], e = m?.exits[0];
  return e ? { p: { x: m.position.x + e.position.x, y: m.position.y + e.position.y, z: 0 }, name: `entrance${where(m)} (no airlock set)` } : null;
}

export function dust(s: HabitatScenario, env: Environment, set: DustSettings): DustResult {
  const empty = { gPerWeekInside: 0, filterDays: Infinity, entryRoom: null, entryPeakMgM3: 0, averageMgM3: 0, rooms: [], arrayLossPct: () => 0 };
  if (env !== "lunar" && env !== "mars") return { applicable: false, why: env === "orbit" ? "No surface dust in orbit." : "Earth analog: dust is not a crew hazard here.", entry: null, ...empty };
  const entry = entryPoint(s);
  if (!entry) return { applicable: false, why: "The layout has no exit, so dust cannot be traced.", entry: null, ...empty };
  const gPerEva = MITIGATION[set.mitigation].gPerSuit * set.crewPerEva, gWeek = gPerEva * set.evasPerWeek;
  const rooms: (RoomDust & { w: number; vol: number })[] = [];
  for (const m of modulesOf(s)) {
    const ms = moduleScenario(s, m);
    for (const f of floorsOf(ms)) {
      const zs = f.id === GROUND_ID ? ms.zones : ms.building?.floors.find((x) => x.id === f.id)?.zones ?? [];
      for (const z of zs) {
        const c = { x: m.position.x + z.rect.x + z.rect.width / 2, y: m.position.y + z.rect.y + z.rect.length / 2, z: f.elevation };
        const d = Math.hypot(c.x - entry.p.x, c.y - entry.p.y) * DUST.detour + Math.abs(c.z) * 2;
        const w = z.rect.width * z.rect.length * Math.exp(-d / DUST.decayM);
        rooms.push({ zoneId: z.id, name: z.name, type: z.type, distanceM: d, gPerWeek: 0, sensitive: SENSITIVE.includes(z.type), w, vol: z.rect.width * z.rect.length * f.clearHeight });
      }
    }
  }
  const W = rooms.reduce((t, r) => t + r.w, 0) || 1, settled = gWeek * (1 - DUST.airborne);
  for (const r of rooms) r.gPerWeek = (settled * r.w) / W;
  rooms.sort((a, b) => a.distanceM - b.distanceM);
  const first = rooms[0] ?? null;
  // Peak: one EVA's respirable dust released into the entry room, 1-hour mean with the filters running (well-mixed estimate).
  const mgPerEva = gPerEva * DUST.respirable * 1000;
  const entryPeakMgM3 = first ? mgPerEva / (first.vol + DUST.airflowM3s * 3600) : 0;
  // Week average over the whole cabin: respirable input rate ÷ filtered flow.
  const averageMgM3 = (gWeek * DUST.respirable * 1000) / (7 * 86400) / DUST.airflowM3s;
  const gFilter = gWeek * DUST.airborne; // the airborne share ends in the filters
  return { applicable: true, entry: entry.name, gPerWeekInside: gWeek, filterDays: gFilter > 0 ? (DUST.filterCapG / gFilter) * 7 : Infinity,
    entryRoom: first?.name ?? null, entryPeakMgM3, averageMgM3, rooms: rooms.map(({ w: _w, vol: _v, ...r }) => r),
    arrayLossPct: (months: number) => (1 - (1 - DUST.arrayLossPerMonth) ** months) * 100 };
}

export function dustAdvice(r: DustResult, set: DustSettings): string[] {
  if (!r.applicable) return [];
  const out: string[] = [], near = r.rooms.filter((x) => x.sensitive && x.distanceM < 2 * DUST.decayM);
  if (near.length) out.push(`Move ${near.map((x) => x.name).join(", ")} further from the ${r.entry} (now within ${2 * DUST.decayM} m walking): these rooms need clean air and surfaces.`);
  if (r.entryPeakMgM3 > DUST.pelMgM3) out.push(`After an EVA the air in ${r.entryRoom} may pass the ${DUST.pelMgM3} mg/m³ limit for about an hour. ${set.mitigation === "suitport" ? "Increase filtering near the entry." : "A dust-off station or suitport cuts this."}`);
  if (set.mitigation === "airlock") out.push("Add a dust-off step (brush, vacuum, air shower) or suitports: the largest single reduction in this model.");
  if (!out.length) out.push("No dust problems found with these assumptions.");
  return out;
}
