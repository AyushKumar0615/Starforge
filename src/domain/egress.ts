import { blocksDoor, contains, emergencyExit, radialAngle } from "./envelope";
import { ASSUMPTIONS, type Assumptions } from "./assumptions";
import { distance, round } from "./geometry";
import { hullBlocksCell } from "./hull";
import type { Door, Exit, HabitatScenario, HabitatZone, Point, Rect, Route, Side } from "./types";

// EVACUATION ROUTE MODEL (prototype; every number comes from assumptions.ts)
// - Floor is a grid of gridStep cells (0.5 m). A cell is free if no zone overlaps it.
// - A free cell is "wide" if it lies in a free block of minPassageWidth × minPassageWidth (1 m × 1 m),
//   i.e. a person has 1 m of clear width there. Other free cells are "narrow" (< 1 m).
// - Dijkstra from the exit over 8-connected cells (diagonals may not cut obstacle corners) gives
//   the shortest walkable path from every cell in one pass. It runs twice: wide cells only, then
//   all free cells. A zone reachable only in the second pass has a "restricted" route.
// - Routes start at the zone's door (or any side for zones without a door) and end at the exit.
// - Multi-storey (M9, optional `extra`): stairs/ladders on this floor are extra destinations ("portals")
//   whose start cost is the remaining distance to the exterior exit; elevators/shafts block floor cells.
// Not modelled: furniture, hatches, smoke, crew mobility, congestion.

const EPS = 1e-6;
type Wall = Side;

export function exitWall(e: Exit, width: number, length: number): Wall {
  const d = { west: Math.abs(e.position.x), east: Math.abs(e.position.x - width), north: Math.abs(e.position.y), south: Math.abs(e.position.y - length) };
  return (Object.keys(d) as Wall[]).reduce((a, b) => (d[b] < d[a] ? b : a));
}

export function exitClearance(e: Exit, width: number, length: number, a: Assumptions = ASSUMPTIONS, shape: "rectangle" | "cylinder" = "rectangle"): Rect {
  const d = a.exitClearanceDepth;
  const { x, y } = e.position;
  if (shape === "cylinder") {
    const angle = Math.atan2(y - length / 2, x - width / 2);
    const dx = Math.cos(angle), dy = Math.sin(angle);
    const sx = Math.abs(dy) * e.width / 2, sy = Math.abs(dx) * e.width / 2;
    return { x: Math.min(x, x - dx * d) - sx, y: Math.min(y, y - dy * d) - sy, width: Math.abs(dx * d) + sx * 2, length: Math.abs(dy * d) + sy * 2 };
  }
  switch (exitWall(e, width, length)) {
    case "west": return { x: 0, y: y - e.width / 2, width: d, length: e.width };
    case "east": return { x: width - d, y: y - e.width / 2, width: d, length: e.width };
    case "north": return { x: x - e.width / 2, y: 0, width: e.width, length: d };
    case "south": return { x: x - e.width / 2, y: length - d, width: e.width, length: d };
  }
}

// The door opening as a segment on the zone edge; the offset is clamped so the door stays on the side.
export function doorSegment(r: Rect, door: Door, a: Assumptions = ASSUMPTIONS): [Point, Point] {
  const horizontal = door.side === "north" || door.side === "south";
  const len = horizontal ? r.width : r.length;
  const w = Math.min(door.width ?? a.doorWidth, len);
  const c = Math.min(Math.max(door.offset, w / 2), len - w / 2);
  if (horizontal) {
    const y = door.side === "north" ? r.y : r.y + r.length;
    return [{ x: r.x + c - w / 2, y }, { x: r.x + c + w / 2, y }];
  }
  const x = door.side === "west" ? r.x : r.x + r.width;
  return [{ x, y: r.y + c - w / 2 }, { x, y: r.y + c + w / 2 }];
}

export const defaultDoor = (r: Rect, side: Side): Door => ({ side, offset: (side === "north" || side === "south" ? r.width : r.length) / 2 });

