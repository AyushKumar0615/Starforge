import { allZones, floorOfZone, floorScenario } from "../domain/building";
import type { HabitatScenario, ZoneType } from "../domain/types";
import { prng } from "../optimize/prng";
import { habitatOf, initialState, LS, overall, pressures, readings, step, SYSTEM_LABEL, SYSTEMS, batteryCapacity, type Environment, type Habitat, type LsState, type Reading, type Status, type SystemKey } from "../sim/lifeSupport";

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
};
const M_N2 = 0.028, M_O2 = 0.032, M_CO2 = 0.044;

export type Objective = { id: "survive" | "health" | "nominal" | "reserves" | "recover"; label: string; status: "pending" | "met" | "failed"; detail: string };
export type LogEntry = { t: number; kind: "phase" | "alert" | "event" | "action" | "objective" | "health"; severity: "info" | "caution" | "unsafe" | "ok"; text: string };
export type Sample = { t: number; o2: number; co2: number; pressure: number; temp: number; water: number; battery: number; health: number };
export type Repair = { target: SystemKey | "breach" | "power"; doneAt: number };
export type Fire = { zoneId: string; floorId: string; active: boolean; outAt: number | null };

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
};
export type Mission = {
  id: string; name: string; createdAt: string; updatedAt: string;
  destination: Destination; crew: number; durationDays: number; seed: number;
  emergency: { kind: ScenarioKind; atHour: number }; // hours into habitat operations
  layoutName: string; layout: HabitatScenario; // snapshot, so the mission is self-contained and reproducible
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

function objectivesFor(kind: ScenarioKind, days: number): Objective[] {
  const o: Objective[] = [
    { id: "survive", label: "Crew survives the mission", status: "pending", detail: `to the end of ${days} days of habitat operations` },
    { id: "health", label: `Crew health never below ${MISSION.healthFloorObjective} %`, status: "pending", detail: "simulated exposure score" },
    { id: "nominal", label: "No unsafe life-support reading for 90 % of operations", status: "pending", detail: "" },
    { id: "reserves", label: "End with water for 3 days and battery above 20 %", status: "pending", detail: "" },
  ];
  if (kind !== "none") o.push({ id: "recover", label: `Recover from the ${SCENARIO_LABEL[kind].toLowerCase()} within ${MISSION.recoverWithinH} h`, status: "pending", detail: recoverWhat(kind) });
  return o;
}
const recoverWhat = (k: ScenarioKind) => ({ none: "", breach: "seal the breach and repressurise above 90 kPa", power: "restore power", o2: "repair the O₂ generator and bring O₂ back above 19 kPa", malfunction: "repair the failed equipment", fire: "put the fire out, with the crew safe" }[k]);

export type NewMission = { id: string; name: string; layout: HabitatScenario; destination: Destination; crew: number; durationDays: number; emergency: { kind: ScenarioKind; atHour: number }; seed: number; now: string };
export function createMission(p: NewMission): Mission {
  const state: MissionState = {
    t: 0, carry: 0, ls: null, health: 100, evacuated: false, reserveN2Kg: p.crew * MISSION.reserveN2PerCrewKg, repressurizing: false,
    emergency: { triggered: false, at: null, recoveredAt: null }, fire: null, repairs: [],
    opsSeconds: 0, unsafeSeconds: 0, lowestHealth: 100, lastStatus: "nominal", lastPhase: "launch",
    log: [{ t: 0, kind: "phase", severity: "info", text: `Launch: ${p.crew} crew to ${DESTINATION_LABEL[p.destination].toLowerCase()} for ${p.durationDays} days` }],
    history: [], nextSample: 0, sampleEvery: MISSION.historyEveryS, objectives: objectivesFor(p.emergency.kind, p.durationDays), outcome: "running",
  };
  return { id: p.id, name: p.name, createdAt: p.now, updatedAt: p.now, destination: p.destination, crew: p.crew, durationDays: p.durationDays, seed: p.seed, emergency: p.emergency, layoutName: p.layout.name, layout: p.layout, state };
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
    }
  }
  // Repressurisation from the N2 reserve towards 101.3 kPa total.
  if (s.repressurizing) {
    const p = pressures(ls, h);
    const kg = Math.min(s.reserveN2Kg, (MISSION.repressKgPerMin * dt) / 60);
    if (p.total >= LS.initialPressureKPa || kg <= 0 || ls.events.breach) { s.repressurizing = false; log(s, "event", p.total >= LS.initialPressureKPa ? "ok" : "caution", p.total >= LS.initialPressureKPa ? "Repressurisation complete" : ls.events.breach ? "Repressurisation stopped: breach still open" : "Repressurisation stopped: N₂ reserve empty"); }
    else { s.reserveN2Kg -= kg; ls.n.n2 += kg / M_N2; }
  }
  ls = step(ls, h, m.destination, dt);
  // Repairs finishing.
  const done = s.repairs.filter((r) => s.t >= r.doneAt);
  if (done.length) {
    s.repairs = s.repairs.filter((r) => s.t < r.doneAt);
    for (const r of done) {
      if (r.target === "breach") ls = { ...ls, events: { ...ls.events, breach: false } };
      else if (r.target === "power") ls = { ...ls, events: { ...ls.events, powerFailure: false } };
      else ls = { ...ls, failed: (ls.failed ?? []).filter((x) => x !== r.target) };
      log(s, "event", "ok", `Repair complete: ${r.target === "breach" ? "hull breach sealed" : r.target === "power" ? "power restored" : SYSTEM_LABEL[r.target]}`);
    }
  }
  s.ls = ls;

  // Status, crew health, objectives.
  const rs = readings(ls, h, m.destination), st = overall(rs);
  if (st !== s.lastStatus) { log(s, "alert", st === "nominal" ? "ok" : st, `Life support ${st}${st === "nominal" ? "" : `: ${rs.filter((r) => r.status === st).map((r) => r.label.toLowerCase()).join(", ")}`}`); s.lastStatus = st; }
  s.opsSeconds += dt;
  if (st === "unsafe") s.unsafeSeconds += dt;
  const before = s.health;
  s.health = Math.max(0, Math.min(100, s.health + (healthRatePerH(rs, ls, !!s.fire?.active, s.evacuated) * dt) / 3600));
  s.lowestHealth = Math.min(s.lowestHealth, s.health);
  for (const lim of [MISSION.impaired, MISSION.critical]) if (before >= lim && s.health < lim) log(s, "health", lim === MISSION.critical ? "unsafe" : "caution", `Crew health below ${lim} % (simulated)`);
  if (s.health < MISSION.healthFloorObjective) setObjective(s, "health", "failed");
  if (s.emergency.triggered && !s.emergency.recoveredAt) {
    if (recovered(m, s, h)) { s.emergency = { ...s.emergency, recoveredAt: s.t }; setObjective(s, "recover", "met", `recovered after ${((s.t - s.emergency.at!) / 3600).toFixed(1)} h`); }
    else if (s.t - s.emergency.at! > MISSION.recoverWithinH * 3600) setObjective(s, "recover", "failed");
  }
  if (s.health <= 0) {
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

function finish(s: MissionState, h: Habitat): MissionState {
  s.outcome = "complete";
  const ls = s.ls;
  setObjective(s, "survive", s.health > 0 ? "met" : "failed");
  if (s.objectives.find((o) => o.id === "health")!.status === "pending") setObjective(s, "health", "met");
  const share = s.opsSeconds ? 1 - s.unsafeSeconds / s.opsSeconds : 1;
  setObjective(s, "nominal", share >= 0.9 ? "met" : "failed", `${Math.round(share * 1000) / 10} % of operations without an unsafe reading`);
  if (ls) {
    const waterDays = ls.waterKg / (h.crew * LS.waterPerCrewKgDay * (1 - LS.recyclerRecovery));
    setObjective(s, "reserves", waterDays >= 3 && ls.batteryKWh / batteryCapacity(h) >= 0.2 ? "met" : "failed", `water ${Math.round(waterDays * 10) / 10} days, battery ${Math.round((ls.batteryKWh / batteryCapacity(h)) * 100)} %`);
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
  | { type: "repair"; target: SystemKey | "breach" | "power" } | { type: "suppress-fire" } | { type: "evacuate" } | { type: "return" };

export function applyAction(_m: Mission, s0: MissionState, a: MissionAction, evacuationS: number | null = null): MissionState {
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
      s.repairs = [...s.repairs, { target: a.target, doneAt: s.t + MISSION.repairH[a.target] * 3600 }];
      log(s, "action", "info", `Repair started: ${a.target === "breach" ? "hull breach" : a.target === "power" ? "power system" : SYSTEM_LABEL[a.target]} (${MISSION.repairH[a.target]} h)`);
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
    batteryHoursAtLoad: null as number | null,
    opsDaysLeft: Math.max(0, (missionEnd(m) - s.t) / 86400),
  };
}

// 3D markers for mission events: fire (room), failed equipment (its room type), breach (a hull point).
export type Marker = { kind: "fire" | "failure" | "breach"; floorId: string; x: number; y: number; label: string };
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
  return out;
}
export const missionStatus = (m: Mission): Status => (m.state.ls ? overall(readings(m.state.ls, habitatFor(m), m.destination)) : "nominal");
