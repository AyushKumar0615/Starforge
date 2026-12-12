import { describe, expect, it } from "vitest";
import { demoBuilding, demoScenario } from "../domain/sample";
import type { HabitatScenario } from "../domain/types";
import { airFlows, advanceMission, applyAction, createMission, habitatFor, missionStatus, opsStart, roomStates, type Mission, type MissionState, type Ops } from "../mission/mission";
import { loadMissions, missionProblems, saveMissions } from "../mission/missionStore";
import { missionImmersive } from "../view3d/immersiveInput";
import { markerLayer } from "../view3d/atmosphereView";
import { AIRLOCK, buildNetwork, linkFlow, nodeValues, orificeRate, PHYS } from "./atmosphere";
import { readings } from "./lifeSupport";
import { perfIt } from "../testing/perf";

// M18 PHYSICS & ENVIRONMENTAL INTELLIGENCE: regression tests for the extended zonal model (docs/M18_PHYSICS.md).
const T = "2026-01-01T00:00:00.000Z";
const H = 3600, D = 86400;
const OPS: Ops = { shifts: "staggered", resupplyDays: 0, failures: false, spares: 4, spatial: true, physics: true, autoRepair: false };
const make = (o: Partial<{ layout: HabitatScenario; dest: Mission["destination"]; days: number; ops: Partial<Ops>; crew: number }> = {}): Mission => {
  const layout = o.layout ?? demoBuilding(T);
  return createMission({ id: "m18", name: "Physics", layout, destination: o.dest ?? "lunar", crew: o.crew ?? 4, durationDays: o.days ?? 10, emergency: { kind: "none", atHour: 6 }, seed: 7, now: T, ops: { ...OPS, ...o.ops } });
};
const start = (m: Mission, extra = 6 * H) => advanceMission(m, m.state, opsStart(m) + extra);
const rooms = (m: Mission, s: MissionState) => roomStates({ ...m, state: s });
const room = (m: Mission, s: MissionState, name: string) => rooms(m, s).find((r) => r.name === name)!;
const moles = (s: MissionState) => { const a = s.ls!.air!; return a.o2.reduce((t, x) => t + x, 0) + a.co2.reduce((t, x) => t + x, 0) + a.n2.reduce((t, x) => t + x, 0); };
const habitable = (m: Mission, s: MissionState) => rooms(m, s).filter((r) => r.kind !== "airlock");

describe("M18 network: airlocks and backward compatibility", () => {
  it("adds one airlock node per exit after every room and hall; M15 networks are unchanged", () => {
    const s = demoBuilding(T), old = buildNetwork(s), net = buildNetwork(s, true);
    expect(old.nodes.some((n) => n.kind === "airlock")).toBe(false);
    expect(net.nodes.slice(0, old.nodes.length).map((n) => n.name)).toEqual(old.nodes.map((n) => n.name)); // same indices for every room
    expect(net.airlocks).toHaveLength(s.exits.length);
    const al = net.nodes[net.airlocks![0]];
    expect(al.v).toBeCloseTo(Math.max(2, s.exits[0].width + 1) * AIRLOCK.depth * AIRLOCK.height, 6);
    expect(net.volumeM3).toBeCloseTo(old.volumeM3, 9); // airlocks are not living volume
    expect(net.links.filter((l) => l.kind === "airlock")).toHaveLength(1);
  });
  it("an M15 mission (no physics flag) keeps the M15 network and readings", () => {
    const m = make({ ops: { physics: undefined } }), s = start(m);
    expect(rooms(m, s).some((r) => r.kind === "airlock")).toBe(false);
    expect(s.ls!.out).toBeUndefined();
  });
});

