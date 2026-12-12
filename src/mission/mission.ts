import { analyseModuleEgress } from "../domain/moduleEgress";
import { CORE, moduleFloorId } from "../domain/modules";
import { allZones, floorOfZone, floorScenario } from "../domain/building";
import type { HabitatScenario } from "../domain/types";
import { prng } from "../optimize/prng";
import { habitatOf, initialState, isRunning, LS, LIMITS_LS, overall, pressures, readings, step, SYSTEM_LABEL, SYSTEMS, batteryCapacity, generationKW, hourOf, loadKW, type Environment, type Habitat, type LifeLimits, type LsState, type Reading, type Status, type SystemKey } from "../sim/lifeSupport";
import { addFireProducts, ATMOS, buildNetwork, copyAir, hatchOpen, initialAir, isIsolated, linkFlow, nodeReadings, nodeStatus, nodeValues, PHYS, SYSTEM_ROOM, zonalFor, type Network, type NodeValues } from "../sim/atmosphere";
import { analyseBuildingEgress } from "../domain/buildingEgress";
import { FIRE } from "../domain/hazards";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { ACTIVITY_FACTOR, ACTIVITY_ROOM, activityOf, efficiency, fatigueRate, metabolicFactor, roomFor, roster, SCHEDULE_MEAN, type Activity, type CrewMember, type Shifts } from "./crew";
export { SYSTEM_ROOM };

// MISSION SIMULATION (M13, pure, deterministic). A mission wraps the M12 life-support model in a timeline
// (launch → transit → landing/docking → habitat operations), a seeded emergency scenario with recovery
// actions, a SIMULATED crew-health score, objectives and an event log. Everything is plain data (saved as
// JSON) and advanced only in whole fixed steps, so the same actions at the same mission times always give
// the same result, whatever the playback speed and however often it was saved and resumed.
// All coefficients are PROTOTYPE ASSUMPTIONS for plausible orders of magnitude, not mission-design data,
// and crew health is a game-style exposure score, not a medical model.

export type Destination = Environment; // "lunar" | "mars" | "orbit"
export const DESTINATION_LABEL: Record<Destination, string> = { lunar: "Lunar surface", mars: "Mars surface", orbit: "Low orbit", earth: "Earth analog site" };
export type ScenarioKind = "none" | "breach" | "power" | "o2" | "malfunction" | "fire" | "contamination"; // contamination: M15 spatial model only
export const SCENARIO_LABEL: Record<ScenarioKind, string> = { none: "No emergency", breach: "Hull breach", power: "Power failure", o2: "Oxygen depletion", malfunction: "Equipment malfunction", fire: "Fire and evacuation", contamination: "Chemical leak (contamination)" };
export type PhaseKind = "launch" | "transit" | "arrival" | "operations" | "complete";
export const PHASE_LABEL: Record<PhaseKind, string> = { launch: "Launch", transit: "Transit", arrival: "Landing / docking", operations: "Habitat operations", complete: "Mission complete" };

export const MISSION = {
  stepS: LS.stepS,
  launchH: 6, arrivalH: 3, transitDays: { lunar: 3, mars: 180, orbit: 0.25, earth: 0.1 } as Record<Destination, number>, // earth: a drive to the analog site
  opsStartHour: 6, // local time when the habitat is activated
  historyEveryS: 1800, historyMax: 1500,
  // Crew health (simulated exposure score, % per hour of exposure). Only UNSAFE conditions harm; caution
  // conditions neither harm nor allow recovery; all-nominal recovers slowly.
  harm: { o2: [[16, 8]], co2: [[1.0, 6]], pressure: [[70, 20]], tempUnsafe: 5, tempCaution: 0, noWater: 2, smoke: 15 } as const,
  recoveryPerH: 1, impaired: 70, critical: 30, healthFloorObjective: 50,
  // Emergencies (illustrative): fire heat and combustion, repair times, reserves.
  // One fire for every model (hazards.ts): the lumped model used 2 kg O₂/h before P0; now the same ≈ 5.5 kg/h as the zonal one.
  fire: { heatW: FIRE.heatW, o2KgPerH: FIRE.o2KgPerH, co2KgPerKgO2: FIRE.co2KgPerKgO2, extinguishBelowKPa: 15, suppressS: 120 },
  repairH: { o2Generator: 4, scrubber: 4, fans: 2, thermal: 3, recycler: 3, breach: 2, power: 3, leak: 2 } as Record<RepairTarget, number>,
  reserveN2PerCrewKg: 15, repressKgPerMin: 1,
  o2ScenarioWaterLeft: 0.2,
  recoverWithinH: 24,
  // M14 operations (prototype assumptions): food, spares, random failures, fire damage, resupply.
  ops: { foodPerCrewKgDay: 1.8, foodMarginDays: 10, mtbfDays: 120, improviseFactor: 3, fireDamageS: 1800, smokeElsewhere: 1 / 3, noFood: 0.5, resupplySpares: 2, resupplyN2PerCrewKg: 5, shelterH: 12, shelterHarm: 5 }, // shelter: suit supplies at the exit last ~12 h
  // M15 spatial model (prototype assumptions): a 20 kW fire uses O2 at 13.1 MJ per kg (Huggett's rule) and
  // emits 50 mg/s of soot into its room; a chemical leak emits 15 mg/s until repaired; rationing.
  spatial: { fireO2KgPerH: FIRE.o2KgPerH, sootMgS: FIRE.smokeMgS, leakMgS: 15, rationFatiguePerH: 1, waterFloorDays: 3 },
};
export type RepairTarget = SystemKey | "breach" | "power" | "leak";
const M_N2 = 0.028, M_O2 = 0.032, M_CO2 = 0.044;

export type Objective = { id: "survive" | "health" | "nominal" | "reserves" | "recover"; label: string; status: "pending" | "met" | "failed"; detail: string };
export type LogEntry = { t: number; kind: "phase" | "alert" | "event" | "action" | "objective" | "health"; severity: "info" | "caution" | "unsafe" | "ok"; text: string };
export type Sample = { t: number; o2: number; co2: number; pressure: number; temp: number; water: number; battery: number; batteryKWh?: number; available?: number; airlock?: number; health: number };
export type Repair = { target: RepairTarget; doneAt: number; crewId?: string; workH?: number; doneH?: number }; // M14: crew-hours of work (doneAt = estimate)
export type Fire = { zoneId: string; floorId: string; active: boolean; outAt: number | null; burnS?: number; damaged?: boolean };
// M14 operations settings; a mission without `ops` (every M13 mission) runs the M13 model unchanged.
export type Ops = { shifts: Shifts; resupplyDays: number; failures: boolean; spares: number; autoRepair?: boolean; spatial?: boolean; physics?: boolean;
  evacTransit?: boolean; // M20 (room-level missions): evacuating crew stay in their room until they reach the exit along their route
  continueAfterLoss?: boolean; // M20 (stress test only): keep simulating after the crew is lost (records crewLostAt instead of ending)
}; // autoRepair: standing order, free crew start repairs themselves; spatial: M15 room-level model; physics: M18 (needs spatial)
// M15 allocation priorities: water for O2 generation or kept for the crew; which systems power protects; food ration.
export type Alloc = { water: "oxygen" | "crew"; power: "air" | "thermal"; ration: 1 | 0.75 };
export const DEFAULT_ALLOC: Alloc = { water: "oxygen", power: "air", ration: 1 };
const SHED_THERMAL: SystemKey[] = ["recycler", "fans", "o2Generator", "scrubber", "thermal"]; // "protect temperature": thermal control shed last
export type PlannedFailure = { atHour: number; system: SystemKey };
export type CrewUse = { foodKg: number; waterKg: number; o2Kg: number };
export type Stats = { perCrew?: Record<string, CrewUse>; isolations?: number; cautionS: number; foodUsedKg: number; energyInKWh: number; energyOutKWh: number; crewH: Partial<Record<Activity, number>>; repairsDone: number; sparesUsed: number; failures: number; delivered: { foodKg: number; waterKg: number }; peaks: { o2Min: number; co2Max: number; pressureMin: number; tempMin: number; tempMax: number } };

