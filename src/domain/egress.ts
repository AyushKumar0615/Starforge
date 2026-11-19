import { ASSUMPTIONS, type Assumptions } from "./assumptions";
import { overlaps } from "./geometry";
import type { Exit, HabitatScenario, Point, Rect, Route } from "./types";

// Simplified route model (labelled as such in the UI): a crew member is a square of side
// minPassageWidth that moves in gridStep increments through floor not covered by any zone.
// A zone is reachable if a reachable square shares an edge with it. No doors, furniture, or
// diagonal moves are modelled.

const EPS = 1e-6;
type Wall = "north" | "south" | "east" | "west";

export function exitWall(e: Exit, width: number, length: number): Wall {
  const d = { west: Math.abs(e.position.x), east: Math.abs(e.position.x - width), north: Math.abs(e.position.y), south: Math.abs(e.position.y - length) };
  return (Object.keys(d) as Wall[]).reduce((a, b) => (d[b] < d[a] ? b : a));
}

export function exitClearance(e: Exit, width: number, length: number, a: Assumptions = ASSUMPTIONS): Rect {
  const d = a.exitClearanceDepth;
  const { x, y } = e.position;
  switch (exitWall(e, width, length)) {
    case "west": return { x: 0, y: y - e.width / 2, width: d, length: e.width };
    case "east": return { x: width - d, y: y - e.width / 2, width: d, length: e.width };
    case "north": return { x: x - e.width / 2, y: 0, width: e.width, length: d };
    case "south": return { x: x - e.width / 2, y: length - d, width: e.width, length: d };
  }
}

const span = (a0: number, a1: number, b0: number, b1: number) => Math.min(a1, b1) - Math.max(a0, b0);

function sharesEdge(a: Rect, b: Rect): boolean {
  const touchX = Math.abs(a.x + a.width - b.x) < EPS || Math.abs(b.x + b.width - a.x) < EPS;
  const touchY = Math.abs(a.y + a.length - b.y) < EPS || Math.abs(b.y + b.length - a.y) < EPS;
  return (touchX && span(a.y, a.y + a.length, b.y, b.y + b.length) > EPS) || (touchY && span(a.x, a.x + a.width, b.x, b.x + b.width) > EPS);
}

function touchesExit(r: Rect, e: Exit, width: number, length: number): boolean {
  const { x, y } = e.position;
  const h = e.width / 2;
  switch (exitWall(e, width, length)) {
    case "west": return r.x < EPS && span(r.y, r.y + r.length, y - h, y + h) > EPS;
    case "east": return Math.abs(r.x + r.width - width) < EPS && span(r.y, r.y + r.length, y - h, y + h) > EPS;
    case "north": return r.y < EPS && span(r.x, r.x + r.width, x - h, x + h) > EPS;
    case "south": return Math.abs(r.y + r.length - length) < EPS && span(r.x, r.x + r.width, x - h, x + h) > EPS;
  }
}

export type EgressAnalysis = { reachable: Set<string>; routes: Route[]; blockedExitIds: string[] };

export function analyseEgress(s: HabitatScenario, a: Assumptions = ASSUMPTIONS): EgressAnalysis {
  const { width: W, length: L } = s.habitat;
  const p = a.minPassageWidth;
  const step = a.gridStep;
  const nx = Math.floor((W - p) / step + EPS) + 1;
  const ny = Math.floor((L - p) / step + EPS) + 1;
  const cell = (i: number, j: number): Rect => ({ x: i * step, y: j * step, width: p, length: p });
  const free: boolean[] = [];
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) free[j * nx + i] = !s.zones.some((z) => overlaps(cell(i, j), z.rect));

  const dist = new Array<number>(Math.max(0, nx * ny)).fill(-1);
  const parent = new Array<number>(Math.max(0, nx * ny)).fill(-1);
  const exitOf = new Array<Exit | undefined>(Math.max(0, nx * ny));
  const queue: number[] = [];
  const blockedExitIds: string[] = [];
  for (const e of s.exits) {
    let any = false;
    for (let k = 0; k < nx * ny; k++) {
      if (free[k] && dist[k] === -1 && touchesExit(cell(k % nx, Math.floor(k / nx)), e, W, L)) {
        dist[k] = 0;
        exitOf[k] = e;
        queue.push(k);
        any = true;
      }
    }
    if (!any) blockedExitIds.push(e.id);
  }
  for (let q = 0; q < queue.length; q++) {
    const k = queue[q];
    const i = k % nx, j = Math.floor(k / nx);
    for (const [di, dj] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
      const ii = i + di, jj = j + dj;
      if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
      const n = jj * nx + ii;
      if (!free[n] || dist[n] !== -1) continue;
      dist[n] = dist[k] + 1;
      parent[n] = k;
      queue.push(n);
    }
  }

  const reachable = new Set<string>();
  const routes: Route[] = [];
  const centre = (k: number): Point => ({ x: (k % nx) * step + p / 2, y: Math.floor(k / nx) * step + p / 2 });
  for (const z of s.zones) {
    let best = -1;
    for (const k of queue) if (sharesEdge(cell(k % nx, Math.floor(k / nx)), z.rect) && (best === -1 || dist[k] < dist[best])) best = k;
    if (best === -1) continue;
    reachable.add(z.id);
    const points: Point[] = [{ x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 }];
    let k = best;
    while (parent[k] !== -1) { points.push(centre(k)); k = parent[k]; }
    points.push(centre(k), exitOf[k]!.position);
    routes.push({ zoneId: z.id, points });
  }
  return { reachable, routes, blockedExitIds };
}