describe("M18 orifice flow (hull breach)", () => {
  it("is choked below the critical pressure ratio and zero at or below the outside pressure", () => {
    const choked = orificeRate(1e-4, 30, 101.3, 0, 22), alsoChoked = orificeRate(1e-4, 30, 101.3, 40, 22);
    expect(choked).toBeCloseTo(alsoChoked, 12); // 40/101.3 < 0.528: same sonic flux
    // Sonic mass flux per unit density: √(γRT)·(2/(γ+1))^((γ+1)/(2(γ−1))) ≈ 200 m/s at 295 K.
    expect((choked * 30) / (PHYS.dischargeCoeff * 1e-4)).toBeCloseTo(Math.sqrt(1.4 * 287 * 295.15) * (2 / 2.4) ** 3, 6);
    expect(orificeRate(1e-4, 30, 101.3, 90, 22)).toBeLessThan(choked); // subsonic near equal pressures
    expect(orificeRate(1e-4, 30, 101.3, 101.3, 22)).toBe(0);
    expect(orificeRate(1e-4, 30, 50, 101.3, 22)).toBe(0);
  });
  it("pressure propagates: the breached room falls first, then its neighbours; an isolated breach spares the rest", () => {
    const m = make(), s = start(m), zone = room(m, s, "Hygiene").zoneId!;
    const b = applyAction(m, s, { type: "experiment", event: "breach", on: true, zoneId: zone, cm2: 2 });
    const x = advanceMission(m, b, 0.5 * H);
    const hyg = room(m, x, "Hygiene").values.total, hall = room(m, x, "Ground deck circulation").values.total, top = room(m, x, "Control room").values.total;
    expect(hyg).toBeLessThan(hall); // flow from the circulation into the breached room
    expect(hall).toBeLessThan(top); // the far storey lags
    expect(top).toBeLessThan(101.3);
    const iso = advanceMission(m, applyAction(m, b, { type: "isolate", ref: zone }), 2 * H);
    expect(room(m, iso, "Hygiene").values.total).toBeLessThan(40);
    expect(Math.min(...habitable(m, iso).filter((r) => !r.isolated).map((r) => r.values.total))).toBeGreaterThan(99);
  });
  it("a bigger hole loses pressure faster; loss stops at the outside pressure (Mars) and does not happen at an Earth site", () => {
    const drop = (cm2: number, dest: Mission["destination"] = "lunar") => {
      const m = make({ dest }), s = start(m), zone = room(m, s, "Hygiene").zoneId!;
      const x = advanceMission(m, applyAction(m, s, { type: "experiment", event: "breach", on: true, zoneId: zone, cm2 }), 0.5 * H);
      return { m, x, p: room(m, x, "Hygiene").values.total };
    };
    expect(drop(10).p).toBeLessThan(drop(2).p);
    expect(drop(2).p).toBeLessThan(drop(0.5).p);
    expect(drop(2, "earth").p).toBeGreaterThan(100);
    const mars = drop(10, "mars"), sealed = advanceMission(mars.m, applyAction(mars.m, mars.x, { type: "isolate", ref: room(mars.m, mars.x, "Hygiene").zoneId! }), 6 * H);
    expect(room(mars.m, sealed, "Hygiene").values.total).toBeGreaterThanOrEqual(PHYS.ambientKPa.mars - 1e-9);
    expect(room(mars.m, sealed, "Hygiene").values.total).toBeLessThan(1);
  });
  it("the scripted breach of a physics mission uses the default hole and is sealed by a repair", () => {
    const m = createMission({ id: "b", name: "b", layout: demoBuilding(T), destination: "lunar", crew: 4, durationDays: 3, emergency: { kind: "breach", atHour: 1 }, seed: 3, now: T, ops: OPS });
    const s = advanceMission(m, m.state, opsStart(m) + 1.1 * H);
    expect(s.ls!.events.breach).toBe(true);
    expect(s.ls!.air!.breachCm2).toBe(PHYS.breachCm2);
  });
});

