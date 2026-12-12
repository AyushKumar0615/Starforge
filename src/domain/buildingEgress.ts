import { ASSUMPTIONS, type Assumptions } from "./assumptions";
import { ESCAPE_KINDS, floorScenario, floorsOf, GROUND_ID, isMultiFloor, servedFloors, type FloorInfo } from "./building";
import { analyseEgress, buildGrid, cellCentre, rectCells, shortestPaths, type EgressAnalysis, type Evacuation, type Grid, type Portal } from "./egress";
import { round } from "./geometry";
import type { HabitatScenario, Point, VerticalConnection } from "./types";

// MULTI-STOREY EVACUATION (M9). Extends, does not replace, the single-floor engine (egress.ts):
// 1. On every storey, walking distances between "targets" (the exterior exit on the ground floor, and the
//    footprint of every stair/ladder serving that storey) come from the same grid Dijkstra (any free floor).
// 2. A small graph of (connection, storey) nodes — same-storey walks plus vertical legs, costed as an
//    equivalent walking distance per metre climbed (ASSUMPTIONS) — gives each stair/ladder landing its
//    remaining distance to the exterior exit.
// 3. Each storey is then analysed by analyseEgress with those landings as portals, so room routes, narrow
//    passages and blocked doors are found exactly as on a single floor.
// Elevators and utility shafts are obstacles, never routes. Same limits as egress.ts (no congestion, smoke…).

export type Leg = { floorId: string; points: Point[]; moduleId?: string; via?: string };
export type BuildingEgress = {
  floors: Map<string, EgressAnalysis>;
  landingCost: Map<string, number>; // `${connectionId}@${floorId}` → metres to the exterior exit (Infinity = none)
  chains: Map<string, Leg[]>; // zoneId → the full route, storey by storey (vertical legs join consecutive legs)
  disconnectedFloors: string[]; // storeys with rooms where no stair/ladder leads to the exit
  unreachable: { floorId: string; zoneId: string }[];
  evacuation: Evacuation;
};

const key = (c: string, f: string) => `${c}@${f}`;
const EXIT = "EXIT";
export const verticalFactor = (c: VerticalConnection, a: Assumptions = ASSUMPTIONS) => (c.kind === "ladder" ? a.ladderDistancePerMetre : a.stairDistancePerMetre);

type FloorRuns = { grid: Grid; targets: Map<string, { cells: number[]; run: ReturnType<typeof shortestPaths> }> };

// M10: per-storey results are cached by their exact inputs, so an edit on one storey re-analyses only that
// storey (plus the small landing graph). Results are never mutated, so sharing them is safe.
// shortcut: a bounded map cleared when full; enough for ≤ 10 storeys and the current + previous layout.
const runCache = new Map<string, FloorRuns>();
const egressCache = new Map<string, EgressAnalysis>();
const remember = <T,>(m: Map<string, T>, k: string, make: () => T): T => {
  let v = m.get(k);
  if (!v) { if (m.size > 64) m.clear(); v = make(); m.set(k, v); }
  return v;
};

