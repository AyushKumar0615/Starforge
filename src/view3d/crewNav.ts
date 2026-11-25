import type { Collider } from "./structure";

// CREW NAVIGATION (M17, pure). Crew figures walk around furniture, equipment units and walls instead of
// through them: an occupancy grid per storey (colliders grown by the figure's radius), A* with 8 neighbours
// (no corner cutting), then line-of-sight smoothing so the walk is a few straight legs. Scene metres (X, Z).
// Visual only: the evacuation analysis and every check keep their own models.

// M17.2: storeys above `fineLimit` cells at 0.1 m are routed on a 0.2 m grid with a larger clearance (0.25 m), so
// legs still keep ≥ 0.1 m from every collider; the 0.1 m grid is the fallback when the coarse grid finds no way
// (a door narrower than ≈ 0.8 m clear). `maxExpand` caps one search (then the caller keeps a straight leg).
export const CREW_NAV = { cell: 0.1, radius: 0.2, coarseCell: 0.2, coarseRadius: 0.25, fineLimit: 150_000, maxExpand: 250_000, cacheSize: 512, greedy: 1.3 };
// Search buffers live on the grid and are reused by every search (stamped by generation, never cleared).
type Scratch = { g: Float32Array; from: Int32Array; stamp: Uint32Array; gen: number; hk: Float32Array; hn: Int32Array };
export type Grid = { minX: number; minZ: number; cell: number; nx: number; nz: number; blocked: Uint8Array; scratch?: Scratch; cache?: Map<number, P[]> };
// Counters for tests and benchmarks (searches run, cache hits, nodes expanded).
export const ROUTE_BUDGET_MS = 4; // route work per animation frame (≈ a quarter of a 60 Hz frame)
export const routeStats = { searches: 0, cacheHits: 0, expanded: 0, capped: 0 };
type P = { x: number; z: number };

export function buildGrid(colliders: Collider[], bounds: Collider, radius = CREW_NAV.radius, cell = CREW_NAV.cell): Grid {
  const minX = bounds.minX, minZ = bounds.minZ, nx = Math.max(1, Math.ceil((bounds.maxX - minX) / cell)), nz = Math.max(1, Math.ceil((bounds.maxZ - minZ) / cell));
  const blocked = new Uint8Array(nx * nz);
  // The edge of the bounds is solid too (the figure's radius from the hull).
  for (let i = 0; i < nx; i++) for (let j = 0; j < nz; j++) {
    const x = minX + (i + 0.5) * cell, z = minZ + (j + 0.5) * cell;
    if (x - radius < bounds.minX || x + radius > bounds.maxX || z - radius < bounds.minZ || z + radius > bounds.maxZ) blocked[j * nx + i] = 1;
  }
  for (const c of colliders) {
    const i0 = Math.max(0, Math.floor((c.minX - radius - minX) / cell)), i1 = Math.min(nx - 1, Math.floor((c.maxX + radius - minX) / cell));
    const j0 = Math.max(0, Math.floor((c.minZ - radius - minZ) / cell)), j1 = Math.min(nz - 1, Math.floor((c.maxZ + radius - minZ) / cell));
    for (let j = j0; j <= j1; j++) for (let i = i0; i <= i1; i++) {
      const x = minX + (i + 0.5) * cell, z = minZ + (j + 0.5) * cell;
      if (x > c.minX - radius && x < c.maxX + radius && z > c.minZ - radius && z < c.maxZ + radius) blocked[j * nx + i] = 1;
    }
  }
  return { minX, minZ, cell, nx, nz, blocked };
}

const cellOf = (g: Grid, p: P) => [Math.min(g.nx - 1, Math.max(0, Math.floor((p.x - g.minX) / g.cell))), Math.min(g.nz - 1, Math.max(0, Math.floor((p.z - g.minZ) / g.cell)))] as const;
const centre = (g: Grid, i: number, j: number): P => ({ x: g.minX + (i + 0.5) * g.cell, z: g.minZ + (j + 0.5) * g.cell });
export const isFree = (g: Grid, p: P) => { const [i, j] = cellOf(g, p); return g.blocked[j * g.nx + i] === 0 && p.x >= g.minX && p.z >= g.minZ && p.x <= g.minX + g.nx * g.cell && p.z <= g.minZ + g.nz * g.cell; };