describe("M18 airlocks", () => {
  const exitId = demoBuilding(T).exits[0].id;
  it("outer hatch vents the airlock to vacuum; the interlock refuses a second open hatch; the inner hatch equalises", () => {
    const m = make(), s = start(m), before = moles(s);
    let x = advanceMission(m, applyAction(m, s, { type: "airlock", exitId, hatch: "outer", open: true }), 60);
    const al = () => rooms(m, x).find((r) => r.kind === "airlock")!;
    expect(al().values.total).toBeLessThan(0.01);
    expect(Math.min(...habitable(m, x).map((r) => r.values.total))).toBeGreaterThan(101); // sealed inner hatch: no habitat loss
    const refused = applyAction(m, x, { type: "airlock", exitId, hatch: "inner", open: true });
    expect(refused.ls!.air!.locks![exitId].inner).toBe(false);
    expect(refused.log.at(-1)!.text).toMatch(/interlock/);
    x = applyAction(m, x, { type: "airlock", exitId, hatch: "outer", open: false });
    const sealedMoles = moles(x);
    x = advanceMission(m, applyAction(m, x, { type: "airlock", exitId, hatch: "inner", open: true }), 120);
    const inner = rooms(m, x)[buildNetwork(m.layout, true).links.find((l) => l.kind === "airlock")!.b];
    expect(Math.abs(al().values.total - inner.values.total)).toBeLessThan(0.5); // equalised within two minutes
    expect(al().values.total).toBeGreaterThan(90);
    // The habitat filled the airlock: its gas moved, nothing was created (crew and equipment change it slightly in 120 s).
    expect(Math.abs(moles(x) - sealedMoles) / sealedMoles).toBeLessThan(2e-4);
    expect(sealedMoles).toBeLessThan(before);
    // Habitat-level readings never report the emptied airlock as living space.
    const emptied = advanceMission(m, applyAction(m, s, { type: "airlock", exitId, hatch: "outer", open: true }), 60);
    expect(missionStatus({ ...m, state: emptied })).toBe("nominal");
  });
});