export type MissionState = {
  t: number; carry: number; // mission seconds (whole steps) and real-time remainder not yet stepped
  ls: LsState | null; // habitat life support (from the start of operations)
  health: number; evacuated: boolean; reserveN2Kg: number; repressurizing: boolean;
  emergency: { triggered: boolean; at: number | null; recoveredAt: number | null };
  fire: Fire | null; repairs: Repair[];
  opsSeconds: number; unsafeSeconds: number; lowestHealth: number;
  lastStatus: Status; lastPhase: PhaseKind;
  log: LogEntry[]; history: Sample[]; nextSample: number; sampleEvery: number; // seconds between samples (doubles when thinned)
  objectives: Objective[]; outcome: "running" | "complete" | "failed";
  // M14 (only with ops): individual crew, food, spare kits, resupplies delivered, next planned failure, statistics.
  crew?: CrewMember[]; foodKg?: number; spares?: number; resupplies?: number; nextPlan?: number; stats?: Stats; shelterS?: number;
  // M15 (only with ops.spatial): crew sheltering in a room, crew who could not reach the exit (id → node), priorities.
  refuge?: string | null; stranded?: Record<string, number>; alloc?: Alloc;
  transit?: Record<string, { node: number; until: number }>; // M20: evacuating crew still on their way out (node they leave from, arrival time)
  crewLostAt?: number | null; // M20: when the crew was lost in a continueAfterLoss run
};
export type Mission = {
  id: string; name: string; createdAt: string; updatedAt: string;
  destination: Destination; crew: number; durationDays: number; seed: number;
  // M24 merge: both branches added this field under different names — `zoneId` here, `targetZoneId` on
  // origin/main. `zoneId` wins because saved missions in orbital.missions already carry it: renaming would
  // make a reloaded mission fall back to the seeded random room and replay differently. The two callers that
  // used the other name (domain/resilience.ts, mission/scenarioAnalysis.ts) were updated instead.
  emergency: { kind: ScenarioKind; atHour: number; zoneId?: string }; // hours into habitat operations; zoneId (M19): the room it happens in (absent = seeded choice)
  layoutName: string; layout: HabitatScenario; // snapshot, so the mission is self-contained and reproducible
  ops?: Ops; plan?: PlannedFailure[]; // M14
  // M21 (optional snapshots taken at creation; absent = the defaults, so older missions replay unchanged):
  limits?: LifeLimits; // life-support status limits (also the crew-harm thresholds)
  evacuation?: Evacuation; // evacuation timing used by route-timed evacuation
  state: MissionState;
};
export type Evacuation = { responseTime: number; exitHeadway: number; walkingSpeed: number };
export const limitsOf = (m: Pick<Mission, "limits">): LifeLimits => m.limits ?? LIMITS_LS;
// One object per snapshot (cached), so caches keyed by assumptions keep working step after step.
const evacA = new WeakMap<Evacuation, Assumptions>(), limKey = new WeakMap<LifeLimits, string>();
const assumptionsOf = (m: Pick<Mission, "evacuation">): Assumptions => {
  if (!m.evacuation) return ASSUMPTIONS;
  let a = evacA.get(m.evacuation);
  if (!a) evacA.set(m.evacuation, (a = { ...ASSUMPTIONS, ...m.evacuation }));
  return a;
};
const limitsKey = (l: LifeLimits) => { let k = limKey.get(l); if (k === undefined) limKey.set(l, (k = JSON.stringify(l))); return k; };

// TIMELINE
export type Phase = { kind: PhaseKind; start: number; end: number };
export function timeline(m: Pick<Mission, "destination" | "durationDays">): Phase[] {
  const H = 3600, D = 86400;
  const a = MISSION.launchH * H, b = a + MISSION.transitDays[m.destination] * D, c = b + MISSION.arrivalH * H, d = c + m.durationDays * D;
  return [{ kind: "launch", start: 0, end: a }, { kind: "transit", start: a, end: b }, { kind: "arrival", start: b, end: c }, { kind: "operations", start: c, end: d }];
}
export const missionEnd = (m: Pick<Mission, "destination" | "durationDays">) => timeline(m)[3].end;
export const phaseAt = (m: Pick<Mission, "destination" | "durationDays">, t: number): PhaseKind => (t >= missionEnd(m) ? "complete" : timeline(m).find((p) => t < p.end)!.kind);
export const opsStart = (m: Pick<Mission, "destination" | "durationDays">) => timeline(m)[3].start;
export const progress = (m: Mission) => Math.min(1, m.state.t / missionEnd(m));

export const isSpatial = (m: Pick<Mission, "ops">) => !!m.ops?.spatial;
// M18: the room network of a mission (with airlocks and M18 physics when the mission was created with them).
export const netOf = (m: Pick<Mission, "layout" | "ops">) => buildNetwork(m.layout, !!(m.ops?.spatial && m.ops.physics));
// M15: a spatial mission's habitat volume is its room network's, and the zonal model replaces the lumped air.
// Cached per layout snapshot (the engine asks every step); callers never mutate the result.
const habitats = new WeakMap<HabitatScenario, Map<string, Habitat>>();
export function habitatFor(m: Pick<Mission, "layout" | "crew" | "ops"> & Partial<Pick<Mission, "limits">>): Habitat {
  const key = `${m.crew}:${m.ops?.spatial ? 1 : 0}${m.ops?.spatial && m.ops.physics ? "p" : ""}${m.limits ? limitsKey(m.limits) : ""}`;
  let byKey = habitats.get(m.layout);
  const hit = byKey?.get(key);
  if (hit) return hit;
  let h: Habitat = { ...habitatOf(m.layout), crew: m.crew };
  if (m.ops?.spatial) { const net = netOf(m); h = { ...h, volumeM3: net.volumeM3, zonal: zonalFor(net) }; }
  if (m.limits) h = { ...h, limits: m.limits }; // M21: readings and forecasts use the mission's limits
  if (!byKey) habitats.set(m.layout, (byKey = new Map()));
  byKey.set(key, h);
  return h;
}

function objectivesFor(kind: ScenarioKind, days: number, ops: boolean): Objective[] {
  const o: Objective[] = [
    { id: "survive", label: "Crew survives the mission", status: "pending", detail: `to the end of ${days} days of habitat operations` },
    { id: "health", label: `Crew health never below ${MISSION.healthFloorObjective} %`, status: "pending", detail: "simulated exposure score" },
    { id: "nominal", label: "No unsafe life-support reading for 90 % of operations", status: "pending", detail: "" },
    { id: "reserves", label: ops ? "End with water and food for 3 days and battery above 20 %" : "End with water for 3 days and battery above 20 %", status: "pending", detail: "" },
  ];
  if (kind !== "none") o.push({ id: "recover", label: `Recover from the ${SCENARIO_LABEL[kind].toLowerCase()} within ${MISSION.recoverWithinH} h`, status: "pending", detail: recoverWhat(kind) });
  return o;
}
const recoverWhat = (k: ScenarioKind) => ({ none: "", breach: "seal the breach and repressurise above 90 kPa", power: "restore power", o2: "repair the O₂ generator and bring O₂ back above 19 kPa", malfunction: "repair the failed equipment", fire: "put the fire out, with the crew safe", contamination: "stop the leak and bring every room below 1 mg/m³" }[k]);

export type NewMission = { id: string; name: string; layout: HabitatScenario; destination: Destination; crew: number; durationDays: number; emergency: { kind: ScenarioKind; atHour: number; zoneId?: string }; seed: number; now: string; ops?: Ops; limits?: LifeLimits; evacuation?: Evacuation };
// Seeded random equipment failures (exponential inter-failure times from a per-system MTBF), fixed at creation.
export function failurePlan(seed: number, days: number): PlannedFailure[] {
  const rnd = prng(seed + 7), out: PlannedFailure[] = [];
  for (const system of SYSTEMS) {
    let h = 0;
    for (;;) { h += -Math.log(1 - rnd()) * MISSION.ops.mtbfDays * 24; if (h >= days * 24) break; if (h >= 2) out.push({ atHour: Math.round(h * 10) / 10, system }); }
  }
  return out.sort((a, b) => a.atHour - b.atHour);
}
export const foodPerDay = (crew: number) => crew * MISSION.ops.foodPerCrewKgDay;
export function createMission(p: NewMission): Mission {
  const state: MissionState = {
    t: 0, carry: 0, ls: null, health: 100, evacuated: false, reserveN2Kg: p.crew * MISSION.reserveN2PerCrewKg, repressurizing: false,
    emergency: { triggered: false, at: null, recoveredAt: null }, fire: null, repairs: [],
    opsSeconds: 0, unsafeSeconds: 0, lowestHealth: 100, lastStatus: "nominal", lastPhase: "launch",
    log: [{ t: 0, kind: "phase", severity: "info", text: `Launch: ${p.crew} crew to ${DESTINATION_LABEL[p.destination].toLowerCase()} for ${p.durationDays} days` }],
    history: [], nextSample: 0, sampleEvery: MISSION.historyEveryS, objectives: objectivesFor(p.emergency.kind, p.durationDays, !!p.ops), outcome: "running",
  };
  const m: Mission = { id: p.id, name: p.name, createdAt: p.now, updatedAt: p.now, destination: p.destination, crew: p.crew, durationDays: p.durationDays, seed: p.seed, emergency: p.emergency, layoutName: p.layout.name, layout: p.layout, state, ...(p.limits ? { limits: p.limits } : {}), ...(p.evacuation ? { evacuation: p.evacuation } : {}) };
  if (!p.ops) return m;
  const o = p.ops;
  m.ops = o;
  m.plan = o.failures ? failurePlan(p.seed, p.durationDays) : [];
  Object.assign(state, {
    crew: roster(p.crew, o.shifts), foodKg: foodPerDay(p.crew) * ((o.resupplyDays > 0 ? Math.min(o.resupplyDays, p.durationDays) : p.durationDays) + MISSION.ops.foodMarginDays), spares: o.spares, resupplies: 0, nextPlan: 0,
    ...(o.spatial ? { refuge: null, stranded: {}, alloc: DEFAULT_ALLOC } : {}),
    stats: { ...(o.spatial ? { perCrew: {}, isolations: 0 } : {}), cautionS: 0, foodUsedKg: 0, energyInKWh: 0, energyOutKWh: 0, crewH: {}, repairsDone: 0, sparesUsed: 0, failures: 0, delivered: { foodKg: 0, waterKg: 0 }, peaks: { o2Min: 1e9, co2Max: 0, pressureMin: 1e9, tempMin: 1e9, tempMax: -1e9 } },
  });
  return m;
}

