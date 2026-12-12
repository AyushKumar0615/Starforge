import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { allZones } from "../domain/building";
import { analyseBuildingEgress } from "../domain/buildingEgress";
import { scenarioProblems } from "../domain/validate";
import type { HabitatScenario, ZoneType } from "../domain/types";
import { batteryCapacity, hoursToUnsafe, readings, type LifeLimits, type Status, type SystemKey } from "../sim/lifeSupport";
import { egressScenarios, egressSummary, type EgressScenarioResult } from "./scenarios";
import { ACTIVITY_ROOM, scheduledActivity } from "../mission/crew";
import { advanceMission, applyAction, createMission, habitatFor, MISSION, opsStart, roomStates, type Destination, type Mission, type MissionAction, type MissionState } from "../mission/mission";

// HABITAT STRESS TEST (M19; hardened in M20; pure, deterministic). Runs the existing mission engine (M15
// room-level air, M18 physics, M20 route-timed evacuation) on the current layout, headless, once per emergency
// and emergency room, for a fixed window, and measures how long each room stays habitable.
// M20: the baseline is UNMITIGATED (nobody acts, no repairs), so power and O₂ failures play out; the tested
// response adds the crew's repairs plus one action. If the simulated crew is lost the simulation continues
// (ops.continueAfterLoss), so room scores keep following the physics. Same layout + options → same result.
// EVERY number below is a PROTOTYPE ASSUMPTION (configurable here), not a NASA/ESA or certified limit.
export const STRESS = {
  windowH: 24, // simulated hours after the emergency starts (breach, fire, chemical leak)
  slowWindowH: 72, // M20: power and O₂ failures act over days, so they are simulated for 72 h
  startOpsH: 1, // the emergency starts 1 h into habitat operations
  sampleS: 600, // room conditions are read every 10 simulated minutes
  responseDelayS: 600, // the tested crew action starts 10 min after the emergency
  cautionWeight: 0.25, // a caution minute costs a quarter of an unsafe minute
  roomWeight: 0.6, crewWeight: 0.4, // scenario score: mean room score and lowest simulated crew health
  ratings: { resilient: 80, degraded: 50 }, // ≥ 80 resilient (nominal), ≥ 50 degraded (caution), else fragile (unsafe)
  seed: 1, durationDays: 5, // fixed seed (5 days covers the longest window); random equipment failures are off so only the scripted emergency acts
  maxLocations: 7, // at most this many emergency rooms per room-based scenario ("each room type" mode)
};

export type StressKind = "breach" | "fire" | "power" | "o2" | "contamination";
export const STRESS_KINDS: StressKind[] = ["breach", "fire", "power", "o2", "contamination"];
export const STRESS_LABEL: Record<StressKind, string> = { breach: "Hull breach", fire: "Fire", power: "Power failure", o2: "Oxygen generator failure", contamination: "Chemical leak" };
export const ROOM_BASED: StressKind[] = ["breach", "fire", "contamination"];
export type StressConfig = typeof STRESS;
export const windowFor = (k: StressKind, C: StressConfig = STRESS) => (k === "power" || k === "o2" ? C.slowWindowH : C.windowH);
// The response tested per scenario: the crew's repairs (standing order) plus at most one existing mission action.
function response(kind: StressKind, name: string, zoneId: string): { action: MissionAction | null; label: string } {
  switch (kind) {
    case "breach": return { action: { type: "isolate", ref: zoneId }, label: `Isolate ${name} and seal the breach` };
    case "fire": return { action: { type: "suppress-fire" }, label: `Fire suppression in ${name}` };
    case "contamination": return { action: { type: "isolate", ref: zoneId }, label: `Isolate ${name} and stop the leak` };
    case "power": return { action: null, label: "Repair the power system" };
    case "o2": return { action: { type: "release-o2" }, label: "Repair the O₂ generator and release emergency O₂" };
  }
}

