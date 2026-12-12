import { moduleFloorId } from "./modules";
import { ASSUMPTIONS, type Assumptions } from "./assumptions";
import { buildGrid, doorCells, rectCells } from "./egress";
import { contains, floorArea } from "./envelope";
import { area, overlapArea, overlaps, round } from "./geometry";
import { LIMITS } from "./validate";
import type { Building, ConnectionKind, Finding, Floor, HabitatScenario, UtilityKind, VerticalConnection } from "./types";

// MULTI-STOREY MODEL (M9). Pure. The ground floor is the scenario's own habitat/exits/zones; other storeys
// live in scenario.building.floors. Every tool that works on one floor (2D editor, inspector, undo, per-floor
// audit and routes) works on a *floor view*: an ordinary single-floor HabitatScenario. The ground floor's
// view is the scenario itself, so single-floor layouts behave exactly as before.

export const GROUND_ID = "ground";
export const MAX_FLOORS = LIMITS.floors; // storeys including the ground floor (tested at this size; see TEST_PLAN)
export const ESCAPE_KINDS: ConnectionKind[] = ["stair", "ladder"];
export const CONNECTION_LABEL: Record<ConnectionKind, string> = { stair: "Staircase", elevator: "Elevator", ladder: "Emergency ladder", shaft: "Utility shaft" };
export const UTILITY_LABEL: Record<UtilityKind, string> = { power: "Electrical", water: "Water", air: "Ventilation", comms: "Communications" };
export const UTILITY_KINDS: UtilityKind[] = ["power", "water", "air", "comms"];
// Default footprints (m) when a connection is added: illustrative, editable.
export const CONNECTION_SIZE: Record<ConnectionKind, [number, number]> = { stair: [1.5, 3], elevator: [1.5, 1.5], ladder: [1, 1], shaft: [1, 1] };

export type FloorInfo = { id: string; name: string; elevation: number; clearHeight: number; width: number; length: number; isGround: boolean };

export const isMultiFloor = (s: HabitatScenario) => !!s.building && s.building.floors.length > 0;
const groundInfo = (s: HabitatScenario): FloorInfo => ({ id: GROUND_ID, name: s.building?.groundName || "Ground floor", elevation: 0, clearHeight: s.habitat.clearHeight, width: s.habitat.width, length: s.habitat.length, isGround: true });

// All storeys, lowest first.
export function floorsOf(s: HabitatScenario): FloorInfo[] {
  const up = (s.building?.floors ?? []).map(({ zones: _z, ...f }) => ({ ...f, ...(s.habitat.shape === "cylinder" ? { width: s.habitat.width, length: s.habitat.length } : {}), isGround: false }));
  return [groundInfo(s), ...up].sort((a, b) => a.elevation - b.elevation || (a.isGround ? -1 : 1));
}
export const floorInfo = (s: HabitatScenario, id: string) => floorsOf(s).find((f) => f.id === id) ?? groundInfo(s);

// The single-floor view of one storey. Other storeys have no exterior exit (they evacuate by stairs/ladders).
export function floorScenario(s: HabitatScenario, id: string): HabitatScenario {
  if (id === GROUND_ID) return s;
  const module = s.modules?.find((m) => id === moduleFloorId(m.id, GROUND_ID) || m.building?.floors.some((f) => id === moduleFloorId(m.id, f.id)));
  if (module) return floorScenario({ ...s, ...module, modules: undefined, moduleConnections: undefined }, id.slice(moduleFloorId(module.id, "").length));
  const f = s.building?.floors.find((x) => x.id === id);
  if (!f) return s;
  return { ...s, habitat: { ...s.habitat, width: s.habitat.shape === "cylinder" ? s.habitat.width : f.width, length: s.habitat.shape === "cylinder" ? s.habitat.length : f.length, clearHeight: f.clearHeight, supports: f.supports }, exits: [], zones: f.zones };
}

// Writes an edited floor view back. Shared fields (name, crew, mission, daily trips) always go to the scenario.
export function withFloorScenario(s: HabitatScenario, id: string, v: HabitatScenario): HabitatScenario {
  if (id === GROUND_ID || !s.building?.floors.some((f) => f.id === id)) return { ...v, building: s.building };
  const { building: _b, habitat, exits: _e, zones, ...shared } = v;
  return { ...s, ...shared, building: { ...s.building!, floors: s.building!.floors.map((f) => (f.id === id ? { ...f, width: habitat.width, length: habitat.length, clearHeight: habitat.clearHeight, supports: habitat.supports, zones } : f)) } };
}

