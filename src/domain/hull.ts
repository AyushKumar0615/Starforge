import type { Assumptions } from "./assumptions";
import { ASSUMPTIONS } from "./assumptions";
import { contains } from "./envelope";
import type { Finding, HabitatScenario, HabitatZone, Point, Rect } from "./types";

// HABITAT HULL SHAPES. Optional and additive: a layout without `hull` is the original rectangular box,
// exactly as before. With a hull, the 2D plan is still the flat floor deck inside the pressure shell (real
// cylinder modules have a flat deck too), but:
//  - round hulls (inflatable, dome) only have usable floor inside the circle (ellipse) inscribed in the deck;
//  - the ceiling follows the curved shell, so headroom falls towards the hull;
//  - linked modules have a bulkhead at every joint that can only be crossed through its hatch.
// All shapes are schematic. Dimensions in the presets are rounded public figures, not engineering data.

export type HullKind = "cylinder" | "modules" | "inflatable" | "dome" | "rocket" | "capsule";
export const HULL_KINDS: HullKind[] = ["cylinder", "modules", "inflatable", "dome", "rocket", "capsule"];
export const HULL_LABEL: Record<HullKind, string> = {
  cylinder: "Rigid cylinder module",
  modules: "Segmented tube (internal bulkheads)",
  inflatable: "Inflatable (expandable) module",
  dome: "Surface dome",
  rocket: "Rocket stage, stacked decks",
  capsule: "Crew capsule (cone)",
};

export type Hull = {
  kind: HullKind;
  diameter: number; // m, inside of the pressure shell
  // cylinder / modules: height of the cylinder axis above the ground deck (m). Absent: chosen so the deck
  // exactly spans the chord of the cylinder at floor level.
  axisHeight?: number;
  modules?: number; // modules: number of cylinders joined end to end along x (2–6)
  hatchWidth?: number; // modules: clear width of the hatch in each bulkhead (m)
  wallHeight?: number; // inflatable / rocket: straight wall above the ground deck (m); capsule: cone height (m)
  topDiameter?: number; // capsule: diameter of the flat top of the cone (m)
  // In orbit (0 g): walls and ceilings are usable, the crew floats, so standing headroom (HULL-02) does not
  // apply and the whole volume under the shell counts as usable (see hullVolume).
  microgravity?: boolean;
};

export const HULL_LIMITS = { diameter: [2, 60], modules: [2, 6], hatch: [0.8, 3], wall: [2, 40] } as const;
// Standing headroom used by HULL-02. A prototype assumption (about the height of a tall adult plus
// clearance), not a standard.
export const STANDING_HEADROOM = 1.9;

const R = (h: Hull) => h.diameter / 2;
export const isRound = (h: Hull) => h.kind === "inflatable" || h.kind === "dome" || h.kind === "rocket" || h.kind === "capsule";
// Rocket stage: straight barrel, then an ellipsoidal forward dome rising R/√2 (the S-IVB stage that became
// Skylab used √2:1 tank domes). Capsule: a cone from the full diameter at the deck to topDiameter at the top.
export const rocketWall = (h: Hull) => h.wallHeight ?? 6.5;
export const noseRise = (h: Hull) => R(h) / Math.SQRT2;
export const capsuleHeight = (h: Hull) => h.wallHeight ?? 3.58;
export const capsuleTop = (h: Hull) => Math.min(h.topDiameter ?? 1, h.diameter * 0.9) / 2;
export const isTube = (h: Hull) => h.kind === "cylinder" || h.kind === "modules";

// Axis height of a horizontal cylinder above the deck: by default the deck spans the chord at floor level.
export function axisHeight(h: Hull, deckLength: number): number {
  if (h.axisHeight !== undefined) return h.axisHeight;
  const r = R(h), half = Math.min(deckLength / 2, r);
  return Math.sqrt(Math.max(0, r * r - half * half));
}

// Inflatable cap: a shallow spherical cap rising 25 % of the radius above the straight wall.
const CAP_RISE = 0.25;
export const inflatableWall = (h: Hull) => h.wallHeight ?? 6;
export function capHeightAt(h: Hull, r: number): number {
  const rr = R(h), k = CAP_RISE * rr, rc = (rr * rr + k * k) / (2 * k);
  return Math.sqrt(Math.max(0, rc * rc - r * r)) - (rc - k);
}