export type StressMode = "auto" | "types"; // auto: the most-occupied room; types: one room of each zone type (worst case kept)
// M21: `config` overrides STRESS (thresholds panel); `limits` are the life-support status limits and `assumptions`
// the layout/evacuation assumptions the test uses. All optional: absent = the defaults.
export type StressOptions = { destination?: Destination; zoneId?: string | null; mode?: StressMode; config?: Partial<StressConfig>; limits?: LifeLimits; assumptions?: Assumptions };
type Ctx = { C: StressConfig; destination: Destination; limits?: LifeLimits; a: Assumptions };
export type RoomResult = { zoneId: string; name: string; floorId: string; score: number; status: Status; unsafeH: number; cautionH: number; worst: string | null; min: { pressure: number; o2: number }; max: { co2: number; temp: number; tox: number } };
export type Impact = {
  o2ReserveKg: number; n2ReserveKg: number; batteryPct: number; waterKg: number; sparesUsed: number; lowestHealth: number; recoveredH: number | null; crewLost: boolean;
  crewLostH: number | null; // hours after the emergency when the simulated crew was lost
  end: { o2: number; co2: number; pressure: number; temp: number }; // worst habitable room at the end of the window
  shed: SystemKey[]; // systems switched off by load shedding at the end
  projectedH: Partial<Record<"o2" | "co2" | "pressure" | "battery" | "water", number>>; // habitat-average hours from the end of the window to the unsafe limit at the then-current rate
};
export type Location = { zoneId: string; name: string; score: number; responseScore: number; unsafeRooms: number };
export type Evacuation = { lowestHealth: number; baselineHealth: number; stranded: number; lastOutS: number | null };
export type ScenarioResult = {
  kind: StressKind; label: string; target: { zoneId: string; name: string } | null; score: number; status: Status; rooms: RoomResult[];
  affected: string[]; impact: Impact; response: { label: string; score: number; unsafeRooms: number; helps: boolean } | null; recommendations: string[];
  locations: Location[]; // room-based scenarios: every emergency room tested (the reported one is the worst)
  evacuation: Evacuation | null; // room-based scenarios: evacuate after the response delay instead (worst location)
};
export type StressResult =
  | { ok: false; reason: string }
  | { ok: true; destination: Destination; mode: StressMode | "room"; target: { zoneId: string; name: string; why: string }; score: number; status: Status; scenarios: ScenarioResult[]; rooms: { zoneId: string; name: string; floorId: string; score: number; status: Status; worstScenario: StressKind }[]; recommendations: string[]; notes: string[]; ms: number;
      // M24 (D-08): emergencies that change the way out, not the air. Optional because results saved before
      // M24 do not have it; every reader must handle its absence rather than assume an empty suite.
      egress?: { scenarios: EgressScenarioResult[]; score: number; status: Status; worst: string } };

// What the stress-test panel reports up: its last result, whether it is out of date, and the settings it used
// (for the audit report and for saving with the layout).
export type StressSummary = { result: StressResult; stale: boolean; config: StressConfig };

export const rating = (score: number, C: StressConfig = STRESS): Status => (score >= C.ratings.resilient ? "nominal" : score >= C.ratings.degraded ? "caution" : "unsafe");
export const RATING_LABEL: Record<Status, string> = { nominal: "Resilient", caution: "Degraded", unsafe: "Fragile" };
const r1 = (v: number) => Math.round(v * 10) / 10;