// Where the scripted emergency happens (deterministic from the seed and the layout).
export function scenarioTarget(m: Pick<Mission, "seed" | "layout" | "emergency">): { zoneId: string | null; system: SystemKey | null } {
  const rnd = prng(m.seed);
  const zones = allZones(m.layout);
  // M24 merge: the draw stays unconditional. origin/main used `?? ` here, which skips rnd() when a room was
  // named and so advances the PRNG a different number of times — every later draw in the mission would then
  // depend on whether a room was chosen, and two runs of the same seed would diverge.
  const pick = zones.length ? zones[Math.floor(rnd() * zones.length)].id : null; // always drawn, so the system choice below never changes
  const zoneId = m.emergency.zoneId && zones.some((z) => z.id === m.emergency.zoneId) ? m.emergency.zoneId : pick; // M19: a chosen room
  const system = m.emergency.kind === "o2" ? "o2Generator" : m.emergency.kind === "malfunction" ? SYSTEMS[Math.floor(rnd() * SYSTEMS.length)] : null;
  return { zoneId, system };
}

const fmtT = (t: number) => { const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), mm = Math.floor((t % 3600) / 60); return `T+${d}d ${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`; };
export const missionClock = fmtT;
const log = (s: MissionState, kind: LogEntry["kind"], severity: LogEntry["severity"], text: string) => { s.log = [...s.log, { t: s.t, kind, severity, text }].slice(-400); };

// Crew-health change per hour from the current readings (simulated exposure score; see MISSION.harm).
export function healthRatePerH(rs: Reading[], ls: LsState, fireInCabin: boolean, evacuated: boolean, L: LifeLimits = LIMITS_LS): number {
  if (evacuated) return 0; // sheltered at the exit / airlock with suit supplies (not modelled further)
  const v = (k: string) => rs.find((r) => r.key === k)!.value;
  // M21: harm starts at the (configurable) unsafe limits; the harm rates stay MISSION.harm's. Defaults are equal to before.
  const H = { ...MISSION.harm, o2: [[L.o2.unsafe, MISSION.harm.o2[0][1]]], co2: [[L.co2.unsafe, MISSION.harm.co2[0][1]]], pressure: [[L.pressure.unsafe, MISSION.harm.pressure[0][1]]] } as const;
  let harm = 0;
  const band = (x: number, bands: readonly (readonly [number, number])[], below: boolean) => { for (const [lim, rate] of bands) if (below ? x < lim : x > lim) return rate; return 0; };
  harm += band(v("o2"), H.o2, true) + band(v("co2"), H.co2, false) + band(v("pressure"), H.pressure, true);
  const temp = rs.find((r) => r.key === "temp")!;
  harm += temp.status === "unsafe" ? H.tempUnsafe : temp.status === "caution" ? H.tempCaution : 0;
  if (ls.waterKg <= 0) harm += H.noWater;
  if (fireInCabin) harm += H.smoke;
  return harm > 0 ? -harm : overall(rs) === "nominal" ? MISSION.recoveryPerH : 0;
}

const setObjective = (s: MissionState, id: Objective["id"], status: Objective["status"], detail?: string) => {
  const o = s.objectives.find((x) => x.id === id);
  if (!o || o.status === status) return;
  s.objectives = s.objectives.map((x) => (x.id === id ? { ...x, status, ...(detail !== undefined ? { detail } : {}) } : x));
  if (status !== "pending") log(s, "objective", status === "met" ? "ok" : "unsafe", `${status === "met" ? "Objective met" : "Objective failed"}: ${o.label}`);
};

function recovered(m: Mission, s: MissionState, h: Habitat): boolean {
  const ls = s.ls!, k = m.emergency.kind, w = h.zonal && ls.air ? h.zonal.worst(ls) : null;
  const p = w ? { o2: w.o2, total: w.total } : pressures(ls, h); // M15: the worst habitable room
  const failed = ls.failed ?? [];
  if (k === "breach") return !ls.events.breach && p.total >= 90;
  if (k === "power") return !ls.events.powerFailure;
  if (k === "o2") return !failed.includes("o2Generator") && p.o2 >= 19;
  if (k === "malfunction") return failed.length === 0;
  if (k === "fire") return !s.fire?.active && !s.evacuated;
  if (k === "contamination") return !ls.events.leak && (w ? w.tox < limitsOf(m).tox.caution : true);
  return true;
}