export type Unreachable = "no-exit" | "door-blocked" | "door-locked" | "no-path";
export type DoorInfo = { segment: [Point, Point] | null; assumed: boolean; blocked: boolean; locked?: boolean };
export type Evacuation = { longestRouteM: number; longestTimeS: number; groupEstimateS: number | null };
export type EgressAnalysis = {
  reachable: Set<string>;
  routes: Route[];
  unreachable: Map<string, Unreachable>;
  doors: Map<string, DoorInfo>;
  bottlenecks: Rect[]; // narrow cells used by at least one route
  blockedExitIds: string[];
  evacuation: Evacuation;
  // For optimization metrics: the grid, distance from the exit over any free floor, and cells used by routes.
  grid: Grid;
  anyDist: Float64Array;
  routeCells: Uint8Array; // 1 = some route passes this cell (compact: one byte per cell)
};

// Minimal binary heap of [cost, index] for Dijkstra.
class Heap {
  private c: number[] = [];
  private k: number[] = [];
  get size() { return this.c.length; }
  push(cost: number, key: number) {
    let i = this.c.length;
    this.c.push(cost); this.k.push(key);
    while (i > 0) {
      const p = (i - 1) >> 1;
      if (this.c[p] <= cost) break;
      this.c[i] = this.c[p]; this.k[i] = this.k[p]; i = p;
    }
    this.c[i] = cost; this.k[i] = key;
  }
  pop(): [number, number] {
    const top: [number, number] = [this.c[0], this.k[0]];
    const lc = this.c.pop()!, lk = this.k.pop()!;
    const n = this.c.length;
    if (n) {
      let i = 0;
      for (;;) {
        let m = 2 * i + 1;
        if (m >= n) break;
        if (m + 1 < n && this.c[m + 1] < this.c[m]) m++;
        if (this.c[m] >= lc) break;
        this.c[i] = this.c[m]; this.k[i] = this.k[m]; i = m;
      }
      this.c[i] = lc; this.k[i] = lk;
    }
    return top;
  }
}

// The walkable grid shared by the evacuation engine and the optimization metrics.
export type Grid = {
  nx: number; ny: number; st: number; N: number;
  free: Uint8Array; // 1 = no zone overlaps the cell
  wide: Uint8Array; // 1 = cell lies in a fully free minPassageWidth × minPassageWidth block
  exitCells: number[];
  exitPoint: Map<number, Point>;
  blockedExitIds: string[];
};
// Plain data only (no functions), so analyses can be copied to and from a Web Worker.
export const cellRect = (g: Grid, k: number): Rect => ({ x: (k % g.nx) * g.st, y: Math.floor(k / g.nx) * g.st, width: g.st, length: g.st });
export const cellCentre = (g: Grid, k: number): Point => ({ x: (k % g.nx + 0.5) * g.st, y: (Math.floor(k / g.nx) + 0.5) * g.st });

// A destination other than the exterior exit: a stair or ladder footprint with the remaining distance (m)
// from it to the exterior exit. Its cells end a route.
export type Portal = { id: string; rect: Rect; cost: number; restricted?: boolean };
export type EgressExtra = { portals?: Portal[]; blockers?: Rect[] };

