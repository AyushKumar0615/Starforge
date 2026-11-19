import { audit } from "../domain/audit";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { analyseEgress, cellCentre, doorCells, shortestPaths, startPoint, type EgressAnalysis } from "../domain/egress";
import { gap } from "../domain/geometry";
import type { AuditResult, DailyTrip, HabitatScenario, Point, ZoneType } from "../domain/types";

// OPTIMIZATION METRICS (ORBITAL 2.1, milestone M1). Pure, deterministic, no UI.
// Every value is a measurement on the current layout under the prototype assumptions; none is a
// certified or researched quantity. See docs/OPTIMIZATION_DESIGN.md §3.

export type PairWalk = { a: ZoneType; b: ZoneType; perCrewPerDay: number; meanDistanceM: number | null; status: "ok" | "missing-type" | "unreachable" };

export type Metrics = {
  // L1 / L2 inputs (from the audit; the audit stays the single source of rule logic)
  errors: number;
  warnings: number;
  errorSize: number; // m²: overlap + outside habitat + exit keep-clear intrusion
  warningSize: number; // sum of normalized deficits (each 0..1, or metres for narrow passages)
  violationSizes: Record<string, number>; // per rule id, in that rule's own unit
  // E: evacuation
  evacuation: { longestM: number; meanM: number; routes: number; clear: number; restricted: number; unreachable: number; groupEstimateS: number | null };
  // C: daily walking for the whole crew, metres per day (pairs with a missing type or no path are excluded and listed)
  circulation: { totalMPerDay: number; perCrewMPerDay: number; pairs: PairWalk[] };
  // S: space utilization, m²
  space: { floorM2: number; occupiedM2: number; usableFreeM2: number; unreachableM2: number; sliverM2: number; wastedM2: number; freeRegions: number; largestFreeRectM2: number; circulationShare: number };
  // M: soft margin shortfall on noise/adjacency gaps, metres
  marginShortfallM: number;
};

export type Weights = { e: number; c: number; s: number; m: number };
export type PresetId = "safety" | "circulation" | "compact" | "balanced";
export const PRESETS: Record<PresetId, { label: string; weights: Weights }> = {
  safety: { label: "Safety-first", weights: { e: 0.6, c: 0.1, s: 0.1, m: 0.2 } },
  circulation: { label: "Efficient daily walking", weights: { e: 0.2, c: 0.6, s: 0.1, m: 0.1 } },
  compact: { label: "Compact / less wasted space", weights: { e: 0.2, c: 0.2, s: 0.5, m: 0.1 } },
  balanced: { label: "Balanced", weights: { e: 0.3, c: 0.3, s: 0.2, m: 0.2 } },
};

const r2 = (n: number) => Math.round(n * 100) / 100;
const dist = (p: Point, q: Point) => Math.hypot(p.x - q.x, p.y - q.y);

