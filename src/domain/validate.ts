import { ZONE_TYPES } from "./types";

// Upper limits keep the egress grid search fast and reject absurd imported data.
// The editor inputs use the same or tighter maxima, so anything typed in the app stays valid.
export const LIMITS = { habitatSide: 60, clearHeight: 20, crew: 1000, missionDays: 100000, zones: 200, exitWidth: 10, zoneSide: 100, coordinate: 1000, textLength: 2000 };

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
  if (!Array.isArray(v.zones) || v.zones.length > LIMITS.zones) p.push(`zones must be a list of at most ${LIMITS.zones}`);
  else {
    const ids = new Set<string>();
    for (const z of v.zones) {
      const c = LIMITS.coordinate;
      if (!obj(z) || !str(z.id, 200) || !str(z.name) || !ZONE_TYPES.includes(z.type) || !obj(z.rect) || !inRange(z.rect.x, -c, c) || !inRange(z.rect.y, -c, c) || !pos(z.rect.width) || !pos(z.rect.length) || z.rect.width > LIMITS.zoneSide || z.rect.length > LIMITS.zoneSide || (z.notes !== undefined && !str(z.notes)) || (z.door !== undefined && !(obj(z.door) && SIDES.includes(z.door.side) && inRange(z.door.offset, 0, LIMITS.zoneSide))) || (z.locked !== undefined && typeof z.locked !== "boolean")) {
        p.push(`invalid zone${obj(z) && typeof z.name === "string" ? ` “${z.name.slice(0, 40)}”` : ""}`);
        continue;
      }
      if (ids.has(z.id)) p.push(`duplicate zone id ${z.id}`);
      ids.add(z.id);
    }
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
