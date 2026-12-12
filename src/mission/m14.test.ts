import { describe, expect, it } from "vitest";
import { allZones, floorOfZone } from "../domain/building";
import { demoBuilding } from "../domain/sample";
import { LS, pressures, SYSTEMS } from "../sim/lifeSupport";
import { advise, candidates, compare, forecast } from "./advisor";
import { activityOf, metabolicFactor, roster, SCHEDULE_MEAN, scheduledActivity, ACTIVITY_FACTOR, ACTIVITY_ROOM, type Activity } from "./crew";
import { advanceMission, applyAction, createMission, failurePlan, habitatFor, MISSION, missionMarkers, opsStart, type Mission, type MissionState, type Ops, type ScenarioKind } from "./mission";
import { loadMissions, missionProblems, saveMissions } from "./missionStore";
import { compareReports, missionReport, reportMarkdown } from "./report";
import { benchDescribe } from "../testing/bench";

const T = "2026-01-01T00:00:00.000Z";
const H = 3600, D = 86400;
const OPS: Ops = { shifts: "single", resupplyDays: 0, failures: false, spares: 4 };
const make = (kind: ScenarioKind = "none", o: Partial<Ops> = {}, x: Partial<{ days: number; atHour: number; seed: number; crew: number }> = {}): Mission =>
  createMission({ id: "m14", name: "Ops", layout: demoBuilding(T), destination: "lunar", crew: x.crew ?? 6, durationDays: x.days ?? 3, emergency: { kind, atHour: x.atHour ?? 6 }, seed: x.seed ?? 42, now: T, ops: { ...OPS, ...o } });
const run = (m: Mission, s: MissionState, sec: number) => advanceMission(m, s, sec);
const toOps = (m: Mission, extra = 0) => run(m, m.state, opsStart(m) + extra);
const kv = () => { const x = new Map<string, string>(); return { getItem: (k: string) => x.get(k) ?? null, setItem: (k: string, v: string) => void x.set(k, v), map: x }; };

describe("crew and schedule (M14)", () => {
  it("the schedule covers 24 h and its normaliser makes a full day equal the M12 daily average", () => {
    let sum = 0;
    for (let i = 0; i < 24 * 60; i++) sum += ACTIVITY_FACTOR[scheduledActivity(i / 60)];
    expect(sum / (24 * 60) / SCHEDULE_MEAN).toBeCloseTo(1, 6);
    expect(scheduledActivity(23)).toBe("sleep");
    expect(scheduledActivity(15.5)).toBe("exercise");
  });
  it("roster: roles cycle, staggered groups alternate, activities shift by 2 h", () => {
    const r = roster(6, "staggered");
    expect(r.map((c) => c.name)).toEqual(["Commander 1", "Engineer 1", "Medical officer 1", "Scientist 1", "Engineer 2", "Scientist 2"]);
    expect(r.map((c) => c.group)).toEqual([0, 1, 0, 1, 0, 1]);
    expect(activityOf(r[0], 15.5, false)).toBe("exercise");
    expect(activityOf(r[1], 15.5, false)).toBe("work");
    expect(activityOf(r[1], 17.5, false)).toBe("exercise");
    expect(activityOf({ ...r[0], task: "fans" }, 3, false)).toBe("repair");
    expect(activityOf(r[0], 3, true)).toBe("sheltering");
  });
  it("staggered shifts lower the peak metabolic load; the daily mean is the same", () => {
    const peak = (sh: "single" | "staggered") => { const r = roster(6, sh); let max = 0, sum = 0; for (let i = 0; i < 1440; i++) { const f = metabolicFactor(r.map((c) => activityOf(c, i / 60, false)), 6); max = Math.max(max, f); sum += f; } return { max, mean: sum / 1440 }; };
    const a = peak("single"), b = peak("staggered");
    expect(b.max).toBeLessThan(a.max - 0.5);
    expect(a.mean).toBeCloseTo(1, 6);
    expect(b.mean).toBeCloseTo(1, 6);
  });
  it("one full day of operations uses the M12 daily O₂ amount (±1 %), with a CO₂ peak during exercise", () => {
    const m = make("none");
    const start = toOps(m, 0), h = habitatFor(m);
    let s = start, peak = 0, peakHour = 0, prev = pressures(start.ls!, h).co2;
    // with the generator off we can see consumption directly: O2 drop over 24 h
    s = applyAction(m, s, { type: "toggle", system: "o2Generator" });
    const p0 = pressures(s.ls!, h).o2, n0 = s.ls!.n.o2;
    for (let i = 0; i < 24 * 6; i++) { s = run(m, s, 600); const c = pressures(s.ls!, h).co2; if (c - prev > peak) { peak = c - prev; peakHour = (6 + (s.t - start.t) / H) % 24; } prev = c; } // fastest CO2 rise
    const usedKg = (n0 - s.ls!.n.o2) * 0.032;
    expect(usedKg / (6 * LS.o2PerCrewKgDay)).toBeGreaterThan(0.99);
    expect(usedKg / (6 * LS.o2PerCrewKgDay)).toBeLessThan(1.01);
    expect(p0).toBeGreaterThan(20);
    expect(peakHour).toBeGreaterThanOrEqual(15);
    expect(peakHour).toBeLessThanOrEqual(18);
  });
  it("crew members are in rooms of the right type; 3D markers show one per crew member", () => {
    const m = make("none");
    const s = toOps(m, 9.5 * H); // 15:30 local: exercise
    const mk = missionMarkers({ ...m, state: s }).filter((x) => x.kind === "crew");
    expect(mk).toHaveLength(6);
    const zones = allZones(m.layout);
    for (const x of mk) { const z = zones.find((q) => floorOfZone(m.layout, q.id) === x.floorId && x.x >= q.rect.x && x.x <= q.rect.x + q.rect.width && x.y >= q.rect.y && x.y <= q.rect.y + q.rect.length); expect(z?.type).toBe(ACTIVITY_ROOM["exercise" as Activity]); }
    expect(mk[0].label).toMatch(/exercise/);
  });
});

