import { describe, expect, it } from "vitest";
import { demoBuilding } from "../domain/sample";
import { pressures, LS } from "../sim/lifeSupport";
import { advanceMission, applyAction, createMission, habitatFor, MISSION, missionEnd, missionMarkers, opsStart, phaseAt, progress, reserves, scenarioTarget, timeline, type Mission, type MissionState, type ScenarioKind } from "./mission";
import { duplicateMission, loadMissions, MISSION_KEY, missionProblems, saveMissions } from "./missionStore";
import { benchDescribe } from "../testing/bench";

const T = "2026-01-01T00:00:00.000Z";
const H = 3600, D = 86400;
const make = (kind: ScenarioKind = "none", opts: Partial<{ destination: "lunar" | "mars" | "orbit"; days: number; atHour: number; seed: number }> = {}): Mission =>
  createMission({ id: "m1", name: "Test", layout: demoBuilding(T), destination: opts.destination ?? "lunar", crew: 6, durationDays: opts.days ?? 3, emergency: { kind, atHour: opts.atHour ?? 6 }, seed: opts.seed ?? 42, now: T });
const run = (m: Mission, s: MissionState, seconds: number) => advanceMission(m, s, seconds);
const toOps = (m: Mission, extra = 0) => run(m, m.state, opsStart(m) + extra);
const kv = () => { const x = new Map<string, string>(); return { getItem: (k: string) => x.get(k) ?? null, setItem: (k: string, v: string) => void x.set(k, v), map: x }; };

describe("mission timeline and lifecycle (M13)", () => {
  it("launch → transit → landing → operations, with destination-specific transit", () => {
    const m = make();
    expect(timeline(m).map((p) => [p.kind, p.end - p.start])).toEqual([["launch", 6 * H], ["transit", 3 * D], ["arrival", 3 * H], ["operations", 3 * D]]);
    expect(timeline(make("none", { destination: "mars" }))[1].end - timeline(make("none", { destination: "mars" }))[1].start).toBe(180 * D);
    expect(phaseAt(m, 0)).toBe("launch");
    expect(phaseAt(m, opsStart(m) + 1)).toBe("operations");
    expect(phaseAt(m, missionEnd(m))).toBe("complete");
  });
  it("a mission with no emergency runs to completion: habitat activated at operations, phases logged in order, objectives met", () => {
    const m = make();
    const pre = run(m, m.state, opsStart(m) - 60);
    expect(pre.ls).toBeNull(); // nothing consumed before the habitat is occupied
    const end = run(m, m.state, missionEnd(m) + 60);
    expect(end.outcome).toBe("complete");
    expect(progress({ ...m, state: end })).toBe(1);
    expect(end.log.filter((l) => l.kind === "phase").map((l) => l.text.split(":")[0])).toEqual(["Launch", "Transit", "Landing / docking", "Habitat operations", "Mission complete"]);
    expect(end.objectives.every((o) => o.status === "met")).toBe(true);
    expect(end.health).toBe(100);
    expect(end.history.length).toBeGreaterThan(100);
  });
  it("a 180-day Mars transit is skipped in jumps (nothing to simulate) and costs almost nothing", () => {
    const m = make("none", { destination: "mars" });
    const t = performance.now();
    const s = run(m, m.state, opsStart(m) - 10);
    expect(performance.now() - t).toBeLessThan(200);
    expect(s.t).toBe(opsStart(m) - 10);
    expect(s.ls).toBeNull();
    expect(run(m, s, 10).ls).not.toBeNull(); // activated exactly when operations begin
  });
});

