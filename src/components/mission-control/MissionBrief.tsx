import { allZones, floorsOf } from "../../domain/building";
import { modulesOf, moduleScenario } from "../../domain/modules";
import type { HabitatScenario } from "../../domain/types";
import { storeyVolumes } from "../../domain/volume";
import { DESTINATION_LABEL } from "../../mission/mission";
import type { Environment } from "../../sim/lifeSupport";
import { ConsolePanel, fmt } from "./ControlTools";

/**
 * Mission brief on Mission Overview: what is being designed, from the design itself and the volume engine.
 * Every value is an input or a direct sum of engine results; nothing is estimated here.
 */
export function MissionBrief({ project, env, onEdit }: { project: HabitatScenario; env: Environment; onEdit?: () => void }) {
  const modules = modulesOf(project);
  const layouts = modules.map((m) => moduleScenario(project, m));
  const storeys = layouts.reduce((n, l) => n + floorsOf(l).length, 0);
  const rooms = layouts.reduce((n, l) => n + allZones(l).length, 0);
  const volumes = layouts.flatMap(storeyVolumes);
  const accessible = volumes.reduce((t, v) => t + v.accessible, 0);
  return <ConsolePanel title="Mission brief" className="mc-brief">
    <dl className="mc-data">
      <div><dt>Design</dt><dd title={project.name}>{project.name || "Untitled"}</dd></div>
      <div><dt>Environment</dt><dd>{DESTINATION_LABEL[env]}</dd></div>
      <div><dt>Crew · duration</dt><dd>{project.crewSize} · {project.missionDurationDays} d</dd></div>
      <div><dt>Habitat</dt><dd>{modules.length} module{modules.length === 1 ? "" : "s"} · {storeys} store{storeys === 1 ? "y" : "ys"} · {rooms} room{rooms === 1 ? "" : "s"}</dd></div>
      <div><dt>Crew volume</dt><dd>{fmt(accessible)} m³ · {fmt(accessible / Math.max(1, project.crewSize))} m³ per person</dd></div>
    </dl>
    {onEdit && <div className="mc-inline"><button className="btn small" onClick={onEdit}>Edit in Habitat Designer</button></div>}
  </ConsolePanel>;
}