export function buildGrid(s: HabitatScenario, a: Assumptions = ASSUMPTIONS, blockers: Rect[] = []): Grid {
  const { width: W, length: L } = s.habitat;
  const st = a.gridStep;
  const nx = Math.max(0, Math.floor(W / st + EPS));
  const ny = Math.max(0, Math.floor(L / st + EPS));
  const N = nx * ny;
  const centre = (k: number): Point => ({ x: (k % nx + 0.5) * st, y: (Math.floor(k / nx) + 0.5) * st });

  // Rasterise zones: any positive overlap blocks the cell.
  const free = new Uint8Array(N).fill(1);
  if (s.habitat.shape === "cylinder") for (let k = 0; k < N; k++) {
    const p = centre(k);
    if (!contains(s.habitat, { x: p.x - st / 2, y: p.y - st / 2, width: st, length: st })) free[k] = 0;
  }
  for (const r of [...s.zones.map((z) => z.rect), ...blockers]) {
    const i0 = Math.max(0, Math.floor(r.x / st + EPS)), i1 = Math.min(nx - 1, Math.ceil((r.x + r.width) / st - EPS) - 1);
    const j0 = Math.max(0, Math.floor(r.y / st + EPS)), j1 = Math.min(ny - 1, Math.ceil((r.y + r.length) / st - EPS) - 1);
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) free[j * nx + i] = 0;
  }
  // Curved hull (optional): floor outside a round shell and module bulkheads (except their hatches) are closed.
  if (s.hull) {
    const keep = s.exits.map((e) => exitClearance(e, W, L, a));
    for (let k = 0; k < N; k++) if (free[k] && hullBlocksCell(s.hull, W, L, { x: (k % nx) * st, y: Math.floor(k / nx) * st, width: st, length: st }, keep)) free[k] = 0;
  }
  // Wide cells: covered by a fully free b × b block (b cells = minPassageWidth).
  const b = Math.max(1, Math.round(a.minPassageWidth / st));
  const wide = new Uint8Array(N);
  for (let j = 0; j + b <= ny; j++)
    for (let i = 0; i + b <= nx; i++) {
      let ok = true;
      for (let dj = 0; dj < b && ok; dj++) for (let di = 0; di < b && ok; di++) ok = free[(j + dj) * nx + i + di] === 1;
      if (ok) for (let dj = 0; dj < b; dj++) for (let di = 0; di < b; di++) wide[(j + dj) * nx + i + di] = 1;
    }

  // Exit cells: free cells along the wall that overlap the exit opening.
  const exitCells: number[] = [];
  const exitPoint = new Map<number, Point>();
  const blockedExitIds: string[] = [];
  for (const e of s.exits.filter(emergencyExit)) {
    if (s.habitat.shape === "cylinder") {
      const angle = radialAngle(s.habitat, e.position);
      const dx = Math.cos(angle), dy = Math.sin(angle);
      let found = false;
      for (let k = 0; k < N; k++) {
        if (!free[k]) continue;
        const p = centre(k), x = p.x - e.position.x, y = p.y - e.position.y;
        if (Math.abs(x * dy - y * dx) > e.width / 2 + st / 2 || -(x * dx + y * dy) > st * 1.75) continue;
        found = true;
        exitCells.push(k);
        exitPoint.set(k, e.position);
      }
      if (!found) blockedExitIds.push(e.id);
      continue;
    }
    const wall = exitWall(e, W, L);
    const h = e.width / 2;
    const vertical = wall === "west" || wall === "east";
    const along = vertical ? ny : nx;
    const fixed = wall === "west" ? 0 : wall === "east" ? nx - 1 : wall === "north" ? 0 : ny - 1;
    let any = false;
    for (let t = 0; t < along; t++) {
      const lo = t * st, hi = lo + st, c = vertical ? e.position.y : e.position.x;
      if (Math.min(hi, c + h) - Math.max(lo, c - h) <= EPS || fixed < 0) continue;
      const k = vertical ? t * nx + fixed : fixed * nx + t;
      if (!free[k]) continue;
      any = true;
      exitCells.push(k);
      const p = centre(k);
      exitPoint.set(k, vertical ? { x: wall === "west" ? 0 : W, y: p.y } : { x: p.x, y: wall === "north" ? 0 : L });
    }
    if (!any) blockedExitIds.push(e.id);
  }
  return { nx, ny, st, N, free, wide, exitCells, exitPoint, blockedExitIds };
}

// Multi-source Dijkstra over `allowed` cells, 8-connected without corner cutting.
// `startCost(k)` optionally gives each source a non-zero starting distance (e.g. a door leg).
export function shortestPaths(g: Grid, allowed: Uint8Array, sources: number[], startCost?: (k: number) => number): { dist: Float64Array; parent: Int32Array } {
  const { nx, ny, st, N } = g;
  const diag = st * Math.SQRT2;
  const dist = new Float64Array(N).fill(Infinity);
  const parent = new Int32Array(N).fill(-1);
  const heap = new Heap();
  for (const k of sources) {
    const c = startCost ? startCost(k) : 0;
    if (allowed[k] && c < dist[k]) { dist[k] = c; heap.push(c, k); }
  }
  while (heap.size) {
    const [d, k] = heap.pop();
    if (d > dist[k]) continue;
    const i = k % nx, j = (k - i) / nx;
    for (let dj = -1; dj <= 1; dj++)
      for (let di = -1; di <= 1; di++) {
        if (!di && !dj) continue;
        const ii = i + di, jj = j + dj;
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const n = jj * nx + ii;
        if (!allowed[n]) continue;
        if (di && dj && (!allowed[j * nx + ii] || !allowed[jj * nx + i])) continue; // no corner cutting
        const nd = d + (di && dj ? diag : st);
        if (nd < dist[n] - EPS) { dist[n] = nd; parent[n] = k; heap.push(nd, n); }
      }
  }
  return { dist, parent };
}

