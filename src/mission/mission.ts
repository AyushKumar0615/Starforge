import { allZones, floorOfZone, floorScenario } from "../domain/building";
import type { HabitatScenario, ZoneType } from "../domain/types";
import { prng } from "../optimize/prng";
import { habitatOf, initialState, LS, overall, pressures, readings, step, SYSTEM_LABEL, SYSTEMS, batteryCapacity, generationKW, hourOf, loadKW, type Environment, type Habitat, type LsState, type Reading, type Status, type SystemKey } from "../sim/lifeSupport";
import { activityOf, efficiency, fatigueRate, metabolicFactor, roomFor, roster, type Activity, type CrewMember, type Shifts } from "./crew";

// MISSION SIMULATION (M13, pure, deterministic). A mission wraps the M12 life-support model in a timeline
// (launch → transit → landing/docking → habitat operations), a seeded emergency scenario with recovery
// actions, a SIMULATED crew-health score, objectives and an event log. Everything is plain data (saved as
// JSON) and advanced only in whole fixed steps, so the same actions at the same mission times always give
// the same result, whatever the playback speed and however often it was saved and resumed.
// All coefficients are PROTOTYPE ASSUMPTIONS for plausible orders of magnitude, not mission-design data,
// and crew health is a game-style exposure score, not a medical model.

export type Destination = Environment; // "lunar" | "mars" | "orbit"
export const DESTINATION_LABEL: Record<Destination, string> = { lunar: "Lunar surface", mars: "Mars surface", orbit: "Low orbit" };
export type ScenarioKind = "none" | "breach" | "power" | "o2" | "malfunction" | "fire";
export const SCENARIO_LABEL: Record<ScenarioKind, string> = { none: "No emergency", breach: "Hull breach", power: "Power failure", o2: "Oxygen depletion", malfunction: "Equipment malfunction", fire: "Fire and evacuation" };
export type PhaseKind = "launch" | "transit" | "arrival" | "operations" | "complete";
export const PHASE_LABEL: Record<PhaseKind, string> = { launch: "Launch", transit: "Transit", arrival: "Landing / docking", operations: "Habitat operations", complete: "Mission complete" };

export const MISSION = {
  stepS: LS.stepS,
  launchH: 6, arrivalH: 3, transitDays: { lunar: 3, mars: 180, orbit: 0.25 } as Record<Destination, number>,
  opsStartHour: 6, // local time when the habitat is activated
  historyEveryS: 1800, historyMax: 1500,
  // Crew health (simulated exposure score, % per hour of exposure). Only UNSAFE conditions harm; caution
  // conditions neither harm nor allow recovery; all-nominal recovers slowly.
  harm: { o2: [[16, 8]], co2: [[1.0, 6]], pressure: [[70, 20]], tempUnsafe: 5, tempCaution: 0, noWater: 2, smoke: 15 } as const,
  recoveryPerH: 1, impaired: 70, critical: 30, healthFloorObjective: 50,
  // Emergencies (illustrative): fire heat and combustion, repair times, reserves.
  fire: { heatW: 20_000, o2KgPerH: 2, co2KgPerKgO2: 44 / 32, extinguishBelowKPa: 15, suppressS: 120 },
  repairH: { o2Generator: 4, scrubber: 4, fans: 2, thermal: 3, recycler: 3, breach: 2, power: 3 } as Record<SystemKey | "breach" | "power", number>,
  reserveN2PerCrewKg: 15, repressKgPerMin: 1,
  o2ScenarioWaterLeft: 0.2,
  recoverWithinH: 24,
  // M14 operations (prototype assumptions): food, spares, random failures, fire damage, resupply.
  ops: { foodPerCrewKgDay: 1.8, foodMarginDays: 10, mtbfDays: 120, improviseFactor: 3, fireDamageS: 1800, smokeElsewhere: 1 / 3, noFood: 0.5, resupplySpares: 2, resupplyN2PerCrewKg: 5, shelterH: 12, shelterHarm: 5 }, // shelter: suit supplies at the exit last ~12 h
};
const M_N2 = 0.028, M_O2 = 0.032, M_CO2 = 0.044;

