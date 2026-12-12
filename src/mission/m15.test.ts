import { describe, expect, it } from "vitest";
import { allZones } from "../domain/building";
import { demoBuilding, demoScenario } from "../domain/sample";
import type { HabitatScenario } from "../domain/types";
import { buildNetwork, initialAir, nodeValues, zonalFor } from "../sim/atmosphere";
import { habitatOf, initialState, readings, step, type Habitat } from "../sim/lifeSupport";
import { airColor } from "../view3d/atmosphereView";
import { advise, forecast, withoutFuture } from "./advisor";
import { ACTIVITY_ROOM } from "./crew";
import { handleForecast, ForecastClient, type ForecastWorkerLike } from "./forecastClient";
import { logistics, project } from "./logistics";
import { advanceMission, airLinks, applyAction, createMission, foodPerDay, habitatFor, missionMarkers, opsStart, roomStates, type Mission, type MissionState, type Ops, type ScenarioKind } from "./mission";
import { loadMissions, missionProblems, saveMissions } from "./missionStore";
import { missionReport } from "./report";
import { benchDescribe } from "../testing/bench";

const T = "2026-01-01T00:00:00.000Z";
const H = 3600, D = 86400;
const OPS: Ops = { shifts: "staggered", resupplyDays: 0, failures: false, spares: 4, spatial: true };
const make = (kind: ScenarioKind = "none", o: Partial<Ops> = {}, x: Partial<{ days: number; atHour: number; seed: number; layout: HabitatScenario; crew: number }> = {}): Mission => {
  const layout = x.layout ?? demoBuilding(T);
  return createMission({ id: "m15", name: "Spatial", layout, destination: "lunar", crew: x.crew ?? layout.crewSize, durationDays: x.days ?? 3, emergency: { kind, atHour: x.atHour ?? 6 }, seed: x.seed ?? 42, now: T, ops: { ...OPS, ...o } });
};
const run = (m: Mission, s: MissionState, sec: number) => advanceMission(m, s, sec);
const toOps = (m: Mission, extra = 0) => run(m, m.state, opsStart(m) + extra);
const rooms = (m: Mission, s: MissionState) => roomStates({ ...m, state: s });
const byName = (m: Mission, s: MissionState, name: string) => rooms(m, s).find((r) => r.name === name)!;
const kv = () => { const x = new Map<string, string>(); return { getItem: (k: string) => x.get(k) ?? null, setItem: (k: string, v: string) => void x.set(k, v), map: x }; };
const zoneOf = (m: Mission, s: MissionState, node: number) => rooms(m, s)[node].zoneId!;

describe("room network (M15)", () => {
  it("one node per room plus a circulation node per storey; links through doors and vertical connections", () => {
    const single = buildNetwork(demoScenario(T));
    expect(single.nodes.filter((n) => n.kind === "hall")).toHaveLength(1);
    expect(single.nodes.filter((n) => n.kind === "room")).toHaveLength(7);
    expect(single.links).toHaveLength(7);
    const b = buildNetwork(demoBuilding(T));
    expect(b.nodes.filter((n) => n.kind === "hall").map((n) => n.floorId)).toEqual(["ground", "deck-1", "deck-2"]);
    // 17 room doors; stair and lift 2 segments each, ladder 1, the air riser 2.
    expect(b.links.filter((l) => l.kind === "door")).toHaveLength(17);
    expect(b.links.filter((l) => l.kind !== "door").map((l) => l.ref)).toEqual(["c-stair", "c-stair", "c-lift", "c-lift", "c-ladder", "c-riser", "c-riser"]);
    expect(b.equipment.o2Generator).toBe(b.room.get("z-storage"));
    expect(b.equipment.fans).toBe(b.room.get("z-work"));
  });
  it("a shaft without the air utility carries no air; locked and self-closing doors are closed for air (ducts still ventilate)", () => {
    const s = demoBuilding(T);
    s.building!.connections = s.building!.connections.map((c) => (c.kind === "shaft" ? { ...c, utilities: ["power"] } : c));
    s.zones = s.zones.map((z) => (z.id === "z-sleep" ? { ...z, door: { ...z.door!, state: "locked" as const } } : z));
    const n = buildNetwork(s);
    expect(n.links.some((l) => l.ref === "c-riser")).toBe(false);
    const door = n.links.find((l) => l.ref === "z-sleep")!;
    expect(door.doorOpen).toBe(false);
    expect(door.duct).toBe(true);
  });
  it("is cached per layout object (the engine builds it once)", () => {
    const s = demoScenario(T);
    expect(buildNetwork(s)).toBe(buildNetwork(s));
    expect(zonalFor(buildNetwork(s))).toBe(zonalFor(buildNetwork(s)));
  });
});

