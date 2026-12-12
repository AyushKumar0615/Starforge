import { floorScenario, floorsOf, GROUND_ID } from "../domain/building";
import { CORE, moduleFloorId, modulesOf, moduleScenario } from "../domain/modules";
import type { HabitatScenario, Point, Rect } from "../domain/types";
import type { DrillFrame, DrillSetup } from "../safety/emergencyDrill";
import { toScene, type Vec3 } from "./coords";
import { chainPoints } from "./storeys";

export const DRILL_LAYERS = {
  fire: ["Fire origin", "#ff594d"], smoke: ["Smoke concentration", "#bbaad7"], temperature: ["Temperature rise", "#ffa348"],
  pressure: ["Pressure loss", "#45d6ff"], blocked: ["Lost baseline routes", "#fb7185"], alternate: ["Alternate routes", "#5ef3b7"],
  structure: ["Structural findings", "#ffd45f"], isolation: ["Isolated modules", "#d98aff"],
} as const;
export type DrillLayer = keyof typeof DRILL_LAYERS;
export const DRILL_LAYER_IDS = Object.keys(DRILL_LAYERS) as DrillLayer[];
export type DrillGeometry = {
  patches: { layer: DrillLayer; centre: Vec3; width: number; length: number; intensity: number; selected: boolean }[];
  lines: { layer: DrillLayer; points: Vec3[] }[];
};

export function drillGeometry(drill: DrillSetup, frame: DrillFrame, layout: HabitatScenario, activeId: string, selectedId: string | null, yOf: (id: string) => number): DrillGeometry {
  const modules = modulesOf(drill.project), active = modules.find((m) => m.id === activeId) ?? modules[0];
  const index = new Map(modules.flatMap((module) => {
    const s = moduleScenario(drill.project, module);
    return floorsOf(s).map((floor) => [moduleFloorId(module.id, floor.id), { module, floor, rooms: new Map(floorScenario(s, floor.id).zones.map((z) => [z.id, z.rect])) }] as const);
  }));
  const convert = (id: string, p: Point, height: number) => {
    const model = index.get(id)!;
    return toScene(layout.habitat, { x: p.x + model.module.position.x - active.position.x, y: p.y + model.module.position.y - active.position.y },
      height + (model.module.id === activeId ? yOf(model.floor.id) : model.floor.elevation));
  };
  const patches: DrillGeometry["patches"] = [], lines: DrillGeometry["lines"] = [];
  const patch = (layer: DrillLayer, id: string, rect: Rect, intensity: number, lift: number, selected = false) => {
    if (!index.has(id)) return;
    patches.push({ layer, centre: convert(id, { x: rect.x + rect.width / 2, y: rect.y + rect.length / 2 }, lift), width: rect.width, length: rect.length,
      selected, intensity: Math.max(0.12, Math.min(1, intensity)) });
  };
  for (const r of frame.rooms) {
    const rect = index.get(r.floorId)?.rooms.get(r.id);
    if (!rect) continue;
    const selected = selectedId === r.id;
    if (r.values.tox > 0.01) patch("smoke", r.floorId, rect, r.values.tox / drill.a.safety.smokeExposureMgM3, 0.036, selected);
    const heat = r.values.temp - (r.baseline?.temp ?? r.values.temp);
    if (heat >= 0.25) patch("temperature", r.floorId, rect, heat / drill.a.drill.temperatureRiseC, 0.045, selected);
    if (r.pressureLoss >= 0.1) patch("pressure", r.floorId, rect, r.pressureLoss / drill.a.safety.pressureExposureKPa, 0.055, selected);
    if (r.id === frame.fireRoom) patch("fire", r.floorId, { x: rect.x + rect.width * 0.3, y: rect.y + rect.length * 0.3, width: rect.width * 0.4, length: rect.length * 0.4 }, frame.burning ? 1 : 0.25, 0.075, selected);
  }
  for (const [layer, paths] of [["blocked", drill.blocked], ["alternate", drill.changed]] as const) {
    for (const path of paths) {
      if (selectedId && path.roomId !== selectedId) continue;
      lines.push({ layer, points: chainPoints(layout, path.legs, yOf, drill.project, activeId).map((p) => ({ ...p, y: p.y + 0.09 })) });
    }
  }
  for (const finding of drill.structural) {
    const location = finding.location ?? { moduleId: CORE, floorId: GROUND_ID };
    const id = moduleFloorId(location.moduleId, location.floorId ?? GROUND_ID), floor = index.get(id);
    if (!floor) continue;
    const room = finding.affectedZoneIds[0] && floor.rooms.get(finding.affectedZoneIds[0]);
    const point = location.point ?? (room ? { x: room.x + room.width / 2, y: room.y + room.length / 2 } : { x: floor.floor.width / 2, y: floor.floor.length / 2 });
    patch("structure", id, { x: point.x - 0.22, y: point.y - 0.22, width: 0.44, length: 0.44 }, 1, 0.10);
  }
  for (const module of modules) {
    const danger = frame.modulePressure.find((p) => p.id === module.id)?.pressureLoss ?? 0;
    const { width, length, shape } = module.habitat;
    const outline = shape === "cylinder"
      ? Array.from({ length: 49 }, (_, i) => ({ x: (1 + Math.cos(i * Math.PI / 24)) * width / 2, y: (1 + Math.sin(i * Math.PI / 24)) * length / 2 }))
      : [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: length }, { x: 0, y: length }, { x: 0, y: 0 }];
    const id = moduleFloorId(module.id ?? CORE, GROUND_ID);
    if (danger >= drill.a.safety.pressureExposureKPa) lines.push({ layer: "pressure", points: outline.map((p) => convert(id, p, 0.16)) });
    if (drill.isolatedModules.includes(module.id)) lines.push({ layer: "isolation", points: outline.map((p) => convert(id, p, 0.23)) });
  }
  return { patches, lines };
}