export type Objective = { id: "survive" | "health" | "nominal" | "reserves" | "recover"; label: string; status: "pending" | "met" | "failed"; detail: string };
export type LogEntry = { t: number; kind: "phase" | "alert" | "event" | "action" | "objective" | "health"; severity: "info" | "caution" | "unsafe" | "ok"; text: string };
export type Sample = { t: number; o2: number; co2: number; pressure: number; temp: number; water: number; battery: number; health: number };
export type Repair = { target: SystemKey | "breach" | "power"; doneAt: number; crewId?: string; workH?: number; doneH?: number }; // M14: crew-hours of work (doneAt = estimate)
export type Fire = { zoneId: string; floorId: string; active: boolean; outAt: number | null; burnS?: number; damaged?: boolean };
// M14 operations settings; a mission without `ops` (every M13 mission) runs the M13 model unchanged.
export type Ops = { shifts: Shifts; resupplyDays: number; failures: boolean; spares: number; autoRepair?: boolean }; // autoRepair: standing order, free crew start repairs themselves
export type PlannedFailure = { atHour: number; system: SystemKey };
export type Stats = { cautionS: number; foodUsedKg: number; energyInKWh: number; energyOutKWh: number; crewH: Partial<Record<Activity, number>>; repairsDone: number; sparesUsed: number; failures: number; delivered: { foodKg: number; waterKg: number }; peaks: { o2Min: number; co2Max: number; pressureMin: number; tempMin: number; tempMax: number } };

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
};
export type Mission = {
  id: string; name: string; createdAt: string; updatedAt: string;
  destination: Destination; crew: number; durationDays: number; seed: number;
  emergency: { kind: ScenarioKind; atHour: number }; // hours into habitat operations
  layoutName: string; layout: HabitatScenario; // snapshot, so the mission is self-contained and reproducible
  ops?: Ops; plan?: PlannedFailure[]; // M14
  state: MissionState;
};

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

export const habitatFor = (m: Pick<Mission, "layout" | "crew">): Habitat => ({ ...habitatOf(m.layout), crew: m.crew });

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
const recoverWhat = (k: ScenarioKind) => ({ none: "", breach: "seal the breach and repressurise above 90 kPa", power: "restore power", o2: "repair the O₂ generator and bring O₂ back above 19 kPa", malfunction: "repair the failed equipment", fire: "put the fire out, with the crew safe" }[k]);

export type NewMission = { id: string; name: string; layout: HabitatScenario; destination: Destination; crew: number; durationDays: number; emergency: { kind: ScenarioKind; atHour: number }; seed: number; now: string; ops?: Ops };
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
  const m: Mission = { id: p.id, name: p.name, createdAt: p.now, updatedAt: p.now, destination: p.destination, crew: p.crew, durationDays: p.durationDays, seed: p.seed, emergency: p.emergency, layoutName: p.layout.name, layout: p.layout, state };
  if (!p.ops) return m;
  const o = p.ops;
  m.ops = o;
  m.plan = o.failures ? failurePlan(p.seed, p.durationDays) : [];
  Object.assign(state, {
    crew: roster(p.crew, o.shifts), foodKg: foodPerDay(p.crew) * ((o.resupplyDays > 0 ? Math.min(o.resupplyDays, p.durationDays) : p.durationDays) + MISSION.ops.foodMarginDays), spares: o.spares, resupplies: 0, nextPlan: 0,
    stats: { cautionS: 0, foodUsedKg: 0, energyInKWh: 0, energyOutKWh: 0, crewH: {}, repairsDone: 0, sparesUsed: 0, failures: 0, delivered: { foodKg: 0, waterKg: 0 }, peaks: { o2Min: 1e9, co2Max: 0, pressureMin: 1e9, tempMin: 1e9, tempMax: -1e9 } },
  });
  return m;
}

// Where the scripted emergency happens (deterministic from the seed and the layout).
export function scenarioTarget(m: Pick<Mission, "seed" | "layout" | "emergency">): { zoneId: string | null; system: SystemKey | null } {
  const rnd = prng(m.seed);
  const zones = allZones(m.layout);
  const zoneId = zones.length ? zones[Math.floor(rnd() * zones.length)].id : null;
  const system = m.emergency.kind === "o2" ? "o2Generator" : m.emergency.kind === "malfunction" ? SYSTEMS[Math.floor(rnd() * SYSTEMS.length)] : null;
  return { zoneId, system };
}
// Which kind of room holds the equipment for a system (furniture.ts: life-support units in storage, racks in work rooms).
export const SYSTEM_ROOM: Record<SystemKey, ZoneType> = { o2Generator: "storage", scrubber: "storage", recycler: "storage", thermal: "storage", fans: "work" };

const fmtT = (t: number) => { const d = Math.floor(t / 86400), h = Math.floor((t % 86400) / 3600), mm = Math.floor((t % 3600) / 60); return `T+${d}d ${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`; };
export const missionClock = fmtT;
const log = (s: MissionState, kind: LogEntry["kind"], severity: LogEntry["severity"], text: string) => { s.log = [...s.log, { t: s.t, kind, severity, text }].slice(-400); };

