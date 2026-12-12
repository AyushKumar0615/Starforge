import { floorScenario, withFloorScenario } from "../domain/building";
import { modulesOf, moduleScenario, withModuleScenario } from "../domain/modules";
import type { HabitatScenario } from "../domain/types";

type ModuleContext = { project: HabitatScenario; moduleId: string; floorId: string };
export type OptimizationScenario = HabitatScenario & { optimizationContext?: ModuleContext };

export function optimizationFloor(project: HabitatScenario, moduleId: string, floorId: string): OptimizationScenario {
  const module = modulesOf(project).find((m) => m.id === moduleId)!;
  const layout = moduleScenario(project, module);
  const floor = floorScenario(layout, floorId);
  const fixed = withModuleScenario(project, moduleId, withFloorScenario(layout, floorId, { ...floor, zones: [] }));
  return { ...floor, optimizationContext: { project: fixed, moduleId, floorId } };
}

export const optimizationContext = (scenario: OptimizationScenario) => scenario.optimizationContext;

export function optimizationProject(scenario: OptimizationScenario): HabitatScenario {
  const context = optimizationContext(scenario);
  if (!context) return scenario;
  const { project, moduleId, floorId } = context;
  const module = modulesOf(project).find((m) => m.id === moduleId)!;
  const layout = moduleScenario(project, module);
  // Apply only the room changes. The snapshot owns every other storey and module setting.
  const floor = floorScenario(layout, floorId);
  return withModuleScenario(project, moduleId, withFloorScenario(layout, floorId, { ...floor, zones: scenario.zones }));
}
