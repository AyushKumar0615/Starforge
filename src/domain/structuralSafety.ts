import { ASSUMPTIONS, type Assumptions } from "./assumptions";
import { floorScenario, GROUND_ID } from "./building";
import { contains } from "./envelope";
import { area, distance, round } from "./geometry";
import { connectionGeometry, modulesOf, moduleScenario } from "./modules";
import { storeyVolumes } from "./volume";
import type { Finding, HabitatScenario, HabitatZone, Point } from "./types";

/**
 * Estimated floor load of one room (kg/m²): its assigned equipment mass plus the prototype occupied-floor
 * allowance over its footprint. The same value STR-10 compares with the room load limit.
 */
export function roomLoadKgM2(z: HabitatZone, a: Assumptions = ASSUMPTIONS) {
  return ((z.equipmentKg ?? 0) + area(z.rect) * a.safety.occupiedLoadKgM2) / area(z.rect);
}

export function structuralSafety(s: HabitatScenario, a: Assumptions = ASSUMPTIONS) {
  const limits = a.safety;
  const findings: Finding[] = [];
  const modules = modulesOf(s);
  const floors = modules.flatMap((m) => {
    const layout = moduleScenario(s, m);
    return storeyVolumes(layout).map((row) => {
      const { floor, habitat } = row;
      const at = { moduleId: m.id, floorId: floor.id };
      const add = (ruleId: string, severity: Finding["severity"], title: string, message: string, recommendation: string, evidence: Finding["evidence"], zoneIds: string[] = [], point?: Point, key = zoneIds.join(",")) =>
        findings.push({ id: `${ruleId}:${m.id}:${floor.id}:${key}`, ruleId, severity, category: "structure", safetyCategory: "Structural Integrity",
          location: { ...at, point }, affectedZoneIds: zoneIds, title, message, recommendation, evidence });
      const zones = floorScenario(layout, floor.id).zones.filter((z) => contains(habitat, z.rect));
      const loads = zones.map((z) => ({ z, density: roomLoadKgM2(z, a), kg: (z.equipmentKg ?? 0) + area(z.rect) * limits.occupiedLoadKgM2 }));
      const equipmentKg = zones.reduce((sum, z) => sum + (z.equipmentKg ?? 0), 0);
      const occupiedM2 = row.occupied / habitat.clearHeight;
      const massKg = equipmentKg + occupiedM2 * limits.occupiedLoadKgM2;
      const loadKgM2 = row.area ? massKg / row.area : 0;
      if (loadKgM2 > limits.floorLoadLimitKgM2) add("STR-09", "error", "Floor loading exceeds the prototype limit",
        "The estimated average mass per floor area exceeds the configured screening limit.", "Reduce equipment mass or distribute it across floors.",
        { loadKgM2: round(loadKgM2), limitKgM2: limits.floorLoadLimitKgM2, equipmentKg, occupiedM2: round(occupiedM2) });
      for (const { z, density } of loads) {
        if (density > limits.roomLoadLimitKgM2) add("STR-10", "warning", `${z.name} concentrates floor loading`,
          "The assigned mass is concentrated within this room footprint.", "Spread equipment over a larger footprint or review local support.",
          { loadKgM2: round(density), limitKgM2: limits.roomLoadLimitKgM2, equipmentKg: z.equipmentKg ?? 0 }, [z.id]);
      }
      if (equipmentKg > 0) {
        const center = { x: habitat.width / 2, y: habitat.length / 2 };
        const total = loads.reduce((sum, load) => sum + load.kg, 0);
        const centroid = loads.reduce((p, { z, kg }) => ({
          x: p.x + (z.rect.x + z.rect.width / 2) * kg / total,
          y: p.y + (z.rect.y + z.rect.length / 2) * kg / total,
        }), { x: 0, y: 0 });
        const ratio = Math.hypot((centroid.x - center.x) / center.x, (centroid.y - center.y) / center.y);
        if (ratio > limits.loadEccentricityRatio) add("STR-11", "warning", "Estimated load is off centre",
          "The estimated mass centroid is offset from the centre of the floor.", "Redistribute heavy equipment or review support near the load centre.",
          { eccentricityRatio: round(ratio), limitRatio: limits.loadEccentricityRatio, xM: round(centroid.x), yM: round(centroid.y) }, [], centroid);
      }
      if (habitat.supports !== undefined) {
        const inside = (p: Point) => contains(habitat, { ...p, width: 0, length: 0 });
        const supports = habitat.supports.filter(inside);
        habitat.supports.forEach((p, i) => {
          if (!inside(p)) add("STR-12", "error", `Support ${i + 1} is outside the floor`, "The configured point does not support this floor footprint.",
            "Move the support onto the floor.", { xM: p.x, yM: p.y }, [], p, String(i));
        });
        let farthest = { x: habitat.width / 2, y: habitat.length / 2 }, reach = supports.length ? 0 : Infinity;
        const nx = Math.ceil(habitat.width / limits.supportSampleM), ny = Math.ceil(habitat.length / limits.supportSampleM);
        if (supports.length) for (let x = 0; x <= nx; x++) for (let y = 0; y <= ny; y++) {
          const point = { x: x * habitat.width / nx, y: y * habitat.length / ny };
          if (!inside(point)) continue;
          const nearest = Math.min(...supports.map((p) => distance(p, point)));
          if (nearest > reach) { reach = nearest; farthest = point; }
        }
        const spacing = supports.length > 1 ? Math.max(...supports.map((p, i) => Math.min(...supports.filter((_, j) => i !== j).map((q) => distance(p, q))))) : 0;
        if (reach > limits.maxSupportReachM || spacing > limits.maxSupportSpacingM) add("STR-13", "warning", "Potential unsupported floor span",
          "The support grid has an uncovered area or excessive nearest-neighbour spacing.", "Add or reposition support points and review the indicated area.",
          { supportCount: supports.length, furthestSampleM: Number.isFinite(reach) ? round(reach) : "No valid supports", reachLimitM: limits.maxSupportReachM,
            nearestNeighbourMaxM: round(spacing), spacingLimitM: limits.maxSupportSpacingM, sampleStepM: limits.supportSampleM }, [], farthest);
      }
      return { ...at, name: floor.name, moduleName: m.name, occupiedM2, equipmentKg, loadKgM2 };
    });
  });
  for (const c of s.moduleConnections ?? []) {
    const g = connectionGeometry(modules, c);
    if (!g || (g.length <= limits.maxJunctionSpanM && c.width >= limits.minJunctionWidthM)) continue;
    findings.push({ id: `STR-14:${c.id}`, ruleId: "STR-14", category: "structure", safetyCategory: "Structural Integrity",
      severity: "warning", title: "Module junction needs review", message: "The passage is narrow or its span exceeds the prototype screening limit.",
      location: { moduleId: c.from, floorId: GROUND_ID }, affectedModuleIds: [c.from, c.to], affectedZoneIds: [],
      evidence: { widthM: c.width, minWidthM: limits.minJunctionWidthM, spanM: round(g.length), maxSpanM: limits.maxJunctionSpanM },
      recommendation: "Review the junction, shorten the passage or widen its clear opening." });
  }
  return { findings, floors };
}
