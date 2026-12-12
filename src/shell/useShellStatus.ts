// Status shown by the application shell: the workflow indicator's stages and the navigation's attention
// markers. Everything is read from state the application already holds; nothing is estimated here.
import { useMemo } from "react";
import { floorScenario, floorsOf } from "../domain/building";
import { modulesOf, moduleScenario } from "../domain/modules";
import type { AuditResult, HabitatScenario } from "../domain/types";
import { scenarioProblems } from "../domain/validate";
import { allRooms } from "./appCommands";
import { workflowStages } from "./workflow";
import type { Workspace } from "./workspaces";

export type ShellStatusInput = {
  project: HabitatScenario;
  audit: AuditResult | null; auditStale: boolean;
  design: { generated: boolean; stale: boolean }; compared: boolean;
  /** Emergency comparison for the current design (null when none or out of date). */
  emergency: { inaccessible: string[] } | null;
  /** Timed drill for the current design: crew without a route in the latest frame (null when no drill). */
  drillStranded: number | null;
  /** Mission open for this exact layout, if any. */
  layoutMission: { failed: boolean } | null;
  readiness: { status: string; current: boolean } | null;
  saved: { everSaved: boolean; dirty: boolean };
  lifeStatus: string;
  openMission: { fire: boolean; status: string | undefined } | null;
};

export function useShellStatus(i: ShellStatusInput) {
  const { project } = i;
  const rooms = useMemo(() => allRooms(project), [project]);
  const habitatProblems = useMemo(() => scenarioProblems(project), [project]);
  const emptyStoreys = useMemo(() => {
    const modules = modulesOf(project);
    return modules.flatMap((m) => {
      const ms = moduleScenario(project, m), fl = floorsOf(ms);
      return fl.length > 1 ? fl.filter((f) => !floorScenario(ms, f.id).zones.length).map((f) => (modules.length > 1 ? `${m.name} · ${f.name}` : f.name)) : [];
    });
  }, [project]);
  const count = (sev: string) => i.audit ? i.audit.findings.filter((f) => f.severity === sev).length : 0;
  const stages = workflowStages({
    crew: project.crewSize, days: project.missionDurationDays, habitatProblems, rooms: rooms.length, emptyStoreys,
    audit: { exists: !!i.audit, stale: i.auditStale, errors: count("error"), warnings: count("warning") },
    design: i.design, compared: i.compared,
    simulation: {
      emergency: !!i.emergency, drill: i.drillStranded !== null, mission: !!i.layoutMission,
      problems: [
        i.emergency?.inaccessible.length ? `${i.emergency.inaccessible.length} room(s) cut off in the emergency comparison` : "",
        i.drillStranded ? `drill: ${i.drillStranded} crew without a route` : "",
        i.layoutMission?.failed ? "the open mission failed" : "",
      ].filter(Boolean),
    },
    readiness: { status: i.readiness?.status ?? null, current: !!i.readiness?.current },
    saved: i.saved,
  });
  const errors = i.audit && !i.auditStale ? count("error") : 0;
  const alerts: Partial<Record<Workspace, string>> = {
    ...(errors ? { safety: `${errors} critical finding${errors === 1 ? "" : "s"} in the current audit` } : {}),
    ...(i.emergency?.inaccessible.length ? { emergency: `${i.emergency.inaccessible.length} room(s) cut off in the emergency comparison` } : {}),
    ...(i.lifeStatus !== "nominal" ? { life: `Life-support sandbox status: ${i.lifeStatus}` } : {}),
    ...(i.openMission && (i.openMission.fire || i.openMission.status !== "nominal") ? { missionsim: i.openMission.fire ? "Fire in the open mission" : `Open mission status: ${i.openMission.status}` } : {}),
  };
  return { stages, alerts, rooms, criticalErrors: errors };
}