// One fixed step of the mission.
export function stepMission(m: Mission, s0: MissionState, dt = MISSION.stepS): MissionState {
  if (s0.outcome !== "running") return s0;
  const s: MissionState = { ...s0 };
  const h = habitatFor(m);
  s.t += dt;
  const phase = phaseAt(m, s.t);
  if (phase !== s.lastPhase) { if (phase !== "complete") log(s, "phase", "info", `${PHASE_LABEL[phase]}`); s.lastPhase = phase; }
  if (phase === "complete") return finish(s, h, m.destination);
  if (phase !== "operations") return s;

  const net = h.zonal ? netOf(m) : null; // M15 spatial model
  if (!s.ls) { s.ls = initialState(h, MISSION.opsStartHour, m.destination); if (net) s.ls = { ...s.ls, air: initialAir(net, s.ls, h.volumeM3) }; log(s, "event", "info", "Habitat activated: life support running"); }
  let ls: LsState = { ...s.ls, n: { ...s.ls.n }, events: { ...s.ls.events }, failed: [...(s.ls.failed ?? [])], ...(s.ls.air ? { air: copyAir(s.ls.air) } : {}) };
  const opsT = s.t - opsStart(m);
  // M14: crew activities set the metabolic load; planned random failures.
  const ops = m.ops, hour = hourOf(ls);
  const acts: Activity[] = ops && s.crew ? s.crew.map((c) => activityOf(c, hour, s.evacuated, !!s.refuge)) : [];
  let hStep: Habitat = ops && s.crew ? { ...h, metabolic: metabolicFactor(acts, h.crew) } : h;
  // M15: each person breathes in the node they are in (none while outside at the exit); water use follows activity.
  const where = net ? s.crew!.map((c, i) => crewNode(m, s, c, i, acts[i], ls)) : [];
  if (net) {
    const crewAt = net.nodes.map(() => 0);
    where.forEach((n, i) => { if (n >= 0) crewAt[n] += ACTIVITY_FACTOR[acts[i]] / SCHEDULE_MEAN; });
    hStep = { ...hStep, crewAt, waterScale: hStep.metabolic };
  }
  if (ops && m.plan) {
    let i = s.nextPlan ?? 0;
    for (; i < m.plan.length && opsT >= m.plan[i].atHour * 3600; i++) {
      const sys = m.plan[i].system;
      if (!ls.failed!.includes(sys)) { ls.failed = [...ls.failed!, sys]; s.stats = { ...s.stats!, failures: s.stats!.failures + 1 }; log(s, "alert", "caution", `Equipment failure (reliability): ${SYSTEM_LABEL[sys]}`); }
    }
    s.nextPlan = i;
  }

  // Scripted emergency.
  if (!s.emergency.triggered && m.emergency.kind !== "none" && opsT >= m.emergency.atHour * 3600) {
    s.emergency = { triggered: true, at: s.t, recoveredAt: null };
    const target = scenarioTarget(m);
    switch (m.emergency.kind) {
      case "breach": ls.events.breach = true; if (net && target.zoneId) { ls.air!.breachAt = net.room.get(target.zoneId)!; if (net.physics) ls.air!.breachCm2 = PHYS.breachCm2; } log(s, "alert", "unsafe", net && target.zoneId ? `Hull breach in ${net.nodes[ls.air!.breachAt!].name}: air is leaking` : "Hull breach: cabin air is leaking"); break;
      case "power": ls.events.powerFailure = true; log(s, "alert", "unsafe", "Power failure: no generation, running on battery"); break;
      case "o2": ls.failed = [...ls.failed!, "o2Generator"]; ls.waterKg *= MISSION.o2ScenarioWaterLeft; log(s, "alert", "unsafe", "Oxygen depletion: O₂ generator failed and contaminated water was dumped"); break;
      case "malfunction": ls.failed = [...ls.failed!, target.system!]; log(s, "alert", "caution", `Equipment malfunction: ${SYSTEM_LABEL[target.system!]} has failed`); break;
      case "contamination": if (net && target.zoneId) { ls.events.leak = true; ls.air!.leakAt = net.room.get(target.zoneId)!; log(s, "alert", "unsafe", `Chemical leak in ${net.nodes[ls.air!.leakAt].name}: contaminants entering the air`); } break;
      case "fire": if (target.zoneId) { s.fire = { zoneId: target.zoneId, floorId: floorOfZone(m.layout, target.zoneId)!, active: true, outAt: null }; log(s, "alert", "unsafe", `Fire in ${allZones(m.layout).find((z) => z.id === target.zoneId)!.name}`); } break;
    }
  }
  // Fire: burns O2, makes CO2 and heat; goes out when suppressed or when O2 is too low to sustain it.
  const fireNode = net && s.fire ? net.room.get(s.fire.zoneId)! : -1;
  if (s.fire?.active) {
    const p = net ? nodeValues(ls.air!, net, fireNode) : pressures(ls, h); // M15: the burning room's own O2
    if ((s.fire.outAt !== null && s.t >= s.fire.outAt) || p.o2 < MISSION.fire.extinguishBelowKPa) {
      s.fire = { ...s.fire, active: false };
      log(s, "event", "ok", s.fire.outAt !== null ? "Fire suppressed" : "Fire went out: too little oxygen");
    } else if (net) {
      // M15: the fire burns its room's O2 (limited by what is there), heats that room and fills it with smoke.
      addFireProducts(ls.air!, net, fireNode, dt, { o2KgH: MISSION.spatial.fireO2KgPerH, co2KgPerKgO2: MISSION.fire.co2KgPerKgO2,
        heatW: MISSION.fire.heatW, smokeMgS: MISSION.spatial.sootMgS });
      if (!s.fire.damaged) {
        const burnS = (s.fire.burnS ?? 0) + dt, inRoom = SYSTEMS.filter((k) => net.equipment[k] === fireNode && !ls.failed!.includes(k));
        s.fire = { ...s.fire, burnS };
        if (burnS >= MISSION.ops.fireDamageS) {
          s.fire = { ...s.fire, damaged: true };
          if (inRoom.length) { const k = inRoom[Math.floor(prng(m.seed + 2)() * inRoom.length)]; ls.failed = [...ls.failed!, k]; s.stats = { ...s.stats!, failures: s.stats!.failures + 1 }; log(s, "alert", "unsafe", `Fire damaged the ${SYSTEM_LABEL[k]} in ${net.nodes[fireNode].name}`); }
        }
      }
    } else {
      const kgO2 = (MISSION.fire.o2KgPerH * dt) / 3600;
      ls.n.o2 = Math.max(0, ls.n.o2 - kgO2 / M_O2);
      ls.n.co2 += (kgO2 * MISSION.fire.co2KgPerKgO2) / M_CO2;
      ls.tempC += (MISSION.fire.heatW * dt) / (LS.thermalMassKJPerKM3 * 1000 * h.volumeM3);
      // M14 cascade: a fire burning long enough damages equipment held in the burning room.
      if (ops && !s.fire.damaged) {
        const burnS = (s.fire.burnS ?? 0) + dt, zone = allZones(m.layout).find((z) => z.id === s.fire!.zoneId);
        const inRoom = SYSTEMS.filter((k) => SYSTEM_ROOM[k] === zone?.type && !ls.failed!.includes(k));
        s.fire = { ...s.fire, burnS };
        if (burnS >= MISSION.ops.fireDamageS) {
          s.fire = { ...s.fire, damaged: true };
          if (inRoom.length) { const k = inRoom[Math.floor(prng(m.seed + 2)() * inRoom.length)]; ls.failed = [...ls.failed!, k]; s.stats = { ...s.stats!, failures: s.stats!.failures + 1 }; log(s, "alert", "unsafe", `Fire damaged the ${SYSTEM_LABEL[k]} in ${zone!.name}`); }
        }
      }
    }
  }
  // M15 chemical leak: contaminants into its room until repaired.
  if (net && ls.events.leak && ls.air!.leakAt !== null) ls.air!.tox[ls.air!.leakAt] += MISSION.spatial.leakMgS * dt;
  // Repressurisation from the N2 reserve towards 101.3 kPa total (M15: injected into the ground-floor circulation).
  const gHall = net ? net.hall.get("ground")! : -1;
  if (s.repressurizing) {
    const p = net ? nodeValues(ls.air!, net, gHall) : pressures(ls, h);
    const kg = Math.min(s.reserveN2Kg, (MISSION.repressKgPerMin * dt) / 60);
    if (p.total >= LS.initialPressureKPa || kg <= 0 || ls.events.breach) { s.repressurizing = false; log(s, "event", p.total >= LS.initialPressureKPa ? "ok" : "caution", p.total >= LS.initialPressureKPa ? "Repressurisation complete" : ls.events.breach ? "Repressurisation stopped: breach still open" : "Repressurisation stopped: N₂ reserve empty"); }
    else { s.reserveN2Kg -= kg; if (net) ls.air!.n2[gHall] += kg / M_N2; else ls.n.n2 += kg / M_N2; }
  }
  if (ops) { const g = generationKW(ls, h, m.destination), l = loadKW(ls, h); s.stats = { ...s.stats!, energyInKWh: s.stats!.energyInKWh + (g * dt) / 3600, energyOutKWh: s.stats!.energyOutKWh + (l * dt) / 3600 }; }
  ls = step(ls, hStep, m.destination, dt);
  // M15 cascade: equipment in a room kept above the overheat limit fails (one system per 30 min of overheating).
  if (net) {
    const air = ls.air!;
    for (const n of net.equipmentNodes) {
      air.hotS[n] = air.temp[n] > ATMOS.overheatC ? air.hotS[n] + dt : 0;
      if (air.hotS[n] < ATMOS.overheatS) continue;
      air.hotS[n] = 0;
      const at = SYSTEMS.filter((k) => net.equipment[k] === n && !ls.failed!.includes(k));
      if (!at.length) continue;
      const k = at[Math.floor(prng(m.seed + 3 + s.stats!.failures)() * at.length)];
      ls = { ...ls, failed: [...ls.failed!, k] }; s.stats = { ...s.stats!, failures: s.stats!.failures + 1 };
      log(s, "alert", "unsafe", `Overheating: the ${SYSTEM_LABEL[k]} in ${net.nodes[n].name} failed (above ${ATMOS.overheatC} °C for ${ATMOS.overheatS / 60} min)`);
    }
  }
  // M14: crew-time repairs progress with the assigned crew member's efficiency (paused while evacuated).
  if (ops && s.repairs.some((r) => r.workH !== undefined)) {
    s.repairs = s.repairs.map((r) => {
      const c = r.crewId ? s.crew!.find((x) => x.id === r.crewId) : undefined;
      return r.workH === undefined || !c || c.health <= 0 || s.evacuated ? r : { ...r, doneH: (r.doneH ?? 0) + (dt / 3600) * efficiency(c) };
    });
  }
  const isDone = (r: Repair) => (r.workH !== undefined ? (r.doneH ?? 0) >= r.workH - 1e-9 : s.t >= r.doneAt);
  // Repairs finishing.
  const done = s.repairs.filter(isDone);
  if (done.length) {
    s.repairs = s.repairs.filter((r) => !isDone(r));
    if (ops) { const freed = new Set(done.map((r) => r.crewId)); s.crew = s.crew!.map((c) => (freed.has(c.id) ? { ...c, task: null } : c)); s.stats = { ...s.stats!, repairsDone: s.stats!.repairsDone + done.length }; }
    for (const r of done) {
      if (r.target === "breach") ls = { ...ls, events: { ...ls.events, breach: false } };
      else if (r.target === "leak") ls = { ...ls, events: { ...ls.events, leak: false } };
      else if (r.target === "power") ls = { ...ls, events: { ...ls.events, powerFailure: false } };
      else ls = { ...ls, failed: (ls.failed ?? []).filter((x) => x !== r.target) };
      log(s, "event", "ok", `Repair complete: ${r.target === "breach" ? "hull breach sealed" : r.target === "power" ? "power restored" : r.target === "leak" ? "chemical leak stopped" : SYSTEM_LABEL[r.target]}`);
    }
  }
  // M14: food, scheduled resupply (food, water top-up, spare kits, N2).
  if (ops) {
    // M15: food follows each person's activity and the ration; M14: the crew average.
    const used = Math.min(s.foodKg!, net ? (MISSION.ops.foodPerCrewKgDay * acts.reduce((t, a) => t + ACTIVITY_FACTOR[a], 0) / SCHEDULE_MEAN * (s.alloc?.ration ?? 1) * dt) / 86400 : (foodPerDay(h.crew) * dt) / 86400);
    s.foodKg = s.foodKg! - used;
    s.stats = { ...s.stats!, foodUsedKg: s.stats!.foodUsedKg + used };
    const n = s.resupplies ?? 0;
    if (ops.resupplyDays > 0 && opsT >= (n + 1) * ops.resupplyDays * 86400) {
      const food = foodPerDay(h.crew) * ops.resupplyDays, water = Math.max(0, h.crew * LS.waterPerCrewKgDay * LS.waterDaysInitial - ls.waterKg);
      s.foodKg += food; ls = { ...ls, waterKg: ls.waterKg + water };
      s.spares = (s.spares ?? 0) + MISSION.ops.resupplySpares; s.reserveN2Kg += h.crew * MISSION.ops.resupplyN2PerCrewKg; s.resupplies = n + 1;
      s.stats = { ...s.stats!, delivered: { foodKg: s.stats!.delivered.foodKg + food, waterKg: s.stats!.delivered.waterKg + water } };
      log(s, "event", "ok", `Resupply ${n + 1} delivered: ${Math.round(food)} kg food, ${Math.round(water)} kg water, ${MISSION.ops.resupplySpares} spare kits, ${h.crew * MISSION.ops.resupplyN2PerCrewKg} kg N₂`);
    }
  }
  s.ls = ls;
  // M14 standing order: free crew members start any needed repair themselves (same rules as a crew action).
  if (ops?.autoRepair && !s.evacuated) {
    const need = [...(ls.events.breach ? ["breach" as const] : []), ...(ls.events.powerFailure ? ["power" as const] : []), ...(ls.events.leak ? ["leak" as const] : []), ...(ls.failed ?? [])].filter((t) => !s.repairs.some((r) => r.target === t));
    for (const target of need) {
      if (!s.crew!.some((c) => !c.task && c.health > 0)) break;
      Object.assign(s, applyAction(m, s, { type: "repair", target }));
    }
    ls = s.ls!;
  }
  const rs = readings(ls, h, m.destination), st = overall(rs);
  if (st !== s.lastStatus) { log(s, "alert", st === "nominal" ? "ok" : st, `Life support ${st}${st === "nominal" ? "" : `: ${rs.filter((r) => r.status === st).map((r) => r.label.toLowerCase()).join(", ")}`}`); s.lastStatus = st; }
  s.opsSeconds += dt;
  if (st === "unsafe") s.unsafeSeconds += dt;
  const minOf = (cs: CrewMember[]) => Math.min(...cs.map((c) => c.health));
  const before = ops ? minOf(s.crew!) : s.health;
  if (ops) updateCrew(m, s, rs, ls, acts, dt, st, net, where);
  else s.health = Math.max(0, Math.min(100, s.health + (healthRatePerH(rs, ls, !!s.fire?.active, s.evacuated, limitsOf(m)) * dt) / 3600));
  const worst = ops ? minOf(s.crew!) : s.health; // M14: objectives and alerts use the worst crew member
  s.lowestHealth = Math.min(s.lowestHealth, worst);
  for (const lim of [MISSION.impaired, MISSION.critical]) if (before >= lim && worst < lim) log(s, "health", lim === MISSION.critical ? "unsafe" : "caution", `Crew health below ${lim} % (simulated)${ops ? `: ${s.crew!.filter((c) => c.health < lim).map((c) => c.name).join(", ")}` : ""}`);
  if (worst < MISSION.healthFloorObjective) setObjective(s, "health", "failed");
  if (s.emergency.triggered && !s.emergency.recoveredAt) {
    if (recovered(m, s, h)) { s.emergency = { ...s.emergency, recoveredAt: s.t }; setObjective(s, "recover", "met", `recovered after ${((s.t - s.emergency.at!) / 3600).toFixed(1)} h`); }
    else if (s.t - s.emergency.at! > MISSION.recoverWithinH * 3600) setObjective(s, "recover", "failed");
  }
  if (worst <= 0 && m.ops?.continueAfterLoss) {
    // M20 (stress test): record the loss once and keep simulating, so room conditions keep evolving.
    if (s.crewLostAt == null) { s.crewLostAt = s.t; log(s, "health", "unsafe", "Crew lost (simulated); the simulation continues for the stress test"); }
  } else if (worst <= 0) {
    s.outcome = "failed";
    for (const o of s.objectives) if (o.status === "pending") setObjective(s, o.id, "failed");
    log(s, "health", "unsafe", "Crew lost (simulated): mission failed");
  }
  // Trend samples.
  if (s.t >= s.nextSample) {
    const v = (k: string) => rs.find((r) => r.key === k)!.value;
    let hist = [...s.history, { t: s.t, o2: v("o2"), co2: v("co2"), pressure: v("pressure"), temp: v("temp"), water: v("water"), battery: v("power"), batteryKWh: ls.batteryKWh, available: SYSTEMS.filter((system) => isRunning(ls, system)).length, airlock: net?.airlocks?.[0] !== undefined && ls.air ? nodeValues(ls.air, net, net.airlocks[0]).total : undefined, health: Math.round(s.health * 10) / 10 }];
    // Keep the whole mission at a coarser spacing once the history is full.
    if (hist.length > MISSION.historyMax) { hist = hist.filter((_, i) => i % 2 === 0); s.sampleEvery *= 2; }
    s.history = hist;
    s.nextSample = s.t + s.sampleEvery;
  }
  return s;
}