describe("M18 life support: equipment state drives the air", () => {
  it("CO₂ scrubber off: CO₂ accumulates; restoring it brings CO₂ back down (recovery)", () => {
    // CO₂ reaches its scrubber equilibrium (≈ 0.27 kPa) by day 4.
    const m = make(), s = start(m, 4 * D), co2 = (x: MissionState) => Math.max(...habitable(m, x).map((r) => r.values.co2));
    const off = advanceMission(m, applyAction(m, s, { type: "toggle", system: "scrubber" }), 6 * H);
    expect(co2(off)).toBeGreaterThan(co2(s) + 0.05);
    expect(off.ls!.out!.co2KgH).toBe(0);
    const back = advanceMission(m, applyAction(m, off, { type: "toggle", system: "scrubber" }), D);
    expect(co2(back)).toBeLessThan(co2(off));
    expect(back.ls!.out!.co2KgH).toBeGreaterThan(0);
  });
  it("O₂ generator off: O₂ falls; its output reading is what the step generated", () => {
    const m = make(), s = start(m, D), o2 = (x: MissionState) => Math.min(...habitable(m, x).map((r) => r.values.o2));
    expect(s.ls!.out!.o2KgH).toBeGreaterThan(0);
    const off = advanceMission(m, applyAction(m, s, { type: "toggle", system: "o2Generator" }), 12 * H);
    expect(o2(off)).toBeLessThan(o2(s) - 0.1); // ≈ 0.16 kPa in 12 h for 4 crew (large habitat volume)
    expect(off.ls!.out!.o2KgH).toBe(0);
  });
  it("ventilation: fans off remove duct flow from every room link; one room's unit off removes only its duct", () => {
    const m = make(), s = start(m), net = buildNetwork(m.layout, true), k = net.links.findIndex((l) => l.name === "Crew quarters");
    const q = (x: MissionState) => airFlows({ ...m, state: x })[k].q;
    const zone = net.nodes[net.links[k].a].zoneId!;
    const vent = applyAction(m, s, { type: "vent", ref: zone });
    expect(q(s) - q(vent)).toBeCloseTo(0.1, 9); // ATMOS.fanM3s
    expect(room(m, vent, "Crew quarters").ventOff).toBe(true);
    const other = net.links.findIndex((l) => l.name === "Galley");
    expect(airFlows({ ...m, state: vent })[other].q).toBeCloseTo(airFlows({ ...m, state: s })[other].q, 9);
    const fans = applyAction(m, s, { type: "toggle", system: "fans" }), on = airFlows({ ...m, state: s }), offF = airFlows({ ...m, state: fans });
    on.forEach((f, i) => { if (f.kind === "door" && f.open) expect(f.q - offF[i].q).toBeCloseTo(0.1, 9); }); // every open room link loses its duct flow
    // Observable consequence: the room loses its supply air and drifts from the others.
    const later = advanceMission(m, vent, 12 * H), ref = advanceMission(m, s, 12 * H);
    expect(Math.abs(room(m, later, "Crew quarters").values.co2 - room(m, ref, "Crew quarters").values.co2) + Math.abs(room(m, later, "Crew quarters").values.temp - room(m, ref, "Crew quarters").values.temp)).toBeGreaterThan(0.05);
    expect(applyAction(m, s, { type: "vent", ref: "no-such-room" })).toBe(s); // graceful: unknown ref ignored
  });
  it("thermal: equipment heats its own room, cold plates carry most of it, ducted control needs the fans", () => {
    const m = make(), s = start(m, D), t = (x: MissionState, n: string) => room(m, x, n).values.temp;
    expect(t(s, "Storage")).toBeGreaterThan(t(s, "Galley")); // the life-support room is warmest
    expect(Math.max(...habitable(m, s).map((r) => r.values.temp))).toBeLessThan(27); // still nominal with thermal control
    expect(s.ls!.out!.coldW).toBeGreaterThan(1000);
    const off = advanceMission(m, applyAction(m, s, { type: "toggle", system: "thermal" }), 3 * H);
    expect(t(off, "Storage") - t(s, "Storage")).toBeGreaterThan(3);
    expect(off.ls!.out!.coldW).toBe(0);
    const noFans = advanceMission(m, applyAction(m, s, { type: "toggle", system: "fans" }), 6 * H), ref = advanceMission(m, s, 6 * H);
    const spread = (x: MissionState) => Math.max(...habitable(m, x).map((r) => Math.abs(r.values.temp - 22)));
    expect(spread(noFans)).toBeGreaterThan(spread(ref) + 1);
  });
  it("cascade: thermal control off long enough overheats the equipment room and fails equipment there", () => {
    const m = make({ days: 10 }), s = start(m, D);
    const x = advanceMission(m, applyAction(m, s, { type: "toggle", system: "thermal" }), 2 * D);
    expect(x.log.some((l) => l.text.startsWith("Overheating:"))).toBe(true);
    expect((x.ls!.failed ?? []).length).toBeGreaterThan(0);
  });
  it("power failure propagates: no generation drains the battery, systems are shed, and the shed equipment stops producing", () => {
    // P0-3: a lunar site now stores energy for its ≈ 14.8-day night, so this runs on Mars (24 h store, as every site before P0).
    const m = make({ days: 10, dest: "mars" }), s = start(m, 6 * H);
    const x = advanceMission(m, applyAction(m, s, { type: "experiment", event: "power", on: true }), 2 * D); // surface sizing: the store now covers ≈ 24 h of design load
    expect(x.outcome).toBe("running");
    expect(x.ls!.shed.length).toBeGreaterThan(0);
    if (x.ls!.shed.includes("o2Generator")) expect(x.ls!.out!.o2KgH).toBe(0);
    const back = applyAction(m, x, { type: "experiment", event: "power", on: false });
    expect(back.ls!.events.powerFailure).toBe(false);
  });
  it("recovery: sealing a 2 cm² breach after an hour and repressurising restores every room above 95 kPa", () => {
    const m = make(), s = start(m), zone = room(m, s, "Hygiene").zoneId!;
    let x = advanceMission(m, applyAction(m, s, { type: "experiment", event: "breach", on: true, zoneId: zone, cm2: 2 }), H);
    expect(Math.min(...habitable(m, x).map((r) => r.values.total))).toBeLessThan(90); // the N₂ reserve (15 kg per crew) limits how much can be recovered
    x = applyAction(m, applyAction(m, x, { type: "experiment", event: "breach", on: false }), { type: "repressurize" });
    x = advanceMission(m, x, 6 * H);
    expect(Math.min(...habitable(m, x).map((r) => r.values.total))).toBeGreaterThan(95);
    expect(x.ls!.events.breach).toBe(false);
  });
});