// Height of the inside of the shell above the ground deck, at plan point p of the ground frame
// (W × L = the ground deck). -Infinity where the point is outside the shell in plan.
export function ceilingAt(h: Hull, W: number, L: number, p: Point): number {
  const r = R(h);
  if (isTube(h)) {
    const dy = p.y - L / 2;
    if (Math.abs(dy) > r || p.x < 0 || p.x > W) return -Infinity;
    return axisHeight(h, L) + Math.sqrt(r * r - dy * dy);
  }
  const d = Math.hypot(p.x - W / 2, p.y - L / 2);
  if (d > r) return -Infinity;
  if (h.kind === "dome") return Math.sqrt(r * r - d * d);
  if (h.kind === "rocket") return rocketWall(h) + noseRise(h) * Math.sqrt(Math.max(0, 1 - (d / r) ** 2));
  if (h.kind === "capsule") { const rt = capsuleTop(h); return d <= rt ? capsuleHeight(h) : (capsuleHeight(h) * (r - d)) / (r - rt); }
  return inflatableWall(h) + capHeightAt(h, d);
}
// Lowest point of the shell's inside at p (a tube's shell runs under the deck; round hulls sit on the deck).
export function shellFloorAt(h: Hull, _W: number, L: number, p: Point): number {
  if (!isTube(h)) return 0;
  const r = R(h), dy = p.y - L / 2;
  if (Math.abs(dy) > r) return Infinity;
  return axisHeight(h, L) - Math.sqrt(r * r - dy * dy);
}
// Total height of the hull above the ground deck.
export function hullTop(h: Hull, L: number): number {
  if (isTube(h)) return axisHeight(h, L) + R(h);
  if (h.kind === "dome") return R(h);
  if (h.kind === "rocket") return rocketWall(h) + noseRise(h);
  if (h.kind === "capsule") return capsuleHeight(h);
  return inflatableWall(h) + CAP_RISE * R(h);
}

// Usable deck of one floor view (its own W × L): round hulls use the inscribed ellipse.
export function onDeck(h: Hull, W: number, L: number, p: Point): boolean {
  if (!isRound(h)) return true;
  const a = W / 2, b = L / 2;
  return ((p.x - a) / a) ** 2 + ((p.y - b) / b) ** 2 <= 1 + 1e-9;
}

// Bulkheads of linked modules: x of each joint along the ground deck, and the hatch span (y) through it.
export function bulkheads(h: Hull, W: number, L: number): { xs: number[]; hatch: [number, number] } {
  if (h.kind !== "modules") return { xs: [], hatch: [0, 0] };
  const n = Math.round(Math.min(Math.max(h.modules ?? 3, HULL_LIMITS.modules[0]), HULL_LIMITS.modules[1]));
  const hw = h.hatchWidth ?? 1.3;
  return { xs: Array.from({ length: n - 1 }, (_, i) => Math.round(((W * (i + 1)) / n) * 1000) / 1000), hatch: [L / 2 - hw / 2, L / 2 + hw / 2] };
}

// Egress grid: is the cell (plan rect, floor view W × L) closed off by the hull? `keepOpen` are areas that
// always stay walkable (the exit clearance: a hatch in a curved wall has a flat vestibule in front of it).
export function hullBlocksCell(h: Hull, W: number, L: number, cell: Rect, keepOpen: Rect[] = []): boolean {
  const c = { x: cell.x + cell.width / 2, y: cell.y + cell.length / 2 };
  const kept = () => keepOpen.some((k) => c.x > k.x && c.x < k.x + k.width && c.y > k.y && c.y < k.y + k.length);
  if (!onDeck(h, W, L, c)) return !kept();
  const b = bulkheads(h, W, L);
  for (const x of b.xs) if (cell.x <= x + 1e-9 && x < cell.x + cell.width - 1e-9 && !(c.y > b.hatch[0] && c.y < b.hatch[1])) return true;
  return false;
}