// Hours per day the crew schedule (crew.ts) spends in each zone type.
function occupancy(): Partial<Record<ZoneType, number>> {
  const hours: Partial<Record<ZoneType, number>> = {};
  for (let h = 0; h < 24; h++) { const t = ACTIVITY_ROOM[scheduledActivity(h)]; if (t) hours[t] = (hours[t] ?? 0) + 1; }
  return hours;
}
// The room the crew occupies most in the daily schedule; ties go to the largest room, then plan order.
export function mostOccupiedRoom(layout: HabitatScenario): { zoneId: string; name: string; why: string } | null {
  const zones = allZones(layout), hours = occupancy();
  if (!zones.length) return null;
  const best = [...zones].sort((a, b) => (hours[b.type] ?? 0) - (hours[a.type] ?? 0) || b.rect.width * b.rect.length - a.rect.width * a.rect.length)[0];
  const h = hours[best.type] ?? 0;
  return { zoneId: best.id, name: best.name, why: h ? `most-occupied room in the crew schedule (${best.type}, about ${h} h a day)` : "largest room (no room type the crew schedule uses)" };
}
// M20: one room per zone type present (the largest of that type), most-occupied types first.
export function representativeRooms(layout: HabitatScenario): { zoneId: string; name: string }[] {
  const zones = allZones(layout), hours = occupancy(), byType = new Map<ZoneType, (typeof zones)[number]>();
  for (const z of zones) { const b = byType.get(z.type); if (!b || z.rect.width * z.rect.length > b.rect.width * b.rect.length) byType.set(z.type, z); }
  return [...byType.values()].sort((a, b) => (hours[b.type] ?? 0) - (hours[a.type] ?? 0) || zones.indexOf(a) - zones.indexOf(b)).slice(0, STRESS.maxLocations).map((z) => ({ zoneId: z.id, name: z.name }));
}

// Problems that stop a stress test (invalid data, nothing to test). Audit findings such as overlaps do not.
export function stressProblems(layout: HabitatScenario): string[] {
  const p = scenarioProblems(layout);
  if (p.length) return p.map((x) => `Invalid layout: ${x}`);
  if (!allZones(layout).length) return ["Add at least one room before running a stress test."];
  // M24 merge: origin/main relaxed scenarioProblems from "exactly one exit" to "up to 32", because a module
  // reached only by passages legitimately has none. The stress test still needs one: every emergency it runs
  // ends in an evacuation, and without an exit all five would simply strand the whole crew. So the
  // requirement moves here, where it is about this run rather than about whether the layout is well formed.
  if (!layout.exits?.length) return ["Add an exit before running a stress test: every scenario ends in an evacuation."];
  return [];
}
// M20: what a result depends on (geometry, rooms, doors, exits, crew, storeys and the options), so a result is
// stale only when one of these changes — not when the layout is merely renamed or re-created unchanged.
export function stressKey(layout: HabitatScenario, opts: StressOptions = {}): string {
  return JSON.stringify([layout.crewSize, layout.habitat, layout.exits, layout.zones, layout.building ?? null, layout.hull ?? null, opts.destination ?? "lunar", opts.zoneId ?? null, opts.mode ?? "auto", opts.config ?? null, opts.limits ?? null, opts.assumptions && opts.assumptions !== ASSUMPTIONS ? opts.assumptions : null]);
}

const mission = (layout: HabitatScenario, kind: StressKind, x: Ctx, zoneId: string, repair: boolean): Mission =>
  createMission({ id: `stress-${kind}`, name: `Stress test: ${STRESS_LABEL[kind]}`, layout, destination: x.destination, crew: layout.crewSize, durationDays: Math.max(STRESS.durationDays, Math.ceil((x.C.startOpsH + Math.max(x.C.windowH, x.C.slowWindowH)) / 24) + 1),
    ...(x.limits ? { limits: x.limits } : {}), ...(x.a !== ASSUMPTIONS ? { evacuation: { responseTime: x.a.responseTime, exitHeadway: x.a.exitHeadway, walkingSpeed: x.a.walkingSpeed } } : {}), emergency: { kind, atHour: STRESS.startOpsH, zoneId }, seed: STRESS.seed, now: "1970-01-01T00:00:00.000Z",
    ops: { shifts: "staggered", resupplyDays: 0, failures: false, spares: 4, autoRepair: repair, spatial: true, physics: true, evacTransit: true, continueAfterLoss: true } });

