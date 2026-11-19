import { ASSUMPTIONS } from "./domain/assumptions";
import { exitClearance, exitWall } from "./domain/egress";
import { overlaps } from "./domain/geometry";
import type { Exit, HabitatScenario, Rect, ZoneType } from "./domain/types";
import { ZONE_META } from "./zoneMeta";

export type Wall = ReturnType<typeof exitWall>;
export const newId = () => crypto.randomUUID();

export function blankScenario(): HabitatScenario {
  const now = new Date().toISOString();
  return { id: newId(), name: "Untitled habitat", crewSize: 4, missionDurationDays: 90, habitat: { shape: "rectangle", width: 10, length: 8, clearHeight: 2.4 }, exits: [{ id: "exit-1", position: { x: 0, y: 4 }, width: 1 }], zones: [], createdAt: now, updatedAt: now };
}

// Exit as (wall, offset of its centre along that wall), clamped so the opening stays on the wall.
export function exitSpec(s: HabitatScenario) {
  const e = s.exits[0];
  const wall = exitWall(e, s.habitat.width, s.habitat.length);
  return { wall, offset: wall === "west" || wall === "east" ? e.position.y : e.position.x, width: e.width };
}

export function placeExit(s: HabitatScenario, wall: Wall, offset: number, width: number): Exit[] {
  const { width: W, length: L } = s.habitat;
  const wallLen = wall === "west" || wall === "east" ? L : W;
  const w = Math.min(width, wallLen);
  const o = Math.min(Math.max(offset, w / 2), wallLen - w / 2);
  const position = { west: { x: 0, y: o }, east: { x: W, y: o }, north: { x: o, y: 0 }, south: { x: o, y: L } }[wall];
  return [{ id: s.exits[0]?.id ?? "exit-1", position, width: w }];
}

// First grid spot where the new zone fits without overlapping zones or exit clearance.
export function addZone(s: HabitatScenario, type: ZoneType): { scenario: HabitatScenario; id: string } {
  const [w, l] = ZONE_META[type].size;
  const { width: W, length: L } = s.habitat;
  const step = ASSUMPTIONS.gridStep;
  const blocked = [...s.zones.map((z) => z.rect), ...s.exits.map((e) => exitClearance(e, W, L))];
  let rect: Rect = { x: 0, y: 0, width: Math.min(w, W), length: Math.min(l, L) };
  search: for (let y = 0; y + l <= L; y += step)
    for (let x = 0; x + w <= W; x += step) {
      const r = { x, y, width: w, length: l };
      if (!blocked.some((b) => overlaps(b, r))) { rect = r; break search; }
    }
  const n = s.zones.filter((z) => z.type === type).length;
  const id = newId();
  return { id, scenario: { ...s, zones: [...s.zones, { id, type, name: ZONE_META[type].label + (n ? ` ${n + 1}` : ""), rect }] } };
}