describe("reproducibility (M13)", () => {
  const m = make("breach");
  const total = opsStart(m) + 20 * H;
  it("the same mission time gives the same state, whatever the playback chunks (speed)", () => {
    const a = run(m, m.state, total);
    let b = m.state;
    for (let t = 0; t < total; t += 37.5) b = run(m, b, 37.5); // 37.5 s chunks: not a multiple of the 10 s step
    let c = m.state;
    for (let t = 0; t < total; t += 3600) c = run(m, c, 3600);
    expect({ ...b, carry: 0 }).toEqual({ ...a, carry: 0 });
    expect(c).toEqual(a);
  });
  it("save mid-run, reload from JSON, continue = one continuous run", () => {
    const half = run(m, m.state, opsStart(m) + 7 * H);
    const reloaded: MissionState = JSON.parse(JSON.stringify(half));
    expect(run(m, reloaded, 13 * H)).toEqual(run(m, m.state, total));
  });
  it("actions at the same mission time give the same outcome", () => {
    const go = () => { let s = toOps(m, 6 * H + 600); s = applyAction(m, s, { type: "repair", target: "breach" }); return run(m, s, 10 * H); };
    expect(go()).toEqual(go());
  });
});

describe("emergency scenarios and recovery (M13)", () => {
  it("hull breach: pressure falls; sealing (2 h) + repressurising recovers above 90 kPa and meets the objective", () => {
    const m = make("breach");
    let s = toOps(m, 6 * H + 30 * 60);
    const h = habitatFor(m);
    expect(pressures(s.ls!, h).total).toBeLessThan(101);
    expect(s.log.some((l) => l.text.startsWith("Hull breach"))).toBe(true);
    // Repressurising while the breach is open is refused.
    expect(applyAction(m, s, { type: "repressurize" }).repressurizing).toBe(false);
    s = applyAction(m, s, { type: "repair", target: "breach" });
    s = run(m, s, MISSION.repairH.breach * H + 60);
    expect(s.ls!.events.breach).toBe(false);
    s = applyAction(m, s, { type: "repressurize" });
    s = run(m, s, 2 * H);
    expect(pressures(s.ls!, h).total).toBeGreaterThan(90);
    expect(s.objectives.find((o) => o.id === "recover")!.status).toBe("met");
    expect(s.reserveN2Kg).toBeLessThan(6 * MISSION.reserveN2PerCrewKg);
  });
  it("hull breach left alone: unsafe pressure, crew health falls, recovery fails", () => {
    const m = make("breach", { days: 5 });
    const s = toOps(m, 6 * H + 30 * H);
    expect(s.objectives.find((o) => o.id === "recover")!.status).toBe("failed");
    expect(s.health).toBeLessThan(100);
    expect(s.log.some((l) => l.kind === "alert" && l.severity === "unsafe")).toBe(true);
  });
  it("power failure: battery drains; repairing restores generation", () => {
    const m = make("power", { atHour: 12 });
    let s = toOps(m, 12 * H + 3 * H);
    expect(s.ls!.events.powerFailure).toBe(true);
    const b = s.ls!.batteryKWh;
    s = applyAction(m, s, { type: "repair", target: "power" });
    s = run(m, s, MISSION.repairH.power * H + 60);
    expect(s.ls!.events.powerFailure).toBe(false);
    expect(s.ls!.batteryKWh).not.toBe(b);
    expect(s.objectives.find((o) => o.id === "recover")!.status).toBe("met");
  });
  it("oxygen depletion: generator failed and water dumped; emergency O2 + repair recovers O2 above 19 kPa", () => {
    const m = make("o2");
    let s = toOps(m, 6 * H + 60);
    expect(s.ls!.failed).toContain("o2Generator");
    expect(s.ls!.waterKg).toBeLessThan(6 * LS.waterPerCrewKgDay * LS.waterDaysInitial * 0.3);
    s = applyAction(m, s, { type: "release-o2" });
    s = applyAction(m, s, { type: "repair", target: "o2Generator" });
    s = run(m, s, MISSION.repairH.o2Generator * H + 2 * H);
    expect(s.ls!.failed).not.toContain("o2Generator");
    expect(s.objectives.find((o) => o.id === "recover")!.status).toBe("met");
  });
  it("equipment malfunction: the seeded system fails; repair brings it back", () => {
    const m = make("malfunction", { seed: 7 });
    const sys = scenarioTarget(m).system!;
    expect(scenarioTarget(m)).toEqual(scenarioTarget(make("malfunction", { seed: 7 })));
    let s = toOps(m, 6 * H + 60);
    expect(s.ls!.failed).toEqual([sys]);
    // A failed system cannot run even when switched on; a repair that is not needed is a no-op.
    expect(applyAction(m, s, { type: "repair", target: sys === "fans" ? "scrubber" : "fans" })).toBe(s);
    s = applyAction(m, s, { type: "repair", target: sys });
    s = run(m, s, MISSION.repairH[sys] * H + 60);
    expect(s.ls!.failed).toEqual([]);
    expect(s.objectives.find((o) => o.id === "recover")!.status).toBe("met");
  });
  it("fire: burns O2, makes CO2 and heat; evacuating protects the crew; suppression puts it out; returning completes recovery", () => {
    const m = make("fire");
    const h = habitatFor(m);
    const at = toOps(m, 6 * H - 60);
    let s = run(m, at, 10 * 60 + 60);
    expect(s.fire!.active).toBe(true);
    const p0 = pressures(at.ls!, h), p1 = pressures(s.ls!, h);
    expect(p1.co2).toBeGreaterThan(p0.co2);
    expect(s.ls!.tempC).toBeGreaterThan(at.ls!.tempC);
    const exposed = run(m, s, H).health;
    const evac = applyAction(m, s, { type: "evacuate" }, 45);
    expect(evac.log.at(-1)!.text).toMatch(/evacuation model estimate 45 s/);
    expect(run(m, evac, H).health).toBeGreaterThan(exposed);
    expect(applyAction(m, evac, { type: "return" })).toBe(evac); // cannot return while it burns
    let x = applyAction(m, evac, { type: "suppress-fire" });
    x = run(m, x, MISSION.fire.suppressS + 20);
    expect(x.fire!.active).toBe(false);
    x = applyAction(m, x, { type: "return" });
    x = run(m, x, 60);
    expect(x.objectives.find((o) => o.id === "recover")!.status).toBe("met");
  });
  it("crew health: falls under unsafe exposure (logged at thresholds), recovers 1 %/h when nominal, and the mission fails at 0", () => {
    const m = make("breach", { days: 10 });
    const s = toOps(m, 6 * H + 4 * D);
    expect(s.outcome).toBe("failed");
    expect(s.health).toBe(0);
    expect(s.log.some((l) => l.text.startsWith("Crew health below 30 %"))).toBe(true);
    expect(s.objectives.find((o) => o.id === "survive")!.status).toBe("failed");
    expect(run(m, s, D)).toBe(s); // a finished mission no longer changes
    expect(s.objectives.every((o) => o.status !== "pending")).toBe(true);
  });
});