type Run = { rooms: RoomResult[]; impact: Impact; score: number; unsafeRooms: number; stranded: number; lastOutS: number | null };
// One simulated run (`repair`: the crew's standing order to repair; `act`: one action after the response delay).
// Yields the fraction done after each simulated hour so callers can stay responsive.
function* runOne(layout: HabitatScenario, kind: StressKind, x: Ctx, zoneId: string, repair: boolean, act: MissionAction | null): Generator<number, Run> {
  const C = x.C, destination = x.destination;
  const m = mission(layout, kind, x, zoneId, repair), start = opsStart(m) + C.startOpsH * 3600;
  const before = advanceMission(m, m.state, start - MISSION.stepS); // just before the emergency
  const h = habitatFor(m), cap = batteryCapacity(h);
  const acc = new Map<string, RoomResult>();
  let s: MissionState = before, applied = !act, emergencyAt = start;
  const windowH = windowFor(kind, C), steps = (windowH * 3600) / C.sampleS;
  for (let i = 1; i <= steps; i++) {
    s = advanceMission(m, s, C.sampleS + (i === 1 ? MISSION.stepS : 0));
    if (i === 1 && s.emergency.at !== null) emergencyAt = s.emergency.at;
    if (!applied && i * C.sampleS >= C.responseDelayS) { s = applyAction(m, s, act!); applied = true; }
    for (const r of roomStates({ ...m, state: s })) {
      if (r.kind !== "room" || !r.zoneId) continue;
      let a = acc.get(r.zoneId);
      if (!a) acc.set(r.zoneId, (a = { zoneId: r.zoneId, name: r.name, floorId: r.floorId, score: 100, status: "nominal", unsafeH: 0, cautionH: 0, worst: null, min: { pressure: Infinity, o2: Infinity }, max: { co2: -Infinity, temp: -Infinity, tox: -Infinity } }));
      const v = r.values, dh = C.sampleS / 3600;
      if (r.status === "unsafe") a.unsafeH += dh; else if (r.status === "caution") a.cautionH += dh;
      if (r.status !== "nominal" && (a.status === "nominal" || (r.status === "unsafe" && a.status === "caution"))) { a.status = r.status; a.worst = r.worst[0] ?? null; }
      a.min.pressure = Math.min(a.min.pressure, v.total); a.min.o2 = Math.min(a.min.o2, v.o2);
      a.max.co2 = Math.max(a.max.co2, v.co2); a.max.temp = Math.max(a.max.temp, v.temp); a.max.tox = Math.max(a.max.tox, v.tox);
    }
    if (i % (3600 / C.sampleS) === 0) yield i / steps;
  }
  const rooms = [...acc.values()].map((a) => ({ ...a, unsafeH: r1(a.unsafeH), cautionH: r1(a.cautionH), score: Math.max(0, Math.round(100 * (1 - (a.unsafeH + C.cautionWeight * a.cautionH) / windowH))), min: { pressure: r1(a.min.pressure), o2: r1(a.min.o2) }, max: { co2: Math.round(a.max.co2 * 100) / 100, temp: r1(a.max.temp), tox: r1(a.max.tox) } }));
  const health = Math.min(...(s.crew ?? []).map((c) => c.health), 100);
  const lsA = before.ls!, lsB = s.ls!, rs = readings(lsB, h, destination), val = (k: string) => rs.find((x) => x.key === k)!.value;
  const impact: Impact = {
    o2ReserveKg: r1(lsA.reserveO2Kg - lsB.reserveO2Kg), n2ReserveKg: r1(before.reserveN2Kg - s.reserveN2Kg), batteryPct: Math.round(((lsB.batteryKWh - lsA.batteryKWh) / cap) * 100), waterKg: Math.round(lsB.waterKg - lsA.waterKg),
    sparesUsed: (s.stats?.sparesUsed ?? 0) - (before.stats?.sparesUsed ?? 0), lowestHealth: Math.round(health), crewLost: s.crewLostAt != null,
    crewLostH: s.crewLostAt != null ? r1((s.crewLostAt - emergencyAt) / 3600) : null,
    recoveredH: s.emergency.recoveredAt !== null && s.emergency.at !== null ? r1((s.emergency.recoveredAt - s.emergency.at) / 3600) : null,
    end: { o2: val("o2"), co2: val("co2"), pressure: val("pressure"), temp: val("temp") }, shed: [...lsB.shed], projectedH: hoursToUnsafe(lsB, h, destination),
  };
  const mean = rooms.length ? rooms.reduce((t, r) => t + r.score, 0) / rooms.length : 100;
  const outs = Object.values(s.transit ?? {}).map((x) => x.until - emergencyAt);
  return { rooms, impact, score: Math.round(C.roomWeight * mean + C.crewWeight * health), unsafeRooms: rooms.filter((r) => r.status === "unsafe").length, stranded: Object.keys(s.stranded ?? {}).length, lastOutS: outs.length ? Math.round(Math.max(...outs) - C.responseDelayS) : null };
}
// Runs a generator to its end, passing its progress through.
function* drive<T>(g: Generator<number, T>, at: (p: number) => { progress: number; label: string }): Generator<{ progress: number; label: string }, T> {
  let n = g.next();
  while (!n.done) { yield at(n.value); n = g.next(); }
  return n.value;
}