export function floorOfZone(s: HabitatScenario, zoneId: string): string | null {
  if (s.zones.some((z) => z.id === zoneId)) return GROUND_ID;
  const floor = s.building?.floors.find((f) => f.zones.some((z) => z.id === zoneId));
  if (floor) return floor.id;
  for (const m of s.modules ?? []) {
    if (m.zones.some((z) => z.id === zoneId)) return moduleFloorId(m.id, GROUND_ID);
    const upper = m.building?.floors.find((f) => f.zones.some((z) => z.id === zoneId));
    if (upper) return moduleFloorId(m.id, upper.id);
  }
  return null;
}
export const allZones = (s: HabitatScenario) => [...s.zones, ...(s.building?.floors.flatMap((f) => f.zones) ?? []), ...(s.modules?.flatMap((m) => [...m.zones, ...(m.building?.floors.flatMap((f) => f.zones) ?? [])]) ?? [])];

const building = (s: HabitatScenario): Building => s.building ?? { floors: [], connections: [] };
// A building with no other storeys and no connections is stored as a plain single-floor layout.
const tidy = (s: HabitatScenario, b: Building): HabitatScenario => {
  if (!b.floors.length && !b.connections.length && !b.groundName) { const { building: _b, ...rest } = s; return rest; }
  return { ...s, building: b };
};

// Default floor-to-floor height: clear height + 0.4 m (slab and services; prototype assumption).
export const PLENUM = 0.4;
export function addFloor(s: HabitatScenario, id: string, where: "above" | "below" = "above"): HabitatScenario {
  const fs = floorsOf(s);
  const ref = where === "above" ? fs[fs.length - 1] : fs[0];
  const clearHeight = s.habitat.clearHeight;
  const elevation = round(where === "above" ? ref.elevation + (s.habitat.floorPitch ?? ref.clearHeight + PLENUM) : ref.elevation - (s.habitat.floorPitch ?? clearHeight + PLENUM));
  const n = fs.filter((f) => (where === "above" ? f.elevation > 0 : f.elevation < 0)).length + 1;
  const floor: Floor = { id, name: where === "above" ? `Level ${n}` : `Lower level ${n}`, elevation, clearHeight, width: ref.width, length: ref.length, zones: [] };
  const b = building(s);
  return { ...s, building: { ...b, floors: [...b.floors, floor] } };
}
export function updateFloor(s: HabitatScenario, id: string, patch: Partial<Pick<Floor, "name" | "elevation" | "clearHeight" | "width" | "length">>): HabitatScenario {
  const b = building(s);
  if (id === GROUND_ID) {
    // Ground stays at elevation 0; its size and height are the habitat's.
    const next = { ...s, habitat: { ...s.habitat, ...(patch.width !== undefined ? { width: patch.width } : {}), ...(patch.length !== undefined ? { length: patch.length } : {}), ...(patch.clearHeight !== undefined ? { clearHeight: patch.clearHeight } : {}) } };
    return patch.name !== undefined ? tidy(next, { ...b, groundName: patch.name || undefined }) : next;
  }
  return { ...s, building: { ...b, floors: b.floors.map((f) => (f.id === id ? { ...f, ...patch } : f)) } };
}
// Removes a storey and its rooms; connections lose that floor (and are dropped if they serve < 2 floors).
export function removeFloor(s: HabitatScenario, id: string): HabitatScenario {
  if (id === GROUND_ID) return s;
  const b = building(s);
  const connections = b.connections.map((c) => ({ ...c, floorIds: c.floorIds.filter((f) => f !== id) })).filter((c) => c.floorIds.length >= 2);
  return tidy(s, { ...b, floors: b.floors.filter((f) => f.id !== id), connections });
}
export function upsertConnection(s: HabitatScenario, c: VerticalConnection): HabitatScenario {
  const b = building(s);
  const exists = b.connections.some((x) => x.id === c.id);
  return tidy(s, { ...b, connections: exists ? b.connections.map((x) => (x.id === c.id ? c : x)) : [...b.connections, c] });
}
export const removeConnection = (s: HabitatScenario, id: string) => tidy(s, { ...building(s), connections: building(s).connections.filter((c) => c.id !== id) });

