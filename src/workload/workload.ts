import { ASSUMPTIONS } from "../domain/assumptions";
import type { HabitatScenario } from "../domain/types";
import { compare, defaultMaint, type Strategy } from "../maintenance/maintenance";
import { evaluate } from "../optimize/metrics";
import { link } from "../comms/comms";
import type { Environment } from "../sim/lifeSupport";

// CREW WORKLOAD (M30d, pure). ESTIMATES. A weekly time budget per crew member: fixed needs (sleep, exercise, meals
// and hygiene), operational load (maintenance, EVAs, housekeeping, walking between rooms, self-planning when Earth is
// far), and what remains for mission work (science). Not a cognitive-workload or fatigue model.
//  literature: ISS crew day plans ~8.5 h sleep and ~2.5 h exercise (incl. setup) per day (NASA ISS operations).
//  app models: maintenance hours from M30b, walking from the optimizer's daily-trip metric, delay from M30a.
//  prototype:  everything else.
export const WORK = {
  sleepH: 8.5, exerciseH: 2.5,     // literature (ISS schedules)
  personalH: 3,                    // prototype: meals, hygiene, personal time per day
  weekendOffDays: 1.5,             // prototype: days per week off (ISS: Saturday light duty, Sunday off)
  maxWorkHPerDay: 8.5,             // prototype: planned work per working day (ISS plans about 6.5 h of tasks)
  evaOutsideH: 7, evaPrepH: 4,     // prototype (ISS EVAs: ~6.5 h outside plus hours of preparation and clean-up)
  dustCleanH: 0.5,                 // prototype: per EVA, per EVA crew member, Moon/Mars only
  housekeepingH: 0.5,              // prototype: per crew member per day
  selfPlanShare: 0.1,              // prototype: share of work time spent on planning when one-way delay > 1 min
} as const;

export type WorkSettings = { crew: number; evasPerWeek: number; crewPerEva: number; strategy: Strategy; days: number };
export type Item = { id: string; label: string; hWeek: number; kind: "fixed" | "ops" | "free"; source: string };
export type Budget = { items: Item[]; workAvailHWeek: number; opsHWeek: number; scienceHWeek: number; overloaded: boolean; walkingMPerDay: number | null };

export function budget(s: HabitatScenario, env: Environment, set: WorkSettings): Budget {
  const crew = Math.max(1, set.crew), workDays = 7 - WORK.weekendOffDays;
  const fixed: Item[] = [
    { id: "sleep", label: "Sleep", hWeek: WORK.sleepH * 7, kind: "fixed", source: "ISS schedule (8.5 h)" },
    { id: "exercise", label: "Exercise", hWeek: WORK.exerciseH * 7, kind: "fixed", source: "ISS schedule (2.5 h)" },
    { id: "personal", label: "Meals, hygiene, personal", hWeek: WORK.personalH * 7, kind: "fixed", source: "Team value" },
  ];
  const workAvail = WORK.maxWorkHPerDay * workDays;
  const maint = compare(defaultMaint(set.days)).find((r) => r.strategy === set.strategy)!;
  const maintH = (maint.crewH / Math.max(1, set.days)) * 7 / crew;
  const surface = env === "lunar" || env === "mars";
  const evaH = (set.evasPerWeek * set.crewPerEva * (WORK.evaOutsideH + WORK.evaPrepH + (surface ? WORK.dustCleanH : 0))) / crew;
  let walkM: number | null = null;
  try { walkM = evaluate(s).circulation.perCrewMPerDay; } catch { walkM = null; }
  const walkH = walkM === null ? 0 : (walkM / ASSUMPTIONS.walkingSpeed / 3600) * 7;
  const ops: Item[] = [
    { id: "maint", label: "Maintenance and repairs", hWeek: maintH, kind: "ops", source: `Maintenance strategy model, the 5 life-support systems only (${set.strategy === "run" ? "run to failure" : set.strategy === "preventive" ? "fixed schedule" : "condition monitoring"})` },
    { id: "eva", label: "EVAs incl. preparation", hWeek: evaH, kind: "ops", source: `Team values: ${WORK.evaOutsideH} h outside + ${WORK.evaPrepH} h prep${surface ? ` + ${WORK.dustCleanH} h dust clean-up` : ""}, shared over the crew` },
    { id: "house", label: "Housekeeping", hWeek: WORK.housekeepingH * 7, kind: "ops", source: "Team value" },
    { id: "walk", label: "Walking between rooms", hWeek: walkH, kind: "ops", source: walkM === null ? "Not available for this layout" : `Optimizer daily-trip metric: ${Math.round(walkM)} m per crew member per day` },
  ];
  const delayed = link(env, 200).oneWayS > 60;
  if (delayed) ops.push({ id: "plan", label: "Self-planning (Earth far away)", hWeek: workAvail * WORK.selfPlanShare, kind: "ops", source: `Team value: ${WORK.selfPlanShare * 100} % of work time when the one-way delay is over 1 min` });
  const opsH = ops.reduce((t, x) => t + x.hWeek, 0), science = workAvail - opsH;
  const fixedH = fixed.reduce((t, x) => t + x.hWeek, 0);
  const free: Item = { id: "science", label: "Mission work (science)", hWeek: Math.max(0, science), kind: "free", source: "What remains of the planned work time" };
  const off: Item = { id: "off", label: "Off duty", hWeek: Math.max(0, 168 - fixedH - Math.max(workAvail, opsH)), kind: "fixed", source: `${WORK.weekendOffDays} days off per week + evenings` };
  return { items: [...fixed, ...ops, free, off], workAvailHWeek: workAvail, opsHWeek: opsH, scienceHWeek: science, overloaded: science < 0, walkingMPerDay: walkM };
}

export function workAdvice(b: Budget, set: WorkSettings): string[] {
  const out: string[] = [], share = b.scienceHWeek / b.workAvailHWeek;
  if (b.overloaded) out.push(`Overloaded: operations need ${Math.round(b.opsHWeek)} h a week per crew member but only ${Math.round(b.workAvailHWeek)} h of work time is planned. Add crew, cut EVAs or improve maintenance.`);
  else out.push(`${Math.round(share * 100)} % of planned work time is left for mission work (${Math.round(b.scienceHWeek)} h per crew member per week).`);
  const top = b.items.filter((i) => i.kind === "ops").sort((a, c) => c.hWeek - a.hWeek)[0];
  if (top && top.hWeek > 0) out.push(`Largest operational load: ${top.label} (${Math.round(top.hWeek * 10) / 10} h/week).`);
  if (set.strategy === "run") out.push("Condition monitoring (Maintenance strategy panel) usually frees repair hours.");
  if (b.walkingMPerDay !== null && b.walkingMPerDay > 500) out.push("Daily walking is high: the Optimize tab can shorten routes between frequently used rooms.");
  return out;
}
