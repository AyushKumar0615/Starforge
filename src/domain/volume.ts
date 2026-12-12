import { floorScenario, floorsOf } from "./building";
import { contains, floorArea, internalVolume } from "./envelope";
import type { HabitatScenario, Rect } from "./types";

function unionArea(rects: Rect[]): number {
  const edges = [...new Set(rects.flatMap((r) => [r.x, r.x + r.width]))].sort((a, b) => a - b);
  let area = 0;
  for (let i = 1; i < edges.length; i++) {
    const lo = edges[i - 1], hi = edges[i];
    const spans = rects.filter((r) => r.x < hi && r.x + r.width > lo).sort((a, b) => a.y - b.y);
    let end = -Infinity;
    for (const r of spans) {
      area += (hi - lo) * Math.max(0, r.y + r.length - Math.max(r.y, end));
      end = Math.max(end, r.y + r.length);
    }
  }
  return area;
}

export function storeyVolumes(s: HabitatScenario) {
  return floorsOf(s).map((floor) => {
    const { habitat, zones } = floorScenario(s, floor.id);
    const valid = zones.filter((z) => contains(habitat, z.rect));
    const gross = internalVolume(habitat);
    const occupied = unionArea(valid.map((z) => z.rect)) * habitat.clearHeight;
    const excluded = unionArea(valid.filter((z) => z.crewExcluded).map((z) => z.rect)) * habitat.clearHeight;
    return { floor, habitat, area: floorArea(habitat), gross, occupied, excluded, accessible: Math.max(0, gross - excluded) };
  });
}