// M15: the node a crew member is in (-1: outside at the exit). Repairs happen where the fault is; isolated rooms
// are avoided (the activity moves to another room of its type, else any open room, else the circulation).
export function crewNode(m: Pick<Mission, "layout">, s: Pick<MissionState, "stranded" | "evacuated" | "refuge"> & Partial<Pick<MissionState, "transit" | "t">>, c: CrewMember, i: number, a: Activity, ls: LsState | null): number {
  const net = netOf(m), air = ls?.air, ground = net.hall.get("ground")!;
  const stuck = s.stranded?.[c.id];
  if (stuck !== undefined) return stuck;
  const go = s.evacuated ? s.transit?.[c.id] : undefined; // M20: still walking out of the room they left from
  if (go && s.t !== undefined && s.t < go.until) return go.node;
  if (a === "sheltering" && s.evacuated) return -1;
  if (a === "repair" && c.task) {
    if (c.task === "breach" && air && air.breachAt !== null) return air.breachAt;
    if (c.task === "leak" && air && air.leakAt !== null) return air.leakAt;
    return c.task in SYSTEM_ROOM ? net.equipment[c.task as SystemKey] : net.equipment.o2Generator;
  }
  if (a === "sheltering" && s.refuge) return net.room.get(s.refuge) ?? ground;
  const closed = air?.closed ?? [], ok = (n: number) => !closed.includes(net.nodes[n].zoneId!);
  const type = ACTIVITY_ROOM[a], of0 = (type && net.byType[type]) || [];
  const of = closed.length ? of0.filter(ok) : of0, open = closed.length ? net.rooms.filter(ok) : net.rooms, pool = of.length ? of : open;
  return pool.length ? pool[i % pool.length] : ground;
}
// Which crew could not reach the exterior exit from where they are (M15): rooms without an egress route.
const egressCache = new WeakMap<HabitatScenario, { zones: Set<string>; floors: Set<string> }>();
function unreachable(layout: HabitatScenario) {
  let e = egressCache.get(layout);
  if (!e) {
    const analysis = layout.modules?.length ? analyseModuleEgress(layout, undefined, false) : new Map([[CORE, analyseBuildingEgress(layout)]]);
    e = { zones: new Set(), floors: new Set() };
    for (const [moduleId, building] of analysis) {
      for (const u of building.unreachable) e.zones.add(u.zoneId);
      for (const [floorId, floor] of building.floors) if (!floor.anyDist.some(Number.isFinite)) e.floors.add(moduleFloorId(moduleId, floorId));
    }
    egressCache.set(layout, e);
  }
  return e;
}

// M20: walking time to the exterior exit per room (egress engine, includes stairs) and the shortest per storey
// (for crew in a storey's circulation space). Cached per layout snapshot.
const timeCache = new WeakMap<HabitatScenario, Map<Assumptions, { zones: Map<string, number>; floors: Map<string, number> }>>();
function routeTimes(layout: HabitatScenario, a: Assumptions = ASSUMPTIONS) {
  let byA = timeCache.get(layout);
  if (!byA) timeCache.set(layout, (byA = new Map()));
  let t = byA.get(a);
  if (!t) {
    const b = analyseBuildingEgress(layout, a), zones = new Map<string, number>(), floors = new Map<string, number>();
    for (const [fid, eg] of b.floors) for (const r of eg.routes) { zones.set(r.zoneId, r.timeS); floors.set(fid, Math.min(floors.get(fid) ?? Infinity, r.timeS)); }
    byA.set(a, (t = { zones, floors }));
  }
  return t;
}