describe("zonal physics (M15)", () => {
  const habitat = (s: HabitatScenario): Habitat => { const net = buildNetwork(s); return { ...habitatOf(s), volumeM3: net.volumeM3, zonal: zonalFor(net) }; };
  it("exchange conserves every gas; a uniform habitat stays uniform", () => {
    const s = demoBuilding(T), h = { ...habitat(s), crew: 0 }, net = buildNetwork(s);
    let ls = initialState(h);
    ls = { ...ls, air: initialAir(net, ls, h.volumeM3), systems: { o2Generator: false, scrubber: false, fans: true, thermal: false, recycler: false } };
    const air = ls.air!;
    air.co2[net.room.get("z-sleep")!] *= 20; // a CO2 pulse in one room
    const total = (x: typeof ls) => x.n.o2 + x.n.co2 + x.n.n2;
    const co2 = air.co2.reduce((a, b) => a + b, 0);
    for (let i = 0; i < 360; i++) ls = step(ls, h, "orbit");
    expect(ls.air!.co2.reduce((a, b) => a + b, 0)).toBeCloseTo(co2, 9);
    expect(total(ls)).toBeCloseTo(ls.air!.o2.reduce((a, b) => a + b, 0) + ls.air!.co2.reduce((a, b) => a + b, 0) + ls.air!.n2.reduce((a, b) => a + b, 0), 9);
    const o2 = net.nodes.map((_, i) => nodeValues(ls.air!, net, i).o2);
    expect(Math.max(...o2) - Math.min(...o2)).toBeLessThan(0.3);
  });
  it("a habitat with no rooms (one node) matches the lumped M12 model", () => {
    const s = { ...demoScenario(T), zones: [] }, z = habitat(s), lumped = habitatOf(s);
    let a = initialState(lumped), b = initialState(z);
    b = { ...b, air: initialAir(buildNetwork(s), b, z.volumeM3) };
    for (let i = 0; i < 8640; i++) { a = step(a, lumped, "lunar"); b = step(b, z, "lunar"); }
    const ra = readings(a, lumped, "lunar"), rb = readings(b, z, "lunar");
    for (const k of ["o2", "co2", "pressure", "temp", "water", "power"]) expect(rb.find((r) => r.key === k)!.value).toBeCloseTo(ra.find((r) => r.key === k)!.value, 1);
  });
  it("with the fans off, CO₂ builds where the crew is and not in the scrubber room", () => {
    const m = make();
    let s = toOps(m, 18 * H);
    s = applyAction(m, s, { type: "toggle", system: "fans" });
    s = run(m, s, 12 * H);
    const store = byName(m, s, "Storage").values.co2, worst = Math.max(...rooms(m, s).map((r) => r.values.co2));
    expect(worst - store).toBeGreaterThan(0.1);
    expect(readings(s.ls!, habitatFor(m), m.destination).find((r) => r.key === "ventilation")!.note).toMatch(/open doors/);
  });
});