describe("M18 determinism, pause/resume, persistence and robustness", () => {
  it("same actions give the same state whether run in one go, in chunks, or across save and reload", () => {
    const m = make(), s = start(m), exitId = m.layout.exits[0].id;
    const acts = applyAction(m, applyAction(m, s, { type: "experiment", event: "breach", on: true, zoneId: room(m, s, "Galley").zoneId!, cm2: 2 }), { type: "airlock", exitId, hatch: "outer", open: true });
    const one = advanceMission(m, acts, 5 * H);
    let chunks = acts;
    for (let i = 0; i < 37; i++) chunks = advanceMission(m, chunks, (5 * H) / 37); // pause/resume at odd times
    expect(chunks.ls!.air).toEqual(one.ls!.air);
    const store = new Map<string, string>(), kv = { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => void store.set(k, v) };
    const half = advanceMission(m, acts, 2 * H);
    expect(saveMissions([{ ...m, state: half }], kv)).toBeUndefined();
    const loaded = loadMissions(kv).missions[0];
    expect(missionProblems(loaded)).toEqual([]);
    expect(advanceMission(loaded, loaded.state, 3 * H).ls!.air).toEqual(one.ls!.air);
  });
  it("invalid stored M18 fields are rejected", () => {
    const m = make(), s = start(m);
    const bad = { ...m, state: { ...s, ls: { ...s.ls!, air: { ...s.ls!.air!, locks: { x: { inner: "yes" } } } } } } as unknown as Mission;
    expect(missionProblems(bad)).toContain("invalid room atmosphere state");
    const badOps = { ...m, ops: { ...m.ops!, physics: "on" } } as unknown as Mission;
    expect(missionProblems(badOps)).toContain("invalid operations settings");
  });
  it("missing equipment rooms and exits are handled: equipment sits in the circulation, no airlock is built", () => {
    const layout = { ...demoScenario(T), exits: [], zones: demoScenario(T).zones.filter((z) => z.type !== "storage" && z.type !== "work") };
    const m = make({ layout }), s = start(m, D), net = buildNetwork(layout, true);
    expect(net.airlocks).toEqual([]);
    expect(net.equipment.scrubber).toBe(net.hall.get("ground"));
    expect(s.outcome).toBe("running");
    expect(missionStatus({ ...m, state: s })).toBe("nominal");
    expect(applyAction(m, s, { type: "airlock", exitId: "none", hatch: "outer", open: true })).toBe(s);
  });
  it("no contradictory readings: the habitat reading is the worst habitable room, and totals match the rooms", () => {
    const m = make(), s = start(m, D), h = habitatFor(m), net = buildNetwork(m.layout, true);
    const rs = readings(s.ls!, h, m.destination), p = rs.find((r) => r.key === "pressure")!.value;
    expect(p).toBeCloseTo(Math.min(...habitable(m, s).map((r) => r.values.total)), 1);
    const air = s.ls!.air!, live = net.nodes.map((_, i) => i).filter((i) => net.nodes[i].kind !== "airlock");
    expect(s.ls!.n.o2).toBeCloseTo(live.reduce((t, i) => t + air.o2[i], 0), 6);
    expect(nodeValues(air, net, net.airlocks![0]).total).toBeGreaterThan(90);
    expect(linkFlow(air, net, net.links.findIndex((l) => l.kind === "airlock"), true).q).toBe(0); // shut pressure hatch: sealed
  });
});