// Where a crew member is (M14): the room for the activity; a repair happens in the room holding the equipment.
export const crewRoom = (m: Pick<Mission, "layout" | "ops" | "state">, c: CrewMember, i: number, a: Activity) => m.ops?.spatial ? spatialRoom(m, c, i, a) : roomFor(m.layout, a, i, a === "repair" && c.task ? (c.task in SYSTEM_ROOM ? SYSTEM_ROOM[c.task as SystemKey] : "storage") : null);
// M15 shape of crewRoom (zoneId "": the storey's circulation).
function spatialRoom(m: Pick<Mission, "layout" | "state">, c: CrewMember, i: number, a: Activity): { zoneId: string; floorId: string } | null {
  const n = crewNode(m, m.state, c, i, a, m.state.ls), net = netOf(m);
  return n < 0 ? null : { zoneId: net.nodes[n].zoneId ?? "", floorId: net.nodes[n].floorId };
}
// M14: per-member fatigue and simulated health. Environmental exposure is shared (one lumped atmosphere);
// smoke harms fully on the burning storey and at a third elsewhere; no food harms slowly.
// M15 (net given): exposure is each person's own room (smoke and chemicals are the room's contaminants);
// outside at the exit nobody is exposed; repairs of a breach or leak are done in suits (no exposure).
function updateCrew(m: Mission, s: MissionState, rs: Reading[], ls: LsState, acts: Activity[], dt: number, st: Status, net: Network | null = null, where: number[] = []) {
  const L = limitsOf(m), base = healthRatePerH(rs, ls, false, s.evacuated, L), hrs = dt / 3600, O = MISSION.ops;
  const crewH = { ...s.stats!.crewH };
  s.shelterS = s.evacuated ? (s.shelterS ?? 0) + dt : 0;
  const byNode = new Map<number, number>();
  const rateAt = (n: number) => {
    let r = byNode.get(n);
    if (r === undefined) { const nr = nodeReadings(ls.air!, net!, n, L); r = healthRatePerH(nr, ls, nr[4].status === "unsafe", false, L); byNode.set(n, r); }
    return r;
  };
  const perCrew = net ? { ...s.stats!.perCrew } : null;
  s.crew = s.crew!.map((c, i) => {
    const a = acts[i];
    crewH[a] = (crewH[a] ?? 0) + hrs;
    let extra = 0, own = base;
    if (net) {
      const n = where[i], suit = c.task === "breach" || c.task === "leak";
      own = n < 0 || suit ? 0 : rateAt(n);
      const f = ACTIVITY_FACTOR[a] / SCHEDULE_MEAN, u = perCrew![c.id] ?? { foodKg: 0, waterKg: 0, o2Kg: 0 };
      perCrew![c.id] = { foodKg: u.foodKg + (s.foodKg! > 0 ? (O.foodPerCrewKgDay * f * (s.alloc?.ration ?? 1) * dt) / 86400 : 0), waterKg: u.waterKg + (LS.waterPerCrewKgDay * f * dt) / 86400, o2Kg: u.o2Kg + (n >= 0 ? (LS.o2PerCrewKgDay * f * dt) / 86400 : 0) };
    } else if (!s.evacuated && s.fire?.active) extra += MISSION.harm.smoke * (crewRoom(m, c, i, a)?.floorId === s.fire.floorId ? 1 : O.smokeElsewhere);
    if ((s.foodKg ?? 1) <= 0) extra += O.noFood;
    if (s.evacuated && !(net && s.stranded?.[c.id] !== undefined) && (s.shelterS ?? 0) > O.shelterH * 3600) extra += O.shelterHarm;
    const rate = extra > 0 ? Math.min(own, 0) - extra : own;
    const tired = net && (s.alloc?.ration ?? 1) < 1 && a !== "sleep" ? MISSION.spatial.rationFatiguePerH : 0;
    return { ...c, health: Math.max(0, Math.min(100, c.health + rate * hrs)), fatigue: Math.max(0, Math.min(100, c.fatigue + (fatigueRate(a) + tired) * hrs)) };
  });
  if (perCrew) s.stats = { ...s.stats!, perCrew };
  s.health = s.crew.reduce((t, c) => t + c.health, 0) / s.crew.length;
  const v = (k: string) => rs.find((r) => r.key === k)!.value, pk = s.stats!.peaks;
  s.stats = { ...s.stats!, crewH, cautionS: s.stats!.cautionS + (st === "caution" ? dt : 0), peaks: { o2Min: Math.min(pk.o2Min, v("o2")), co2Max: Math.max(pk.co2Max, v("co2")), pressureMin: Math.min(pk.pressureMin, v("pressure")), tempMin: Math.min(pk.tempMin, v("temp")), tempMax: Math.max(pk.tempMax, v("temp")) } };
}

function finish(s: MissionState, h: Habitat, env: Destination): MissionState {
  s.outcome = "complete";
  const ls = s.ls;
  setObjective(s, "survive", (s.crew ? Math.min(...s.crew.map((c) => c.health)) : s.health) > 0 ? "met" : "failed");
  if (s.objectives.find((o) => o.id === "health")!.status === "pending") setObjective(s, "health", "met");
  const share = s.opsSeconds ? 1 - s.unsafeSeconds / s.opsSeconds : 1;
  setObjective(s, "nominal", share >= 0.9 ? "met" : "failed", `${Math.round(share * 1000) / 10} % of operations without an unsafe reading`);
  if (ls) {
    const waterDays = ls.waterKg / (h.crew * LS.waterPerCrewKgDay * (1 - LS.recyclerRecovery));
    const foodDays = s.foodKg !== undefined ? s.foodKg / foodPerDay(h.crew) : Infinity;
    setObjective(s, "reserves", waterDays >= 3 && foodDays >= 3 && ls.batteryKWh / batteryCapacity(h, env) >= 0.2 ? "met" : "failed", `water ${Math.round(waterDays * 10) / 10} days${s.foodKg !== undefined ? `, food ${Math.round(foodDays * 10) / 10} days` : ""}, battery ${Math.round((ls.batteryKWh / batteryCapacity(h, env)) * 100)} %`);
  }
  if (s.objectives.find((o) => o.id === "recover")?.status === "pending") setObjective(s, "recover", "failed");
  log(s, "phase", "ok", `Mission complete: ${s.objectives.filter((o) => o.status === "met").length}/${s.objectives.length} objectives met`);
  return s;
}

// Advance by `seconds` of mission time: whole fixed steps only (the remainder is carried to the next call).
// Phases without a habitat (launch, transit, arrival) are skipped in one jump: nothing is consumed there.
export function advanceMission(m: Mission, s: MissionState, seconds: number): MissionState {
  if (s.outcome !== "running") return s; // a finished mission no longer changes
  let x: MissionState = { ...s, carry: s.carry + seconds };
  while (x.carry >= MISSION.stepS - 1e-9 && x.outcome === "running") {
    const ph = phaseAt(m, x.t + MISSION.stepS);
    if (ph !== "operations" && ph !== "complete") {
      const end = timeline(m).find((p) => p.kind === ph)!.end;
      const jump = Math.min(Math.floor((end - x.t) / MISSION.stepS), Math.floor(x.carry / MISSION.stepS)) * MISSION.stepS;
      if (jump > MISSION.stepS) { x = stepMission(m, { ...x, t: x.t + jump - MISSION.stepS }, MISSION.stepS); x.carry -= jump; continue; }
    }
    x = stepMission(m, x, MISSION.stepS);
    x.carry -= MISSION.stepS;
  }
  return x.outcome === "running" ? x : { ...x, carry: 0 }; // a finished mission keeps no leftover time
}

// CREW ACTIONS (applied between steps; logged).
export type MissionAction =
  | { type: "toggle"; system: SystemKey } | { type: "setpoint"; c: number } | { type: "release-o2" } | { type: "repressurize" }
  | { type: "repair"; target: RepairTarget; crewId?: string } | { type: "suppress-fire" } | { type: "evacuate" } | { type: "return" }
  // M15 (spatial only): close/reopen a room's door and dampers or a vertical hatch; shelter the crew in a room (null: end); priorities.
  | { type: "isolate"; ref: string } | { type: "shelter"; zoneId: string | null } | { type: "allocate"; alloc: Partial<Alloc> }
  // M18 (room-level missions): switch one room's (or air shaft's) ventilation unit; airlock hatches (physics
  // missions); controlled experiments: start or seal a hull breach in a room, cut or restore power generation.
  | { type: "vent"; ref: string } | { type: "airlock"; exitId: string; hatch: "inner" | "outer"; open: boolean }
  | { type: "experiment"; event: "breach"; on: true; zoneId: string; cm2: number } | { type: "experiment"; event: "breach"; on: false } | { type: "experiment"; event: "power"; on: boolean };

