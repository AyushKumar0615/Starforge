import type { AuditResult, Finding, HabitatScenario, Severity } from "../domain/types";
import { CORE, moduleFloorId, modulesOf } from "../domain/modules";
import { floorOfZone } from "../domain/building";
import { SYSTEM_LABEL, type Reading, type SystemKey } from "../sim/lifeSupport";
import { logistics } from "./logistics";
import type { Mission } from "./mission";

export const SUBSYSTEMS = {
  life: "Life support", power: "Power system", thermal: "Thermal control", structure: "Structural integrity",
  pressure: "Pressure integrity", water: "Water management", crew: "Crew & logistics", comms: "Communications",
  environment: "Environmental systems", evacuation: "Emergency & evacuation",
} as const;
export type Subsystem = keyof typeof SUBSYSTEMS;
export type Evidence = {
  id: string; subsystem: Subsystem; severity: Severity; title: string; detail: string; action: string; source: string;
  finding?: Finding; reading?: Reading; moduleId?: string; at?: number;
};
export const READING_GROUP: Record<string, Subsystem> = { o2: "life", co2: "life", pressure: "pressure", temp: "thermal",
  water: "water", power: "power", ventilation: "environment", tox: "environment" };
const EQUIPMENT_GROUP: Record<SystemKey, Subsystem> = { o2Generator: "life", scrubber: "life", fans: "environment", thermal: "thermal", recycler: "water" };
const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };

const subsystemOf = (f: Finding): Subsystem => f.safetyCategory === "Pressure Integrity" ? "pressure"
  : f.safetyCategory === "Life Support" ? "life"
  : f.category === "egress" || f.ruleId.startsWith("MOD-") && f.ruleId !== "MOD-03" ? "evacuation"
  : f.category === "structure" || f.category === "geometry" ? "structure" : "crew";

export function readiness(input: {
  project: HabitatScenario; audit?: AuditResult | null; readings?: Reading[]; mission?: Mission | null;
  additional?: Evidence[]; failed?: SystemKey[]; simulationTime?: number; crewHealthCritical: number; crewHealthWarning: number; fatigueWarning: number; reserveMarginDays: number;
}) {
  const { project, audit, readings = [], mission, simulationTime } = input;
  const modules = modulesOf(project);
  const moduleForRoom = (id?: string) => {
    const floor = id && floorOfZone(project, id);
    return floor ? modules.find((m) => m.id !== CORE && floor.startsWith(moduleFloorId(m.id, "")))?.id ?? CORE : undefined;
  };
  const evidence = new Map<string, Evidence>();
  const add = (item: Evidence) => {
    const prior = evidence.get(item.id);
    if (!prior || order[item.severity] < order[prior.severity]) evidence.set(item.id, item);
  };
  input.additional?.forEach(add);
  audit?.findings.forEach((f) => add({
    id: f.id, subsystem: subsystemOf(f), severity: f.severity, title: f.title, detail: f.message, action: f.recommendation,
    source: f.ruleId, finding: f, moduleId: f.location?.moduleId ?? moduleForRoom(f.affectedZoneIds[0]),
  }));
  readings.filter((r) => r.status !== "nominal" && Number.isFinite(r.value)).forEach((r) => add({
    id: `reading:${r.key}`, subsystem: READING_GROUP[r.key] ?? "life", severity: r.status === "unsafe" ? "error" : "warning",
    title: r.label, detail: `${r.value} ${r.unit} · ${r.note}`, action: `Review ${r.label.toLowerCase()} and verify the operating system in Life support.`,
    source: "Life-support limits", reading: r, at: simulationTime,
  }));
  (input.failed ?? []).forEach((key) => add({ id: `equipment:${key}`, subsystem: EQUIPMENT_GROUP[key], severity: "error",
    title: `${SYSTEM_LABEL[key]} unavailable`, detail: "The simulation records an equipment failure.",
    action: "Review the equipment and available repair kits in Mission.", source: "Equipment state", at: simulationTime }));
  if (mission) {
    const state = mission.state;
    for (const c of state.crew ?? []) {
      if (c.health >= input.crewHealthWarning && c.fatigue < input.fatigueWarning) continue;
      add({ id: `crew:${c.id}`, subsystem: "crew", severity: c.health < input.crewHealthCritical ? "error" : "warning",
        title: `Review ${c.name}'s availability`, detail: `Simulated health ${Math.round(c.health)}% · fatigue ${Math.round(c.fatigue)}%`,
        action: "Review the duty roster and address simulation exposure or fatigue.", source: "Crew roster", at: state.t });
    }
    if (state.ls && state.health < input.crewHealthWarning && !state.crew?.length) add({
      id: "crew:aggregate", subsystem: "crew", severity: state.health < input.crewHealthCritical ? "error" : "warning", title: "Crew health below screening margin",
      detail: `Simulated crew health ${Math.round(state.health)}%`, action: "Review mission exposure and life support.", source: "Mission state", at: state.t,
    });
    if (state.fire?.active) add({ id: "mission:fire", subsystem: "environment", severity: "error", title: "Active compartment fire",
      detail: "The mission fire state is active.", action: "Open the Safety fire drill or review mission suppression and evacuation controls.",
      source: "Mission event", moduleId: moduleForRoom(state.fire.zoneId), at: state.emergency.at ?? state.t });
    const stranded = Object.keys(state.stranded ?? {}).length;
    if (stranded) add({ id: "mission:stranded", subsystem: "evacuation", severity: "error", title: "Crew stranded during evacuation",
      detail: `${stranded} crew could not reach an exit.`, action: "Review blocked routes and restore an available exit.", source: "Mission evacuation", at: state.t });
    for (const item of logistics(mission, state) ?? []) {
      if (!["food", "water", "o2"].includes(item.key) || item.daysLeft === null || item.daysLeft >= input.reserveMarginDays) continue;
      add({ id: `reserve:${item.key}`, subsystem: item.key === "water" ? "water" : item.key === "o2" ? "life" : "crew",
        severity: item.stock <= 0 ? "error" : "warning", title: `${item.label} below reserve margin`,
        detail: `${item.stock.toFixed(1)} ${item.unit} remaining · ${item.daysLeft.toFixed(1)} days at current use`,
        action: "Review scheduled resupply and current consumption.", source: "Mission logistics", at: state.t });
    }
  }
  const findings = [...evidence.values()].sort((a, b) => order[a.severity] - order[b.severity] || a.id.localeCompare(b.id));
  const blockers = findings.filter((f) => f.severity === "error"), warnings = findings.filter((f) => f.severity === "warning");
  const subsystems = (Object.keys(SUBSYSTEMS) as Subsystem[]).map((id) => {
    const list = findings.filter((item) => item.subsystem === id);
    const reading = readings.find((r) => READING_GROUP[r.key] === id);
    const checked = !!reading || id === "crew" && (!!audit || !!mission?.state.crew) || !!audit && ["structure", "pressure", "evacuation"].includes(id);
    return { id, label: SUBSYSTEMS[id], status: list.some((i) => i.severity === "error") ? "critical" : list.some((i) => i.severity === "warning") ? "warning"
      : checked ? "nominal" : "unknown", findings: list, reading, at: reading ? simulationTime : undefined };
  });
  return { status: blockers.length ? "NOT READY" : warnings.length ? "READY WITH WARNINGS" : audit ? "READY" : "AWAITING AUDIT", blockers, warnings, findings, subsystems };
}