// Crew-health change per hour from the current readings (simulated exposure score; see MISSION.harm).
export function healthRatePerH(rs: Reading[], ls: LsState, fireInCabin: boolean, evacuated: boolean): number {
  if (evacuated) return 0; // sheltered at the exit / airlock with suit supplies (not modelled further)
  const v = (k: string) => rs.find((r) => r.key === k)!.value;
  const H = MISSION.harm;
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
  const ls = s.ls!, p = pressures(ls, h), k = m.emergency.kind;
  const failed = ls.failed ?? [];
  if (k === "breach") return !ls.events.breach && p.total >= 90;
  if (k === "power") return !ls.events.powerFailure;
  if (k === "o2") return !failed.includes("o2Generator") && p.o2 >= 19;
  if (k === "malfunction") return failed.length === 0;
  if (k === "fire") return !s.fire?.active && !s.evacuated;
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
  if (phase === "complete") return finish(s, h);
  if (phase !== "operations") return s;

  if (!s.ls) { s.ls = initialState(h, MISSION.opsStartHour); log(s, "event", "info", "Habitat activated: life support running"); }
  let ls: LsState = { ...s.ls, n: { ...s.ls.n }, events: { ...s.ls.events }, failed: [...(s.ls.failed ?? [])] };
  const opsT = s.t - opsStart(m);
  // M14: crew activities set the metabolic load; planned random failures.
  const ops = m.ops, hour = hourOf(ls);
  const acts: Activity[] = ops && s.crew ? s.crew.map((c) => activityOf(c, hour, s.evacuated)) : [];
  const hStep: Habitat = ops && s.crew ? { ...h, metabolic: metabolicFactor(acts, h.crew) } : h;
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
      case "breach": ls.events.breach = true; log(s, "alert", "unsafe", "Hull breach: cabin air is leaking"); break;
      case "power": ls.events.powerFailure = true; log(s, "alert", "unsafe", "Power failure: no generation, running on battery"); break;
      case "o2": ls.failed = [...ls.failed!, "o2Generator"]; ls.waterKg *= MISSION.o2ScenarioWaterLeft; log(s, "alert", "unsafe", "Oxygen depletion: O₂ generator failed and contaminated water was dumped"); break;
      case "malfunction": ls.failed = [...ls.failed!, target.system!]; log(s, "alert", "caution", `Equipment malfunction: ${SYSTEM_LABEL[target.system!]} has failed`); break;
      case "fire": if (target.zoneId) { s.fire = { zoneId: target.zoneId, floorId: floorOfZone(m.layout, target.zoneId)!, active: true, outAt: null }; log(s, "alert", "unsafe", `Fire in ${allZones(m.layout).find((z) => z.id === target.zoneId)!.name}`); } break;
    }
  }
  // Fire: burns O2, makes CO2 and heat; goes out when suppressed or when O2 is too low to sustain it.
  if (s.fire?.active) {
    const p = pressures(ls, h);
    if ((s.fire.outAt !== null && s.t >= s.fire.outAt) || p.o2 < MISSION.fire.extinguishBelowKPa) {
      s.fire = { ...s.fire, active: false };
      log(s, "event", "ok", s.fire.outAt !== null ? "Fire suppressed" : "Fire went out: too little oxygen");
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
  // Repressurisation from the N2 reserve towards 101.3 kPa total.
  if (s.repressurizing) {
    const p = pressures(ls, h);
    const kg = Math.min(s.reserveN2Kg, (MISSION.repressKgPerMin * dt) / 60);
    if (p.total >= LS.initialPressureKPa || kg <= 0 || ls.events.breach) { s.repressurizing = false; log(s, "event", p.total >= LS.initialPressureKPa ? "ok" : "caution", p.total >= LS.initialPressureKPa ? "Repressurisation complete" : ls.events.breach ? "Repressurisation stopped: breach still open" : "Repressurisation stopped: N₂ reserve empty"); }
    else { s.reserveN2Kg -= kg; ls.n.n2 += kg / M_N2; }
  }
  if (ops) { const g = generationKW(ls, h, m.destination), l = loadKW(ls, h); s.stats = { ...s.stats!, energyInKWh: s.stats!.energyInKWh + (g * dt) / 3600, energyOutKWh: s.stats!.energyOutKWh + (l * dt) / 3600 }; }
  ls = step(ls, hStep, m.destination, dt);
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
      else if (r.target === "power") ls = { ...ls, events: { ...ls.events, powerFailure: false } };
      else ls = { ...ls, failed: (ls.failed ?? []).filter((x) => x !== r.target) };
      log(s, "event", "ok", `Repair complete: ${r.target === "breach" ? "hull breach sealed" : r.target === "power" ? "power restored" : SYSTEM_LABEL[r.target]}`);
    }
  }
  // M14: food, scheduled resupply (food, water top-up, spare kits, N2).
  if (ops) {
    const used = Math.min(s.foodKg!, (foodPerDay(h.crew) * dt) / 86400);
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
    const need = [...(ls.events.breach ? ["breach" as const] : []), ...(ls.events.powerFailure ? ["power" as const] : []), ...(ls.failed ?? [])].filter((t) => !s.repairs.some((r) => r.target === t));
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
  if (ops) updateCrew(m, s, rs, ls, acts, dt, st);
  else s.health = Math.max(0, Math.min(100, s.health + (healthRatePerH(rs, ls, !!s.fire?.active, s.evacuated) * dt) / 3600));
  const worst = ops ? minOf(s.crew!) : s.health; // M14: objectives and alerts use the worst crew member
  s.lowestHealth = Math.min(s.lowestHealth, worst);
  for (const lim of [MISSION.impaired, MISSION.critical]) if (before >= lim && worst < lim) log(s, "health", lim === MISSION.critical ? "unsafe" : "caution", `Crew health below ${lim} % (simulated)${ops ? `: ${s.crew!.filter((c) => c.health < lim).map((c) => c.name).join(", ")}` : ""}`);
  if (worst < MISSION.healthFloorObjective) setObjective(s, "health", "failed");
  if (s.emergency.triggered && !s.emergency.recoveredAt) {
    if (recovered(m, s, h)) { s.emergency = { ...s.emergency, recoveredAt: s.t }; setObjective(s, "recover", "met", `recovered after ${((s.t - s.emergency.at!) / 3600).toFixed(1)} h`); }
    else if (s.t - s.emergency.at! > MISSION.recoverWithinH * 3600) setObjective(s, "recover", "failed");
  }
  if (worst <= 0) {
    s.outcome = "failed";
    for (const o of s.objectives) if (o.status === "pending") setObjective(s, o.id, "failed");
    log(s, "health", "unsafe", "Crew lost (simulated): mission failed");
  }
  // Trend samples.
  if (s.t >= s.nextSample) {
    const v = (k: string) => rs.find((r) => r.key === k)!.value;
    let hist = [...s.history, { t: s.t, o2: v("o2"), co2: v("co2"), pressure: v("pressure"), temp: v("temp"), water: v("water"), battery: v("power"), health: Math.round(s.health * 10) / 10 }];
    // Keep the whole mission at a coarser spacing once the history is full.
    if (hist.length > MISSION.historyMax) { hist = hist.filter((_, i) => i % 2 === 0); s.sampleEvery *= 2; }
    s.history = hist;
    s.nextSample = s.t + s.sampleEvery;
  }
  return s;
}