// Points sampled over a rect (corners, edges and inside), at most `step` apart.
function samples(r: Rect, step = 0.25): Point[] {
  const nx = Math.max(1, Math.ceil(r.width / step)), ny = Math.max(1, Math.ceil(r.length / step));
  const out: Point[] = [];
  for (let j = 0; j <= ny; j++) for (let i = 0; i <= nx; i++) out.push({ x: r.x + (r.width * i) / nx, y: r.y + (r.length * j) / ny });
  return out;
}

export type RoomFit = { outside: boolean; minHeadroom: number; standingShare: number };
// How a room on a storey at `elevation` (clear height `clear`) fits inside the hull. Ground frame W × L.
export function roomFit(h: Hull, W: number, L: number, r: Rect, elevation: number, clear: number): RoomFit {
  const pts = samples(r);
  let outside = false, minH = Infinity, standing = 0, inner = 0;
  const inset = 0.05; // the room's own wall line may touch the shell
  for (const p of pts) {
    const q = { x: Math.min(Math.max(p.x, r.x + inset), r.x + r.width - inset), y: Math.min(Math.max(p.y, r.y + inset), r.y + r.length - inset) };
    const top = ceilingAt(h, W, L, q), bottom = shellFloorAt(h, W, L, q);
    const head = Math.min(top - elevation, clear);
    if (!(top > elevation) || bottom > elevation + 1e-6) { outside = true; continue; }
    minH = Math.min(minH, head);
    inner++;
    if (head >= STANDING_HEADROOM - 1e-9) standing++;
  }
  return { outside, minHeadroom: minH === Infinity ? 0 : Math.round(minH * 100) / 100, standingShare: inner ? Math.round((standing / inner) * 100) / 100 : 0 };
}

// Pressurised volume a crew can use: deck area inside the shell × local headroom (capped at each storey's
// clear height), summed over storeys. Replaces width × length × height for AREA-01 when a hull is set.
// In microgravity the crew also uses the space above the rooms (walls, ceilings, free-floating stowage): each
// storey counts up to the next deck (or the shell), not just its clear height.
export function hullVolume(h: Hull, W: number, L: number, storeys: { elevation: number; clearHeight: number; width: number; length: number }[], zeroG = !!h.microgravity): number {
  let v = 0;
  const elevations = storeys.map((f) => f.elevation).sort((a, b) => a - b);
  for (const f0 of storeys) {
    const next = elevations.find((e) => e > f0.elevation + 1e-6);
    const f = zeroG ? { ...f0, clearHeight: next !== undefined ? next - f0.elevation - 0.2 : Infinity } : f0;
    const step = Math.max(0.25, Math.sqrt((f.width * f.length) / 20000));
    for (let y = step / 2; y < f.length; y += step)
      for (let x = step / 2; x < f.width; x += step) {
        const p = { x, y };
        if (!onDeck(h, f.width, f.length, p) || shellFloorAt(h, W, L, p) > f.elevation + 1e-6) continue;
        const head = Math.min(ceilingAt(h, W, L, p) - f.elevation, f.clearHeight);
        if (head > 0) v += head * step * step;
      }
  }
  return Math.round(v * 10) / 10;
}

type FloorLike = { id: string; name: string; elevation: number; clearHeight: number; width: number; length: number; isGround: boolean; zones: HabitatZone[] };

