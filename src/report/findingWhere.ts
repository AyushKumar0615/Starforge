import { allZones, floorInfo } from "../domain/building";
import { modulesOf, moduleScenario } from "../domain/modules";
import type { Finding, HabitatScenario } from "../domain/types";

/** Where a finding applies: module and storey (when recorded) and the rooms and modules it names. Nothing is inferred. */
export function findingWhere(f: Finding, project: HabitatScenario): string {
  const modules = modulesOf(project);
  const names = new Map(modules.flatMap((m) => allZones(moduleScenario(project, m)).map((z) => [z.id, z.name] as const)));
  const m = modules.find((x) => x.id === f.location?.moduleId);
  const place = m && modules.length > 1 ? m.name || m.id : "";
  const storey = m && f.location?.floorId ? floorInfo(moduleScenario(project, m), f.location.floorId).name : "";
  const rooms = f.affectedZoneIds.map((id) => names.get(id) ?? id).join(", ");
  const linked = (f.affectedModuleIds ?? []).filter((id) => id !== m?.id).map((id) => modules.find((x) => x.id === id)?.name || id);
  return [place, storey, rooms, linked.length ? `also ${linked.join(", ")}` : ""].filter(Boolean).join(" · ") || "Whole habitat";
}