describe("mission control data (M13)", () => {
  it("reserve predictions and 3D markers for fire, failures and breach", () => {
    const fire = make("fire"), s = toOps(fire, 6 * H + 60);
    const mk = missionMarkers({ ...fire, state: s });
    expect(mk[0]).toMatchObject({ kind: "fire", label: "FIRE" });
    expect(mk[0].floorId).toBe(s.fire!.floorId);
    const mal = make("malfunction", { seed: 7 }), s2 = toOps(mal, 6 * H + 60);
    expect(missionMarkers({ ...mal, state: s2 })[0].label).toMatch(/^FAILED: /);
    const br = make("breach"), s3 = toOps(br, 6 * H + 60);
    const b = missionMarkers({ ...br, state: s3 })[0];
    expect(b.kind).toBe("breach");
    expect([0, 12].includes(b.x) || [0, 8].includes(b.y)).toBe(true); // on the hull
    const r = reserves(fire, s)!;
    expect(r.waterDays).toBeGreaterThan(3);
    expect(r.reserveO2Hours).toBeCloseTo((6 * 3) / ((6 * 0.84) / 24), 6);
    expect(r.opsDaysLeft).toBeCloseTo(3 - 6 / 24 - 60 / D, 4);
  });
});

describe("mission persistence (M13)", () => {
  it("saves, reloads and duplicates missions under their own key; layouts are untouched", () => {
    const store = kv();
    store.setItem("orbital.layouts", "LAYOUTS");
    const m = make("breach");
    const running = { ...m, state: toOps(m, 6 * H + 2 * H) };
    expect(missionProblems(running)).toEqual([]);
    expect(saveMissions([running], store)).toBeUndefined();
    const back = loadMissions(store);
    expect(back.missions).toEqual([running]);
    expect(store.getItem("orbital.layouts")).toBe("LAYOUTS");
    const dup = duplicateMission(running, "m2", "2026-02-01T00:00:00.000Z");
    expect(dup).toMatchObject({ id: "m2", name: "Test (copy)" });
    expect(dup.state).toEqual(running.state);
    expect(dup.state).not.toBe(running.state);
  });
  it("invalid records are kept (never dropped by a later save); unreadable data is backed up", () => {
    const store = kv();
    const m = make();
    store.setItem(MISSION_KEY, JSON.stringify({ schemaVersion: 1, missions: [m, { id: "bad", name: 3 }] }));
    const r = loadMissions(store);
    expect(r.missions).toHaveLength(1);
    expect(r.kept).toHaveLength(1);
    saveMissions(r.missions, store, r.kept);
    expect(JSON.parse(store.getItem(MISSION_KEY)!).unloadable).toHaveLength(1);
    store.setItem(MISSION_KEY, "{not json");
    expect(loadMissions(store).warning).toMatch(/could not be read/);
    expect(store.getItem(`${MISSION_KEY}.unreadable-backup`)).toBe("{not json");
  });
  it("validation rejects broken definitions and states", () => {
    const m = make();
    expect(missionProblems({ ...m, destination: "venus" })).toContain("unknown destination");
    expect(missionProblems({ ...m, state: { ...m.state, health: "x" } })).toContain("invalid simulation state");
    const s = toOps(m, 60);
    expect(missionProblems({ ...m, state: { ...s, ls: { ...s.ls!, n: { o2: "x" } } } })).toContain("invalid life-support state");
  });
});

