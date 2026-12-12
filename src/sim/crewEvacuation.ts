import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { allZones } from "../domain/building";
import { analyseBuildingEgress, type Leg } from "../domain/buildingEgress";
import { emergencyExit } from "../domain/envelope";
import { distance } from "../domain/geometry";
import { analyseModuleEgress } from "../domain/moduleEgress";
import { connectionGeometry, CORE, modulesOf } from "../domain/modules";
import type { HabitatScenario, Point } from "../domain/types";

export function evacuationPaths(layout: HabitatScenario, a: Assumptions = ASSUMPTIONS) {
  const buildings = layout.modules?.length ? analyseModuleEgress(layout, a) : new Map([[CORE, analyseBuildingEgress(layout, a)]]);
  return new Map([...buildings].flatMap(([moduleId, building]) => [...building.floors].flatMap(([floorId, floor]) => floor.routes.map((route) => [
    route.zoneId, { route, moduleId, floorId, legs: building.chains.get(route.zoneId) ?? [] },
  ] as const))));
}

type Gate = { id: string; label: string; at: Point; floorId: string; moduleId: string; time: number; rate: number };
export function planEvacuation(layout: HabitatScenario, assignments: string[], a: Assumptions = ASSUMPTIONS) {
  const paths = evacuationPaths(layout, a), modules = modulesOf(layout);
  const gates = new Map<string, { next: number; peakWaitS: number; gate: Gate }>();
  const crew = assignments.map((roomId, index) => {
    const path = paths.get(roomId);
    const options: Gate[] = [];
    if (!path) return { index, roomId, time: Infinity, options, next: 0, delay: 0 };
    const duration = Math.max(path.route.distanceM / a.drill.walkingMps, path.route.timeS - path.route.distanceM / a.walkingSpeed + path.route.distanceM / a.drill.walkingMps);
    const last = path.legs.at(-1);
    const point = last?.points.at(-1);
    const destination = modules.find((m) => m.id === (last?.moduleId ?? CORE));
    const exit = point && destination?.exits.filter(emergencyExit).sort((p, q) => distance(p.position, point) - distance(q.position, point))[0];
    if (!exit || !destination || !point) return { index, roomId, time: Infinity, options, next: 0, delay: 0 };
    const narrow = path.route.narrowCells[0];
    if (narrow) {
      const at = { x: narrow.x + narrow.width / 2, y: narrow.y + narrow.length / 2 };
      const start = path.route.points[0] ?? at;
      options.push({ id: JSON.stringify([path.moduleId, path.floorId, at]), label: "Narrow passage", at,
        floorId: path.floorId, moduleId: path.moduleId, time: Math.min(duration, distance(start, at) / a.drill.walkingMps), rate: a.drill.passagePeoplePerS });
    }
    let travelled = 0;
    const world = (leg: Leg, p: Point) => {
      const offset = modules.find((m) => m.id === (leg.moduleId ?? CORE))!.position;
      return { x: p.x + offset.x, y: p.y + offset.y };
    };
    let previous: { point: Point; moduleId: string } | undefined;
    for (const leg of path.legs) for (const p of leg.points) {
      const moduleId = leg.moduleId ?? CORE, point = world(leg, p);
      if (previous && previous.moduleId !== moduleId) {
        const prior = previous;
        const connection = layout.moduleConnections?.find((c) => [c.from, c.to].includes(moduleId) && [c.from, c.to].includes(prior.moduleId));
        if (connection && connection.width < a.minPassageWidth) {
          const geometry = connectionGeometry(modules, connection)!;
          options.push({ id: connection.id, label: "Narrow module passage", at: { x: geometry.from.landing.x, y: geometry.from.landing.y }, floorId: leg.floorId, moduleId: connection.from,
            time: Math.min(duration, travelled / a.drill.walkingMps), rate: a.drill.passagePeoplePerS });
        }
      }
      if (previous) travelled += distance(previous.point, point);
      previous = { point, moduleId };
    }
    options.sort((p, q) => p.time - q.time);
    options.push({ id: JSON.stringify([destination.id, exit.id]), label: "Emergency exit", at: exit.position, floorId: last!.floorId,
      moduleId: destination.id, time: duration, rate: a.drill.exitPeoplePerS });
    return { index, roomId, time: a.drill.responseS + options[0].time, options, next: 0, delay: 0 };
  });
  const pending = crew.filter((c) => c.options.length);
  // Process arrivals in time order, with stable crew ordering for simultaneous arrivals.
  while (pending.length) {
    pending.sort((p, q) => p.time - q.time || p.index - q.index);
    const member = pending.shift()!, gate = member.options[member.next++];
    const queue = gates.get(gate.id) ?? { next: 0, peakWaitS: 0, gate };
    const start = Math.max(member.time, queue.next);
    queue.peakWaitS = Math.max(queue.peakWaitS, start - member.time);
    const end = start + 1 / gate.rate;
    queue.next = end;
    gates.set(gate.id, queue);
    member.delay += end - member.time;
    const next = member.options[member.next];
    member.time = next ? a.drill.responseS + next.time + member.delay : end;
    if (next) pending.push(member);
  }
  return { paths, crew: crew.map(({ roomId, time }) => ({ roomId, finishS: time })),
    inaccessible: allZones(layout).filter((z) => !paths.has(z.id)).map((z) => z.id),
    bottlenecks: [...gates.values()].filter((q) => q.peakWaitS > 0).map(({ gate, peakWaitS }) => ({ ...gate, peakWaitS })) };
}

export function evacuationAt(plan: ReturnType<typeof planEvacuation>, seconds: number) {
  const evacuated = plan.crew.filter((c) => c.finishS <= seconds).length;
  const stranded = plan.crew.filter((c) => !Number.isFinite(c.finishS)).length;
  return { total: plan.crew.length, evacuated, stranded, evacuating: plan.crew.length - evacuated - stranded,
    completionS: plan.crew.length && !stranded ? Math.max(...plan.crew.map((c) => c.finishS)) : null };
}