export function applyAction(m: Mission, s0: MissionState, a: MissionAction, evacuationS: number | null = null): MissionState {
  const s: MissionState = { ...s0 };
  if (!s.ls || s.outcome !== "running") return s0;
  const ls = { ...s.ls, systems: { ...s.ls.systems }, events: { ...s.ls.events } };
  switch (a.type) {
    case "toggle": ls.systems[a.system] = !ls.systems[a.system]; log(s, "action", "info", `${SYSTEM_LABEL[a.system]} switched ${ls.systems[a.system] ? "on" : "off"}`); break;
    case "setpoint": ls.setpointC = a.c; log(s, "action", "info", `Thermal set point ${a.c} °C`); break;
    case "release-o2": if (ls.reserveO2Kg > 0) { ls.events.releasing = true; log(s, "action", "info", "Emergency O₂ release started"); } break;
    case "repressurize": if (s.reserveN2Kg > 0 && !ls.events.breach) { s.repressurizing = true; log(s, "action", "info", "Repressurisation from the N₂ reserve started"); } else log(s, "action", "caution", ls.events.breach ? "Cannot repressurise: seal the breach first" : "Cannot repressurise: N₂ reserve empty"); break;
    case "repair": {
      const needed = a.target === "breach" ? ls.events.breach : a.target === "power" ? ls.events.powerFailure : a.target === "leak" ? !!ls.events.leak : (ls.failed ?? []).includes(a.target);
      if (!needed || s.repairs.some((r) => r.target === a.target)) return s0;
      const what = a.target === "breach" ? "hull breach" : a.target === "power" ? "power system" : a.target === "leak" ? "chemical leak" : SYSTEM_LABEL[a.target];
      if (m.ops && s.crew) {
        // M14: a free crew member does the work (chosen one, else the fastest and least tired); uses a spare kit.
        const free = s.crew.filter((c) => !c.task && c.health > 0 && (!a.crewId || c.id === a.crewId));
        const c = [...free].sort((x, y) => efficiency(y) - efficiency(x) || x.fatigue - y.fatigue)[0];
        if (s.evacuated || !c) { log(s, "action", "caution", `Cannot start repair of the ${what}: ${s.evacuated ? "crew evacuated" : "no crew member available"}`); return s; }
        const spare = (s.spares ?? 0) > 0, workH = MISSION.repairH[a.target] * (spare ? 1 : MISSION.ops.improviseFactor);
        s.spares = (s.spares ?? 0) - (spare ? 1 : 0);
        s.stats = { ...s.stats!, sparesUsed: s.stats!.sparesUsed + (spare ? 1 : 0) };
        s.crew = s.crew.map((x) => (x.id === c.id ? { ...x, task: a.target } : x));
        s.repairs = [...s.repairs, { target: a.target, doneAt: s.t + (workH / efficiency(c)) * 3600, crewId: c.id, workH, doneH: 0 }];
        log(s, "action", "info", `Repair started: ${what} by ${c.name} (${workH} crew-hours${spare ? ", 1 spare kit" : ", no spare kit: improvised"})`);
        break;
      }
      s.repairs = [...s.repairs, { target: a.target, doneAt: s.t + MISSION.repairH[a.target] * 3600 }];
      log(s, "action", "info", `Repair started: ${what} (${MISSION.repairH[a.target]} h)`);
      break;
    }
    case "suppress-fire": if (s.fire?.active && s.fire.outAt === null) { s.fire = { ...s.fire, outAt: s.t + MISSION.fire.suppressS }; log(s, "action", "info", "Fire suppression activated"); } else return s0; break;
    case "evacuate": if (!s.evacuated) {
      // M15: only crew whose room has an egress route reach the exit; the others stay where they are.
      let stuck = "";
      if (m.ops?.spatial && s.crew) {
        const net = netOf(m), u = unreachable(m.layout), hour = hourOf(ls), stranded: Record<string, number> = {};
        s.crew.forEach((c, i) => { const n = crewNode(m, s, c, i, activityOf(c, hour, false, !!s.refuge), ls), nd = net.nodes[n]; if (nd && ((nd.zoneId && u.zones.has(nd.zoneId)) || u.floors.has(nd.floorId))) stranded[c.id] = n; });
        // M20: with evacTransit, each person reaches the exit after the response time, their own route's walking
        // time and the exit queue (egress engine and its assumptions); until then they are exposed in their room.
        if (m.ops.evacTransit) {
          const times = routeTimes(m.layout, assumptionsOf(m)), leaving = s.crew.map((c, i) => ({ c, n: crewNode(m, s, c, i, activityOf(c, hour, false, !!s.refuge), ls) })).filter((x) => !(x.c.id in stranded));
          const walk = (n: number) => { const nd = net.nodes[n]; return nd?.zoneId ? times.zones.get(nd.zoneId) ?? 0 : times.floors.get(nd?.floorId ?? "") ?? 0; };
          leaving.sort((x, y) => walk(x.n) - walk(y.n) || x.c.id.localeCompare(y.c.id));
          s.transit = Object.fromEntries(leaving.map((x, k) => [x.c.id, { node: x.n, until: s.t + assumptionsOf(m).responseTime + walk(x.n) + k * assumptionsOf(m).exitHeadway }]));
        }
        s.stranded = stranded; s.refuge = null;
        const names = s.crew.filter((c) => c.id in stranded).map((c) => `${c.name} (${net.nodes[stranded[c.id]].name})`);
        if (names.length) stuck = `; no route to the exit for ${names.join(", ")}: they stay where they are`;
      }
      s.evacuated = true; log(s, "action", "caution", `Crew evacuating to the exit${evacuationS !== null ? ` (evacuation model estimate ${Math.round(evacuationS)} s)` : ""}${stuck}`);
    } else return s0; break;
    case "return": if (s.evacuated && !s.fire?.active) { s.evacuated = false; if (s.stranded) s.stranded = {}; if (s.transit) s.transit = {}; log(s, "action", "info", "Crew back inside the habitat"); } else return s0; break;
    case "isolate": {
      if (!m.ops?.spatial || !ls.air) return s0;
      const net = netOf(m), ids = net.refs.get(a.ref);
      if (!ids) return s0;
      const closing = !ls.air.closed.includes(a.ref), name = net.links[ids[0]].name;
      ls.air = { ...ls.air, closed: closing ? [...ls.air.closed, a.ref] : ls.air.closed.filter((x) => x !== a.ref) };
      if (closing) s.stats = { ...s.stats!, isolations: (s.stats!.isolations ?? 0) + 1 };
      log(s, "action", closing ? "caution" : "info", closing ? `Isolated ${name}: ${net.links[ids[0]].kind === "door" ? "door and ventilation dampers" : "hatches"} closed` : `Reopened ${name}`);
      break;
    }
    case "shelter": {
      if (!m.ops?.spatial || s.evacuated || (a.zoneId ?? null) === (s.refuge ?? null)) return s0;
      const net = netOf(m);
      if (a.zoneId !== null && !net.room.has(a.zoneId)) return s0;
      s.refuge = a.zoneId;
      log(s, "action", "info", a.zoneId ? `Crew sheltering in ${net.nodes[net.room.get(a.zoneId)!].name}` : "Crew back to the normal schedule");
      break;
    }
    case "allocate": {
      if (!m.ops?.spatial) return s0;
      const al = { ...(s.alloc ?? DEFAULT_ALLOC), ...a.alloc };
      if (JSON.stringify(al) === JSON.stringify(s.alloc ?? DEFAULT_ALLOC)) return s0;
      s.alloc = al;
      ls.shedOrder = al.power === "thermal" ? SHED_THERMAL : undefined;
      ls.waterFloorKg = al.water === "crew" ? m.crew * LS.waterPerCrewKgDay * MISSION.spatial.waterFloorDays : undefined;
      log(s, "action", "info", `Priorities: water ${al.water === "crew" ? "kept for the crew (O₂ generation stops below 3 days of water)" : "for O₂ generation first"} · power ${al.power === "thermal" ? "protects temperature" : "protects air"} · food ration ${al.ration * 100} %`);
      break;
    }
    case "vent": {
      if (!m.ops?.spatial || !ls.air) return s0;
      const net = netOf(m), ids = net.refs.get(a.ref);
      if (!ids || !net.links[ids[0]].duct) return s0;
      const off = !(ls.air.ventOff ?? []).includes(a.ref);
      ls.air = { ...ls.air, ventOff: off ? [...(ls.air.ventOff ?? []), a.ref] : ls.air.ventOff!.filter((x) => x !== a.ref) };
      log(s, "action", off ? "caution" : "info", `Ventilation unit ${off ? "off" : "on"}: ${net.links[ids[0]].name}${off ? " (no duct exchange; air moves only through an open door)" : ""}`);
      break;
    }
    case "airlock": {
      const net = netOf(m), node = net.airlocks?.find((i) => net.nodes[i].exitId === a.exitId);
      if (!ls.air || node === undefined || hatchOpen(ls.air, a.exitId, a.hatch) === a.open) return s0;
      const other = a.hatch === "inner" ? "outer" : "inner", name = net.nodes[node].name;
      // Interlock: never both hatches open (that would vent the habitat through the airlock).
      if (a.open && hatchOpen(ls.air, a.exitId, other)) { log(s, "action", "caution", `${name}: interlock, close the ${other} hatch first`); break; }
      const p = nodeValues(ls.air, net, node).total;
      ls.air = { ...ls.air, locks: { ...ls.air.locks, [a.exitId]: { inner: false, outer: false, ...ls.air.locks?.[a.exitId], [a.hatch]: a.open } } };
      log(s, "action", "info", `${name}: ${a.hatch} hatch ${a.open ? "opened" : "closed"} (airlock at ${p.toFixed(1)} kPa)`);
      break;
    }
    case "experiment": {
      if (!m.ops?.spatial || !ls.air) return s0;
      const net = netOf(m);
      if (a.event === "power") {
        if (ls.events.powerFailure === a.on) return s0;
        ls.events.powerFailure = a.on;
        if (!a.on) s.repairs = s.repairs.filter((r) => r.target !== "power");
        log(s, "action", a.on ? "caution" : "info", a.on ? "Experiment: power generation cut (running on battery)" : "Experiment: power generation restored");
      } else if (a.on) {
        const n = net.room.get(a.zoneId);
        if (n === undefined || ls.events.breach || !(a.cm2 > 0 && a.cm2 <= 100)) return s0;
        ls.events.breach = true;
        ls.air = { ...ls.air, breachAt: n, breachCm2: a.cm2 };
        log(s, "alert", "unsafe", `Experiment: hull breach of ${a.cm2} cm² in ${net.nodes[n].name}`);
      } else {
        if (!ls.events.breach) return s0;
        ls.events.breach = false;
        s.repairs = s.repairs.filter((r) => r.target !== "breach");
        if (s.crew) { const busy = new Set(s.repairs.map((r) => r.crewId)); s.crew = s.crew.map((c) => (c.task === "breach" && !busy.has(c.id) ? { ...c, task: null } : c)); }
        log(s, "action", "info", "Experiment: hull breach sealed (patch)");
      }
      break;
    }
  }
  s.ls = ls;
  return s;
}

// Shortage predictions for the dashboard: days of each reserve at the current net use.
export function reserves(m: Mission, s: MissionState) {
  if (!s.ls) return null;
  const h = habitatFor(m), ls = s.ls;
  const netWater = h.crew * LS.waterPerCrewKgDay * (ls.systems.recycler && !ls.shed.includes("recycler") && !(ls.failed ?? []).includes("recycler") ? 1 - LS.recyclerRecovery : 1);
  return {
    waterDays: ls.waterKg / netWater,
    reserveO2Hours: ls.reserveO2Kg / ((h.crew * LS.o2PerCrewKgDay) / 24), // crew breathing only on the reserve
    reserveN2Kg: s.reserveN2Kg,
    foodDays: s.foodKg !== undefined ? s.foodKg / foodPerDay(h.crew) : null, spares: s.spares ?? null, // M14
    batteryHoursAtLoad: null as number | null,
    opsDaysLeft: Math.max(0, (missionEnd(m) - s.t) / 86400),
  };
}