describe("room-specific emergencies, isolation and containment (M15)", () => {
  const at = (kind: ScenarioKind, layout?: HabitatScenario) => { const m = make(kind, {}, { layout }); return { m, s: toOps(m, 6 * H + 60) }; };
  it("hull breach: isolating the breached room keeps the rest pressurised; leaving it open depressurises everything", () => {
    const { m, s } = at("breach");
    const b = s.ls!.air!.breachAt!;
    expect(b).not.toBeNull();
    expect(s.log.some((l) => l.text.startsWith(`Hull breach in ${rooms(m, s)[b].name}`))).toBe(true);
    const iso = run(m, applyAction(m, s, { type: "isolate", ref: zoneOf(m, s, b) }), H), open = run(m, s, H);
    expect(rooms(m, iso)[b].values.total).toBeLessThan(70);
    expect(rooms(m, iso)[b].isolated).toBe(true);
    expect(Math.min(...rooms(m, iso).filter((r) => !r.isolated).map((r) => r.values.total))).toBeGreaterThan(99);
    expect(Math.min(...rooms(m, open).map((r) => r.values.total))).toBeLessThan(97);
    // The habitat status reports habitable rooms; the sealed room is listed on its own.
    expect(readings(iso.ls!, habitatFor(m), m.destination).find((r) => r.key === "pressure")!.status).toBe("nominal");
  });
  it("fire: isolating the burning room starves the fire; left open, smoke spreads through the habitat", () => {
    const { m, s } = at("fire");
    const iso = run(m, applyAction(m, s, { type: "isolate", ref: s.fire!.zoneId }), H), open = run(m, s, H);
    expect(iso.fire!.active).toBe(false);
    expect(iso.log.some((l) => l.text === "Fire went out: too little oxygen")).toBe(true);
    expect(open.fire!.active).toBe(true);
    const tox = (x: MissionState) => readings(x.ls!, habitatFor(m), m.destination).find((r) => r.key === "tox")!;
    expect(tox(open).status).toBe("unsafe");
    expect(tox(iso).value).toBeLessThan(tox(open).value / 10);
  });
  it("crew health follows each person's room (smoke where they are)", () => {
    const { m, s } = at("fire");
    const later = run(m, s, H), hs = later.crew!.map((c) => c.health);
    expect(Math.min(...hs)).toBeLessThan(100);
    expect(Math.max(...hs) - Math.min(...hs)).toBeGreaterThan(0.05); // different rooms, different exposure
    const safe = run(m, applyAction(m, s, { type: "isolate", ref: s.fire!.zoneId }), H);
    expect(Math.min(...safe.crew!.map((c) => c.health))).toBeGreaterThan(Math.min(...hs));
  });
  it("contamination: a chemical leak spreads unless its room is isolated; stopping it recovers the habitat", () => {
    const { m, s } = at("contamination");
    const leak = s.ls!.air!.leakAt!;
    expect(s.ls!.events.leak).toBe(true);
    let iso = applyAction(m, s, { type: "isolate", ref: zoneOf(m, s, leak) });
    iso = run(m, iso, 2 * H);
    const open = run(m, s, 2 * H);
    const othersMax = (x: MissionState) => Math.max(...rooms(m, x).filter((r) => r.node !== leak).map((r) => r.values.tox));
    expect(othersMax(iso)).toBeLessThan(othersMax(open) / 5);
    expect(rooms(m, iso)[leak].values.tox).toBeGreaterThan(rooms(m, open)[leak].values.tox);
    // Stopping the leak, then reopening, lets the filter and deposition clean the air.
    let r = run(m, applyAction(m, iso, { type: "repair", target: "leak" }), 4 * H);
    expect(r.ls!.events.leak).toBe(false);
    r = run(m, applyAction(m, r, { type: "isolate", ref: zoneOf(m, s, leak) }), 18 * H);
    expect(r.objectives.find((o) => o.id === "recover")!.status).toBe("met");
  });
  it("cascade: an unsuppressed, isolated fire in the equipment room overheats and fails its equipment", () => {
    const { m, s } = at("fire", demoScenario(T));
    expect(s.fire!.zoneId).toBe("z-storage");
    const r = run(m, applyAction(m, s, { type: "isolate", ref: "z-storage" }), 2 * H);
    expect(r.log.some((l) => l.text.startsWith("Overheating:"))).toBe(true);
    expect(r.ls!.failed!.length).toBeGreaterThan(0);
  });
  it("isolated rooms are avoided: the crew's activity moves to another open room", () => {
    const m = make();
    let s = toOps(m, 17 * H); // 23:00: sleep
    for (const id of ["d1-sleep-a", "d1-sleep-b"]) s = applyAction(m, s, { type: "isolate", ref: id });
    const sleepers = missionMarkers({ ...m, state: s }).filter((k) => k.kind === "crew");
    expect(sleepers.some((k) => k.floorId === "deck-1" && k.x < 8 && k.y < 3)).toBe(false);
    expect(rooms(m, s).filter((r) => r.isolated).reduce((t, r) => t + r.crew, 0)).toBe(0);
  });
  it("shelter: the crew gathers in the chosen room; ending it returns to the schedule", () => {
    const m = make();
    let s = applyAction(m, toOps(m, 4 * H), { type: "shelter", zoneId: "z-medical" });
    expect(s.refuge).toBe("z-medical");
    expect(byName(m, s, "Medical bay").crew).toBe(m.crew);
    s = applyAction(m, s, { type: "shelter", zoneId: null });
    expect(byName(m, s, "Medical bay").crew).toBeLessThan(m.crew);
  });
  it("evacuation follows actual routes: crew behind a locked door cannot reach the exit and stay inside", () => {
    const layout = demoScenario(T);
    layout.zones = layout.zones.map((z) => (z.id === "z-sleep" ? { ...z, door: { ...z.door!, state: "locked" as const } } : z));
    const m = make("none", { shifts: "single" }, { layout });
    let s = toOps(m, 17 * H); // everyone asleep in the crew quarters
    s = applyAction(m, s, { type: "evacuate" });
    expect(Object.keys(s.stranded!)).toHaveLength(m.crew);
    expect(s.log.at(-1)!.text).toMatch(/no route to the exit/);
    expect(missionMarkers({ ...m, state: s }).filter((k) => k.kind === "crew").every((k) => k.x > 8)).toBe(true);
    const back = applyAction(m, s, { type: "return" });
    expect(back.stranded).toEqual({});
  });
});

