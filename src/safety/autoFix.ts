// One-click fixes for audit errors. A fix is only offered when it is verified: each candidate change is
// re-audited, and it is kept only if the chosen error disappears and the layout has fewer errors overall
// (nothing new breaks). Otherwise the caller falls back to showing the room and the one-line suggestion.
import { auditBuilding } from "./buildingAudit";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import type { Door, Finding, HabitatScenario, HabitatZone, Side } from "../domain/types";

type ZoneFn = (z: HabitatZone) => HabitatZone;
const mapZones = (zones: HabitatZone[], id: string, fn: ZoneFn) => zones.map((z) => (z.id === id ? fn(z) : z));
const mapBuilding = <T extends { building?: HabitatScenario["building"] }>(o: T, id: string, fn: ZoneFn): T =>
  o.building ? { ...o, building: { ...o.building, floors: o.building.floors.map((f) => ({ ...f, zones: mapZones(f.zones, id, fn) })) } } : o;

/** The layout with one room changed, wherever it lives (any storey, any module). */
export function mapZone(s: HabitatScenario, id: string, fn: ZoneFn): HabitatScenario {
  const top = mapBuilding({ ...s, zones: mapZones(s.zones, id, fn) }, id, fn);
  return s.modules ? { ...top, modules: s.modules.map((m) => mapBuilding({ ...m, zones: mapZones(m.zones, id, fn) }, id, fn)) } : top;
}

const SIDES: Side[] = ["north", "south", "east", "west"];
const round = (v: number) => Math.round(v * 100) / 100;
const unlock = (d: Door): Door => (d.state === "locked" ? { ...d, state: undefined } : d);

// Small geometric changes to a room, cheapest first: moves (cost = distance) and trimming one edge
// (cost = 1.5 × the trim, so a room keeps its area when a move works just as well). 0.5 m steps.
type Edit = { cost: number; dx: number; dy: number; trim?: "west" | "east" | "north" | "south"; d?: number };
function edits(): Edit[] {
  const out: Edit[] = [];
  for (let k = 1; k <= 16; k++) {
    const d = k * 0.5;
    for (const [dx, dy] of [[d, 0], [-d, 0], [0, d], [0, -d], [d, d], [-d, d], [d, -d], [-d, -d]]) out.push({ cost: Math.hypot(dx, dy), dx, dy });
    if (k <= 6) for (const trim of ["west", "east", "north", "south"] as const) out.push({ cost: d * 1.5, dx: 0, dy: 0, trim, d });
  }
  return out.sort((a, b) => a.cost - b.cost);
}
const EDITS = edits();
const MIN_SIDE = 1.2;
function applyEdit(z: HabitatZone, e: Edit): HabitatZone {
  const r = z.rect;
  if (!e.trim) return { ...z, rect: { ...r, x: round(r.x + e.dx), y: round(r.y + e.dy) } };
  const d = e.d!;
  const horizontal = e.trim === "west" || e.trim === "east";
  if ((horizontal ? r.width : r.length) - d < MIN_SIDE) return z;
  const rect = horizontal
    ? { ...r, x: e.trim === "west" ? round(r.x + d) : r.x, width: round(r.width - d) }
    : { ...r, y: e.trim === "north" ? round(r.y + d) : r.y, length: round(r.length - d) };
  const fit = (door: Door): Door => ({ ...door, offset: Math.min(door.offset, round((door.side === "north" || door.side === "south" ? rect.width : rect.length) - 0.5)) });
  return { ...z, rect, door: z.door && fit(z.door), additionalDoors: z.additionalDoors?.map(fit) };
}

function* candidates(s: HabitatScenario, f: Finding, a: Assumptions): Generator<HabitatScenario> {
  if (f.ruleId === "EGR-03") {
    const w = a.minPassageWidth;
    const widen = <T extends { exits: HabitatScenario["exits"] }>(o: T): T => ({ ...o, exits: o.exits.map((e) => (e.width < w ? { ...e, width: w } : e)) });
    yield s.modules ? { ...widen(s), modules: s.modules.map(widen) } : widen(s);
    return;
  }
  // Zones named last are usually the ones that intrude ("Storage overlaps Lab": move Lab first, then Storage).
  for (const id of [...f.affectedZoneIds].reverse()) {
    yield mapZone(s, id, (z) => ({ ...z, door: z.door && unlock(z.door), additionalDoors: z.additionalDoors?.map(unlock) }));
    for (const side of SIDES) {
      yield mapZone(s, id, (z) => (z.door && z.door.side !== side ? { ...z, door: { ...z.door, side, offset: round((side === "north" || side === "south" ? z.rect.width : z.rect.length) / 2) } } : z));
    }
  }
  for (const e of EDITS) for (const id of [...f.affectedZoneIds].reverse()) yield mapZone(s, id, (z) => applyEdit(z, e));
  // Last resort for a ground-floor room outside a rectangular habitat: enlarge the habitat to hold every room.
  if (f.ruleId === "GEO-01" && s.habitat.shape === "rectangle" && f.affectedZoneIds.every((id) => s.zones.some((z) => z.id === id))) {
    const width = Math.max(s.habitat.width, ...s.zones.map((z) => z.rect.x + z.rect.width));
    const length = Math.max(s.habitat.length, ...s.zones.map((z) => z.rect.y + z.rect.length));
    yield { ...s, habitat: { ...s.habitat, width: Math.ceil(width * 2) / 2, length: Math.ceil(length * 2) / 2 } };
  }
}

const errorsOf = (s: HabitatScenario, a: Assumptions) => auditBuilding(s, a).findings.filter((x) => x.severity === "error");

/** A verified fix for one error, or null when none is found within the time budget. */
export function autoFix(s: HabitatScenario, f: Finding, a: Assumptions = ASSUMPTIONS, budgetMs = 1500): HabitatScenario | null {
  const before = errorsOf(s, a).length;
  const started = Date.now();
  const seen = new Set<string>();
  for (const c of candidates(s, f, a)) {
    if (Date.now() - started > budgetMs) return null;
    const key = JSON.stringify(c);
    if (seen.has(key)) continue;
    seen.add(key);
    const after = errorsOf(c, a);
    if (after.length < before && !after.some((x) => x.id === f.id)) return c;
  }
  return null;
}
