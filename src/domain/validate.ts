import { CORE, MAX_MODULES, moduleProblems } from "./modules";
import { MODULE_KINDS, type HabitatScenario } from "./types";
import { openingFits, openingsOverlap } from "./envelope";
import type { Habitat, Exit } from "./types";
import { HULL_KINDS, HULL_LIMITS } from "./hull";
import { ZONE_TYPES } from "./types";

const STATES = ["open", "closed", "locked", "disabled", "failed"];
const DOOR_STATES = ["normal", "self-closing", ...STATES];
const CONNECTION_KINDS = ["stair", "elevator", "ladder", "shaft"];
const UTILITIES = ["power", "water", "air", "comms"];

// Upper limits keep the egress grid search fast and reject absurd imported data.
// The editor inputs use the same or tighter maxima, so anything typed in the app stays valid.
export const LIMITS = { habitatSide: 60, clearHeight: 20, crew: 1000, missionDays: 100000, zones: 200, exitWidth: 10, zoneSide: 100, coordinate: 1000, textLength: 2000, floors: 10, connections: 50, elevation: 500 };

// Appends a suffix such as " (copy)" while keeping the name within the text limit.
export const withSuffix = (name: string, suffix: string) => name.slice(0, LIMITS.textLength - suffix.length) + suffix;

const SIDES = ["north", "south", "east", "west"];
const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const pos = (v: unknown) => num(v) && v > 0;
const inRange = (v: unknown, lo: number, hi: number) => num(v) && v >= lo && v <= hi;
const str = (v: unknown, max = LIMITS.textLength): v is string => typeof v === "string" && v.length <= max;
const obj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const supportsOk = (value: unknown) => value === undefined || (Array.isArray(value) && value.length <= 32 && value.every((p) => obj(p) && inRange(p.x, 0, LIMITS.habitatSide) && inRange(p.y, 0, LIMITS.habitatSide)));
// Non-blank text: at least one non-whitespace character.
const text = (v: unknown, max = LIMITS.textLength): v is string => str(v, max) && v.trim().length > 0;

// Strict ISO 8601 date-time as written by Date.prototype.toISOString: full date, "T", time with seconds,
// optional fraction, and an explicit zone (Z or ±hh:mm). Date.parse alone accepts "2020", "March 1, 2026"
// and rolls "2026-02-30" over to 2 March, so the calendar fields are checked too.
const ISO_DATE_TIME = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(\.\d{1,9})?(Z|[+-](\d{2}):(\d{2}))$/;
export function isIsoDateTime(v: unknown): v is string {
  if (typeof v !== "string" || v.length > 40) return false;
  const m = ISO_DATE_TIME.exec(v);
  if (!m) return false;
  const [y, mo, d, h, mi, sec] = m.slice(1, 7).map(Number);
  if (mo < 1 || mo > 12 || d < 1 || d > new Date(Date.UTC(y, mo, 0)).getUTCDate()) return false;
  if (h > 23 || mi > 59 || sec > 59) return false;
  if (m[9] !== undefined && (Number(m[9]) > 23 || Number(m[10]) > 59)) return false;
  return Number.isFinite(Date.parse(v));
}
const date = isIsoDateTime;