describe("logistics and priorities (M15)", () => {
  it("project: shortage date with and without resupply", () => {
    expect(project(10, 2, 0, 10 * D, null, 0, (x) => x)).toBeCloseTo(5 * D, 6);
    expect(project(10, 2, 0, 10 * D, 4 * D, 4 * D, (x) => x + 8)).toBeNull(); // 10 − 8 + 8 − 8 + 8 − 4 = 6 left
    expect(project(10, 2, 0, 20 * D, 4 * D, 4 * D, (x) => x + 4)).toBeCloseTo(7 * D, 6);
  });
  it("the food projection matches the engine within 1 %", () => {
    const m = make("none", {}, { days: 10 });
    let s = toOps(m, H);
    s = { ...s, foodKg: foodPerDay(m.crew) * 3 };
    const at = logistics(m, s)!.find((x) => x.key === "food")!.shortageAt!;
    expect(at - s.t).toBeCloseTo(3 * D, -4);
    let x = s, t = 0;
    while (x.foodKg! > 0 && t < 5 * D) { x = run(m, x, 600); t += 600; }
    expect(Math.abs(x.t - at) / (3 * D)).toBeLessThan(0.01);
  });
  it("per-crew consumption by activity adds up to the crew average over a day", () => {
    const m = make("none", {}, { days: 3 });
    const s = toOps(m, D);
    const u = Object.values(s.stats!.perCrew!), half = Object.values(toOps(m, 15 * H).stats!.perCrew!);
    expect(u).toHaveLength(m.crew);
    expect(u.reduce((t, x) => t + x.foodKg, 0)).toBeCloseTo(foodPerDay(m.crew), 1);
    expect(s.stats!.foodUsedKg).toBeCloseTo(foodPerDay(m.crew), 1);
    expect(new Set(half.map((x) => x.o2Kg.toFixed(4))).size).toBeGreaterThan(1); // staggered activities: different use by mid-day
  });
  it("water priority: kept for the crew, the O₂ generator stops at the 3-day floor", () => {
    const m = make("none", {}, { days: 5 });
    let s = toOps(m, H);
    s = { ...s, ls: { ...s.ls!, waterKg: m.crew * 3.5 * 3.2 } };
    const keep = run(m, applyAction(m, s, { type: "allocate", alloc: { water: "crew" } }), D), use = run(m, s, D);
    expect(keep.ls!.waterKg).toBeGreaterThan(use.ls!.waterKg);
    expect(readings(keep.ls!, habitatFor(m), m.destination).find((r) => r.key === "o2")!.value).toBeLessThan(readings(use.ls!, habitatFor(m), m.destination).find((r) => r.key === "o2")!.value);
    expect(keep.log.some((l) => l.text.startsWith("Priorities: water kept for the crew"))).toBe(true);
  });
  it("power priority sets the load-shedding order; rationing stretches food and tires the crew", () => {
    const m = make();
    const s = toOps(m, H), p = applyAction(m, s, { type: "allocate", alloc: { power: "thermal", ration: 0.75 } });
    expect(p.ls!.shedOrder!.at(-1)).toBe("thermal");
    const a = run(m, p, 12 * H), b = run(m, s, 12 * H);
    expect(a.stats!.foodUsedKg - s.stats!.foodUsedKg).toBeCloseTo((b.stats!.foodUsedKg - s.stats!.foodUsedKg) * 0.75, 6);
    expect(Math.max(...a.crew!.map((c) => c.fatigue))).toBeGreaterThan(Math.max(...b.crew!.map((c) => c.fatigue)));
    expect(logistics(m, p)!.find((x) => x.key === "food")!.usePerDay).toBeCloseTo(foodPerDay(m.crew) * 0.75, 6);
  });
});

