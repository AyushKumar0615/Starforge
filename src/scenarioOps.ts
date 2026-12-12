import { contains, radialPoint } from "./domain/envelope";
import { ASSUMPTIONS } from "./domain/assumptions";
import { analyseEgress, defaultDoor, exitClearance, exitWall } from "./domain/egress";
import { overlaps } from "./domain/geometry";
import type { Exit, HabitatScenario, Rect, Route, Side, ZoneType } from "./domain/types";
import { ZONE_META } from "./zoneMeta";

export type Wall = ReturnType<typeof exitWall>;
// randomUUID only exists in secure contexts (https/localhost); a LAN-IP demo needs the fallback.
export const newId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

export function blankScenario(): HabitatScenario {
  const now = new Date().toISOString();
  return { id: newId(), name: "Untitled habitat", crewSize: 4, missionDurationDays: 90, habitat: { shape: "rectangle", width: 10, length: 8, clearHeight: 2.4 }, exits: [{ id: "exit-1", position: { x: 0, y: 4 }, width: 1 }], zones: [], createdAt: now, updatedAt: now };
}

// Exit as (wall, offset of its centre along that wall), clamped so the opening stays on the wall.
export function exitSpec(s: HabitatScenario, e = s.exits[0] ?? { id: "", position: { x: 0, y: s.habitat.length / 2 }, width: Math.min(1, s.habitat.length) }) {
  const wall = exitWall(e, s.habitat.width, s.habitat.length);
  return { wall, offset: wall === "west" || wall === "east" ? e.position.y : e.position.x, width: e.width };
}

export function placeExit(s: HabitatScenario, wall: Wall, offset: number, width: number): Exit[] {
  const { width: W, length: L } = s.habitat;
  const wallLen = wall === "west" || wall === "east" ? L : W;
  const w = Math.min(width, wallLen);
  const o = Math.min(Math.max(offset, w / 2), wallLen - w / 2);
  const position = { west: { x: 0, y: o }, east: { x: W, y: o }, north: { x: o, y: 0 }, south: { x: o, y: L } }[wall];
  const angle = { east: 0, south: Math.PI / 2, west: Math.PI, north: -Math.PI / 2 }[wall];
  return [{ ...s.exits[0], id: s.exits[0]?.id ?? "exit-1", position: s.habitat.shape === "cylinder" ? radialPoint(s.habitat, angle) : position, width: w }, ...s.exits.slice(1)];
}

// Placement preference: spots along the habitat walls first (keeps the centre open as a corridor),
// then the first grid spot and door side (facing the habitat centre
// first) where the new zone gets a clear route and no existing zone's route gets worse; else the
// best spot seen; else (0,0), which the audit flags as an overlap.
// shortcut: the number of route analyses per click is capped by grid size (≈0.3 M cell-visits),
// so a very full or very large habitat may get a weaker spot; the audit reports any route problem.
const TRY_BUDGET_CELLS = 300_000;
// `avoid`: other footprints new zones must not cover (M9: stairs, elevators, ladders, shafts on this storey).
export function addZone(s: HabitatScenario, type: ZoneType, avoid: Rect[] = []): { scenario: HabitatScenario; id: string } {
  const [w, l] = ZONE_META[type].size;
  const { width: W, length: L } = s.habitat;
  const step = ASSUMPTIONS.gridStep;
  const blocked = [...s.zones.map((z) => z.rect), ...s.exits.map((e) => exitClearance(e, W, L, ASSUMPTIONS, s.habitat.shape)), ...avoid];
  const n = s.zones.filter((z) => z.type === type).length;
  const id = newId();
  const withZone = (rect: Rect, side: Side): HabitatScenario => ({ ...s, zones: [...s.zones, { id, type, name: ZONE_META[type].label + (n ? ` ${n + 1}` : ""), rect, door: defaultDoor(rect, side) }] });
  const rank = (r?: Route) => (!r ? 0 : r.status === "restricted" ? 1 : 2);
  const before = new Map(analyseEgress(s).routes.map((r) => [r.zoneId, rank(r)]));
  const sidesFacingCentre = (r: Rect): Side[] => {
    const mid: Record<Side, [number, number]> = { north: [r.x + r.width / 2, r.y], south: [r.x + r.width / 2, r.y + r.length], west: [r.x, r.y + r.length / 2], east: [r.x + r.width, r.y + r.length / 2] };
    return (Object.keys(mid) as Side[]).sort((p, q) => Math.hypot(mid[p][0] - W / 2, mid[p][1] - L / 2) - Math.hypot(mid[q][0] - W / 2, mid[q][1] - L / 2));
  };
  const cells = (W / step) * (L / step);
  const maxTries = Math.max(100, Math.floor(TRY_BUDGET_CELLS / Math.max(1, cells)));
  let fallback: HabitatScenario | null = null;
  let fallbackScore = -Infinity;
  let tries = 0;
  const spots: Rect[] = [];
  for (let y = 0; y + l <= L + 1e-9; y += step)
    for (let x = 0; x + w <= W + 1e-9; x += step) spots.push({ x, y, width: w, length: l });
  const wallGap = (r: Rect) => Math.min(r.x, r.y, W - r.x - r.width, L - r.y - r.length);
  spots.sort((p, q) => wallGap(p) - wallGap(q)); // stable: row-major within equal wall distance
  for (const r of spots) {
    if (!contains(s.habitat, r) || blocked.some((b) => overlaps(b, r))) continue;
    for (const side of sidesFacingCentre(r)) {
      if (++tries > maxTries) return { id, scenario: fallback! };
      const next = withZone(r, side);
      const after = new Map(analyseEgress(next).routes.map((rt) => [rt.zoneId, rank(rt)]));
      const worsened = [...before].filter(([z, v]) => (after.get(z) ?? 0) < v).length;
      if (after.get(id) === 2 && !worsened) return { id, scenario: next };
      const score = (after.get(id) ?? 0) * 1000 - worsened;
      if (score > fallbackScore) { fallback = next; fallbackScore = score; }
    }
  }
  return { id, scenario: fallback ?? (s.habitat.shape === "cylinder" ? s : withZone({ x: 0, y: 0, width: Math.min(w, W), length: Math.min(l, L) }, "south")) };
}