// Nearest free cell to p (breadth-first rings), or null if none within `maxR` metres.
function nearestFree(g: Grid, p: P, maxR = 2): [number, number] | null {
  const [ci, cj] = cellOf(g, p);
  if (!g.blocked[cj * g.nx + ci]) return [ci, cj];
  const R = Math.ceil(maxR / g.cell);
  let best: [number, number] | null = null, bd = Infinity;
  for (let r = 1; r <= R && !best; r++) for (let dj = -r; dj <= r; dj++) for (let di = -r; di <= r; di++) {
    if (Math.max(Math.abs(di), Math.abs(dj)) !== r) continue;
    const i = ci + di, j = cj + dj;
    if (i < 0 || j < 0 || i >= g.nx || j >= g.nz || g.blocked[j * g.nx + i]) continue;
    const d = di * di + dj * dj;
    if (d < bd) { bd = d; best = [i, j]; }
  }
  return best;
}

// Straight segment a→b stays on free cells (sampled every half cell).
export function lineFree(g: Grid, a: P, b: P): boolean {
  const n = Math.ceil(Math.hypot(b.x - a.x, b.z - a.z) / (g.cell / 2));
  for (let k = 0; k <= n; k++) { const t = n ? k / n : 0; if (!isFree(g, { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t })) return false; }
  return true;
}

// Walkable path from a to b (both included). The ends may lie inside an obstacle (a bunk, a seat): the route
// then starts/ends at the nearest free spot and the last short hop goes straight. null: no route (the caller
// keeps its straight line). Routes between the same two cells are cached on the grid (LRU, CREW_NAV.cacheSize).
export function findPath(g: Grid, a: P, b: P): P[] | null {
  if (isFree(g, a) && isFree(g, b) && lineFree(g, a, b)) return [a, b];
  const s = nearestFree(g, a), t = nearestFree(g, b);
  if (!s || !t) return null;
  const start = s[1] * g.nx + s[0], goal = t[1] * g.nx + t[0], key = start * g.nx * g.nz + goal;
  const cache = (g.cache ??= new Map());
  const hit = cache.get(key);
  if (hit) { cache.delete(key); cache.set(key, hit); routeStats.cacheHits++; return [a, ...hit, b]; }
  const cells = search(g, start, goal);
  if (!cells) return null;
  // Line-of-sight smoothing: from each kept point, jump to the farthest point still in straight sight.
  const out: P[] = [cells[0]];
  for (let i = 0; i < cells.length - 1;) {
    let j = cells.length - 1;
    while (j > i + 1 && !lineFree(g, cells[i], cells[j])) j--;
    out.push(cells[j]); i = j;
  }
  cache.set(key, out);
  if (cache.size > CREW_NAV.cacheSize) cache.delete(cache.keys().next().value!);
  return [a, ...out, b];
}

// A* over the grid's cells, 8 neighbours, no corner cutting, octile heuristic; reuses the grid's buffers.
function search(g: Grid, start: number, goal: number): P[] | null {
  routeStats.searches++;
  const N = g.nx * g.nz;
  const sc = (g.scratch ??= { g: new Float32Array(N), from: new Int32Array(N), stamp: new Uint32Array(N), gen: 0, hk: new Float32Array(1024), hn: new Int32Array(1024) });
  // Stamps: 2·gen = seen this search (g and from valid), 2·gen + 1 = closed. Wrap-around: clear once.
  if (sc.gen >= 0x7ffffffe) { sc.stamp.fill(0); sc.gen = 0; }
  const gen = ++sc.gen, SEEN = gen * 2, CLOSED = gen * 2 + 1, nx = g.nx, ti = goal % nx, tj = (goal / nx) | 0, blk = g.blocked;
  // Weighted A* (ε = CREW_NAV.greedy): far fewer nodes expanded; the route may be up to ε× the shortest, and the
  // line-of-sight smoothing afterwards removes most of the detour.
  const h = (k: number) => { const dx = Math.abs((k % nx) - ti), dz = Math.abs(((k / nx) | 0) - tj); return CREW_NAV.greedy * (Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz)); };
  let size = 0;
  const push = (f: number, k: number) => {
    if (size === sc.hk.length) { const k2 = new Float32Array(size * 2), n2 = new Int32Array(size * 2); k2.set(sc.hk); n2.set(sc.hn); sc.hk = k2; sc.hn = n2; }
    let i = size++;
    while (i > 0) { const p = (i - 1) >> 1; if (sc.hk[p] <= f) break; sc.hk[i] = sc.hk[p]; sc.hn[i] = sc.hn[p]; i = p; }
    sc.hk[i] = f; sc.hn[i] = k;
  };
  const pop = () => {
    const top = sc.hn[0], f = sc.hk[--size], k = sc.hn[size];
    let i = 0;
    for (;;) { const l = 2 * i + 1, r = l + 1; let m = l; if (l >= size) break; if (r < size && sc.hk[r] < sc.hk[l]) m = r; if (sc.hk[m] >= f) break; sc.hk[i] = sc.hk[m]; sc.hn[i] = sc.hn[m]; i = m; }
    sc.hk[i] = f; sc.hn[i] = k;
    return top;
  };
  sc.stamp[start] = SEEN; sc.g[start] = 0; sc.from[start] = -1; push(h(start), start);
  let found = start === goal, expanded = 0;
  while (size && !found) {
    const k = pop();
    if (sc.stamp[k] === CLOSED) continue;
    sc.stamp[k] = CLOSED;
    if (k === goal) { found = true; break; }
    if (++expanded > CREW_NAV.maxExpand) { routeStats.capped++; break; }
    const i = k % nx, j = (k / nx) | 0, gk = sc.g[k];
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= nx || nj >= g.nz) continue;
      const nk = nj * nx + ni;
      if (blk[nk] || sc.stamp[nk] === CLOSED) continue;
      if (di && dj && (blk[j * nx + ni] || blk[nj * nx + i])) continue; // no corner cutting
      const ng = gk + (di && dj ? Math.SQRT2 : 1);
      if (sc.stamp[nk] !== SEEN || ng < sc.g[nk]) { sc.stamp[nk] = SEEN; sc.g[nk] = ng; sc.from[nk] = k; push(ng + h(nk), nk); }
    }
  }
  routeStats.expanded += expanded;
  if (!found) return null;
  const cells: P[] = [];
  for (let k = goal; k !== -1; k = k === start ? -1 : sc.from[k]) cells.push(centre(g, k % nx, (k / nx) | 0));
  return cells.reverse();
}