export function evaluate(s: HabitatScenario, a: Assumptions = ASSUMPTIONS, precomputed?: { audit?: AuditResult; egress?: EgressAnalysis }): Metrics {
  const eg = precomputed?.egress ?? analyseEgress(s, a);
  const result = precomputed?.audit ?? audit(s, a, new Date(0), eg);
  const g = eg.grid;
  const cellM2 = g.st * g.st;

  // ---- violation sizes, read from audit evidence ----
  const num = (v: unknown) => (typeof v === "number" ? v : 0);
  const sizes: Record<string, number> = {};
  const add = (id: string, v: number) => (sizes[id] = r2((sizes[id] ?? 0) + Math.max(0, v)));
  for (const f of result.findings) {
    const e = f.evidence ?? {};
    switch (f.ruleId) {
      case "GEO-01": add(f.ruleId, num(e.outsideM2)); break;
      case "GEO-02": case "EGR-02": add(f.ruleId, num(e.overlapM2)); break;
      case "NOISE-01": add(f.ruleId, (num(e.targetM) - num(e.gapM)) / num(e.targetM)); break;
      case "ADJ-01": add(f.ruleId, (num(e.thresholdM) - num(e.gapM)) / num(e.thresholdM)); break;
      case "CREW-01": add(f.ruleId, (num(e.targetM2) - num(e.sleepAreaM2)) / num(e.targetM2)); break;
      case "MISSION-01": add(f.ruleId, (num(e.targetM2) - num(e.storageAreaM2)) / num(e.targetM2)); break;
      case "AREA-01": add(f.ruleId, (num(e.targetM3) - num(e.volumePerCrewM3)) / num(e.targetM3)); break;
      case "REQ-01": add(f.ruleId, String(e.missing ?? "").split(",").filter(Boolean).length / 7); break;
      case "EGR-04": add(f.ruleId, num(e.narrowCells) * a.gridStep); break;
      case "EGR-06": add(f.ruleId, (num(e.groupEstimateS) - num(e.targetS)) / num(e.targetS)); break;
      default: add(f.ruleId, 1); // EGR-01, EGR-03: no natural size; count
    }
  }
  const errorSize = r2((sizes["GEO-01"] ?? 0) + (sizes["GEO-02"] ?? 0) + (sizes["EGR-02"] ?? 0));
  const warningSize = r2(result.findings.filter((f) => f.severity === "warning").reduce((t, f, i, all) => (all.findIndex((x) => x.ruleId === f.ruleId) === i ? t + (sizes[f.ruleId] ?? 0) : t), 0));

  // ---- E: evacuation ----
  const routes = eg.routes;
  const evacuation = {
    longestM: eg.evacuation.longestRouteM,
    meanM: routes.length ? r2(routes.reduce((t, r) => t + r.distanceM, 0) / routes.length) : 0,
    routes: routes.length,
    clear: routes.filter((r) => r.status === "clear").length,
    restricted: routes.filter((r) => r.status === "restricted").length,
    unreachable: eg.unreachable.size,
    groupEstimateS: eg.evacuation.groupEstimateS,
  };

  // ---- C: daily walking (any free floor; narrow passages are walkable day to day) ----
  const trips: DailyTrip[] = s.dailyTrips ?? a.dailyTrips;
  const fieldCache = new Map<ZoneType, Float64Array>();
  // Distance field from all doors of type t, including each door's short leg.
  const fieldFrom = (t: ZoneType) => {
    if (!fieldCache.has(t)) {
      const legs = new Map<number, number>();
      for (const z of s.zones.filter((z) => z.type === t))
        for (const k of doorCells(g, z, a)) if (g.free[k]) legs.set(k, Math.min(legs.get(k) ?? Infinity, dist(startPoint(g, z, k, a), cellCentre(g, k))));
      fieldCache.set(t, shortestPaths(g, g.free, [...legs.keys()].sort((p, q) => p - q), (k) => legs.get(k)!).dist);
    }
    return fieldCache.get(t)!;
  };
  let perCrew = 0; // summed from unrounded distances; only reported values are rounded
  const pairs: PairWalk[] = trips.filter((t) => t.perCrewPerDay > 0).map((t) => {
    const from = s.zones.filter((z) => z.type === t.a);
    if (!from.length || !s.zones.some((z) => z.type === t.b)) return { ...t, meanDistanceM: null, status: "missing-type" };
    const field = fieldFrom(t.b);
    const ds = from.map((z) => doorCells(g, z, a).filter((k) => g.free[k]).reduce((m, k) => Math.min(m, field[k] + dist(startPoint(g, z, k, a), cellCentre(g, k))), Infinity));
    if (ds.some((d) => d === Infinity)) return { ...t, meanDistanceM: null, status: "unreachable" };
    const mean = ds.reduce((x, y) => x + y, 0) / ds.length;
    perCrew += mean * t.perCrewPerDay;
    return { ...t, meanDistanceM: r2(mean), status: "ok" };
  });
  const circulation = { perCrewMPerDay: r2(perCrew), totalMPerDay: r2(perCrew * s.crewSize), pairs };

  // ---- S: space utilization ----
  let free = 0, unreachable = 0, sliver = 0, usable = 0;
  for (let k = 0; k < g.N; k++) {
    if (!g.free[k]) continue;
    free++;
    if (eg.anyDist[k] === Infinity) unreachable++;
    else if (!g.wide[k] && !eg.routeCells[k]) sliver++;
    else if (g.wide[k]) usable++;
  }
  const reachableFree = free - unreachable;
  const space = {
    floorM2: r2(g.N * cellM2),
    occupiedM2: r2((g.N - free) * cellM2),
    usableFreeM2: r2(usable * cellM2),
    unreachableM2: r2(unreachable * cellM2),
    sliverM2: r2(sliver * cellM2),
    wastedM2: r2((unreachable + sliver) * cellM2),
    freeRegions: countRegions(g.free, g.nx, g.ny),
    largestFreeRectM2: r2(largestRect(g.free, g.nx, g.ny) * cellM2),
    circulationShare: reachableFree ? r2(eg.routeCells.reduce((t, v) => t + v, 0) / reachableFree) : 0,
  };

  // ---- M: soft margin shortfall ----
  let margin = 0;
  const quiet = s.zones.filter((z) => a.quietZones.includes(z.type)), noisy = s.zones.filter((z) => a.noisyZones.includes(z.type));
  for (const q of quiet) for (const n of noisy) margin += Math.max(0, a.marginFactor * a.noiseSeparation - gap(q.rect, n.rect));
  for (let i = 0; i < s.zones.length; i++)
    for (let j = i + 1; j < s.zones.length; j++) {
      const x = s.zones[i], y = s.zones[j];
      if (a.conflictPairs.some(([p, q]) => (x.type === p && y.type === q) || (x.type === q && y.type === p)))
        margin += Math.max(0, a.marginFactor * a.adjacencyDistance - gap(x.rect, y.rect));
    }

  return {
    errors: result.findings.filter((f) => f.severity === "error").length,
    warnings: result.findings.filter((f) => f.severity === "warning").length,
    errorSize, warningSize, violationSizes: sizes, evacuation, circulation, space, marginShortfallM: r2(margin),
  };
}