describe("M18 3D: the same state feeds the 3D layers", () => {
  it("airflow, breach and airlock reach the immersive input; marker layers are assigned", () => {
    const m = make(), s = start(m), b = applyAction(m, s, { type: "experiment", event: "breach", on: true, zoneId: room(m, s, "Galley").zoneId!, cm2: 2 });
    const x = advanceMission(m, b, 600), input = missionImmersive({ ...m, state: x })!;
    expect(input.breach?.kPa).toBeCloseTo(room(m, x, "Galley").values.total, 6);
    expect(input.flows.some((f) => f.kind === "airlock")).toBe(true);
    expect(input.rooms!.length).toBe(rooms(m, x).length);
    expect([markerLayer("breach"), markerLayer("leak"), markerLayer("failure"), markerLayer("crew"), markerLayer("fire")]).toEqual(["hazards", "hazards", "equipment", null, null]);
  });
});

describe("M18 performance (large habitats)", () => {
  const types = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"] as const;
  const grid = (n: number, cols: number): HabitatScenario => ({ ...demoBuilding(T), building: undefined, habitat: { shape: "rectangle" as const, width: cols * 2.9 + 2, length: Math.ceil(n / cols) * 5.6 + 2, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 3 }, width: 1 }], crewSize: 12,
    zones: Array.from({ length: n }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 1 + (i % cols) * 2.9, y: 1 + Math.floor(i / cols) * 5.6, width: 2.6, length: 4 }, door: { side: "south" as const, offset: 0.8 } })) });
  perfIt("benchmark: one simulated day on 3-deck, 200 and 800 rooms, M15 vs M18 physics (before M18: 0.006 / 0.023 / 0.079 ms per 10 s step)", () => {
    for (const [name, layout] of [["3-deck demo", demoBuilding(T)], ["200 rooms", grid(200, 20)], ["800 rooms", grid(800, 40)]] as const) {
      const day = (physics: boolean) => { const m = make({ layout, ops: { physics } }), s = start(m, 0); return () => expect(advanceMission(m, s, D).outcome).toBe("running"); }; // a full simulated day, from the same state each time
      const a = day(false), b = day(true);
      a(); b(); // warm-up (JIT)
      // M15 and M18 alternate, so both see the same machine conditions; the minimum of 3 is the least disturbed run.
      let m15 = Infinity, m18 = Infinity;
      for (let r = 0; r < 3; r++) { let t = performance.now(); a(); m15 = Math.min(m15, performance.now() - t); t = performance.now(); b(); m18 = Math.min(m18, performance.now() - t); }
      console.log(`M18 bench ${name}: 1 day (8640 steps) M15 ${m15.toFixed(0)} ms, M18 ${m18.toFixed(0)} ms (${(m18 / 8640).toFixed(4)} ms/step; ×${(m18 / m15).toFixed(2)})`);
      expect(m18).toBeLessThan(m15 * 1.6 + 50); // no major regression
      // Absolute frame budget: a 1 h/s UI tick (90 steps) stays well under a frame on a developer laptop. Machine speed decides
      // this number, so it is enforced only with STRICT_BENCH=1; the relative check above is what catches regressions anywhere.
      if (name === "800 rooms") {
        if (import.meta.env.STRICT_BENCH === "1") expect(m18 / 8640).toBeLessThan(0.25);
        else if (m18 / 8640 >= 0.25) console.warn(`M18 bench: 800 rooms at ${(m18 / 8640).toFixed(3)} ms/step is over the 0.25 ms laptop budget (not enforced without STRICT_BENCH=1)`);
      }
    }
  }, 120_000);
});