// Where a crew member is (M14): the room for the activity; a repair happens in the room holding the equipment.
export const crewRoom = (m: Pick<Mission, "layout">, c: CrewMember, i: number, a: Activity) => roomFor(m.layout, a, i, a === "repair" && c.task ? (c.task in SYSTEM_ROOM ? SYSTEM_ROOM[c.task as SystemKey] : "storage") : null);
// M14: per-member fatigue and simulated health. Environmental exposure is shared (one lumped atmosphere);
// smoke harms fully on the burning storey and at a third elsewhere; no food harms slowly.
function updateCrew(m: Mission, s: MissionState, rs: Reading[], ls: LsState, acts: Activity[], dt: number, st: Status) {
  const base = healthRatePerH(rs, ls, false, s.evacuated), hrs = dt / 3600, O = MISSION.ops;
  const crewH = { ...s.stats!.crewH };
  s.shelterS = s.evacuated ? (s.shelterS ?? 0) + dt : 0;
  s.crew = s.crew!.map((c, i) => {
    const a = acts[i];
    crewH[a] = (crewH[a] ?? 0) + hrs;
    let extra = 0;
    if (!s.evacuated && s.fire?.active) extra += MISSION.harm.smoke * (crewRoom(m, c, i, a)?.floorId === s.fire.floorId ? 1 : O.smokeElsewhere);
    if ((s.foodKg ?? 1) <= 0) extra += O.noFood;
    if (s.evacuated && (s.shelterS ?? 0) > O.shelterH * 3600) extra += O.shelterHarm;
    const rate = extra > 0 ? Math.min(base, 0) - extra : base;
    return { ...c, health: Math.max(0, Math.min(100, c.health + rate * hrs)), fatigue: Math.max(0, Math.min(100, c.fatigue + fatigueRate(a) * hrs)) };
  });
  s.health = s.crew.reduce((t, c) => t + c.health, 0) / s.crew.length;
  const v = (k: string) => rs.find((r) => r.key === k)!.value, pk = s.stats!.peaks;
  s.stats = { ...s.stats!, crewH, cautionS: s.stats!.cautionS + (st === "caution" ? dt : 0), peaks: { o2Min: Math.min(pk.o2Min, v("o2")), co2Max: Math.max(pk.co2Max, v("co2")), pressureMin: Math.min(pk.pressureMin, v("pressure")), tempMin: Math.min(pk.tempMin, v("temp")), tempMax: Math.max(pk.tempMax, v("temp")) } };
}

