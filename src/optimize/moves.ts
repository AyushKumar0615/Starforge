import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import type { Door, HabitatScenario, HabitatZone, Rect, Side } from "../domain/types";

// CANDIDATE MOVES (ORBITAL 2.1, M2). Pure: applyMove returns a new scenario and never mutates its input.
// Zone sizes, types, names and ids never change; rotation swaps width and length (same area).

export type Move =
  | { kind: "move"; zoneId: string; x: number; y: number }
  | { kind: "door"; zoneId: string; door: Door }
  | { kind: "rotate"; zoneId: string }
  | { kind: "swap"; zoneIds: [string, string] };

export type MoveOptions = { allowMove: boolean; allowDoor: boolean; allowRotate: boolean; allowSwap: boolean };
export const ALL_MOVES: MoveOptions = { allowMove: true, allowDoor: true, allowRotate: true, allowSwap: true };

const snap = (v: number, st: number) => Math.round(v / st) * st + 0; // + 0 turns -0 into 0
const CW: Record<Side, Side> = { north: "east", east: "south", south: "west", west: "north" };

// 90° clockwise about the zone centre (snapped to the grid). The door turns with the zone:
// a point (u, v) from the old top-left maps to (L − v, u) in the new W' = L, L' = W frame.
export function rotateZone(z: HabitatZone, a: Assumptions = ASSUMPTIONS): HabitatZone {
  const { x, y, width: W, length: L } = z.rect;
  const cx = x + W / 2, cy = y + L / 2;
  const rect: Rect = { x: snap(cx - L / 2, a.gridStep), y: snap(cy - W / 2, a.gridStep), width: L, length: W };
  if (!z.door) return { ...z, rect };
  const o = z.door.offset;
  // north (o, 0) → east offset o; east (W, o) → south offset L − o; south (o, L) → west offset o; west (0, o) → north offset L − o.
  const offset = z.door.side === "east" || z.door.side === "west" ? L - o : o;
  return { ...z, rect, door: { ...z.door, side: CW[z.door.side], offset } }; // keeps width/state (M11)
}

// Exchange the centres of two zones (each snapped to the grid); each keeps its size and door.
function swapZones(p: HabitatZone, q: HabitatZone, a: Assumptions): [HabitatZone, HabitatZone] {
  const c = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.length / 2 });
  const at = (z: HabitatZone, centre: { x: number; y: number }): HabitatZone => ({ ...z, rect: { ...z.rect, x: snap(centre.x - z.rect.width / 2, a.gridStep), y: snap(centre.y - z.rect.length / 2, a.gridStep) } });
  return [at(p, c(q.rect)), at(q, c(p.rect))];
}

export function applyMove(s: HabitatScenario, m: Move, a: Assumptions = ASSUMPTIONS): HabitatScenario {
  const zones = s.zones.map((z): HabitatZone => {
    if (m.kind === "move" && z.id === m.zoneId) return { ...z, rect: { ...z.rect, x: m.x, y: m.y } };
    if (m.kind === "door" && z.id === m.zoneId) return { ...z, door: { ...(z.door?.width !== undefined ? { width: z.door.width } : {}), ...(z.door?.state ? { state: z.door.state } : {}), ...m.door } }; // keeps width/state (M11)
    if (m.kind === "rotate" && z.id === m.zoneId) return rotateZone(z, a);
    return z;
  });
  if (m.kind === "swap") {
    const i = zones.findIndex((z) => z.id === m.zoneIds[0]), j = zones.findIndex((z) => z.id === m.zoneIds[1]);
    [zones[i], zones[j]] = swapZones(zones[i], zones[j], a);
  }
  return { ...s, zones };
}

const inside = (r: Rect, W: number, L: number) => r.x >= -1e-9 && r.y >= -1e-9 && r.x + r.width <= W + 1e-9 && r.y + r.length <= L + 1e-9;
const SIDES: Side[] = ["north", "east", "south", "west"];
const STEPS = [0.5, 1, 2, 3];
const SWAP_PARTNERS = 8;

// Candidate moves for the given zones, in a fixed order (zone order, then move kind, then parameters).
// Locked zones never appear, not even as swap partners. Moves that would put a zone outside the
// habitat are skipped here; everything else is judged by the safety gate after a full evaluation.
export function generateMoves(s: HabitatScenario, opts: MoveOptions, focusIds?: Set<string>, a: Assumptions = ASSUMPTIONS): Move[] {
  const { width: W, length: L } = s.habitat;
  const movable = s.zones.filter((z) => !z.locked);
  const focus = movable.filter((z) => !focusIds || focusIds.has(z.id));
  const out: Move[] = [];
  const seen = new Set<string>();
  const push = (m: Move) => { const k = JSON.stringify(m); if (!seen.has(k)) { seen.add(k); out.push(m); } };
  for (const z of focus) {
    const r = z.rect;
    if (opts.allowDoor)
      for (const side of SIDES) {
        const len = side === "north" || side === "south" ? r.width : r.length;
        for (const f of [0.5, 0.25, 0.75]) {
          const offset = snap(len * f, a.gridStep / 2);
          if (z.door && z.door.side === side && Math.abs(z.door.offset - offset) < 1e-9) continue;
          push({ kind: "door", zoneId: z.id, door: { side, offset } });
        }
      }
    if (opts.allowMove) {
      const targets: [number, number][] = [];
      for (const d of STEPS) targets.push([r.x + d, r.y], [r.x - d, r.y], [r.x, r.y + d], [r.x, r.y - d]);
      targets.push([0, r.y], [W - r.width, r.y], [r.x, 0], [r.x, L - r.length]); // against each wall
      for (const [x, y] of targets) {
        const t = { x: snap(x, a.gridStep), y: snap(y, a.gridStep) };
        if ((t.x !== r.x || t.y !== r.y) && inside({ ...r, ...t }, W, L)) push({ kind: "move", zoneId: z.id, ...t });
      }
    }
    if (opts.allowRotate && r.width !== r.length && inside(rotateZone(z, a).rect, W, L)) push({ kind: "rotate", zoneId: z.id });
    if (opts.allowSwap) {
      // Partners: the SWAP_PARTNERS nearest unlocked zones (by centre distance, then layout order) with a
      // similar footprint (±25 %). Keeps the candidate count linear in the number of zones.
      const c = (q: Rect) => ({ x: q.x + q.width / 2, y: q.y + q.length / 2 });
      const cz = c(r);
      const partners = movable
        .map((o, idx) => ({ o, idx, d: Math.hypot(c(o.rect).x - cz.x, c(o.rect).y - cz.y) }))
        .filter(({ o }) => { const ratio = (o.rect.width * o.rect.length) / (r.width * r.length); return o.id !== z.id && ratio >= 0.75 && ratio <= 1 / 0.75; })
        .sort((p, q) => p.d - q.d || p.idx - q.idx).slice(0, SWAP_PARTNERS).map((x) => x.o);
      for (const o of partners) {
        const [p, q] = swapZones(z, o, a);
        // Canonical order (layout order) so (A, B) and (B, A) are the same candidate.
        const ids: [string, string] = movable.indexOf(z) < movable.indexOf(o) ? [z.id, o.id] : [o.id, z.id];
        if (inside(p.rect, W, L) && inside(q.rect, W, L)) push({ kind: "swap", zoneIds: ids });
      }
    }
  }
  return out;
}