describe("operations: repairs, spares, food, resupply (M14)", () => {
  it("a repair needs a crew member, uses a spare, prefers an engineer and takes crew-hours", () => {
    const m = make("malfunction", {}, { atHour: 2 });
    let s = toOps(m, 2 * H + 10);
    const sys = s.ls!.failed![0];
    s = applyAction(m, s, { type: "repair", target: sys });
    const r = s.repairs[0];
    expect(s.crew!.find((c) => c.id === r.crewId)!.role).toBe("engineer");
    expect(s.spares).toBe(3);
    expect(r.workH).toBe(MISSION.repairH[sys]);
    s = run(m, s, (r.workH! + 0.5) * H);
    expect(s.ls!.failed).toEqual([]);
    expect(s.crew!.every((c) => c.task === null)).toBe(true);
    expect(s.stats!.repairsDone).toBe(1);
  });
  it("without spare kits a repair is improvised at 3× the work; a non-engineer is slower", () => {
    const m = make("malfunction", { spares: 0 }, { atHour: 2 });
    let s = toOps(m, 2 * H + 10);
    const sys = s.ls!.failed![0];
    s = applyAction(m, s, { type: "repair", target: sys, crewId: "c1" }); // the commander
    expect(s.repairs[0].workH).toBe(MISSION.repairH[sys] * 3);
    expect(s.repairs[0].crewId).toBe("c1");
    s = run(m, s, MISSION.repairH[sys] * 3 * H + 60);
    expect(s.ls!.failed).toEqual([sys]); // 0.7 efficiency: not done yet
  });
  it("evacuation pauses repair work; repairs are refused while evacuated", () => {
    const m = make("breach", {}, { atHour: 2 });
    let s = toOps(m, 2 * H + 10);
    s = applyAction(m, s, { type: "repair", target: "breach" });
    s = applyAction(m, s, { type: "evacuate" });
    const done0 = s.repairs[0].doneH;
    s = run(m, s, H);
    expect(s.repairs[0].doneH).toBe(done0);
    const r = applyAction(m, s, { type: "repair", target: "power" });
    expect(r.repairs).toHaveLength(1);
  });
  it("food is consumed per crew-day; a scheduled resupply delivers food, water, spares and N₂", () => {
    const m = make("none", { resupplyDays: 2 }, { days: 5 });
    const a = toOps(m, 10);
    const food0 = a.foodKg!;
    expect(m.state.foodKg).toBeCloseTo(6 * 1.8 * (2 + MISSION.ops.foodMarginDays), 6);
    const b = run(m, a, 2 * D + 60);
    expect(b.resupplies).toBe(1);
    expect(b.spares).toBe(4 + MISSION.ops.resupplySpares);
    expect(b.stats!.delivered.foodKg).toBeCloseTo(6 * 1.8 * 2, 6);
    expect(b.foodKg!).toBeCloseTo(m.state.foodKg! - b.stats!.foodUsedKg + b.stats!.delivered.foodKg, 6);
    expect(food0).toBeLessThan(m.state.foodKg!);
    expect(b.stats!.foodUsedKg).toBeCloseTo(6 * 1.8 * (2 * D + 60) / D, 1);
    expect(b.log.some((l) => l.text.startsWith("Resupply 1 delivered"))).toBe(true);
  });
  it("fatigue rises with a night-time repair and slows the work", () => {
    const m = make("malfunction", {}, { atHour: 17 }); // 23:00 local
    let s = toOps(m, 17 * H + 10);
    const sys = s.ls!.failed![0];
    s = applyAction(m, s, { type: "repair", target: sys });
    const id = s.repairs[0].crewId!, f0 = s.crew!.find((c) => c.id === id)!.fatigue;
    const asleep = s.crew!.find((c) => c.id !== id)!.fatigue;
    s = run(m, s, 2 * H);
    expect(s.crew!.find((c) => c.id === id)!.fatigue).toBeGreaterThan(f0 + 5);
    expect(s.crew!.find((c) => c.id !== id && c.task === null)!.fatigue).toBeLessThan(asleep);
  });
});