export function analyseBuildingEgress(s: HabitatScenario, a: Assumptions = ASSUMPTIONS, groundPortals: Portal[] = []): BuildingEgress {
  if (!isMultiFloor(s) && !s.building?.connections.length) {
    const eg = analyseEgress(s, a, { portals: groundPortals });
    return { floors: new Map([[GROUND_ID, eg]]), landingCost: new Map(), chains: new Map(eg.routes.map((r) => [r.zoneId, [{ floorId: GROUND_ID, points: r.points, via: r.via }]])), disconnectedFloors: [], unreachable: [...eg.unreachable.keys()].map((zoneId) => ({ floorId: GROUND_ID, zoneId })), evacuation: eg.evacuation };
  }
  const fs = floorsOf(s);
  const conns = s.building!.connections;
  // Escape connections: stairs and ladders with ≥ 2 consecutive storeys (invalid ones are reported by STR-03).
  const escape = conns.filter((c) => ESCAPE_KINDS.includes(c.kind) && servedFloors(s, c).length >= 2);
  const blockersOn = (f: string) => conns.filter((c) => !ESCAPE_KINDS.includes(c.kind) && c.floorIds.includes(f)).map((c) => c.rect);
  const escapeOn = (f: string) => escape.filter((c) => c.floorIds.includes(f));

  // 1. Per-storey target-to-target walking distances (and parents, to draw the legs later).
  const runs = new Map<string, FloorRuns>();
  const keyOf = new Map<string, string>();
  for (const f of fs) {
    const v = floorScenario(s, f.id);
    const external = f.isGround ? groundPortals.filter((p) => Number.isFinite(p.cost)) : [];
    const base = JSON.stringify([external, v.habitat, v.exits, v.zones, blockersOn(f.id), a === ASSUMPTIONS ? 0 : a]);
    keyOf.set(f.id, base);
    runs.set(f.id, remember(runCache, base + JSON.stringify(escapeOn(f.id).map((c) => [c.id, c.rect])), () => {
      const grid = buildGrid(v, a, blockersOn(f.id));
      const targets = new Map<string, { cells: number[]; run: ReturnType<typeof shortestPaths> }>();
      const terminalCosts = new Map(grid.exitCells.map((k) => [k, 0]));
      for (const p of external) for (const k of rectCells(grid, p.rect)) terminalCosts.set(k, Math.min(terminalCosts.get(k) ?? Infinity, p.cost));
      const terminals = [...terminalCosts.keys()];
      if (terminals.length) targets.set(EXIT, { cells: terminals, run: shortestPaths(grid, grid.free, terminals, (k) => terminalCosts.get(k)!) });
      for (const c of escapeOn(f.id)) {
        const cells = rectCells(grid, c.rect);
        if (cells.length) targets.set(c.id, { cells, run: shortestPaths(grid, grid.free, cells) });
      }
      return { grid, targets };
    }));
  }
  const walk = (f: string, from: string, to: string) => {
    const r = runs.get(f)!.targets, src = r.get(from), dst = r.get(to);
    if (!src || !dst) return Infinity;
    return src.cells.reduce((m, k) => Math.min(m, dst.run.dist[k]), Infinity);
  };

  // 2. Dijkstra from the exit over (connection, storey) landings. next[] points one step towards the exit.
  const cost = new Map<string, number>(), next = new Map<string, string>();
  const nodes: { c: VerticalConnection; f: FloorInfo }[] = escape.flatMap((c) => servedFloors(s, c).map((f) => ({ c, f })));
  for (const n of nodes) cost.set(key(n.c.id, n.f.id), Infinity);
  for (const n of nodes) {
    const d = walk(n.f.id, n.c.id, EXIT);
    if (d < Infinity) { cost.set(key(n.c.id, n.f.id), d); next.set(key(n.c.id, n.f.id), EXIT); }
  }
  const done = new Set<string>();
  for (;;) {
    let best: { c: VerticalConnection; f: FloorInfo } | null = null, bc = Infinity;
    for (const n of nodes) { const k = key(n.c.id, n.f.id); if (!done.has(k) && cost.get(k)! < bc) { bc = cost.get(k)!; best = n; } }
    if (!best) break;
    const bk = key(best.c.id, best.f.id);
    done.add(bk);
    const relax = (k: string, d: number) => { if (d < cost.get(k)! - 1e-9) { cost.set(k, d); next.set(k, bk); } };
    // Vertical: the adjacent storeys this connection serves.
    const served = servedFloors(s, best.c), i = served.findIndex((f) => f.id === best!.f.id);
    for (const j of [i - 1, i + 1]) if (served[j]) relax(key(best.c.id, served[j].id), bc + Math.abs(served[j].elevation - best.f.elevation) * verticalFactor(best.c, a));
    // Same storey: walk to another stair/ladder landing.
    for (const o of escapeOn(best.f.id)) if (o.id !== best.c.id) relax(key(o.id, best.f.id), bc + walk(best.f.id, o.id, best.c.id));
  }

  // 3. Per storey: the single-floor engine with landings as portals.
  const floors = new Map<string, EgressAnalysis>();
  for (const f of fs) {
    const portals: Portal[] = escapeOn(f.id).map((c) => ({ id: c.id, rect: c.rect, cost: cost.get(key(c.id, f.id)) ?? Infinity }));
    if (f.isGround) portals.push(...groundPortals);
    floors.set(f.id, remember(egressCache, keyOf.get(f.id)! + JSON.stringify(portals), () => analyseEgress(floorScenario(s, f.id), a, { portals, blockers: blockersOn(f.id) })));
  }

  // Chains: the room's own route, then each step towards the exit (vertical steps start a new storey leg).
  const pathBetween = (f: string, from: string, to: string): Point[] => {
    const t = runs.get(f)!.targets, src = t.get(from), dst = t.get(to);
    if (!src || !dst) return [];
    const g = runs.get(f)!.grid;
    let start = src.cells[0];
    for (const k of src.cells) if (dst.run.dist[k] < dst.run.dist[start]) start = k;
    const pts: Point[] = [];
    for (let k = start; k !== -1; k = dst.run.parent[k]) pts.push(cellCentre(g, k));
    return pts;
  };
  const chains = new Map<string, Leg[]>();
  for (const [floorId, eg] of floors)
    for (const r of eg.routes) {
      const legs: Leg[] = [{ floorId, points: r.points, via: groundPortals.some((p) => p.id === r.via) ? r.via : undefined }];
      let at = r.via ? key(r.via, floorId) : null, guard = 0;
      while (at && guard++ < 1000) {
        const nx = next.get(at);
        const [c, f] = at.split("@");
        if (!nx) break;
        if (nx === EXIT) {
          const p = pathBetween(f, c, EXIT);
          const e = runs.get(f)!.grid;
          const last = p.length ? p[p.length - 1] : null;
          const out = last ? e.exitPoint.get(e.exitCells.find((k) => { const p = cellCentre(e, k); return p.x === last.x && p.y === last.y; }) ?? -1) : null;
          const terminal = last && !out && f === GROUND_ID
            ? groundPortals.filter((portal) => Number.isFinite(portal.cost) && last.x >= portal.rect.x && last.x <= portal.rect.x + portal.rect.width && last.y >= portal.rect.y && last.y <= portal.rect.y + portal.rect.length).sort((a, b) => a.cost - b.cost)[0]
            : undefined;
          legs.push({ floorId: f, points: out ? [...p, out] : p, via: terminal?.id });
          break;
        }
        const [c2, f2] = nx.split("@");
        if (f2 === f) legs.push({ floorId: f, points: pathBetween(f, c, c2) });
        else legs.push({ floorId: f2, points: [] }); // vertical step: the next leg starts on another storey
        at = nx;
      }
      // Merge consecutive legs on the same storey and drop empty vertical placeholders.
      const merged: Leg[] = [];
      for (const l of legs) {
        const prev = merged[merged.length - 1];
        if (prev && prev.floorId === l.floorId) { prev.points = [...prev.points, ...l.points]; prev.via = l.via; }
        else merged.push({ ...l, points: [...l.points] });
      }
      chains.set(r.zoneId, merged.filter((l) => l.points.length));
    }

  const unreachable = [...floors].flatMap(([floorId, eg]) => [...eg.unreachable.keys()].map((zoneId) => ({ floorId, zoneId })));
  const disconnectedFloors = fs.filter((f) => !f.isGround && floorScenario(s, f.id).zones.length && !escapeOn(f.id).some((c) => (cost.get(key(c.id, f.id)) ?? Infinity) < Infinity)).map((f) => f.id);
  const routes = [...floors.values()].flatMap((eg) => eg.routes);
  const longest = routes.reduce((m, r) => Math.max(m, r.distanceM), 0);
  const longestTimeS = routes.reduce((m, r) => Math.max(m, r.timeS), 0); // includes door delays (M11)
  const evacuation: Evacuation = { longestRouteM: longest, longestTimeS, groupEstimateS: routes.length && !unreachable.length ? round(a.responseTime + longestTimeS + (s.crewSize - 1) * a.exitHeadway) : null };
  const landingCost = new Map([...cost].map(([k, v]) => [k, v < Infinity ? round(v) : Infinity]));
  return { floors, landingCost, chains, disconnectedFloors, unreachable, evacuation };
}