// Floors a connection serves, lowest first (unknown ids dropped).
export function servedFloors(s: HabitatScenario, c: VerticalConnection): FloorInfo[] {
  return floorsOf(s).filter((f) => c.floorIds.includes(f.id));
}
export const connectionsOn = (s: HabitatScenario, floorId: string) => (s.building?.connections ?? []).filter((c) => c.floorIds.includes(floorId));

// STRUCTURAL CONSISTENCY CHECKS (category "structure"). Rule-based geometry checks between storeys and
// vertical connections. They are NOT structural, load or pressure calculations, and no score depends on them.
const NOTE = "Consistency check of the layout geometry, not a structural engineering calculation.";
function sf(ruleId: string, severity: Finding["severity"], title: string, message: string, recommendation: string, key: string, zoneIds: string[] = [], evidence?: Finding["evidence"]): Finding {
  return { id: `${ruleId}:${key}`, ruleId, severity, category: "structure", title, message: `${message} ${NOTE}`, recommendation, affectedZoneIds: zoneIds, evidence };
}

export function validateBuilding(s: HabitatScenario, a: Assumptions = ASSUMPTIONS): Finding[] {
  if (!s.building) return [];
  const out: Finding[] = [];
  const fs = floorsOf(s);
  const byId = new Map(fs.map((f) => [f.id, f]));
  const zonesOf = (id: string) => floorScenario(s, id).zones;

  // STR-01 elevations: each storey's clear height plus a minimum slab must fit below the next floor surface.
  for (let i = 0; i + 1 < fs.length; i++) {
    const lo = fs[i], hi = fs[i + 1], gap = round(hi.elevation - (lo.elevation + lo.clearHeight));
    if (gap < a.minSlabThickness)
      out.push(sf("STR-01", "error", `${hi.name} collides with ${lo.name}`, `${hi.name} is at ${hi.elevation} m, but ${lo.name} (at ${lo.elevation} m) has ${lo.clearHeight} m clear height, leaving ${gap} m for the floor slab; the prototype minimum is ${a.minSlabThickness} m.`, `Raise ${hi.name} to at least ${round(lo.elevation + lo.clearHeight + a.minSlabThickness)} m or lower ${lo.name}'s clear height.`, `${lo.id}:${hi.id}`, [], { gapM: gap, minSlabM: a.minSlabThickness }));
  }
  // STR-02 footprint support: a storey should not extend beyond the storey directly below it (lower levels
  // are compared with the storey directly above). Both share the ground floor's origin.
  for (let i = 0; i < fs.length; i++) {
    const f = fs[i];
    const support = f.elevation > 0 ? fs[i - 1] : f.elevation < 0 ? fs[i + 1] : null;
    if (!support) continue;
    const [inner, outer] = f.elevation > 0 ? [f, support] : [support, f];
    if (inner.width > outer.width + 1e-9 || inner.length > outer.length + 1e-9)
      out.push(sf("STR-02", "warning", `${inner.name} overhangs ${outer.name}`, `${inner.name} (${inner.width} × ${inner.length} m) extends beyond ${outer.name} (${outer.width} × ${outer.length} m); both share the same origin, so the overhanging part has no storey below or above it to align with.`, `Make ${inner.name} no larger than ${outer.width} × ${outer.length} m, or confirm the overhang is intended.`, `${inner.id}:${outer.id}`));
  }

  const conns = s.building.connections;
  for (const c of conns) {
    const served = servedFloors(s, c);
    const label = `${CONNECTION_LABEL[c.kind]} “${c.name}”`;
    // STR-03 a connection must serve at least two existing, consecutive storeys.
    const unknown = c.floorIds.filter((id) => !byId.has(id));
    const idx = served.map((f) => fs.findIndex((x) => x.id === f.id));
    const consecutive = idx.every((v, i) => i === 0 || v === idx[i - 1] + 1);
    if (served.length < 2 || unknown.length || !consecutive)
      out.push(sf("STR-03", "error", `${label} does not connect consecutive storeys`, served.length < 2 ? `${label} serves ${served.length} storey(s); a vertical connection needs at least two.` : !consecutive ? `${label} skips a storey between ${served[0].name} and ${served[served.length - 1].name}; it must stop at every storey it passes.` : `${label} refers to a storey that no longer exists.`, `Edit ${c.name} in Floors… and select a continuous range of storeys.`, c.id));
    for (const f of served) {
      // STR-04 inside every storey it serves.
      if (!contains(floorScenario(s, f.id).habitat, c.rect))
        out.push(sf("STR-04", "error", `${label} is outside ${f.name}`, `${label}'s footprint (x ${c.rect.x}, y ${c.rect.y}, ${c.rect.width} × ${c.rect.length} m) is not fully inside ${f.name} (${f.width} × ${f.length} m).`, `Move or shrink ${c.name} so it fits inside every storey it serves.`, `${c.id}:${f.id}`));
      // STR-05 rooms may not cover a connection footprint.
      const blocking = zonesOf(f.id).filter((z) => overlaps(z.rect, c.rect));
      if (blocking.length)
        out.push(sf("STR-05", "error", `${label} is blocked by a room on ${f.name}`, `${blocking.map((z) => z.name).join(", ")} overlap${blocking.length === 1 ? "s" : ""} the ${round(blocking.reduce((t, z) => t + overlapArea(z.rect, c.rect), 0))} m² footprint of ${label} on ${f.name}.`, `Move ${blocking[0].name} off the connection, or move the connection.`, `${c.id}:${f.id}`, blocking.map((z) => z.id)));
      // STR-06 entry/exit location: at least one free cell next to the footprint on every storey (stairs,
      // ladders and elevators only; shafts are not entered).
      if (c.kind !== "shaft" && !blocking.length && contains(floorScenario(s, f.id).habitat, c.rect)) {
        const fsn = floorScenario(s, f.id);
        const others = connectionsOn(s, f.id).filter((o) => o.id !== c.id).map((o) => o.rect);
        const g = buildGrid(fsn, a, others);
        const ring = doorCells(g, { id: c.id, type: "storage", name: c.name, rect: c.rect }, a).filter((k) => g.free[k]);
        if (!ring.length && rectCells(g, c.rect).length)
          out.push(sf("STR-06", "error", `${label} has no access on ${f.name}`, `Every side of ${label} on ${f.name} is against a room, another connection or the hull, so nobody can step on or off it there.`, `Clear at least ${a.minPassageWidth} m of floor next to one side of ${c.name} on ${f.name}.`, `${c.id}:${f.id}:access`));
      }
    }
  }
  // STR-07 conflicting shafts: two connections may not share floor area on a storey they both serve.
  for (let i = 0; i < conns.length; i++)
    for (let j = i + 1; j < conns.length; j++) {
      const p = conns[i], q = conns[j];
      const common = p.floorIds.filter((id) => q.floorIds.includes(id) && byId.has(id));
      if (common.length && overlaps(p.rect, q.rect))
        out.push(sf("STR-07", "error", `${p.name} and ${q.name} overlap`, `${CONNECTION_LABEL[p.kind]} “${p.name}” and ${CONNECTION_LABEL[q.kind]} “${q.name}” share ${round(overlapArea(p.rect, q.rect))} m² on ${common.map((id) => byId.get(id)!.name).join(", ")}.`, `Move one of them so their footprints do not overlap.`, `${p.id}:${q.id}`));
    }
  // STR-08 access: every storey other than the ground needs at least one escape connection (stair or ladder),
  // and an elevator-only storey is flagged (elevators are not evacuation routes in this model).
  for (const f of fs) {
    if (f.isGround) continue;
    const here = conns.filter((c) => c.floorIds.includes(f.id) && servedFloors(s, c).length >= 2);
    const escape = here.filter((c) => ESCAPE_KINDS.includes(c.kind));
    if (!escape.length)
      out.push(sf("STR-08", "error", `${f.name} has no stair or ladder`, here.length ? `${f.name} is reached only by ${here.map((c) => CONNECTION_LABEL[c.kind].toLowerCase()).join(", ")}. Elevators and utility shafts are not evacuation routes in this model.` : `No vertical connection serves ${f.name}, so it cannot be reached or evacuated.`, `Add a staircase or emergency ladder from ${f.name} towards the ground floor in Floors….`, `${f.id}:access`, zonesOf(f.id).map((z) => z.id)));
  }
  return out;
}

// Summary per storey for the floor navigator and comparison.
export function floorSummary(s: HabitatScenario, id: string) {
  const v = floorScenario(s, id);
  const occupied = round(v.zones.reduce((t, z) => t + area(z.rect), 0));
  return { zones: v.zones.length, floorArea: round(floorArea(v.habitat)), occupied, connections: connectionsOn(s, id).length };
}