// Returns a list of problems; empty means the value is a valid HabitatScenario.
export function scenarioProblems(v: unknown): string[] {
  if (!obj(v)) return ["not an object"];
  const p: string[] = [];
  if (v.optimizationContext !== undefined) p.push("layout contains an optimizer session snapshot");
  if (!str(v.id, 200) || !v.id) p.push("missing id");
  if (!str(v.name)) p.push(`name must be text of at most ${LIMITS.textLength} characters`);
  if (!pos(v.crewSize) || !Number.isInteger(v.crewSize) || v.crewSize > LIMITS.crew) p.push(`crew size must be a whole number from 1 to ${LIMITS.crew}`);
  if (!pos(v.missionDurationDays) || v.missionDurationDays > LIMITS.missionDays) p.push(`mission duration must be 1 to ${LIMITS.missionDays} days`);
  if (!date(v.createdAt) || !date(v.updatedAt)) p.push("createdAt/updatedAt must be strict ISO dates (for example 2026-01-31T12:00:00.000Z)");
  const h = v.habitat;
  const habitatOk = obj(h) && supportsOk(h.supports) && (h.shape === "rectangle" || (h.shape === "cylinder" && h.width === h.length)) && (h.wallThickness === undefined || inRange(h.wallThickness, 0, 2)) && (h.floorPitch === undefined || inRange(h.floorPitch, 0.1, 25)) && pos(h.width) && pos(h.length) && pos(h.clearHeight) && h.width <= LIMITS.habitatSide && h.length <= LIMITS.habitatSide && h.clearHeight <= LIMITS.clearHeight;
  if (!habitatOk) p.push(`habitat must have a valid rectangular or circular footprint with positive width/length up to ${LIMITS.habitatSide} m and clear height up to ${LIMITS.clearHeight} m`);
  const exitIds = new Set<string>();
  const validOpenings: Exit[] = [];
  if (!Array.isArray(v.exits) || v.exits.length > 32) p.push("exits must be a list of up to 32 entrances");
  else for (const e of v.exits) {
    if (!obj(e) || !str(e.id, 200) || !e.id || exitIds.has(e.id) || !pos(e.width) || e.width > LIMITS.exitWidth || !obj(e.position) || !num(e.position.x) || !num(e.position.y)
      || (e.state !== undefined && !STATES.includes(e.state)) || (e.emergency !== undefined && typeof e.emergency !== "boolean")
      || (e.hatches !== undefined && (e.kind === "entrance" || !obj(e.hatches) || typeof e.hatches.inner !== "boolean" || typeof e.hatches.outer !== "boolean"))
      || (e.kind !== undefined && !["entrance", "airlock"].includes(e.kind)) || (e.height !== undefined && !inRange(e.height, 0.1, habitatOk ? h.clearHeight : LIMITS.clearHeight))) {
      p.push("invalid entrance id, dimensions, position or state");
      continue;
    }
    exitIds.add(e.id);
    if (habitatOk) {
      if (!openingFits(h as Habitat, e as Exit)) p.push("exit opening must lie fully on one habitat wall");
      else if (validOpenings.some((other) => openingsOverlap(h as Habitat, e as Exit, other))) p.push("exterior openings must not overlap");
      else validOpenings.push(e as Exit);
    }
  }
  const ids = new Set<string>();
  zoneList(v.zones, ids, p);
  if (v.building !== undefined) buildingProblems(v.building, ids, p);
  if (v.hull !== undefined) {
    const x = v.hull, L = HULL_LIMITS;
    const ok = obj(x) && HULL_KINDS.includes(x.kind) && inRange(x.diameter, L.diameter[0], L.diameter[1])
      && (x.axisHeight === undefined || inRange(x.axisHeight, 0, LIMITS.clearHeight))
      && (x.modules === undefined || (Number.isInteger(x.modules) && inRange(x.modules, L.modules[0], L.modules[1])))
      && (x.hatchWidth === undefined || inRange(x.hatchWidth, L.hatch[0], L.hatch[1]))
      && (x.wallHeight === undefined || inRange(x.wallHeight, L.wall[0], L.wall[1]))
      && (x.topDiameter === undefined || inRange(x.topDiameter, 0.3, L.diameter[1]))
      && (x.microgravity === undefined || typeof x.microgravity === "boolean");
    if (!ok) p.push(`hull must be one of ${HULL_KINDS.join(", ")} with a diameter of ${L.diameter[0]}–${L.diameter[1]} m`);
    // A horizontal tube (cylinder / segmented modules) lies on a flat rectangular deck; a round plan is a vertical
    // cylinder footprint, which only dome and inflatable shells sit on.
    else if (habitatOk && h.shape === "cylinder" && (x.kind === "cylinder" || x.kind === "modules")) p.push("a horizontal tube hull needs a rectangular deck (pick Rectangular footprint, or a dome / inflatable shell)");
  }
  if (v.dailyTrips !== undefined) {
    const pairs = new Set<string>();
    if (!Array.isArray(v.dailyTrips) || v.dailyTrips.length > ZONE_TYPES.length ** 2) p.push("dailyTrips must be a list");
    else
      for (const t of v.dailyTrips) {
        if (!obj(t) || !ZONE_TYPES.includes(t.a) || !ZONE_TYPES.includes(t.b) || t.a === t.b || !inRange(t.perCrewPerDay, 0, 50)) { p.push("invalid daily trip (two different zone types, 0–50 trips per crew per day)"); continue; }
        const key = [t.a, t.b].sort().join("|");
        if (pairs.has(key)) p.push(`duplicate daily trip ${key}`);
        pairs.add(key);
      }
  }
  if (v.coreIsolated !== undefined && typeof v.coreIsolated !== "boolean") p.push("invalid core isolation state");
  const moduleIds = new Set([CORE]), edgeIds = new Set<string>();
  if (v.modules !== undefined) {
    if (!Array.isArray(v.modules) || v.modules.length >= MAX_MODULES) p.push(`at most ${MAX_MODULES} modules including the core are supported`);
    else for (const m of v.modules) {
      if (!obj(m) || !str(m.id, 200) || !m.id || moduleIds.has(m.id) || !MODULE_KINDS.includes(m.kind) || !obj(m.position)
        || !inRange(m.position.x, -1000, 1000) || !inRange(m.position.y, -1000, 1000) || (m.isolated !== undefined && typeof m.isolated !== "boolean")) {
        p.push("invalid module id, type, coordinates or isolation state");
        continue;
      }
      moduleIds.add(m.id);
      const moduleIssues = scenarioProblems({ id: m.id, name: m.name, habitat: m.habitat, exits: m.exits, zones: m.zones, building: m.building,
        crewSize: v.crewSize, missionDurationDays: v.missionDurationDays, createdAt: v.createdAt, updatedAt: v.updatedAt });
      p.push(...moduleIssues.map((issue) => `${m.name}: ${issue}`));
      const rooms = [...(Array.isArray(m.zones) ? m.zones : []), ...(Array.isArray(m.building?.floors) ? m.building.floors.flatMap((f: any) => Array.isArray(f?.zones) ? f.zones : []) : [])];
      for (const z of rooms) if (obj(z) && str(z.id)) {
        if (ids.has(z.id)) p.push(`duplicate zone id ${z.id} across modules`);
        ids.add(z.id);
      }
    }
  }
  if (v.moduleConnections !== undefined) {
    if (!Array.isArray(v.moduleConnections) || v.moduleConnections.length > 50) p.push("invalid module connection list");
    else for (const c of v.moduleConnections) {
      if (!obj(c) || !str(c.id, 200) || !c.id || edgeIds.has(c.id) || !moduleIds.has(c.from) || !moduleIds.has(c.to) || c.from === c.to
        || !["corridor", "airlock", "door"].includes(c.kind) || !STATES.includes(c.state) || !inRange(c.width, 0.1, 10) || !inRange(c.height, 0.1, 20)) {
        p.push("invalid module connection endpoints, dimensions, type or state");
      } else edgeIds.add(c.id);
    }
  }
  if (!p.length && (v.modules || v.moduleConnections)) p.push(...moduleProblems(v as HabitatScenario));
  return p;
}