// ROUTER (M17.2): picks the grid per storey size (adaptive resolution) and falls back to the fine grid.
export class Router {
  private fine: Grid | null = null;
  readonly coarse: Grid | null;
  constructor(private colliders: Collider[], private bounds: Collider) {
    const cells = Math.ceil((bounds.maxX - bounds.minX) / CREW_NAV.cell) * Math.ceil((bounds.maxZ - bounds.minZ) / CREW_NAV.cell);
    this.coarse = cells > CREW_NAV.fineLimit ? buildGrid(colliders, bounds, CREW_NAV.coarseRadius, CREW_NAV.coarseCell) : null;
  }
  fineGrid(): Grid { return (this.fine ??= buildGrid(this.colliders, this.bounds)); }
  route(a: P, b: P): P[] | null { return (this.coarse && findPath(this.coarse, a, b)) || findPath(this.fineGrid(), a, b); }
}

// THIRD-PERSON CAMERA BOOM (M17): how far the camera can sit behind the astronaut (from `o` along unit `dir`)
// before a wall, door frame or furniture box gets in the way, minus a small clearance; never below `min`.
export const BOOM = { length: 2.6, height: 2.2, clearance: 0.2, min: 0.2 }; // min (M17.3): ≤ the closest a walker gets to a door (0.25 m radius + half a leaf), so the camera stays on its side
// `extra`: colliders that change during the walk (shut door leaves), which the static index does not hold.
export function boomLength(index: { query: (minX: number, maxX: number, minZ: number, maxZ: number) => Collider[] }, o: P, dir: P, max = BOOM.length, extra: Collider[] = []): number {
  const ex = o.x + dir.x * max, ez = o.z + dir.z * max;
  let t = max;
  for (const c of [...index.query(Math.min(o.x, ex), Math.max(o.x, ex), Math.min(o.z, ez), Math.max(o.z, ez)), ...extra]) {
    let t0 = 0, t1 = max, hit = true;
    for (const [p, d, lo, hi] of [[o.x, dir.x, c.minX, c.maxX], [o.z, dir.z, c.minZ, c.maxZ]] as const) {
      if (Math.abs(d) < 1e-9) { if (p < lo || p > hi) hit = false; continue; }
      const a = (lo - p) / d, b = (hi - p) / d;
      t0 = Math.max(t0, Math.min(a, b)); t1 = Math.min(t1, Math.max(a, b));
    }
    if (hit && t0 <= t1 && t0 < t) t = t0;
  }
  return Math.max(BOOM.min, t - BOOM.clearance);
}

// Boom length over time: shortens at once when something gets in the way (never inside a wall for a frame),
// eases back out at 3/s; and the camera goal behind the astronaut at that length (feet: floor height under them).
export const stepBoom = (boom: number, want: number, dt: number) => (want < boom ? want : boom + (want - boom) * Math.min(1, dt * 3));
export const boomCamera = (a: P, back: P, feet: number, eye: number, boom: number) => ({ x: a.x + back.x * boom, y: feet + Math.min(BOOM.height, eye + 0.5), z: a.z + back.z * boom });