describe("emergencies: random failures and cascades (M14)", () => {
  it("the failure plan is seeded, sorted and within the mission; failures happen at their planned time", () => {
    const p = failurePlan(5, 120);
    expect(p).toEqual(failurePlan(5, 120));
    expect(p.length).toBeGreaterThan(0);
    expect(p.every((f, i) => f.atHour >= 2 && f.atHour < 120 * 24 && (i === 0 || p[i - 1].atHour <= f.atHour) && SYSTEMS.includes(f.system))).toBe(true);
    const m = { ...make("none", { failures: true }, { days: 120, seed: 5 }), plan: [{ atHour: 3, system: "fans" as const }] };
    expect(toOps(m, 3 * H - 10).ls!.failed).toEqual([]);
    const s = toOps(m, 3 * H + 10);
    expect(s.ls!.failed).toEqual(["fans"]);
    expect(s.stats!.failures).toBe(1);
  });
  it("an unsuppressed fire in an equipment room damages its equipment after 30 min; suppressed early it does not", () => {
    const base = make("fire", {}, { atHour: 2 });
    const storage = allZones(base.layout).find((z) => z.type === "storage")!;
    // pick a seed whose fire lands in a storage room
    let m = base;
    for (let seed = 1; seed < 200; seed++) { const c = make("fire", {}, { atHour: 2, seed }); const s = toOps(c, 2 * H + 10); if (s.fire && allZones(c.layout).find((z) => z.id === s.fire!.zoneId)!.type === storage.type) { m = c; break; } }
    let s = toOps(m, 2 * H + 10);
    expect(allZones(m.layout).find((z) => z.id === s.fire!.zoneId)!.type).toBe("storage");
    const early = run(m, applyAction(m, s, { type: "suppress-fire" }), H);
    expect(early.ls!.failed).toEqual([]);
    s = run(m, s, 31 * 60);
    expect(s.ls!.failed!.length).toBe(1);
    expect(s.log.some((l) => l.text.startsWith("Fire damaged"))).toBe(true);
  });
  it("sheltering protects for 12 h, then suit supplies run out", () => {
    const m = make("breach", {}, { atHour: 1 });
    let s = applyAction(m, toOps(m, H + 10), { type: "evacuate" });
    s = run(m, s, 11 * H);
    expect(Math.min(...s.crew!.map((c) => c.health))).toBe(100);
    s = run(m, s, 3 * H);
    expect(Math.min(...s.crew!.map((c) => c.health))).toBeLessThan(100);
  });
});

