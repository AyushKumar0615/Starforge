import type { Collider } from "./structure";

// CREW NAVIGATION (M17, pure). Crew figures walk around furniture, equipment units and walls instead of
// through them: an occupancy grid per storey (colliders grown by the figure's radius), A* with 8 neighbours
// (no corner cutting), then line-of-sight smoothing so the walk is a few straight legs. Scene metres (X, Z).
// Visual only: the evacuation analysis and every check keep their own models.

export const CREW_NAV = { cell: 0.1, radius: 0.2 };
export type Grid = { minX: number; minZ: number; cell: number; nx: number; nz: number; blocked: Uint8Array };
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
// keeps its straight line).
export function findPath(g: Grid, a: P, b: P): P[] | null {
  if (isFree(g, a) && isFree(g, b) && lineFree(g, a, b)) return [a, b];
  const s = nearestFree(g, a), t = nearestFree(g, b);
  if (!s || !t) return null;
  const N = g.nx * g.nz, start = s[1] * g.nx + s[0], goal = t[1] * g.nx + t[0];
  const gs = new Float32Array(N).fill(Infinity), from = new Int32Array(N).fill(-1), closed = new Uint8Array(N);
  const h = (k: number) => { const dx = Math.abs((k % g.nx) - t[0]), dz = Math.abs(Math.floor(k / g.nx) - t[1]); return Math.max(dx, dz) + (Math.SQRT2 - 1) * Math.min(dx, dz); };
  // Binary heap of [f, node].
  const heap: [number, number][] = [];
  const push = (f: number, k: number) => { heap.push([f, k]); let i = heap.length - 1; while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop()!; if (heap.length) { heap[0] = last; let i = 0; for (;;) { const l = 2 * i + 1, r = l + 1; let m = i; if (l < heap.length && heap[l][0] < heap[m][0]) m = l; if (r < heap.length && heap[r][0] < heap[m][0]) m = r; if (m === i) break; [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } } return top; };
  gs[start] = 0; push(h(start), start);
  let found = start === goal;
  while (heap.length && !found) {
    const [, k] = pop();
    if (closed[k]) continue;
    closed[k] = 1;
    if (k === goal) { found = true; break; }
    const i = k % g.nx, j = Math.floor(k / g.nx);
    for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
      if (!di && !dj) continue;
      const ni = i + di, nj = j + dj;
      if (ni < 0 || nj < 0 || ni >= g.nx || nj >= g.nz) continue;
      const nk = nj * g.nx + ni;
      if (g.blocked[nk] || closed[nk]) continue;
      if (di && dj && (g.blocked[j * g.nx + ni] || g.blocked[nj * g.nx + i])) continue; // no corner cutting
      const ng = gs[k] + (di && dj ? Math.SQRT2 : 1);
      if (ng < gs[nk]) { gs[nk] = ng; from[nk] = k; push(ng + h(nk), nk); }
    }
  }
  if (!found) return null;
  const cells: P[] = [];
  for (let k = goal; k !== -1; k = from[k]) cells.push(centre(g, k % g.nx, Math.floor(k / g.nx)));
  cells.reverse();
  // Line-of-sight smoothing: from each kept point, jump to the farthest point still in straight sight.
  const out: P[] = [cells[0]];
  for (let i = 0; i < cells.length - 1;) {
    let j = cells.length - 1;
    while (j > i + 1 && !lineFree(g, cells[i], cells[j])) j--;
    out.push(cells[j]); i = j;
  }
  return [a, ...out, b];
}

// THIRD-PERSON CAMERA BOOM (M17): how far the camera can sit behind the astronaut (from `o` along unit `dir`)
// before a wall, door frame or furniture box gets in the way, minus a small clearance; never below `min`.
export const BOOM = { length: 2.6, height: 2.2, clearance: 0.2, min: 0.35 };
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
