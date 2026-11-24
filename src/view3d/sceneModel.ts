import { doorSegment, exitClearance, exitWall, type EgressAnalysis } from "../domain/egress";
import { overlapArea } from "../domain/geometry";
import type { Finding, HabitatScenario, HabitatZone, Rect, Route } from "../domain/types";
import { ZONE_META } from "../zoneMeta";
import { rectToBox, toScene, VIEW3D, type Box, type Vec3 } from "./coords";

// SCENE MODEL (ORBITAL M8). Pure: domain data → a plain description of what the 3D view draws.
// No Three.js here, so it is unit-tested like the rest of the domain. Every position comes from the 2D
// model and the engine's own functions (doorSegment, exitClearance, routes, bottlenecks), so 2D and 3D agree.

export type Solid = { kind: "hull" | "room-wall" | "door" | "exit"; zoneId?: string; box: Box; color: string; flagged?: boolean };
export type Patch = { kind: "room-floor" | "walk" | "bottleneck" | "exit-clear"; zoneId?: string; box: Box; color: string };
export type Volume = { kind: "overlap" | "obstruction" | "ghost" | "selected"; zoneIds: string[]; box: Box; color: string };
export type Line = { kind: "route" | "route-narrow" | "route-active" | "preview-route" | "preview-arrow"; zoneId?: string; points: Vec3[] };
export type Marker = { kind: "no-route" | "door-blocked"; zoneId: string; position: Vec3 };
export type SceneModel = { floor: Box; solids: Solid[]; patches: Patch[]; volumes: Volume[]; lines: Line[]; markers: Marker[]; summary: string };

export type SceneInput = {
  scenario: HabitatScenario;
  egress: EgressAnalysis;
  findings?: Finding[]; // audit findings, if an audit has been run for this layout
  selectedId?: string | null;
  preview?: { to: HabitatZone[]; routes: Route[]; valid: boolean } | null;
};

export const COLORS = { hull: "#9fb3d1", exit: "#34d399", door: "#e9f6ff", blocked: "#f87171", error: "#f87171", walk: "#1d2b4a", bottleneck: "#fbbf24", route: "#46c6ff", narrow: "#fbbf24", ghost: "#46c6ff", selected: "#ffffff", floor: "#0e1830" };

// A wall piece along one side of rect r, between `from` and `to` (metres along that side), inset inside r.
function sidePiece(r: Rect, side: "north" | "south" | "west" | "east", from: number, to: number, t: number): Rect {
  if (side === "north") return { x: from, y: r.y, width: to - from, length: t };
  if (side === "south") return { x: from, y: r.y + r.length - t, width: to - from, length: t };
  if (side === "west") return { x: r.x, y: from, width: t, length: to - from };
  return { x: r.x + r.width - t, y: from, width: t, length: to - from };
}
// Pieces of one side with an optional gap [g0, g1]; zero-length pieces are dropped.
function withGap(start: number, end: number, gap: [number, number] | null): [number, number][] {
  const parts: [number, number][] = gap ? [[start, gap[0]], [gap[1], end]] : [[start, end]];
  return parts.filter(([a, b]) => b - a > 1e-6);
}

