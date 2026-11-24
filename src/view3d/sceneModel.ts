import { doorSegment, exitClearance, type EgressAnalysis } from "../domain/egress";
import { overlapArea } from "../domain/geometry";
import type { Finding, HabitatScenario, HabitatZone, Rect, Route } from "../domain/types";
import { rectToBox, toScene, VIEW3D, type Box, type Vec3 } from "./coords";
import { sideStrip } from "./structure";

// OVERLAYS (ORBITAL M8, advanced 3D). Pure: analysis state → what is drawn on top of the architecture
// (structure.ts): exit keep-clear area, corridors and bottlenecks, blocked doors, rule violations, flagged
// rooms, routes, the selection and optimizer previews. Depends on selection/audit/preview, so it is cheap
// and rebuilt often; the architecture is not rebuilt for these changes. No Three.js here.

export type Solid = { kind: "door-blocked"; zoneId: string; box: Box; color: string };
export type Patch = { kind: "walk" | "bottleneck" | "exit-clear" | "room-error"; zoneId?: string; box: Box; color: string };
export type Volume = { kind: "overlap" | "obstruction" | "ghost" | "selected"; zoneIds: string[]; box: Box; color: string };
export type Line = { kind: "route" | "route-narrow" | "route-active" | "preview-route" | "preview-arrow"; zoneId?: string; points: Vec3[] };
export type Marker = { kind: "no-route" | "door-blocked"; zoneId: string; position: Vec3 };
export type SceneModel = { solids: Solid[]; patches: Patch[]; volumes: Volume[]; lines: Line[]; markers: Marker[]; summary: string };

export type SceneInput = {
  scenario: HabitatScenario;
  egress: EgressAnalysis;
  findings?: Finding[]; // audit findings, if an audit has been run for this layout
  selectedId?: string | null;
  preview?: { to: HabitatZone[]; routes: Route[]; valid: boolean } | null;
  wallHeight?: number; // the 3D view's room wall height (defaults to the clear height)
  frame?: HabitatScenario["habitat"]; // M9: habitat whose centre is the scene origin (the ground floor), so storeys line up
};

export const COLORS = { exit: "#34d399", blocked: "#f87171", error: "#f87171", walk: "#2b3f66", bottleneck: "#fbbf24", route: "#46c6ff", narrow: "#fbbf24", ghost: "#46c6ff", selected: "#ffffff" };

export function buildSceneModel({ scenario: s, egress, findings = [], selectedId = null, preview = null, wallHeight, frame }: SceneInput): SceneModel {
  const h = s.habitat, { width: W, length: L, clearHeight: H } = h;
  const hf = frame ?? h;
  const wallH = Math.min(wallHeight ?? H, H);
  const solids: Solid[] = [], patches: Patch[] = [], volumes: Volume[] = [], lines: Line[] = [], markers: Marker[] = [];
  const errorZones = new Set(findings.filter((f) => f.severity === "error").flatMap((f) => f.affectedZoneIds));

  for (const e of s.exits) patches.push({ kind: "exit-clear", box: rectToBox(hf, exitClearance(e, W, L), 0, VIEW3D.cellLift * 2), color: COLORS.exit });

  // Walkable 1 m-wide floor (corridors), merged into row runs; bottleneck cells on top.
  const g = egress.grid;
  for (let j = 0; j < g.ny; j++) {
    let start = -1;
    for (let i = 0; i <= g.nx; i++) {
      const on = i < g.nx && g.wide[j * g.nx + i] === 1;
      if (on && start < 0) start = i;
      if (!on && start >= 0) {
        patches.push({ kind: "walk", box: rectToBox(hf, { x: start * g.st, y: j * g.st, width: (i - start) * g.st, length: g.st }, 0, VIEW3D.cellLift), color: COLORS.walk });
        start = -1;
      }
    }
  }
  for (const c of egress.bottlenecks) patches.push({ kind: "bottleneck", box: rectToBox(hf, c, 0, VIEW3D.cellLift * 2.5), color: COLORS.bottleneck });

  // Rooms: red floor tint for rooms with an audit error, red threshold for a blocked door, a marker for no route.
  for (const z of s.zones) {
    const r = z.rect;
    if (errorZones.has(z.id)) patches.push({ kind: "room-error", zoneId: z.id, box: rectToBox(hf, r, 0, VIEW3D.cellLift * 3), color: COLORS.error });
    if (z.door && egress.doors.get(z.id)?.blocked) {
      const [a, b] = doorSegment(r, z.door), hz = z.door.side === "north" || z.door.side === "south";
      solids.push({ kind: "door-blocked", zoneId: z.id, box: rectToBox(hf, sideStrip(r, z.door.side, hz ? a.x : a.y, hz ? b.x : b.y, 0.3), 0, 0.06), color: COLORS.blocked });
    }
    const why = egress.unreachable.get(z.id);
    if (why && s.exits.length) markers.push({ kind: why === "door-blocked" || why === "door-locked" ? "door-blocked" : "no-route", zoneId: z.id, position: toScene(hf, { x: r.x + r.width / 2, y: r.y + r.length / 2 }, Math.min(wallH - 0.4, 2.3)) });
    if (z.id === selectedId) volumes.push({ kind: "selected", zoneIds: [z.id], box: rectToBox(hf, r, 0, wallH), color: COLORS.selected });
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
      if (o) volumes.push({ kind: "overlap", zoneIds: zs.map((z) => z.id), box: rectToBox(hf, o, 0, wallH + 0.05), color: COLORS.error });
    }
    if (f.ruleId === "EGR-02" && zs.length === 1)
      for (const e of s.exits) {
        const o = intersect(zs[0].rect, exitClearance(e, W, L));
        if (o) volumes.push({ kind: "obstruction", zoneIds: [zs[0].id], box: rectToBox(hf, o, 0, wallH + 0.05), color: COLORS.error });
      }
  }

  // Routes (or the previewed routes) as floor lines; the selected room's route is highlighted.
  const lift = (r: Route): Vec3[] => r.points.map((p) => toScene(hf, p, VIEW3D.routeLift));
  if (preview) {
    for (const r of preview.routes) lines.push({ kind: "preview-route", zoneId: r.zoneId, points: lift(r) });
    for (const z of preview.to) {
      volumes.push({ kind: "ghost", zoneIds: [z.id], box: rectToBox(hf, z.rect, 0, wallH), color: preview.valid ? COLORS.ghost : COLORS.error });
      const old = s.zones.find((x) => x.id === z.id);
      if (old && (old.rect.x !== z.rect.x || old.rect.y !== z.rect.y)) {
        const c = (q: Rect) => toScene(hf, { x: q.x + q.width / 2, y: q.y + q.length / 2 }, Math.min(wallH - 0.2, 2.5));
        lines.push({ kind: "preview-arrow", zoneId: z.id, points: [c(old.rect), c(z.rect)] });
      }
    }
  } else {
    for (const r of egress.routes) lines.push({ kind: r.zoneId === selectedId ? "route-active" : r.status === "restricted" ? "route-narrow" : "route", zoneId: r.zoneId, points: lift(r) });
  }

  const narrow = egress.routes.filter((r) => r.status === "restricted").length;
  const errors = findings.filter((f) => f.severity === "error").length;
  const summary = `3D view of ${s.zones.length} rooms in a ${W} by ${L} metre habitat, ${H} metres high. ${egress.routes.length} evacuation routes (${narrow} narrow), ${egress.unreachable.size} rooms without a route${findings.length ? `, ${errors} rule errors from the last audit` : ""}.`;
  return { solids, patches, volumes, lines, markers, summary };
}