describe("standing order (M14)", () => {
  it("unattended failures are fatal without it; with it, free crew repair them and the mission completes", () => {
    const o = { failures: true, resupplyDays: 10 };
    const a = make("none", o, { days: 30 }), b = make("none", { ...o, autoRepair: true }, { days: 30 });
    expect(a.plan!.length).toBeGreaterThan(0);
    expect(run(a, a.state, opsStart(a) + 31 * D).outcome).toBe("failed");
    const e = run(b, b.state, opsStart(b) + 31 * D);
    expect(e.outcome).toBe("complete");
    expect(e.stats!.repairsDone).toBe(e.stats!.failures);
    expect(e.log.filter((l) => l.text.startsWith("Repair started")).length).toBe(e.stats!.failures);
  });
});

describe("reproducibility and persistence (M14)", () => {
  const m = make("fire", { failures: true, resupplyDays: 2, shifts: "staggered" }, { days: 6, atHour: 20, seed: 9 });
  const total = opsStart(m) + 2.5 * D;
  it("same state for any playback chunking and across save → reload → continue", () => {
    const a = run(m, m.state, total);
    let b = m.state;
    for (let t = 0; t < total; t += 4321) b = run(m, b, Math.min(4321, total - t));
    expect({ ...b, carry: 0 }).toEqual({ ...a, carry: 0 });
    const half = run(m, m.state, total / 2);
    const store = kv();
    expect(saveMissions([{ ...m, state: half }], store)).toBeUndefined();
    const back = loadMissions(store).missions[0];
    expect(missionProblems(back)).toEqual([]);
    expect(run(back, back.state, total / 2)).toEqual(run(m, half, total / 2));
  });
  it("M13 records (no ops) still validate and run without crew; invalid M14 fields are reported", () => {
    const old = createMission({ id: "old", name: "M13", layout: demoBuilding(T), destination: "lunar", crew: 6, durationDays: 3, emergency: { kind: "none", atHour: 0 }, seed: 1, now: T });
    expect(missionProblems(old)).toEqual([]);
    expect(toOps(old, H).crew).toBeUndefined();
    expect(missionProblems({ ...m, ops: { ...m.ops, shifts: "x" } })).toContain("invalid operations settings");
    expect(missionProblems({ ...m, state: { ...m.state, crew: [] } })).toContain("invalid crew or supplies state");
  });
});

describe("decision support (M14)", () => {
  it("the forecast is the mission engine run ahead (same end state values)", () => {
    const m = make("breach", {}, { atHour: 2 });
    const s = toOps(m, 2 * H + 10);
    const f = forecast(m, s, 12);
    const direct = run(m, s, 12 * H); // the crew is lost within 12 h if nothing is done: both stop there
    expect(direct.outcome).toBe("failed");
    expect(f.lost).toBe(true);
    expect(f.samples.at(-1)!.t).toBe(direct.t);
    expect(f.unsafeH).toBeCloseTo((direct.unsafeSeconds - s.unsafeSeconds) / H, 9);
    expect(f.samples.at(-1)!.pressure).toBe(Math.round(pressures(direct.ls!, habitatFor(m)).total * 10) / 10);
    expect(f.firstUnsafe!.t).toBeLessThan(direct.t);
    expect(f.firstUnsafe!.what).toContain("Oxygen partial pressure"); // O₂ falls below its unsafe limit first in a breach
  });
  it("the advisor recommends the recovery action for each emergency and it beats doing nothing", () => {
    const expectFirst: Partial<Record<ScenarioKind, string>> = { breach: "repair", fire: "suppress-fire", power: "repair", o2: "repair" };
    for (const [kind, type] of Object.entries(expectFirst)) {
      const m = make(kind as ScenarioKind, {}, { atHour: 2, days: 5 });
      const s = toOps(m, 2 * H + 10);
      const a = advise(m, s, { hours: 24, maxSteps: 2 });
      expect(a.steps.length, kind).toBeGreaterThan(0);
      expect(a.steps[0].action.type, kind).toBe(type);
      expect(compare(a.steps[0].outlook, a.baseline), kind).toBeGreaterThan(0);
      expect(a.steps[0].reasons.length).toBeGreaterThan(0);
    }
  });
  it("nominal operations: nothing to recommend (no change would improve the forecast)", () => {
    const m = make("none");
    const s = toOps(m, 4 * H);
    expect(advise(m, s).steps).toEqual([]);
    expect(candidates(m, s).some((c) => c.label.includes("save power"))).toBe(false);
  });
});