// 3D markers for mission events: fire (room), failed equipment (its room type), breach (a hull point).
// Crew markers (M16) also carry who and what, so 3D can draw a figure in the right posture.
export type Marker = { kind: "fire" | "failure" | "breach" | "crew" | "leak"; floorId: string; x: number; y: number; label: string; health?: number; crew?: { id: string; name: string; role: CrewMember["role"]; activity: Activity; fatigue: number; outside: boolean; room: string | null } };
export function missionMarkers(m: Mission): Marker[] {
  const s = m.state, out: Marker[] = [];
  if (!s.ls) return out;
  if (m.ops?.spatial && s.ls.air) return spatialMarkers(m);
  const centre = (zoneId: string) => { const z = allZones(m.layout).find((q) => q.id === zoneId)!; return { x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 }; };
  if (s.fire?.active) out.push({ kind: "fire", floorId: s.fire.floorId, ...centre(s.fire.zoneId), label: "FIRE" });
  for (const k of s.ls.failed ?? []) {
    const z = allZones(m.layout).find((q) => q.type === SYSTEM_ROOM[k]);
    const at = z ? centre(z.id) : { x: m.layout.habitat.width / 2, y: m.layout.habitat.length / 2 };
    out.push({ kind: "failure", floorId: z ? floorOfZone(m.layout, z.id)! : "ground", ...at, label: `FAILED: ${SYSTEM_LABEL[k]}` });
  }
  if (s.ls.events.breach) {
    const rnd = prng(m.seed + 1), side = Math.floor(rnd() * 4), f = 0.2 + rnd() * 0.6, v = floorScenario(m.layout, "ground").habitat;
    const p = [{ x: f * v.width, y: 0 }, { x: v.width, y: f * v.length }, { x: f * v.width, y: v.length }, { x: 0, y: f * v.length }][side];
    out.push({ kind: "breach", floorId: "ground", ...p, label: "BREACH" });
  }
  // M14: crew members in their current room (spread on a small grid inside it), or at the exit when evacuated.
  const hour = hourOf(s.ls), perZone = new Map<string, number>();
  (s.crew ?? []).forEach((c, i) => {
    const a = activityOf(c, hour, s.evacuated), room = crewRoom(m, c, i, a);
    const label = `${c.name}: ${a}`;
    const who = (outside: boolean, roomName: string | null) => ({ id: c.id, name: c.name, role: c.role, activity: a, fatigue: Math.round(c.fatigue), outside, room: roomName });
    if (!room) { const e = m.layout.exits[0]?.position ?? { x: 0, y: 0 }; out.push({ kind: "crew", floorId: "ground", x: e.x, y: e.y, label, health: Math.round(c.health), crew: who(true, null) }); return; }
    const k = perZone.get(room.zoneId) ?? 0, z = allZones(m.layout).find((q) => q.id === room.zoneId)!;
    perZone.set(room.zoneId, k + 1);
    out.push({ kind: "crew", floorId: room.floorId, x: z.rect.x + z.rect.width * (0.3 + 0.2 * (k % 3)), y: z.rect.y + z.rect.length * (0.35 + 0.3 * (Math.floor(k / 3) % 2)), label, health: Math.round(c.health), crew: who(false, z.name) });
  });
  return out;
}
// M15 markers: events in the room where they happen, crew in the node they are in.
function spatialMarkers(m: Mission): Marker[] {
  const s = m.state, ls = s.ls!, air = ls.air!, net = netOf(m), out: Marker[] = [];
  const at = (n: number) => ({ floorId: net.nodes[n].floorId, x: net.nodes[n].x, y: net.nodes[n].y });
  if (s.fire?.active) out.push({ kind: "fire", ...at(net.room.get(s.fire.zoneId)!), label: "FIRE" });
  for (const k of ls.failed ?? []) out.push({ kind: "failure", ...at(net.equipment[k]), label: `FAILED: ${SYSTEM_LABEL[k]}` });
  if (ls.events.breach && air.breachAt !== null) out.push({ kind: "breach", ...at(air.breachAt), label: `BREACH: ${net.nodes[air.breachAt].name}` });
  if (ls.events.leak && air.leakAt !== null) out.push({ kind: "leak", ...at(air.leakAt), label: `LEAK: ${net.nodes[air.leakAt].name}` });
  const hour = hourOf(ls), per = new Map<number, number>(), e = m.layout.exits[0]?.position ?? { x: 0, y: 0 };
  (s.crew ?? []).forEach((c, i) => {
    const a = activityOf(c, hour, s.evacuated, !!s.refuge), n = crewNode(m, s, c, i, a, ls), label = `${c.name}: ${a}`;
    const who = (outside: boolean, room: string | null) => ({ id: c.id, name: c.name, role: c.role, activity: a, fatigue: Math.round(c.fatigue), outside, room });
    if (n < 0) { out.push({ kind: "crew", floorId: "ground", x: e.x, y: e.y, label, health: Math.round(c.health), crew: who(true, null) }); return; }
    const k = per.get(n) ?? 0, nd = net.nodes[n], z = nd.zoneId ? allZones(m.layout).find((q) => q.id === nd.zoneId)!.rect : { x: nd.x - 1.5, y: nd.y - 1.5, width: 3, length: 3 };
    per.set(n, k + 1);
    out.push({ kind: "crew", floorId: nd.floorId, x: z.x + z.width * (0.3 + 0.2 * (k % 3)), y: z.y + z.length * (0.35 + 0.3 * (Math.floor(k / 3) % 2)), label, health: Math.round(c.health), crew: who(false, nd.name) });
  });
  return out;
}
// M15: per-room conditions for the dashboard and 3D (habitable = not isolated).
export type RoomState = { node: number; zoneId: string | null; floorId: string; name: string; kind: "room" | "hall" | "airlock"; values: NodeValues; status: Status; worst: string[]; isolated: boolean; crew: number;
  ventOff?: boolean; exitId?: string; hatches?: { inner: boolean; outer: boolean } }; // M18
export function roomStates(m: Mission): RoomState[] {
  const s = m.state, air = s.ls?.air;
  if (!m.ops?.spatial || !air || !s.ls) return [];
  const net = netOf(m), hour = hourOf(s.ls), count = net.nodes.map(() => 0);
  (s.crew ?? []).forEach((c, i) => { const n = crewNode(m, s, c, i, activityOf(c, hour, s.evacuated, !!s.refuge), s.ls); if (n >= 0) count[n]++; });
  return net.nodes.map((nd, i) => {
    const v = nodeValues(air, net, i), st = nodeStatus(v, limitsOf(m));
    const worst = (["o2", "co2", "pressure", "temp", "tox"] as const).filter((k) => st[k] === st.status && st.status !== "nominal");
    const r: RoomState = { node: i, zoneId: nd.zoneId, floorId: nd.floorId, name: nd.name, kind: nd.kind, values: v, status: st.status, worst, isolated: isIsolated(air, net, i), crew: count[i] };
    if (nd.zoneId && air.ventOff?.includes(nd.zoneId)) r.ventOff = true;
    if (nd.exitId) { r.exitId = nd.exitId; r.hatches = { inner: hatchOpen(air, nd.exitId, "inner"), outer: hatchOpen(air, nd.exitId, "outer") }; }
    return r;
  });
}
// M16: air flowing through every link (same numbers as the step): from node a's centre to node b's centre
// via the link's door/hatch points; dir +1 = towards b (higher pressure at a), −1 = towards a, 0 = mixing only.
export function airFlows(m: Mission) {
  const ls = m.state.ls, air = ls?.air;
  if (!m.ops?.spatial || !ls || !air) return [];
  const net = netOf(m), fans = isRunning(ls, "fans");
  return net.links.map((l, k) => {
    const f = linkFlow(air, net, k, fans), A = net.nodes[l.a], B = net.nodes[l.b];
    return { ref: l.ref, name: l.name, from: l.a, to: l.b, kind: l.kind, open: l.kind === "airlock" ? hatchOpen(air, A.exitId!, "inner") : !air.closed.includes(l.ref), q: f.q, dir: Math.abs(f.dp) < 0.05 ? 0 : f.dp > 0 ? 1 : -1, a: { floorId: A.floorId, x: A.x, y: A.y }, b: { floorId: B.floorId, x: B.x, y: B.y }, via: l.at };
  });
}
// M15: ventilation links for 3D (door and hatch positions, open or isolated, ducted or natural only).
export function airLinks(m: Mission) {
  const air = m.state.ls?.air;
  if (!m.ops?.spatial || !air) return [];
  const net = netOf(m), fans = !!m.state.ls && m.state.ls.systems.fans && !m.state.ls.shed.includes("fans") && !(m.state.ls.failed ?? []).includes("fans");
  return net.links.flatMap((l) => l.at.map((p) => ({ ...p, ref: l.ref, kind: l.kind, open: l.kind === "airlock" ? hatchOpen(air, net.nodes[l.a].exitId!, "inner") : !air.closed.includes(l.ref), ducted: l.duct && fans && !air.ventOff?.includes(l.ref) })));
}
export const missionStatus = (m: Mission): Status => (m.state.ls ? overall(readings(m.state.ls, habitatFor(m), m.destination)) : "nominal");
