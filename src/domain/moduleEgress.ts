import { ASSUMPTIONS } from "./assumptions";
import { connectionsOn, GROUND_ID } from "./building";
import { analyseBuildingEgress, type Leg } from "./buildingEgress";
import { buildGrid, cellCentre, rectCells, shortestPaths, type Grid, type Portal } from "./egress";
import { distance } from "./geometry";
import { connectionGeometry, moduleGraph, modulesOf, moduleScenario } from "./modules";
import type { HabitatScenario, Point, Rect } from "./types";

type Port = { id: string; module: string; peer: Port | null; boundary: Point; width: number; landing: Point; rect: Rect; cell: number };
type FloorRuns = { grid: Grid; exits: ReturnType<typeof shortestPaths>; walks: Map<Port, ReturnType<typeof shortestPaths>> };

export function analyseModuleEgress(s: HabitatScenario, a = ASSUMPTIONS, includeChains = true) {
  const modules = modulesOf(s);
  const layouts = new Map(modules.map((m) => [m.id, moduleScenario(s, m)]));
  const ports = new Map(modules.map((m) => [m.id, new Map<string, Port>()]));
  const runs = new Map<string, FloorRuns>();
  const runsOf = (id: string) => {
    let run = runs.get(id);
    if (!run) {
      const layout = layouts.get(id)!;
      const blockers = connectionsOn(layout, GROUND_ID).filter((c) => c.kind === "elevator" || c.kind === "shaft").map((c) => c.rect);
      const grid = buildGrid(layout, a, blockers);
      run = { grid, exits: shortestPaths(grid, grid.free, grid.exitCells), walks: new Map() };
      runs.set(id, run);
    }
    return run;
  };

  for (const c of moduleGraph(s).edges) {
    const geometry = connectionGeometry(modules, c)!;
    const ends = [[c.from, geometry.from], [c.to, geometry.to]] as const;
    const pair = ends.map(([id, endpoint]): Port | undefined => {
      const { position } = modules.find((m) => m.id === id)!;
      const boundary = { x: endpoint.point.x - position.x, y: endpoint.point.y - position.y };
      const { grid } = runsOf(id);
      const lateralAxis = Math.abs(geometry.from.point.y - geometry.to.point.y) < 1e-6 ? "y" : "x";
      const candidates = rectCells(grid, endpoint.landing).sort((p, q) => {
        const score = (k: number) => {
          const point = cellCentre(grid, k);
          return distance(point, boundary) + Math.abs(point[lateralAxis] - boundary[lateralAxis]);
        };
        return score(p) - score(q);
      });
      const cell = candidates[0];
      if (cell === undefined) return;
      const landing = cellCentre(grid, cell), half = grid.st / 4;
      return { id: c.id, module: id, peer: null, boundary, width: c.width, landing, cell, rect: { x: landing.x - half, y: landing.y - half, width: 2 * half, length: 2 * half } };
    });
    const [from, to] = pair;
    if (!from || !to) continue;
    from.peer = to;
    to.peer = from;
    ports.get(from.module)!.set(c.id, from);
    ports.get(to.module)!.set(c.id, to);
  }

  const costs = new Map<Port, number>(), next = new Map<Port, Port>();
  for (const [id, local] of ports) for (const port of local.values()) {
    const run = runsOf(id);
    costs.set(port, run.exits.dist[port.cell]);
    run.walks.set(port, shortestPaths(run.grid, run.grid.free, [port.cell]));
  }
  const crossing = (port: Port) => {
    const peer = port.peer!;
    const origin = modules.find((m) => m.id === port.module)!.position;
    const destination = modules.find((m) => m.id === peer.module)!.position;
    return distance(port.landing, port.boundary) + distance(peer.landing, peer.boundary)
      + distance({ x: port.boundary.x + origin.x, y: port.boundary.y + origin.y }, { x: peer.boundary.x + destination.x, y: peer.boundary.y + destination.y });
  };
  const pending = new Set(costs.keys());
  while (pending.size) {
    let best: Port | undefined, cost = Infinity;
    for (const port of pending) if (costs.get(port)! < cost) { best = port; cost = costs.get(port)!; }
    if (!best) break;
    pending.delete(best);
    const relax = (port: Port, length: number) => {
      if (pending.has(port) && cost + length < costs.get(port)!) {
        costs.set(port, cost + length);
        next.set(port, best!);
      }
    };
    relax(best.peer!, crossing(best));
    const walk = runsOf(best.module).walks.get(best)!;
    for (const port of ports.get(best.module)!.values()) relax(port, walk.dist[port.cell]);
  }

  const downstreamRestricted = (start: Port): boolean => {
    for (let port: Port | undefined = start; port; ) {
      const following: Port | undefined = next.get(port);
      if (following && following.module !== port.module) {
        if (port.width < a.minPassageWidth) return true;
      } else {
        const { grid, exits, walks } = runsOf(port.module);
        const run = following ? walks.get(following)! : exits;
        for (let k = port.cell; k !== -1; k = run.parent[k]) if (!grid.wide[k]) return true;
      }
      port = following;
    }
    return false;
  };
  const walkToExit = (moduleId: string, legs: Leg[]): Leg[] => {
    const terminal = legs.at(-1)?.via;
    const chain = legs.map(({ via: _via, ...leg }) => ({ ...leg, moduleId }));
    let port = terminal ? ports.get(moduleId)?.get(terminal) : undefined;
    if (!port) return chain;
    const cross = (port: Port) => {
      const peer = port.peer!;
      chain.push({ moduleId: port.module, floorId: GROUND_ID, points: [port.landing, port.boundary] },
        { moduleId: peer.module, floorId: GROUND_ID, points: [peer.boundary, peer.landing] });
    };
    cross(port);
    port = port.peer!;
    const visited = new Set<Port>();
    while (!visited.has(port)) {
      visited.add(port);
      const following = next.get(port);
      if (following && following.module !== port.module) {
        cross(port);
      } else {
        const { grid, exits, walks } = runsOf(port.module);
        const run = following ? walks.get(following)! : exits;
        const points: Point[] = [];
        let cell = port.cell;
        for (; run.parent[cell] !== -1; cell = run.parent[cell]) points.push(cellCentre(grid, cell));
        points.push(cellCentre(grid, cell));
        const outside = !following ? grid.exitPoint.get(cell) : undefined;
        if (outside) points.push(outside);
        chain.push({ moduleId: port.module, floorId: GROUND_ID, points });
      }
      if (!following) break;
      port = following;
    }
    return chain;
  };

  return new Map(modules.map(({ id }) => {
    const portalList: Portal[] = [...ports.get(id)!.values()].filter((p) => next.get(p) === p.peer).map((p) => ({ id: p.id, rect: p.rect, cost: costs.get(p.peer!)! + crossing(p), restricted: p.width < a.minPassageWidth || downstreamRestricted(p.peer!) }));
    const result = analyseBuildingEgress(layouts.get(id)!, a, portalList);
    return [id, includeChains ? { ...result, chains: new Map([...result.chains].map(([zone, legs]) => [zone, walkToExit(id, legs)])) } : result];
  }));
}