// Cells just outside a zone side, overlapping [from, to] along that side.
function sideCells(g: Grid, r: Rect, side: Side, from: number, to: number): number[] {
  const { nx, ny, st } = g;
  const out: number[] = [];
  if (side === "north" || side === "south") {
    const j = side === "north" ? Math.floor((r.y - EPS) / st) : Math.floor((r.y + r.length + EPS) / st);
    if (j < 0 || j >= ny) return out;
    for (let i = Math.max(0, Math.floor(from / st)); i < nx && i * st < to - EPS; i++) if ((i + 1) * st > from + EPS) out.push(j * nx + i);
  } else {
    const i = side === "west" ? Math.floor((r.x - EPS) / st) : Math.floor((r.x + r.width + EPS) / st);
    if (i < 0 || i >= nx) return out;
    for (let j = Math.max(0, Math.floor(from / st)); j < ny && j * st < to - EPS; j++) if ((j + 1) * st > from + EPS) out.push(j * nx + i);
  }
  return out;
}

// Grid cells a person can step onto when leaving the zone (outside its door, or any side if no door).
export const roomDoors = (z: HabitatZone): Door[] => [...(z.door ? [z.door] : []), ...(z.additionalDoors ?? [])];

export function doorCells(g: Grid, z: HabitatZone, a: Assumptions = ASSUMPTIONS): number[] {
  const r = z.rect;
  if (z.door) {
    const [p, q] = doorSegment(r, z.door, a);
    const horizontal = z.door.side === "north" || z.door.side === "south";
    return sideCells(g, r, z.door.side, horizontal ? p.x : p.y, horizontal ? q.x : q.y);
  }
  return [...sideCells(g, r, "north", r.x, r.x + r.width), ...sideCells(g, r, "south", r.x, r.x + r.width), ...sideCells(g, r, "west", r.y, r.y + r.length), ...sideCells(g, r, "east", r.y, r.y + r.length)];
}

// Where a walk from zone z through first cell k starts: the door midpoint, or (no door) the nearest point of the zone.
export function startPoint(g: Grid, z: HabitatZone, k: number, a: Assumptions = ASSUMPTIONS): Point {
  if (z.door) return midpoint(doorSegment(z.rect, z.door, a));
  const p = cellCentre(g, k), r = z.rect;
  return { x: Math.min(Math.max(p.x, r.x), r.x + r.width), y: Math.min(Math.max(p.y, r.y), r.y + r.length) };
}

// Free cells whose centre lies inside r.
export function rectCells(g: Grid, r: Rect): number[] {
  const out: number[] = [];
  for (let j = Math.max(0, Math.floor(r.y / g.st)); j < g.ny && j * g.st < r.y + r.length; j++)
    for (let i = Math.max(0, Math.floor(r.x / g.st)); i < g.nx && i * g.st < r.x + r.width; i++) {
      const c = cellCentre(g, j * g.nx + i);
      if (c.x > r.x && c.x < r.x + r.width && c.y > r.y && c.y < r.y + r.length && g.free[j * g.nx + i]) out.push(j * g.nx + i);
    }
  return out;
}