const doorOk = (door: any) => obj(door) && SIDES.includes(door.side) && inRange(door.offset, 0, LIMITS.zoneSide)
  && (door.id === undefined || (str(door.id, 200) && !!door.id)) && (door.height === undefined || inRange(door.height, 0.1, LIMITS.clearHeight))
  && (door.width === undefined || inRange(door.width, 0.5, 3)) && (door.state === undefined || DOOR_STATES.includes(door.state));

const zoneOk = (z: any) => {
  const c = LIMITS.coordinate;
  return obj(z) && text(z.id, 200) && text(z.name) && ZONE_TYPES.includes(z.type) && obj(z.rect) && inRange(z.rect.x, -c, c) && inRange(z.rect.y, -c, c) && pos(z.rect.width) && pos(z.rect.length) && z.rect.width <= LIMITS.zoneSide && z.rect.length <= LIMITS.zoneSide && (z.notes === undefined || str(z.notes)) && (z.door === undefined || doorOk(z.door))
    && (z.additionalDoors === undefined || (Array.isArray(z.additionalDoors) && z.additionalDoors.length <= 8 && z.additionalDoors.every((d) => doorOk(d) && d.id)
      && new Set([...(z.door?.id ? [z.door.id] : []), ...z.additionalDoors.map((d) => d.id)]).size === z.additionalDoors.length + (z.door?.id ? 1 : 0))) && (z.equipmentKg === undefined || inRange(z.equipmentKg, 0, 1e6)) && (z.crewExcluded === undefined || typeof z.crewExcluded === "boolean") && (z.locked === undefined || typeof z.locked === "boolean");
};
// Zone ids must be unique across the whole building (selection and routes are keyed by zone id).
function zoneList(zones: unknown, ids: Set<string>, p: string[], where = "") {
  if (!Array.isArray(zones) || zones.length > LIMITS.zones) { p.push(`zones${where} must be a list of at most ${LIMITS.zones}`); return; }
  for (const z of zones) {
    if (!zoneOk(z)) {
      const label = obj(z) && typeof z.name === "string" && z.name.trim() ? ` “${z.name.slice(0, 40)}”` : "";
      const why = !obj(z) ? "" : !text(z.id, 200) ? " (zone id must not be empty)" : !text(z.name) ? " (zone name must not be empty)" : "";
      p.push(`invalid zone${where}${label}${why}`);
      continue;
    }
    if (ids.has(z.id)) p.push(`duplicate zone id ${z.id}`);
    ids.add(z.id);
  }
}