const fmtH = (h: number) => (h < 1 ? `${Math.round(h * 60)} min` : `${r1(h)} h`);
const PROJ_LABEL = { o2: "O₂", co2: "CO₂", pressure: "pressure", battery: "battery", water: "water" } as const;
function scenarioAdvice(kind: StressKind, run: Run, target: { zoneId: string; name: string } | null, resp: ScenarioResult["response"], evac: Evacuation | null, C: StressConfig): string[] {
  const out: string[] = [], others = target ? run.rooms.filter((r) => r.zoneId !== target.zoneId && r.status === "unsafe") : [];
  if (resp?.helps) out.push(`${resp.label}: scenario score ${run.score} → ${resp.score}; rooms that reach unsafe ${run.unsafeRooms} → ${resp.unsafeRooms}${kind === "breach" || kind === "contamination" ? " (an isolated room keeps the hazard inside)" : ""} (simulated).`);
  else if (resp) out.push(`${resp.label} did not improve this scenario in the test (score ${run.score} → ${resp.score}).`);
  if (evac && evac.lowestHealth > evac.baselineHealth) out.push(`Evacuating after ${C.responseDelayS / 60} min keeps the lowest crew health at ${evac.lowestHealth} % instead of ${evac.baselineHealth} %${evac.lastOutS !== null ? `; the last person is out about ${evac.lastOutS} s after the order` : ""}${evac.stranded ? `; ${evac.stranded} crew have no route to the exit` : ""} (simulated).`);
  else if (evac && evac.stranded) out.push(`${evac.stranded} crew member(s) have no route to the exit from where they are: fix the evacuation routes (EGR-01) in the audit.`);
  if (target && others.length) out.push(`${others.map((r) => r.name).slice(0, 5).join(", ")}${others.length > 5 ? ` and ${others.length - 5} more` : ""} also became unsafe: they share air with ${target.name} through open doors and ducts.`);
  if (run.impact.crewLost) out.push(`Without a response the simulated crew is lost after ${fmtH(run.impact.crewLostH!)}: treat this scenario as a priority.`);
  if (run.impact.shed.length) out.push(`Load shedding switched off: ${run.impact.shed.join(", ")} (battery sized to cover the destination's night at nominal load, a prototype assumption).`);
  const proj = (Object.entries(run.impact.projectedH) as [keyof typeof PROJ_LABEL, number][]).filter(([, v]) => v < 7 * 24).sort((a, b) => a[1] - b[1])[0];
  if (proj) out.push(`Unmitigated, ${PROJ_LABEL[proj[0]]} would reach its unsafe limit about ${fmtH(proj[1])} after the test window (habitat average, current rate).`);
  if (run.impact.recoveredH !== null) out.push(`Recovered without action after ${fmtH(run.impact.recoveredH)}.`);
  return out;
}

