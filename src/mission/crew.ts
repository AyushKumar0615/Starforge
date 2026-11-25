import { allZones, floorOfZone } from "../domain/building";
import type { HabitatScenario, ZoneType } from "../domain/types";

// CREW AND SCHEDULE (M14, pure). Individual SIMULATED crew members follow a daily schedule; their activity
// sets their metabolic load and the room they are in. Factors are PROTOTYPE ASSUMPTIONS (relative to an
// average day), normalised so a full schedule day uses exactly the M12 per-crew daily O2/CO2/heat averages.

export type Role = "commander" | "engineer" | "medical" | "scientist";
export const ROLE_LABEL: Record<Role, string> = { commander: "Commander", engineer: "Engineer", medical: "Medical officer", scientist: "Scientist" };
const ROLE_CYCLE: Role[] = ["commander", "engineer", "medical", "scientist", "engineer", "scientist"];
export type Activity = "sleep" | "hygiene" | "meals" | "work" | "exercise" | "personal" | "repair" | "sheltering";
export const ACTIVITY_LABEL: Record<Activity, string> = { sleep: "Sleep", hygiene: "Hygiene", meals: "Meals", work: "Work", exercise: "Exercise", personal: "Personal time", repair: "Repair", sheltering: "Sheltering at the exit" };
export const ACTIVITY_FACTOR: Record<Activity, number> = { sleep: 0.7, hygiene: 1.0, meals: 1.0, work: 1.1, exercise: 2.5, personal: 1.0, repair: 1.6, sheltering: 1.0 };
export const ACTIVITY_ROOM: Partial<Record<Activity, ZoneType>> = { sleep: "sleep", personal: "sleep", hygiene: "hygiene", meals: "food", work: "work", exercise: "exercise" };

// Daily template by local hour (crew day starts 06:00). Group B of a staggered roster runs 2 h later.
const DAY: [number, Activity][] = [[6, "hygiene"], [7, "meals"], [8, "work"], [12, "meals"], [13, "work"], [15, "exercise"], [17, "work"], [19, "meals"], [20, "personal"], [22, "sleep"]];
export const STAGGER_H = 2;
export function scheduledActivity(hour: number): Activity {
  const h = ((hour % 24) + 24) % 24;
  let a: Activity = "sleep";
  for (const [start, act] of DAY) if (h >= start) a = act;
  return a;
}
// Mean factor over a schedule day (the normaliser).
export const SCHEDULE_MEAN = DAY.reduce((t, [start, a], i) => t + ACTIVITY_FACTOR[a] * ((DAY[i + 1]?.[0] ?? 30) - start), 0) / 24;

export type Shifts = "single" | "staggered";
export type CrewMember = { id: string; name: string; role: Role; group: 0 | 1; health: number; fatigue: number; task: string | null };
export function roster(n: number, shifts: Shifts): CrewMember[] {
  const count: Partial<Record<Role, number>> = {};
  return Array.from({ length: n }, (_, i) => {
    const role = ROLE_CYCLE[i % ROLE_CYCLE.length];
    count[role] = (count[role] ?? 0) + 1;
    return { id: `c${i + 1}`, name: `${ROLE_LABEL[role]} ${count[role]}`, role, group: (shifts === "staggered" ? i % 2 : 0) as 0 | 1, health: 100, fatigue: 20, task: null };
  });
}

// sheltering (M15): the crew is sheltering in a chosen room; repairs continue.
export function activityOf(c: CrewMember, hour: number, evacuated: boolean, sheltering = false): Activity {
  if (evacuated) return "sheltering";
  if (c.task) return "repair";
  if (sheltering) return "sheltering";
  return scheduledActivity(hour - c.group * STAGGER_H);
}
// Crew metabolic multiplier for the life-support model (1 = the M12 daily average for every crew member).
export const metabolicFactor = (acts: Activity[], crew: number) => (crew ? acts.reduce((t, a) => t + ACTIVITY_FACTOR[a], 0) / (crew * SCHEDULE_MEAN) : 1);

// Fatigue (0–100, simulated): rises while awake (faster when working hard), falls while asleep.
export const FATIGUE = { sleepPerH: -8, lightPerH: 2, workPerH: 3, repairPerH: 5, slowFrom: 50 };
export function fatigueRate(a: Activity) { return a === "sleep" ? FATIGUE.sleepPerH : a === "repair" || a === "exercise" ? FATIGUE.repairPerH : a === "work" ? FATIGUE.workPerH : FATIGUE.lightPerH; }
// Work efficiency: 1 up to slowFrom, falling linearly to 0.5 at 100 fatigue. Engineers work at 1.0, others at 0.7.
export const efficiency = (c: CrewMember) => (c.role === "engineer" ? 1 : 0.7) * (1 - 0.5 * Math.max(0, (c.fatigue - FATIGUE.slowFrom) / (100 - FATIGUE.slowFrom)));

// The room a crew member is in for an activity (spread over rooms of that type; any room if none).
export function roomFor(layout: HabitatScenario, a: Activity, index: number, repairRoom: ZoneType | null): { zoneId: string; floorId: string } | null {
  const zones = allZones(layout);
  if (!zones.length || a === "sheltering") return null;
  const type = a === "repair" ? repairRoom : ACTIVITY_ROOM[a];
  const of = zones.filter((z) => z.type === type);
  const z = (of.length ? of : zones)[index % (of.length || zones.length)];
  return { zoneId: z.id, floorId: floorOfZone(layout, z.id) ?? "ground" };
}