export function buildSceneModel({ scenario: s, egress, findings = [], selectedId = null, preview = null }: SceneInput): SceneModel {
  const h = s.habitat, { width: W, length: L, clearHeight: H } = h;
  const t = VIEW3D.wallThickness, wallH = H * VIEW3D.roomWallRatio;
  const solids: Solid[] = [], patches: Patch[] = [], volumes: Volume[] = [], lines: Line[] = [], markers: Marker[] = [];
  const errorZones = new Set(findings.filter((f) => f.severity === "error").flatMap((f) => f.affectedZoneIds));

  // Hull: outside the floor, full clear height, with the exit opening left open.
  for (const side of ["north", "south", "west", "east"] as const) {
    const horizontal = side === "north" || side === "south";
    const len = horizontal ? W : L;
    const outer: Rect = side === "north" ? { x: -t, y: -t, width: W + 2 * t, length: t } : side === "south" ? { x: -t, y: L, width: W + 2 * t, length: t } : side === "west" ? { x: -t, y: 0, width: t, length: L } : { x: W, y: 0, width: t, length: L };
    const exits = s.exits.filter((e) => exitWall(e, W, L) === side);
    const gap: [number, number] | null = exits.length ? [(horizontal ? exits[0].position.x : exits[0].position.y) - exits[0].width / 2, (horizontal ? exits[0].position.x : exits[0].position.y) + exits[0].width / 2] : null;
    const lo = horizontal ? -t : 0, hi = horizontal ? len + t : len;
    for (const [a, b] of withGap(lo, hi, gap)) {
      const piece: Rect = horizontal ? { ...outer, x: a, width: b - a } : { ...outer, y: a, length: b - a };
      solids.push({ kind: "hull", box: rectToBox(h, piece, 0, H), color: COLORS.hull });
    }
    if (gap) {
      // Green threshold strip across the exit opening.
      const strip: Rect = horizontal ? { x: gap[0], y: side === "north" ? -t : L, width: gap[1] - gap[0], length: t } : { x: side === "west" ? -t : W, y: gap[0], width: t, length: gap[1] - gap[0] };
      solids.push({ kind: "exit", box: rectToBox(h, strip, 0, 0.05), color: COLORS.exit });
    }
  }
  for (const e of s.exits) patches.push({ kind: "exit-clear", box: rectToBox(h, exitClearance(e, W, L), 0, VIEW3D.cellLift), color: COLORS.exit });

  // Walkable 1 m-wide floor (corridors), merged into row runs; bottleneck cells on top.
  const g = egress.grid;
  for (let j = 0; j < g.ny; j++) {
    let start = -1;
    for (let i = 0; i <= g.nx; i++) {
      const on = i < g.nx && g.wide[j * g.nx + i] === 1;
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        patches.push({ kind: "walk", box: rectToBox(h, { x: start * g.st, y: j * g.st, width: (i - start) * g.st, length: g.st }, 0, VIEW3D.cellLift / 2), color: COLORS.walk });
        start = -1;
      }
    }
  }
  for (const c of egress.bottlenecks) patches.push({ kind: "bottleneck", box: rectToBox(h, c, 0, VIEW3D.cellLift * 2), color: COLORS.bottleneck });

  // Rooms: floor patch + inset walls (cut height) with the door left open; door strip on the floor.
  for (const z of s.zones) {
    const r = z.rect, color = ZONE_META[z.type].color, flagged = errorZones.has(z.id);
    patches.push({ kind: "room-floor", zoneId: z.id, box: rectToBox(h, r, 0, VIEW3D.cellLift * 1.5), color });
    const seg = z.door ? doorSegment(r, z.door) : null;
    for (const side of ["north", "south", "west", "east"] as const) {
      const horizontal = side === "north" || side === "south";
      const start = horizontal ? r.x : r.y, end = horizontal ? r.x + r.width : r.y + r.length;
      const gap: [number, number] | null = seg && z.door!.side === side ? (horizontal ? [seg[0].x, seg[1].x] : [seg[0].y, seg[1].y]) : null;
      for (const [a, b] of withGap(start, end, gap)) solids.push({ kind: "room-wall", zoneId: z.id, box: rectToBox(h, sidePiece(r, side, a, b, t), 0, wallH), color: flagged ? COLORS.error : color, flagged });
      if (gap) {
        const blocked = egress.doors.get(z.id)?.blocked ?? false;
        solids.push({ kind: "door", zoneId: z.id, box: rectToBox(h, sidePiece(r, side, gap[0], gap[1], t), 0, 0.04), color: blocked ? COLORS.blocked : COLORS.door, flagged: blocked });
      }
    }
    const why = egress.unreachable.get(z.id);
    if (why && s.exits.length) markers.push({ kind: why === "door-blocked" ? "door-blocked" : "no-route", zoneId: z.id, position: toScene(h, { x: r.x + r.width / 2, y: r.y + r.length / 2 }, wallH + 0.4) });
    if (z.id === selectedId) volumes.push({ kind: "selected", zoneIds: [z.id], box: rectToBox(h, r, 0, wallH), color: COLORS.selected });
  }

  // Violations: the exact overlap volume of two zones; the part of a zone inside the exit keep-clear area.
  const intersect = (a: Rect, b: Rect): Rect | null => {
    if (overlapArea(a, b) <= 0) return null;
    const x = Math.max(a.x, b.x), y = Math.max(a.y, b.y);
    return { x, y, width: Math.min(a.x + a.width, b.x + b.width) - x, length: Math.min(a.y + a.length, b.y + b.length) - y };
  };
  for (const f of findings) {
    const zs = f.affectedZoneIds.map((id) => s.zones.find((z) => z.id === id)).filter(Boolean) as HabitatZone[];
    if (f.ruleId === "GEO-02" && zs.length === 2) {
      const o = intersect(zs[0].rect, zs[1].rect);
      if (o) volumes.push({ kind: "overlap", zoneIds: zs.map((z) => z.id), box: rectToBox(h, o, 0, wallH + 0.05), color: COLORS.error });
    }
    if (f.ruleId === "EGR-02" && zs.length === 1)
      for (const e of s.exits) {
        const o = intersect(zs[0].rect, exitClearance(e, W, L));
        if (o) volumes.push({ kind: "obstruction", zoneIds: [zs[0].id], box: rectToBox(h, o, 0, wallH + 0.05), color: COLORS.error });
      }
  }

  // Routes (or the previewed routes) as floor lines; the selected room's route is highlighted.
  const lift = (r: Route): Vec3[] => r.points.map((p) => toScene(h, p, VIEW3D.routeLift));
  if (preview) {
    for (const r of preview.routes) lines.push({ kind: "preview-route", zoneId: r.zoneId, points: lift(r) });
    for (const z of preview.to) {
      volumes.push({ kind: "ghost", zoneIds: [z.id], box: rectToBox(h, z.rect, 0, wallH), color: preview.valid ? COLORS.ghost : COLORS.error });
      const old = s.zones.find((x) => x.id === z.id);
      if (old && (old.rect.x !== z.rect.x || old.rect.y !== z.rect.y)) {
        const c = (q: Rect) => toScene(h, { x: q.x + q.width / 2, y: q.y + q.length / 2 }, wallH + 0.2);
        lines.push({ kind: "preview-arrow", zoneId: z.id, points: [c(old.rect), c(z.rect)] });
      }
    }
  } else {
    for (const r of egress.routes) lines.push({ kind: r.zoneId === selectedId ? "route-active" : r.status === "restricted" ? "route-narrow" : "route", zoneId: r.zoneId, points: lift(r) });
  }

  const narrow = egress.routes.filter((r) => r.status === "restricted").length;
  const errors = findings.filter((f) => f.severity === "error").length;
  const summary = `3D view of ${s.zones.length} rooms in a ${W} by ${L} metre habitat, ${H} metres high. ${egress.routes.length} evacuation routes (${narrow} narrow), ${egress.unreachable.size} rooms without a route${findings.length ? `, ${errors} rule errors from the last audit` : ""}.`;
  return { floor: rectToBox(h, { x: 0, y: 0, width: W, length: L }, -0.05, 0.05), solids, patches, volumes, lines, markers, summary };
}
