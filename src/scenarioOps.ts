import { ASSUMPTIONS } from "./domain/assumptions";
import { analyseEgress, exitClearance, exitWall } from "./domain/egress";
import { overlaps } from "./domain/geometry";
import type { Exit, HabitatScenario, Rect, ZoneType } from "./domain/types";
import { ZONE_META } from "./zoneMeta";

export type Wall = ReturnType<typeof exitWall>;
// randomUUID only exists in secure contexts (https/localhost); a LAN-IP demo needs the fallback.
export const newId = () => crypto.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;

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

// Placement preference: first grid spot (row by row) that overlaps nothing and keeps every zone
// that currently has an exit route still routable; else the first non-overlapping spot; else (0,0),
// which the audit will flag as an overlap.
export function addZone(s: HabitatScenario, type: ZoneType): { scenario: HabitatScenario; id: string } {
  const [w, l] = ZONE_META[type].size;
  const { width: W, length: L } = s.habitat;
  const step = ASSUMPTIONS.gridStep;
  const blocked = [...s.zones.map((z) => z.rect), ...s.exits.map((e) => exitClearance(e, W, L))];
  const n = s.zones.filter((z) => z.type === type).length;
  const id = newId();
  const withRect = (rect: Rect): HabitatScenario => ({ ...s, zones: [...s.zones, { id, type, name: ZONE_META[type].label + (n ? ` ${n + 1}` : ""), rect }] });
  const before = analyseEgress(s).reachable;
  let fallback: HabitatScenario | null = null;
  for (let y = 0; y + l <= L + 1e-9; y += step)
    for (let x = 0; x + w <= W + 1e-9; x += step) {
      const r = { x, y, width: w, length: l };
      if (blocked.some((b) => overlaps(b, r))) continue;
      const next = withRect(r);
      const after = analyseEgress(next).reachable;
      if (after.has(id) && [...before].every((z) => after.has(z))) return { id, scenario: next };
      fallback ??= next;
    }
  return { id, scenario: fallback ?? withRect({ x: 0, y: 0, width: Math.min(w, W), length: Math.min(l, L) }) };
}