function finish(s: MissionState, h: Habitat): MissionState {
  s.outcome = "complete";
  const ls = s.ls;
  setObjective(s, "survive", (s.crew ? Math.min(...s.crew.map((c) => c.health)) : s.health) > 0 ? "met" : "failed");
  if (s.objectives.find((o) => o.id === "health")!.status === "pending") setObjective(s, "health", "met");
  const share = s.opsSeconds ? 1 - s.unsafeSeconds / s.opsSeconds : 1;
  setObjective(s, "nominal", share >= 0.9 ? "met" : "failed", `${Math.round(share * 1000) / 10} % of operations without an unsafe reading`);
  if (ls) {
    const waterDays = ls.waterKg / (h.crew * LS.waterPerCrewKgDay * (1 - LS.recyclerRecovery));
    const foodDays = s.foodKg !== undefined ? s.foodKg / foodPerDay(h.crew) : Infinity;
    setObjective(s, "reserves", waterDays >= 3 && foodDays >= 3 && ls.batteryKWh / batteryCapacity(h) >= 0.2 ? "met" : "failed", `water ${Math.round(waterDays * 10) / 10} days${s.foodKg !== undefined ? `, food ${Math.round(foodDays * 10) / 10} days` : ""}, battery ${Math.round((ls.batteryKWh / batteryCapacity(h)) * 100)} %`);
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
  | { type: "repair"; target: SystemKey | "breach" | "power"; crewId?: string } | { type: "suppress-fire" } | { type: "evacuate" } | { type: "return" };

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
      const needed = a.target === "breach" ? ls.events.breach : a.target === "power" ? ls.events.powerFailure : (ls.failed ?? []).includes(a.target);
      if (!needed || s.repairs.some((r) => r.target === a.target)) return s0;
      const what = a.target === "breach" ? "hull breach" : a.target === "power" ? "power system" : SYSTEM_LABEL[a.target];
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
    case "evacuate": if (!s.evacuated) { s.evacuated = true; log(s, "action", "caution", `Crew evacuating to the exit${evacuationS !== null ? ` (evacuation model estimate ${Math.round(evacuationS)} s)` : ""}`); } else return s0; break;
    case "return": if (s.evacuated && !s.fire?.active) { s.evacuated = false; log(s, "action", "info", "Crew back inside the habitat"); } else return s0; break;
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
export type Marker = { kind: "fire" | "failure" | "breach" | "crew"; floorId: string; x: number; y: number; label: string; health?: number };
export function missionMarkers(m: Mission): Marker[] {
  const s = m.state, out: Marker[] = [];
  if (!s.ls) return out;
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
    if (!room) { const e = m.layout.exits[0]?.position ?? { x: 0, y: 0 }; out.push({ kind: "crew", floorId: "ground", x: e.x, y: e.y, label, health: Math.round(c.health) }); return; }
    const k = perZone.get(room.zoneId) ?? 0, z = allZones(m.layout).find((q) => q.id === room.zoneId)!;
    perZone.set(room.zoneId, k + 1);
    out.push({ kind: "crew", floorId: room.floorId, x: z.rect.x + z.rect.width * (0.3 + 0.2 * (k % 3)), y: z.rect.y + z.rect.length * (0.35 + 0.3 * (Math.floor(k / 3) % 2)), label, health: Math.round(c.health) });
  });
  return out;
}
export const missionStatus = (m: Mission): Status => (m.state.ls ? overall(readings(m.state.ls, habitatFor(m), m.destination)) : "nominal");