// The stress test as steps: yields progress 0–1, returns the result. `runStressTest` runs it to the end.
export function* stressTestSteps(layout: HabitatScenario, opts: StressOptions = {}): Generator<{ progress: number; label: string }, StressResult> {
  const t0 = Date.now();
  const problems = stressProblems(layout);
  if (problems.length) return { ok: false, reason: problems.join(" ") };
  const destination = opts.destination ?? "lunar", zones = allZones(layout);
  const C: StressConfig = { ...STRESS, ...opts.config, ratings: { ...STRESS.ratings, ...opts.config?.ratings } };
  const x: Ctx = { C, destination, limits: opts.limits, a: opts.assumptions ?? ASSUMPTIONS };
  const chosen = opts.zoneId ? zones.find((z) => z.id === opts.zoneId) : undefined;
  const auto = mostOccupiedRoom(layout)!;
  const mode: StressMode | "room" = chosen ? "room" : opts.mode === "types" ? "types" : "auto";
  const target = chosen ? { zoneId: chosen.id, name: chosen.name, why: "room chosen for the test" } : mode === "types" ? { ...auto, why: `each room type (${representativeRooms(layout).length} rooms); the worst case is reported` } : auto;
  const locs = mode === "types" ? representativeRooms(layout) : [{ zoneId: target.zoneId, name: target.name }];
  const total = STRESS_KINDS.reduce((t, k) => t + (ROOM_BASED.includes(k) ? locs.length * 2 + 1 : 2), 0);
  const scenarios: ScenarioResult[] = [];
  let k = 0;
  const tick = (label: string) => (p: number) => ({ progress: Math.min(1, (k + p) / total), label });
  for (const kind of STRESS_KINDS) {
    const where = ROOM_BASED.includes(kind) ? locs : [{ zoneId: target.zoneId, name: target.name }];
    const tested: { loc: { zoneId: string; name: string }; base: Run; alt: Run; resp: { label: string } }[] = [];
    for (const loc of where) {
      const at = ROOM_BASED.includes(kind) && where.length > 1 ? ` · ${loc.name}` : "";
      const base = yield* drive(runOne(layout, kind, x, loc.zoneId, false, null), tick(`${STRESS_LABEL[kind]}${at}`)); k++;
      const resp = response(kind, loc.name, loc.zoneId);
      const alt = yield* drive(runOne(layout, kind, x, loc.zoneId, true, resp.action), tick(`${STRESS_LABEL[kind]}${at}: tested response`)); k++;
      tested.push({ loc, base, alt, resp });
    }
    // Worst location: lowest baseline score, then the hardest to mitigate (lowest score with the response).
    const worst = tested.reduce((a, b) => (b.base.score < a.base.score || (b.base.score === a.base.score && b.alt.score < a.alt.score) ? b : a));
    let evacuation: Evacuation | null = null;
    if (ROOM_BASED.includes(kind)) {
      const ev = yield* drive(runOne(layout, kind, x, worst.loc.zoneId, false, { type: "evacuate" }), tick(`${STRESS_LABEL[kind]}: evacuation`)); k++;
      evacuation = { lowestHealth: ev.impact.lowestHealth, baselineHealth: worst.base.impact.lowestHealth, stranded: ev.stranded, lastOutS: ev.lastOutS };
    }
    const { base, alt, resp, loc } = worst;
    const resp_ = { label: resp.label, score: alt.score, unsafeRooms: alt.unsafeRooms, helps: alt.score > base.score || alt.unsafeRooms < base.unsafeRooms };
    const status: Status = base.rooms.some((r) => r.status === "unsafe") || base.impact.crewLost ? "unsafe" : base.rooms.some((r) => r.status === "caution") ? "caution" : "nominal";
    const roomBased = ROOM_BASED.includes(kind);
    scenarios.push({
      kind, label: STRESS_LABEL[kind], target: roomBased ? loc : null, score: base.score, status, rooms: base.rooms,
      affected: base.rooms.filter((r) => r.status !== "nominal").sort((a, b) => a.score - b.score).map((r) => r.zoneId), impact: base.impact, response: resp_,
      recommendations: scenarioAdvice(kind, base, roomBased ? loc : null, resp_, evacuation, C),
      locations: roomBased ? tested.map((t) => ({ zoneId: t.loc.zoneId, name: t.loc.name, score: t.base.score, responseScore: t.alt.score, unsafeRooms: t.base.unsafeRooms })).sort((a, b) => a.score - b.score || a.responseScore - b.responseScore) : [], evacuation,
    });
  }
  // Habitat level: mean of the scenario scores; per room: the mean over scenarios and the scenario that hurt most.
  const score = Math.round(scenarios.reduce((t, s) => t + s.score, 0) / scenarios.length);
  const rooms = zones.map((z) => {
    const per = scenarios.map((s) => ({ kind: s.kind, r: s.rooms.find((r) => r.zoneId === z.id) })).filter((x) => x.r);
    const sc = per.length ? Math.round(per.reduce((t, x) => t + x.r!.score, 0) / per.length) : 100;
    const w = per.length ? per.reduce((a, b) => (b.r!.score < a.r!.score ? b : a)) : null;
    return { zoneId: z.id, name: z.name, floorId: per[0]?.r!.floorId ?? "ground", score: sc, status: rating(sc, C), worstScenario: (w?.kind ?? "breach") as StressKind };
  }).sort((a, b) => a.score - b.score);
  const recommendations: string[] = [], notes: string[] = [];
  const fragile = rooms.filter((r) => scenarios.filter((s) => s.rooms.find((x) => x.zoneId === r.zoneId)?.status === "unsafe").length >= Math.ceil(scenarios.length / 2));
  if (fragile.length) recommendations.push(`Weakest rooms (unsafe in at least half of the scenarios): ${fragile.map((r) => r.name).slice(0, 6).join(", ")}.`);
  const best = scenarios.filter((s) => s.response?.helps).sort((a, b) => b.response!.score - b.score - (a.response!.score - a.score))[0];
  if (best) recommendations.push(`Biggest gain from a prepared response: ${best.label} — ${best.response!.label} (score ${best.score} → ${best.response!.score}).`);
  if (mode === "types") for (const s of scenarios.filter((x) => x.locations.length > 1 && x.locations[0].score !== x.locations[x.locations.length - 1].score)) recommendations.push(`${s.label}: the worst location is ${s.locations[0].name} (score ${s.locations[0].score}); the best is ${s.locations[s.locations.length - 1].name} (${s.locations[s.locations.length - 1].score}).`);
  const eg = analyseBuildingEgress(layout, x.a);
  if (eg.unreachable.length) recommendations.push(`${eg.unreachable.length} room(s) have no evacuation route (EGR-01): ${eg.unreachable.map((u) => zones.find((z) => z.id === u.zoneId)?.name ?? u.zoneId).slice(0, 5).join(", ")}. Fix these first in the audit.`);
  if (destination === "earth") notes.push("At an Earth analog site the outside air is at cabin pressure, so a hull breach does not depressurise the habitat.");
  notes.push(mode === "types" ? `Room-based emergencies were tested in ${locs.map((l) => l.name).join(", ")}; each scenario reports its worst location.` : `Room-based emergencies happen in ${target.name}: ${target.why}.`);
  notes.push("Baseline: nobody responds (no repairs). The tested response adds the crew's repairs and one action.");
  // Egress emergencies run on the layout, not the mission engine, so they are measured here rather than
  // simulated: no window, no physics, about a millisecond for the set. The habitat score above is unchanged
  // by design — mixing a room-habitability score with a reachability score in one mean would make every
  // result saved before M24 incomparable with a fresh one. They are reported side by side instead (D-044).
  const egressRuns = egressScenarios(layout, x.a);
  const egSummary = egressSummary(egressRuns);
  const egress = egSummary ? { scenarios: egressRuns, ...egSummary } : undefined;
  if (egress) {
    const bad = egressRuns.filter((e) => e.status === "unsafe");
    if (bad.length) recommendations.push(`Way out: ${bad.map((e) => `${e.label.toLowerCase()} strands ${e.stranded.length} room(s)`).join("; ")}. These are layout failures, not atmosphere failures, and the habitat score above does not include them.`);
    notes.push("Egress emergencies (exit, doors, vertical links) are scored on the share of rooms that still reach an exit, not on room habitability, so they are reported separately from the habitat score.");
  }
  return { ok: true, destination, mode, target, score, status: rating(score, C), scenarios, rooms, recommendations, notes, ms: Date.now() - t0, ...(egress ? { egress } : {}) };
}

export function runStressTest(layout: HabitatScenario, opts: StressOptions = {}): StressResult {
  const g = stressTestSteps(layout, opts);
  let n = g.next();
  while (!n.done) n = g.next();
  return n.value;
}
