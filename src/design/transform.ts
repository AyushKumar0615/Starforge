import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { emergencyExit, floorArea, openingFits, openingsOverlap, radialAngle, radialPoint } from "../domain/envelope";
import { area } from "../domain/geometry";
import type { Exit, HabitatScenario, Point } from "../domain/types";
import type { DesignRequirements } from "./requirements";

// LAYOUT TRANSFORMATIONS used by the generator. All pure: they return new scenarios and never mutate input.
// Zone sizes, types, names, ids, doors and locks never change; only the hull, the exits and zone positions.

const snap = (v: number, st: number) => Math.round(v / st) * st + 0;
const snapUp = (v: number, st: number) => Math.ceil(v / st - 1e-9) * st;

// Crew, mission length and clear height from the requirements.
export function withMission(s: HabitatScenario, r: DesignRequirements): HabitatScenario {
  return { ...s, crewSize: r.crewSize, missionDurationDays: r.missionDurationDays, habitat: { ...s.habitat, clearHeight: r.clearHeightM } };
}

export type Envelope = { id: "available" | "intermediate" | "minimal"; label: string; width: number; length: number };
export const ENVELOPE_LABEL: Record<Envelope["id"], string> = { available: "Full available footprint", intermediate: "Intermediate footprint", minimal: "Smallest feasible footprint" };

// Hull sizes the generator may probe, smallest first, keeping the available footprint's proportions (a cylinder
// stays round). The lower bound is the larger of: the scale whose volume meets the minimum volume per crew
// member (plus crew-excluded rooms, which the audit subtracts), the scale whose floor can hold the rooms'
// total footprint, and the scale in which the largest room still fits. Steps follow the grid on the width.
// Whether a size actually works is decided by arranging and evaluating it (see generate.ts), not here.
export function envelopeLadder(s: HabitatScenario, r: DesignRequirements, a: Assumptions = ASSUMPTIONS, maxSteps = 16): Envelope[] {
  const W = r.maxWidthM, L = r.maxLengthM, st = a.gridStep;
  const full = floorArea({ shape: s.habitat.shape, width: W, length: L });
  const zoneArea = s.zones.reduce((t, z) => t + area(z.rect), 0);
  const excluded = s.zones.filter((z) => z.crewExcluded).reduce((t, z) => t + area(z.rect), 0);
  const neededArea = (r.minVolumePerCrewM3 * r.crewSize) / r.clearHeightM + excluded;
  const fitW = Math.max(0, ...s.zones.map((z) => z.rect.width)), fitL = Math.max(0, ...s.zones.map((z) => z.rect.length));
  const sMin = Math.min(1, Math.max(full > 0 ? Math.sqrt(Math.max(neededArea, zoneArea) / full) : 1, fitW / W, fitL / L));
  const sized = (w: number): Envelope => ({ id: "minimal", label: ENVELOPE_LABEL.minimal, width: w, length: s.habitat.shape === "cylinder" ? w : Math.min(L, snapUp((L * w) / W, st)) });
  const widths: number[] = [];
  for (let w = Math.min(W, snapUp(W * sMin, st)); w < W - 1e-9; w += st) widths.push(Math.round(w / st) * st);
  const picked = widths.length <= maxSteps ? widths : Array.from({ length: maxSteps }, (_, i) => widths[Math.round((i * (widths.length - 1)) / (maxSteps - 1))]);
  return [...new Set(picked)].map(sized);
}

export const availableEnvelope = (r: DesignRequirements): Envelope => ({ id: "available", label: ENVELOPE_LABEL.available, width: r.maxWidthM, length: r.maxLengthM });

// Half-way between two envelopes on the grid (null when it coincides with either).
export function intermediateEnvelope(lo: Envelope, hi: Envelope, shape: HabitatScenario["habitat"]["shape"], a: Assumptions = ASSUMPTIONS): Envelope | null {
  const w = Math.round((lo.width + hi.width) / 2 / a.gridStep) * a.gridStep;
  const l = shape === "cylinder" ? w : Math.round((lo.length + hi.length) / 2 / a.gridStep) * a.gridStep;
  if ((w === lo.width && l === lo.length) || (w === hi.width && l === hi.length)) return null;
  return { id: "intermediate", label: ENVELOPE_LABEL.intermediate, width: w, length: l };
}

// Resize the hull to W × L. Room centres, exits and supports scale with the hull (snapped to the grid) and
// rooms are clamped inside it; any overlap this creates is left for the optimizer's repair phase, which
// removes it or leaves the candidate visibly infeasible.
export function resizeEnvelope(s: HabitatScenario, width: number, length: number, a: Assumptions = ASSUMPTIONS): HabitatScenario {
  const h = s.habitat, st = a.gridStep;
  if (h.width === width && h.length === length) return s;
  const kx = width / h.width, ky = length / h.length;
  const zones = s.zones.map((z) => {
    const cx = (z.rect.x + z.rect.width / 2) * kx, cy = (z.rect.y + z.rect.length / 2) * ky;
    const x = Math.min(Math.max(0, snap(cx - z.rect.width / 2, st)), Math.max(0, width - z.rect.width));
    const y = Math.min(Math.max(0, snap(cy - z.rect.length / 2, st)), Math.max(0, length - z.rect.length));
    return { ...z, rect: { ...z.rect, x, y } };
  });
  const next = { ...h, width, length };
  const exits = s.exits.map((e) => ({ ...e, position: moveOpening(h, next, e.position, st) }));
  const supports = h.supports?.map((p) => ({ x: snap(p.x * kx, st), y: snap(p.y * ky, st) }));
  return { ...s, habitat: { ...next, ...(supports ? { supports } : {}) }, exits, zones };
}