// M9 multi-storey part (optional). Structural consistency (elevations, footprints, connections) is reported
// by the audit, not rejected here, so a layout with a building problem can still be opened and fixed.
function buildingProblems(b: unknown, zoneIds: Set<string>, p: string[]) {
  if (!obj(b) || !Array.isArray(b.floors) || !Array.isArray(b.connections)) { p.push("building must have floors and connections lists"); return; }
  if (b.groundName !== undefined && !str(b.groundName, 200)) p.push("building ground floor name must be text");
  if (b.floors.length > LIMITS.floors - 1) p.push(`at most ${LIMITS.floors} storeys including the ground floor`);
  const floorIds = new Set<string>(["ground"]);
  for (const f of b.floors) {
    if (!obj(f) || !supportsOk(f.supports) || !str(f.id, 200) || !f.id || floorIds.has(f.id) || !str(f.name, 200) || !inRange(f.elevation, -LIMITS.elevation, LIMITS.elevation) || !pos(f.clearHeight) || f.clearHeight > LIMITS.clearHeight || !pos(f.width) || !pos(f.length) || f.width > LIMITS.habitatSide || f.length > LIMITS.habitatSide) {
      p.push(`invalid floor${obj(f) && typeof f.name === "string" ? ` “${f.name.slice(0, 40)}”` : ""} (unique id, name, elevation ±${LIMITS.elevation} m, size up to ${LIMITS.habitatSide} m, clear height up to ${LIMITS.clearHeight} m)`);
      continue;
    }
    floorIds.add(f.id);
    zoneList(f.zones, zoneIds, p, ` on ${String(f.name).slice(0, 40)}`);
  }
  if (b.connections.length > LIMITS.connections) p.push(`at most ${LIMITS.connections} vertical connections`);
  const connIds = new Set<string>();
  const c = LIMITS.coordinate;
  for (const x of b.connections) {
    const ok = obj(x) && str(x.id, 200) && x.id && !connIds.has(x.id) && str(x.name, 200) && CONNECTION_KINDS.includes(x.kind) && obj(x.rect) && inRange(x.rect.x, -c, c) && inRange(x.rect.y, -c, c) && pos(x.rect.width) && pos(x.rect.length) && x.rect.width <= LIMITS.zoneSide && x.rect.length <= LIMITS.zoneSide
      && Array.isArray(x.floorIds) && x.floorIds.length <= LIMITS.floors && x.floorIds.every((id: unknown) => str(id, 200))
      && (x.utilities === undefined || (Array.isArray(x.utilities) && x.utilities.every((u: unknown) => UTILITIES.includes(u as string))));
    const label = obj(x) && typeof x.name === "string" ? ` “${x.name.slice(0, 40)}”` : "";
    if (!ok) { p.push(`invalid vertical connection${label}`); continue; }
    connIds.add(x.id);
    // Every floor reference must name a storey of this building ("ground" or a declared floor id), once.
    // Whether the storeys are consecutive and at least two is a structural question left to the audit (STR-03).
    const unknown = (x.floorIds as string[]).filter((id) => !floorIds.has(id));
    if (unknown.length) p.push(`vertical connection${label} refers to unknown storey id${unknown.length > 1 ? "s" : ""} ${unknown.slice(0, 3).map((id) => JSON.stringify(id.slice(0, 40))).join(", ")}`);
    if (new Set(x.floorIds).size !== x.floorIds.length) p.push(`vertical connection${label} lists a storey more than once`);
  }
}