benchDescribe("benchmark (M13)", () => {
  it("a 30-day lunar mission with a fire runs to completion", () => {
    const m = make("fire", { days: 30 });
    const t = performance.now();
    let s = toOps(m, 6 * H + 60);
    s = applyAction(m, s, { type: "evacuate" }, 40);
    s = applyAction(m, s, { type: "suppress-fire" });
    s = run(m, s, 300);
    s = applyAction(m, s, { type: "return" });
    s = run(m, s, missionEnd(m));
    const ms = performance.now() - t;
    expect(s.outcome).toBe("complete");
    console.log(`mission: 30-day lunar operations with a fire, ${(missionEnd(m) / D).toFixed(1)} mission days, in ${ms.toFixed(0)} ms; ${s.history.length} samples, ${s.log.length} log entries`);
  });
});

describe("crew health model (M13)", async () => {
  const { healthRatePerH } = await import("./mission");
  const { readings, initialState } = await import("../sim/lifeSupport");
  it("caution conditions neither harm nor recover; unsafe harm; nominal recovers; evacuated crew is sheltered", () => {
    // P0-3: energy storage is sized per environment, so the start state is built for the environment it is read in.
    const m = make(), h = habitatFor(m), ls = initialState(h, 6, "lunar");
    const rs = readings(ls, h, "lunar");
    expect(healthRatePerH(rs, ls, false, false)).toBe(MISSION.recoveryPerH);
    const warm = { ...ls, tempC: 29 };
    expect(healthRatePerH(readings(warm, h, "lunar"), warm, false, false)).toBe(0);
    const hot = { ...ls, tempC: 40 };
    expect(healthRatePerH(readings(hot, h, "lunar"), hot, false, false)).toBe(-MISSION.harm.tempUnsafe);
    expect(healthRatePerH(rs, ls, true, false)).toBe(-MISSION.harm.smoke);
    expect(healthRatePerH(rs, ls, true, true)).toBe(0);
  });
});
