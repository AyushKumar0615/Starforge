import { HULL_KINDS, HULL_LIMITS } from "./hull";
import { ZONE_TYPES } from "./types";

const DOOR_STATES = ["normal", "self-closing", "locked"];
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
const date = (v: unknown) => str(v, 100) && !Number.isNaN(Date.parse(v));

// Returns a list of problems; empty means the value is a valid HabitatScenario.
export function scenarioProblems(v: unknown): string[] {
  if (!obj(v)) return ["not an object"];
  const p: string[] = [];
  if (!str(v.id, 200) || !v.id) p.push("missing id");
  if (!str(v.name)) p.push(`name must be text of at most ${LIMITS.textLength} characters`);
  if (!pos(v.crewSize) || !Number.isInteger(v.crewSize) || v.crewSize > LIMITS.crew) p.push(`crew size must be a whole number from 1 to ${LIMITS.crew}`);
  if (!pos(v.missionDurationDays) || v.missionDurationDays > LIMITS.missionDays) p.push(`mission duration must be 1 to ${LIMITS.missionDays} days`);
  if (!date(v.createdAt) || !date(v.updatedAt)) p.push("createdAt/updatedAt must be ISO dates");
  const h = v.habitat;
  const habitatOk = obj(h) && h.shape === "rectangle" && pos(h.width) && pos(h.length) && pos(h.clearHeight) && h.width <= LIMITS.habitatSide && h.length <= LIMITS.habitatSide && h.clearHeight <= LIMITS.clearHeight;
  if (!habitatOk) p.push(`habitat must be a rectangle with positive width/length up to ${LIMITS.habitatSide} m and clear height up to ${LIMITS.clearHeight} m`);
  // shortcut: the editor reads and writes exactly one exit (exits[0]); allow more once the UI can edit them.
  if (!Array.isArray(v.exits) || v.exits.length !== 1) p.push("exactly one exit is required");
  else {
    const e = v.exits[0];
    if (!obj(e) || !str(e.id, 200) || !e.id || !pos(e.width) || e.width > LIMITS.exitWidth || !obj(e.position) || !num(e.position.x) || !num(e.position.y))
      p.push(`exit needs an id, a position and a width above 0 up to ${LIMITS.exitWidth} m`);
    else if (habitatOk) {
      // The whole opening (centre ± width/2) must lie on one wall.
      const { x, y } = e.position;
      const half = e.width / 2;
      const fitsY = y - half >= 0 && y + half <= h.length;
      const fitsX = x - half >= 0 && x + half <= h.width;
      const onWall = ((x === 0 || x === h.width) && fitsY) || ((y === 0 || y === h.length) && fitsX);
      if (!onWall) p.push("exit opening must lie fully on one habitat wall");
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
      && (x.wallHeight === undefined || inRange(x.wallHeight, L.wall[0], L.wall[1]));
    if (!ok) p.push(`hull must be one of ${HULL_KINDS.join(", ")} with a diameter of ${L.diameter[0]}–${L.diameter[1]} m`);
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
  return p;
}

const zoneOk = (z: any) => {
  const c = LIMITS.coordinate;
  return obj(z) && str(z.id, 200) && str(z.name) && ZONE_TYPES.includes(z.type) && obj(z.rect) && inRange(z.rect.x, -c, c) && inRange(z.rect.y, -c, c) && pos(z.rect.width) && pos(z.rect.length) && z.rect.width <= LIMITS.zoneSide && z.rect.length <= LIMITS.zoneSide && (z.notes === undefined || str(z.notes)) && (z.door === undefined || (obj(z.door) && SIDES.includes(z.door.side) && inRange(z.door.offset, 0, LIMITS.zoneSide) && (z.door.width === undefined || inRange(z.door.width, 0.5, 3)) && (z.door.state === undefined || DOOR_STATES.includes(z.door.state)))) && (z.locked === undefined || typeof z.locked === "boolean");
};
// Zone ids must be unique across the whole building (selection and routes are keyed by zone id).
function zoneList(zones: unknown, ids: Set<string>, p: string[], where = "") {
  if (!Array.isArray(zones) || zones.length > LIMITS.zones) { p.push(`zones${where} must be a list of at most ${LIMITS.zones}`); return; }
  for (const z of zones) {
    if (!zoneOk(z)) { p.push(`invalid zone${where}${obj(z) && typeof z.name === "string" ? ` “${z.name.slice(0, 40)}”` : ""}`); continue; }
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
    if (!obj(f) || !str(f.id, 200) || !f.id || floorIds.has(f.id) || !str(f.name, 200) || !inRange(f.elevation, -LIMITS.elevation, LIMITS.elevation) || !pos(f.clearHeight) || f.clearHeight > LIMITS.clearHeight || !pos(f.width) || !pos(f.length) || f.width > LIMITS.habitatSide || f.length > LIMITS.habitatSide) {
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
    if (!ok) { p.push(`invalid vertical connection${obj(x) && typeof x.name === "string" ? ` “${x.name.slice(0, 40)}”` : ""}`); continue; }
    connIds.add(x.id);
  }
}