export function analyseEgress(s: HabitatScenario, a: Assumptions = ASSUMPTIONS, extra: EgressExtra = {}): EgressAnalysis {
  const grid = buildGrid(s, a, extra.blockers);
  const { free, wide, exitCells, exitPoint, blockedExitIds } = grid;
  const centre = (k: number) => cellCentre(grid, k);
  const toRect = (k: number) => cellRect(grid, k);
  // Portal cells start with the remaining distance to the exterior exit; exit cells start at 0.
  const portalOf = new Map<number, Portal>();
  for (const p of extra.portals ?? []) if (Number.isFinite(p.cost)) for (const k of rectCells(grid, p.rect)) if (!portalOf.has(k) || portalOf.get(k)!.cost > p.cost) portalOf.set(k, p);
  const sources = [...exitCells, ...portalOf.keys()];
  const startCost = portalOf.size ? (k: number) => (exitPoint.has(k) ? 0 : portalOf.get(k)!.cost) : undefined;
  const wideRun = shortestPaths(grid, wide, sources.filter((cell) => exitPoint.has(cell) || !portalOf.get(cell)?.restricted), startCost);
  const anyRun = shortestPaths(grid, free, sources, startCost);
  const routeCells = new Uint8Array(grid.N);

  const reachable = new Set<string>();
  const routes: Route[] = [];
  const unreachable = new Map<string, Unreachable>();
  const doors = new Map<string, DoorInfo>();
  const bottleneckSet = new Set<number>();
  for (const z of s.zones) {
    const explicit = roomDoors(z);
    const locked = explicit.length > 0 && explicit.every((door) => blocksDoor(door.state));
    const options = (explicit.length ? explicit.filter((door) => !blocksDoor(door.state)) : [undefined]).map((door) => {
      const candidate = { ...z, door };
      return { candidate, cells: doorCells(grid, candidate, a).filter((k) => free[k]) };
    });
    const blocked = !options.some((o) => o.cells.length);
    doors.set(z.id, { segment: explicit[0] ? doorSegment(z.rect, explicit[0], a) : null, assumed: !explicit.length, blocked, ...(locked ? { locked } : {}) });
    if (!exitCells.length && !s.exits.some(emergencyExit) && !portalOf.size) { unreachable.set(z.id, "no-exit"); continue; }
    if (locked) { unreachable.set(z.id, "door-locked"); continue; }
    if (blocked) { unreachable.set(z.id, "door-blocked"); continue; }
    let chosen: { k: number; time: number; status: Route["status"]; run: typeof wideRun; start: Point; delay: number } | undefined;
    for (const { candidate, cells } of options) {
      const door = candidate.door;
      const narrow = door && (door.width ?? a.doorWidth) < a.minPassageWidth;
      const delay = door?.state === "self-closing" ? a.selfClosingDelay : 0;
      for (const run of [wideRun, anyRun]) for (const k of cells) {
        if (!Number.isFinite(run.dist[k])) continue;
        const start = startPoint(grid, candidate, k, a);
        const time = (run.dist[k] + distance(start, centre(k))) / a.walkingSpeed + delay;
        const status = narrow || run === anyRun ? "restricted" : "clear";
        if (!chosen || (status === chosen.status ? time < chosen.time : status === "clear")) chosen = { k, time, status, run, start, delay };
      }
    }
    if (!chosen) { unreachable.set(z.id, "no-path"); continue; }
    const { k: best, run, status, start, delay: delayS } = chosen;
    const path: number[] = [];
    for (let k = best; k !== -1; k = run.parent[k]) path.push(k);
    const last = path[path.length - 1], via = exitPoint.has(last) ? undefined : portalOf.get(last)?.id;
    const end = exitPoint.get(last) ?? centre(last);
    const pts = [start, ...path.map(centre), end];
    const distanceM = round(run.dist[best] + distance(start, centre(best)) + distance(centre(path[path.length - 1]), end));
    for (const k of path) routeCells[k] = 1;
    const narrow = path.filter((k) => !wide[k]);
    narrow.forEach((k) => bottleneckSet.add(k));
    reachable.add(z.id);
    routes.push({ zoneId: z.id, points: simplify(pts), status, distanceM, timeS: round(distanceM / a.walkingSpeed + delayS), narrowCells: narrow.map(toRect), ...(via ? { via } : {}) });
  }

  const longest = routes.reduce((m, r) => Math.max(m, r.distanceM), 0);
  const longestTimeS = routes.reduce((m, r) => Math.max(m, r.timeS), 0); // includes door delays (M11)
  const evacuation: Evacuation = {
    longestRouteM: longest,
    longestTimeS,
    // Undefined when any zone has no route: the crew there cannot evacuate under this model.
    groupEstimateS: routes.length && !unreachable.size ? round(a.responseTime + longestTimeS + (s.crewSize - 1) * a.exitHeadway) : null,
  };
  return { reachable, routes, unreachable, doors, bottlenecks: [...bottleneckSet].sort((p, q) => p - q).map(toRect), blockedExitIds, evacuation, grid, anyDist: anyRun.dist, routeCells };
}

const midpoint = ([p, q]: [Point, Point]): Point => ({ x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 });

// Drop points that lie on a straight line between their neighbours (drawing only).
function simplify(pts: Point[]): Point[] {
  return pts.filter((p, i) => {
    if (i === 0 || i === pts.length - 1) return true;
    const o = pts[i - 1], n = pts[i + 1];
    return Math.abs((p.x - o.x) * (n.y - p.y) - (p.y - o.y) * (n.x - p.x)) > 1e-9;
  });
}