// HULL-01 room outside the shell, HULL-02 little standing headroom, HULL-03 room crosses a module bulkhead.
export function hullFindings(s: HabitatScenario, floors: FloorLike[], _a: Assumptions = ASSUMPTIONS): Finding[] {
  const h = s.hull;
  if (!h) return [];
  const { width: W, length: L } = s.habitat;
  const out: Finding[] = [];
  const multi = floors.length > 1;
  const f = (ruleId: string, severity: Finding["severity"], category: Finding["category"], fl: FloorLike, z: HabitatZone, title: string, message: string, recommendation: string, evidence: Finding["evidence"]): Finding =>
    ({ id: `${multi ? `${fl.id}|` : ""}${ruleId}:${z.id}`, ruleId, severity, category, title: multi ? `${fl.name}: ${title}` : title, message, recommendation, evidence, affectedZoneIds: [z.id] });
  const b = bulkheads(h, W, L);
  for (const fl of floors)
    for (const z of fl.zones) {
      // Circular footprint: a room outside the circle is already GEO-01; don't report it twice.
      if (s.habitat.shape === "cylinder" && !contains({ ...s.habitat, width: fl.width, length: fl.length }, z.rect)) continue;
      const fit = roomFit(h, W, L, z.rect, fl.elevation, fl.clearHeight);
      const offDeck = isRound(h) && samples(z.rect).some((p) => !onDeck(h, fl.width, fl.length, { x: Math.min(Math.max(p.x, z.rect.x + 0.05), z.rect.x + z.rect.width - 0.05), y: Math.min(Math.max(p.y, z.rect.y + 0.05), z.rect.y + z.rect.length - 0.05) }));
      if (fit.outside || offDeck)
        out.push(f("HULL-01", "error", "geometry", fl, z, `${z.name} pokes through the ${h.kind === "dome" ? "dome" : "hull"}`, `Part of ${z.name} lies outside the curved pressure shell of this ${HULL_LABEL[h.kind].toLowerCase()} (${h.diameter} m diameter), where there is no usable floor.`, `Move ${z.name} towards the centre or make it smaller so it sits inside the outline on the plan.`, { diameterM: h.diameter }));
      else if (z.type !== "storage" && !h.microgravity && fit.standingShare < 0.5)
        out.push(f("HULL-02", "warning", "space", fl, z, `${z.name} has little standing headroom`, `Only ${Math.round(fit.standingShare * 100)} % of ${z.name} has at least ${STANDING_HEADROOM} m headroom under the curved shell (lowest point ${fit.minHeadroom} m).`, `Move ${z.name} towards the middle of the module, or use this low space for storage.`, { standingShare: fit.standingShare, minHeadroomM: fit.minHeadroom, standingHeadroomM: STANDING_HEADROOM }));
      if (fl.isGround)
        for (const x of b.xs)
          if (z.rect.x < x - 1e-6 && z.rect.x + z.rect.width > x + 1e-6) {
            out.push(f("HULL-03", "error", "geometry", fl, z, `${z.name} crosses a module bulkhead`, `${z.name} spans the bulkhead between two modules at x ${x} m. Only the ${h.hatchWidth ?? 1.3} m hatch passes through a bulkhead.`, `Keep ${z.name} within one module (move it so it ends before x ${x} m or starts after it).`, { bulkheadXM: x }));
            break;
          }
    }
  return out;
}

// Rounded public figures (approximate) behind each preset, shown in the UI. Not mission data.
export const HULL_SOURCES: Record<HullKind, string> = {
  cylinder: "ISS-class rigid module: about 4.3–4.5 m diameter (e.g. the Destiny lab is about 8.5 m long, 4.3 m wide).",
  modules: "ISS-style string of modules joined by berthing hatches of about 1.3 m (the CBM hatch is roughly 1.27 m square).",
  inflatable: "TransHab-class expandable module: about 8.2 m diameter when inflated, several decks.",
  dome: "Surface dome concept, 12 m diameter (illustrative; domes of this size appear in many lunar and Mars studies).",
  rocket: "Skylab orbital workshop: a Saturn V S-IVB rocket stage fitted out as a home. About 6.6 m diameter, 270 m³ habitable volume, two decks (NASA).",
  capsule: "ISRO Gaganyaan crew module: outside about 3.5 m wide and 3.58 m tall, 8 m³ inside, 3 crew. Inside sizes estimated to match 8 m³.",
};

// MICROGRAVITY SPACE USE: usable volume if only the space a person can reach standing on each deck counted
// (1 g thinking) against the 0 g figure, where walls, ceilings and the space above the rooms are used too.
export function microgravityGain(h: Hull, W: number, L: number, storeys: { elevation: number; clearHeight: number; width: number; length: number }[]) {
  const floorOnly = hullVolume(h, W, L, storeys, false), zeroG = hullVolume(h, W, L, storeys, true);
  return { floorOnly, zeroG, gainPct: floorOnly > 0 ? Math.round(((zeroG - floorOnly) / floorOnly) * 100) : 0 };
}