describe("live prediction and advice (M15)", () => {
  it("forecasts never foresee planned random failures; the risk is reported as a probability", () => {
    const m = make("none", { failures: true }, { days: 300, seed: 3 });
    const first = m.plan![0];
    const s = toOps(m, (first.atHour - 10) * H);
    expect(withoutFuture(m, s).plan).toHaveLength(s.nextPlan!);
    const f = forecast(m, s, 24);
    expect(f).toEqual(forecast(withoutFuture(m, s), s, 24));
    expect(f.failureRisk!.pAny).toBeGreaterThan(0);
    expect(run(m, s, 24 * H).stats!.failures).toBeGreaterThan(0); // the failure does happen in the mission itself
  });
  it("a scripted emergency that has not happened yet is not forecast", () => {
    const m = make("fire", {}, { atHour: 8 }), s = toOps(m, 2 * H);
    const f = forecast(m, s, 12);
    expect(f.lost).toBe(false);
    expect(f.firstUnsafe).toBeNull();
    expect(run(m, s, 12 * H).fire).not.toBeNull(); // it does happen in the mission
  });
  it("the forecast predicts fatigue, shortages and where the first unsafe reading is", () => {
    const m = make("breach");
    const s = toOps(m, 6 * H + 60), f = forecast(m, s, 24);
    expect(f.fatigue!.max).toBeGreaterThan(0);
    expect(f.firstUnsafe).not.toBeNull();
    expect(typeof f.firstUnsafe!.where).toBe("string");
    const dry = forecast(m, { ...s, ls: { ...s.ls!, waterKg: 5 }, foodKg: 1 }, 24);
    expect(dry.shortages!.map((x) => x.what)).toEqual(expect.arrayContaining(["water", "food"]));
  });
  it("the worker protocol returns the same forecast as a direct run; the client falls back to the page", () => {
    const m = make("fire"), s = toOps(m, 6 * H + 60);
    const r = handleForecast({ id: 1, mission: { ...m, state: s }, hours: 12 });
    expect(r.ok && r.outlook).toEqual(forecast(m, s, 12));
    let got: unknown = null;
    const c = new ForecastClient(() => null);
    expect(c.run({ ...m, state: s }, 12, (x) => (got = x))).toBe(true);
    expect((got as { viaWorker: boolean }).viaWorker).toBe(false);
    // A worker that answers: one request at a time, the reply is delivered.
    let posted: unknown = null;
    const w: ForecastWorkerLike = { postMessage: (q) => (posted = q), terminate: () => {}, onmessage: null, onerror: null };
    const c2 = new ForecastClient(() => w);
    let res: { viaWorker: boolean } | null = null;
    c2.run({ ...m, state: s }, 12, (x) => (res = x));
    expect(c2.run({ ...m, state: s }, 12, () => {})).toBe(false);
    w.onmessage!({ data: handleForecast(posted as never) });
    expect(res!.viaWorker).toBe(true);
    expect(c2.busy).toBe(false);
  });
  for (const [kind, expected] of [["fire", /fire suppression|Isolate/], ["breach", /Seal the hull breach|Isolate/], ["contamination", /Stop the chemical leak|Isolate/]] as const) {
    it(`advisor, ${kind}: recommends ${expected.source}, explains consequences and lists alternatives`, () => {
      const m = make(kind, { autoRepair: false });
      const s = toOps(m, 6 * H + 60), a = advise(m, s, { hours: 24, maxSteps: 2 });
      expect(a.steps[0].label).toMatch(expected);
      expect(a.steps[0].reasons.length).toBeGreaterThan(0);
      expect(a.steps[0].consequences!.length).toBeGreaterThan(0);
      expect(a.alternatives!.length).toBeGreaterThan(0);
    });
  }
});