// Normalized efficiency cost J (§3.2): each term divided by its value on the baseline layout,
// with a floor so a baseline of 0 cannot divide by zero. J(base, base) = sum of weights = 1.
const FLOOR = { e: 1, c: 1, s: 1, m: 0.1 };
export function efficiencyCost(m: Metrics, base: Metrics, w: Weights): number {
  const E = (x: Metrics) => 0.5 * x.evacuation.longestM + 0.5 * x.evacuation.meanM;
  const term = (v: number, b: number, floor: number) => (b > floor ? v / b : v / floor);
  return w.e * term(E(m), E(base), FLOOR.e) + w.c * term(m.circulation.totalMPerDay, base.circulation.totalMPerDay, FLOOR.c)
    + w.s * term(m.space.wastedM2, base.space.wastedM2, FLOOR.s) + w.m * term(m.marginShortfallM, base.marginShortfallM, FLOOR.m);
}

// 4-connected regions of free cells.
function countRegions(free: Uint8Array, nx: number, ny: number): number {
  const seen = new Uint8Array(free.length);
  let regions = 0;
  for (let k = 0; k < free.length; k++) {
    if (!free[k] || seen[k]) continue;
    regions++;
    const stack = [k];
    seen[k] = 1;
    while (stack.length) {
      const c = stack.pop()!, i = c % nx, j = (c - i) / nx;
      for (const [ii, jj] of [[i + 1, j], [i - 1, j], [i, j + 1], [i, j - 1]]) {
        if (ii < 0 || jj < 0 || ii >= nx || jj >= ny) continue;
        const n = jj * nx + ii;
        if (free[n] && !seen[n]) { seen[n] = 1; stack.push(n); }
      }
    }
  }
  return regions;
}

// Largest all-free axis-aligned rectangle, in cells (histogram + stack, O(cells)).
function largestRect(free: Uint8Array, nx: number, ny: number): number {
  const h = new Array<number>(nx).fill(0);
  let best = 0;
  for (let j = 0; j < ny; j++) {
    for (let i = 0; i < nx; i++) h[i] = free[j * nx + i] ? h[i] + 1 : 0;
    const stack: number[] = [];
    for (let i = 0; i <= nx; i++) {
      const cur = i === nx ? 0 : h[i];
      while (stack.length && h[stack[stack.length - 1]] >= cur) {
        const height = h[stack.pop()!];
        const left = stack.length ? stack[stack.length - 1] + 1 : 0;
        best = Math.max(best, height * (i - left));
      }
      stack.push(i);
    }
  }
  return best;
}