// An opening keeps its wall (rectangle) or its angle (cylinder) and its relative position along it.
function moveOpening(from: HabitatScenario["habitat"], to: HabitatScenario["habitat"], p: Point, st: number): Point {
  if (from.shape === "cylinder") return radialPoint(to, radialAngle(from, p));
  const onX = p.x === 0 ? 0 : p.x === from.width ? to.width : snap((p.x * to.width) / from.width, st / 2);
  const onY = p.y === 0 ? 0 : p.y === from.length ? to.length : snap((p.y * to.length) / from.length, st / 2);
  return { x: onX, y: onY };
}

// Safety-first transformation: when the hull has fewer than two usable emergency exits, add one opposite the
// primary exit (point-mirrored through the hull centre, same width). Returns null when it cannot fit.
export function withSecondaryExit(s: HabitatScenario): HabitatScenario | null {
  const usable = s.exits.filter(emergencyExit);
  if (usable.length >= 2 || !usable.length) return null;
  const primary = usable[0], h = s.habitat;
  const position = h.shape === "cylinder" ? radialPoint(h, radialAngle(h, primary.position) + Math.PI) : { x: h.width - primary.position.x, y: h.length - primary.position.y };
  const id = s.exits.some((e) => e.id === "exit-secondary") ? `exit-secondary-${s.exits.length}` : "exit-secondary";
  const exit: Exit = { id, position, width: primary.width, ...(primary.height ? { height: primary.height } : {}), emergency: true };
  if (!openingFits(h, exit) || s.exits.some((e) => openingsOverlap(h, exit, e))) return null;
  return { ...s, exits: [...s.exits, exit] };
}

// DOUBLE-LOADED CORRIDOR PACKING (module placement strategy). Rooms are re-placed in two rows along the hull's
// long axis, flush against the two long walls, with one straight corridor between them — a common habitat
// arrangement that keeps every door on the corridor. Each room is turned so its shorter side is its depth,
// rooms are split between the rows to balance row length (largest first), each row keeps the rooms'
// previous order along the axis, and every primary door is re-centred on the corridor side (keeping its width,
// state and id). Returns null when it does not apply: cylinder hulls, locked rooms, rooms with extra doors,
// or rooms that do not fit two rows with a corridor at least the minimum passage width.
export function packDoubleLoaded(s: HabitatScenario, a: Assumptions = ASSUMPTIONS): HabitatScenario | null {
  const h = s.habitat;
  if (h.shape !== "rectangle" || s.zones.some((z) => z.locked || z.additionalDoors?.length)) return null;
  const alongX = h.width >= h.length;
  const run = alongX ? h.width : h.length, cross = alongX ? h.length : h.width;
  type Item = { z: HabitatScenario["zones"][number]; along: number; depth: number; centre: number; i: number };
  const items: Item[] = s.zones.map((z, i) => ({ z, i, along: Math.max(z.rect.width, z.rect.length), depth: Math.min(z.rect.width, z.rect.length), centre: alongX ? z.rect.x + z.rect.width / 2 : z.rect.y + z.rect.length / 2 }));
  const rows: [Item[], Item[]] = [[], []];
  const used = [0, 0];
  for (const it of [...items].sort((p, q) => p.along * p.depth - q.along * q.depth || p.i - q.i).reverse()) {
    const r = used[0] <= used[1] ? 0 : 1;
    rows[r].push(it); used[r] += it.along;
  }
  const depth = rows.map((row) => Math.max(0, ...row.map((it) => it.depth)));
  if (Math.max(...used) > run + 1e-9 || cross - depth[0] - depth[1] < a.minPassageWidth - 1e-9) return null;
  const zones = [...s.zones];
  rows.forEach((row, r) => {
    let u = 0;
    for (const it of [...row].sort((p, q) => p.centre - q.centre || p.i - q.i)) {
      const v = r === 0 ? 0 : cross - it.depth;
      const rect = alongX ? { x: u, y: v, width: it.along, length: it.depth } : { x: v, y: u, width: it.depth, length: it.along };
      const side = alongX ? (r === 0 ? "south" : "north") : (r === 0 ? "east" : "west");
      const door = { ...(it.z.door ?? {}), side, offset: it.along / 2 } as NonNullable<HabitatScenario["zones"][number]["door"]>;
      zones[it.i] = { ...it.z, rect, door };
      u += it.along;
    }
  });
  return { ...s, zones };
}