describe("determinism, persistence and compatibility (M15)", () => {
  it("same seed and actions: identical across playback chunking and save → reload → continue", () => {
    const m = make("fire", {}, { days: 2 });
    const a = run(m, m.state, opsStart(m) + 10 * H);
    let b = m.state;
    for (let i = 0; i < 400; i++) b = run(m, b, (opsStart(m) + 10 * H) / 400);
    expect(b.t).toBe(a.t);
    expect(b.ls!.air).toEqual(a.ls!.air);
    expect(b.crew).toEqual(a.crew);
    const store = kv();
    saveMissions([{ ...m, state: a }], store);
    const back = loadMissions(store).missions[0];
    expect(run(back, back.state, 6 * H)).toEqual(run(m, a, 6 * H));
  });
  it("store validation: spatial records load; a corrupted room atmosphere is kept, not loaded", () => {
    const m = make("breach"), s = toOps(m, 7 * H);
    expect(missionProblems({ ...m, state: s })).toEqual([]);
    const bad = structuredClone({ ...m, state: s });
    bad.state.ls!.air!.o2.pop();
    expect(missionProblems(bad)).toContain("invalid room atmosphere state");
    const store = kv();
    saveMissions([bad as Mission], store);
    expect(loadMissions(store).kept).toHaveLength(1);
  });
  it("M14 and M13 missions have no room model (their engine path is unchanged)", () => {
    const m14 = make("fire", { spatial: undefined }), s = toOps(m14, 7 * H);
    expect(s.ls!.air).toBeUndefined();
    expect(habitatFor(m14).zonal).toBeUndefined();
    expect(readings(s.ls!, habitatFor(m14), "lunar").some((r) => r.key === "tox")).toBe(false);
    expect(roomStates({ ...m14, state: s })).toEqual([]);
    const m13 = createMission({ id: "m13", name: "Old", layout: demoScenario(T), destination: "lunar", crew: 4, durationDays: 2, emergency: { kind: "none", atHour: 6 }, seed: 1, now: T });
    expect(applyAction(m13, toOps(m13, H), { type: "isolate", ref: "z-storage" })).toEqual(toOps(m13, H));
  });
  it("report includes per-room peaks via the worst-room readings and isolations", () => {
    const m = make("breach", {}, { days: 1 });
    let s = toOps(m, 6 * H + 60);
    s = applyAction(m, s, { type: "isolate", ref: zoneOf(m, s, s.ls!.air!.breachAt!) });
    const r = missionReport({ ...m, state: run(m, s, 2 * H) });
    expect(r.model).toBe("M15");
    expect(r.isolations).toBe(1);
  });
});