describe("mission report and comparison (M14)", () => {
  it("report from saved state: objectives, exact stats for M14, sampled peaks for M13; Markdown is labelled as simulated", () => {
    const m = make("breach", { failures: true }, { atHour: 2, days: 2 });
    let s = toOps(m, 2 * H + 10);
    s = applyAction(m, s, { type: "repair", target: "breach" });
    s = run(m, s, 3 * D);
    const r = missionReport({ ...m, state: s });
    expect(r.model).toBe("M14");
    expect(r.outcome).toBe("complete");
    expect(r.emergency.firstActionAfterH).toBe(0);
    expect(r.peaks!.sampled).toBe(false);
    expect(r.energyOutKWh).toBeGreaterThan(0);
    expect(r.crewHours!.sleep).toBeGreaterThan(6 * 2 * 7);
    const md = reportMarkdown(r);
    expect(md).toMatch(/simulated exposure score, not a medical model/);
    expect(md).toMatch(/Not a certified analysis/);
    const old = createMission({ id: "o", name: "Old", layout: demoBuilding(T), destination: "lunar", crew: 6, durationDays: 1, emergency: { kind: "none", atHour: 0 }, seed: 1, now: T });
    const ro = missionReport({ ...old, state: run(old, old.state, 6 * D) });
    expect(ro.model).toBe("M13");
    expect(ro.peaks!.sampled).toBe(true);
    const rows = compareReports(r, ro);
    expect(rows.find((x) => x.label === "Lowest pressure")!.better).toBe("b");
    expect(rows.find((x) => x.label === "Energy used")!.b).toBe("n/a");
  });
});

benchDescribe("performance (M14, measured)", () => {
  it("30-day M14 mission, 48 h forecast and the advisor", () => {
    const m = make("none", { failures: true, resupplyDays: 10, shifts: "staggered", autoRepair: true }, { days: 30 }); // standing order keeps it going for the full 30 days
    const fire = make("fire", {}, { days: 30, atHour: 50 });
    let t = performance.now();
    const end = run(m, m.state, opsStart(m) + 31 * D);
    const full = performance.now() - t;
    const m13 = createMission({ id: "b", name: "M13", layout: m.layout, destination: "lunar", crew: 6, durationDays: 30, emergency: { kind: "none", atHour: 0 }, seed: m.seed, now: T });
    t = performance.now(); run(m13, m13.state, opsStart(m13) + 31 * D); const old = performance.now() - t;
    expect(end.outcome).toBe("complete");
    expect(end.t).toBeGreaterThanOrEqual(opsStart(m) + 30 * D);
    const s = toOps(fire, 50 * H + 10); // during a fire: many options to simulate
    t = performance.now(); forecast(fire, s, 48); const fc = performance.now() - t;
    t = performance.now(); const a = advise(fire, s); const adv = performance.now() - t;
    console.log(`M14 bench: 30-day mission ${full.toFixed(0)} ms (same mission on the M13 model ${old.toFixed(0)} ms), 48 h forecast ${fc.toFixed(0)} ms, advisor ${adv.toFixed(0)} ms (${a.evaluated} forecasts)`);
    expect(full).toBeLessThan(6000);
  });
});