describe("3D integration data (M15)", () => {
  it("markers sit in the rooms where events happen; crew markers in rooms of the right type", () => {
    const m = make("breach"), s = toOps(m, 6 * H + 60), mk = missionMarkers({ ...m, state: s });
    const br = mk.find((k) => k.kind === "breach")!, room = rooms(m, s)[s.ls!.air!.breachAt!];
    const z = allZones(m.layout).find((q) => q.id === room.zoneId)!;
    expect(br.floorId).toBe(room.floorId);
    expect(br.x).toBeCloseTo(z.rect.x + z.rect.width / 2, 6);
    expect(br.label).toContain(room.name);
    const crew = mk.filter((k) => k.kind === "crew");
    expect(crew).toHaveLength(m.crew);
    for (const c of crew) {
      const inside = allZones(m.layout).find((q) => c.x >= q.rect.x && c.x <= q.rect.x + q.rect.width && c.y >= q.rect.y && c.y <= q.rect.y + q.rect.length && (m.layout.zones.includes(q) ? c.floorId === "ground" : c.floorId !== "ground"));
      expect(inside).toBeTruthy();
      const act = c.label.split(": ")[1] as keyof typeof ACTIVITY_ROOM;
      if (ACTIVITY_ROOM[act] && allZones(m.layout).some((q) => q.type === ACTIVITY_ROOM[act])) expect(allZones(m.layout).some((q) => q.type === ACTIVITY_ROOM[act] && c.x >= q.rect.x && c.x <= q.rect.x + q.rect.width && c.y >= q.rect.y && c.y <= q.rect.y + q.rect.length)).toBe(true);
    }
  });
  it("ventilation links report open/isolated and ducted state; colours follow the status limits", () => {
    const m = make(), s = applyAction(m, toOps(m, H), { type: "isolate", ref: "c-stair" });
    const links = airLinks({ ...m, state: s });
    expect(links.filter((l) => l.ref === "c-stair").every((l) => !l.open)).toBe(true);
    expect(links.filter((l) => l.kind === "door").every((l) => l.open && l.ducted)).toBe(true);
    const v = { o2: 21.3, co2: 0.04, total: 101.3, temp: 22.5, tox: 0 };
    expect(airColor("o2", v, "nominal")).toBe("#3fb68b");
    expect(airColor("o2", { ...v, o2: 15 }, "unsafe")).toBe("#e04040");
    expect(airColor("tox", { ...v, tox: 1 }, "caution")).toBe("#e0a030");
    expect(airColor("status", v, "unsafe")).toBe("#e04040");
  });
});

benchDescribe("benchmarks (M15 vs M14)", () => {
  it("30-day mission, 48 h forecast and the advisor on the three-deck demo", () => {
    const days = 30, mk = (spatial: boolean) => make("none", { spatial, autoRepair: true, failures: true }, { days, seed: 11 });
    const time = (f: () => void) => { const t = performance.now(); f(); return performance.now() - t; };
    let a: MissionState | null = null, b: MissionState | null = null;
    const m15 = mk(true), m14 = mk(false);
    const t15 = time(() => (a = run(m15, m15.state, opsStart(m15) + days * D))), t14 = time(() => (b = run(m14, m14.state, opsStart(m14) + days * D)));
    expect(a!.outcome).toBe("complete");
    expect(b!.outcome).toBe("complete");
    const fire = make("fire", { autoRepair: false }), s = toOps(fire, 6 * H + 60);
    const fc = time(() => forecast(fire, s, 48));
    let ev = 0;
    const adv = time(() => (ev = advise(fire, s).evaluated));
    console.log(`M15 bench: 30-day mission ${t15.toFixed(0)} ms (same mission on the M14 model ${t14.toFixed(0)} ms), 48 h forecast ${fc.toFixed(0)} ms, advisor ${adv.toFixed(0)} ms (${ev} forecasts)`);
  }, 60_000); // a benchmark, not a time limit: it simulates two 30-day missions (~10 s on a slow machine)
});
