import { describe, expect, it } from "vitest";
import { allZones } from "../domain/building";
import { overlaps } from "../domain/geometry";
import { demoBuilding, demoScenario } from "../domain/sample";
import type { HabitatScenario } from "../domain/types";
import { advanceMission, applyAction, createMission, missionMarkers, opsStart, type Mission, type Ops, type ScenarioKind } from "../mission/mission";
import { missionProblems } from "../mission/missionStore";
import { buildNetwork } from "../sim/atmosphere";
import { generationKW, solarPeakKW, sunlightAt, habitatOf, initialState, LS, outsideTempC, step, SYSTEMS, type LsState } from "../sim/lifeSupport";
import { makeAstronaut } from "./astronaut";
import { toScene } from "./coords";
import { placeFurniture } from "./furniture";
import {
  airlocks, airlockSpot, along, crewPath, equipmentUnits, extendWorld, hazeOpacity, pathLength, POSTURE, smokeOpacity, solarTilt, streamDensity, streamSpeed, unitCommand, unitStatus, ventPoint, wallSlot,
} from "./immersive";
import { missionImmersive, sandboxImmersive } from "./immersiveInput";
import { navWorld, spawnAstronaut, stepAstronaut, type Astronaut } from "./navigation";
import { buildStoreys } from "./storeys";
import { defaultWallSettings } from "./structure";

const T = "2026-01-01T00:00:00.000Z";
const H = 3600;
const ls0 = (): LsState => initialState(habitatOf(demoScenario(T)));
const mk = (kind: ScenarioKind = "none", o: Partial<Ops> = {}, layout: HabitatScenario = demoBuilding(T), dest: Mission["destination"] = "lunar") =>
  createMission({ id: "m16", name: "3D", layout, destination: dest, crew: layout.crewSize, durationDays: 3, emergency: { kind, atHour: 6 }, seed: 42, now: T, ops: { shifts: "staggered", resupplyDays: 0, failures: false, spares: 4, spatial: true, ...o } });
const at = (m: Mission, h: number) => ({ ...m, state: advanceMission(m, m.state, opsStart(m) + h * H) });

describe("equipment units (M16)", () => {
  for (const [name, s] of [["single floor", demoScenario(T)], ["three decks", demoBuilding(T)]] as const) {
    it(`${name}: one unit per system, in the room the simulation uses, clear of furniture, doors and each other`, () => {
      const units = equipmentUnits(s), net = buildNetwork(s), zones = allZones(s);
      expect(units.filter((u) => !u.exterior).map((u) => u.kind).sort()).toEqual([...SYSTEMS].sort());
      for (const u of units.filter((x) => !x.exterior)) {
        const node = net.nodes[net.equipment[u.kind as (typeof SYSTEMS)[number]]];
        expect(u.zoneId).toBe(node.zoneId);
        expect(u.floorId).toBe(node.floorId);
        const z = zones.find((q) => q.id === u.zoneId)!;
        expect(u.cramped).toBeUndefined();
        expect(u.rect.x >= z.rect.x && u.rect.y >= z.rect.y && u.rect.x + u.rect.width <= z.rect.x + z.rect.width && u.rect.y + u.rect.length <= z.rect.y + z.rect.length).toBe(true);
        for (const p of placeFurniture(z, { wallThickness: 0.12, wallHeight: 2.4, doorHeight: 2 })) expect(overlaps(p.rect, u.rect), `${u.kind} vs ${p.label}`).toBe(false);
        for (const o of units) if (o !== u && !o.exterior) expect(overlaps(o.rect, u.rect)).toBe(false);
      }
      for (const u of units.filter((x) => x.exterior)) expect(overlaps(u.rect, { x: 0, y: 0, width: s.habitat.width, length: s.habitat.length })).toBe(false);
      expect(units.filter((u) => u.exterior).map((u) => u.kind)).toEqual(["solar", "solar", "battery", "radiator"]);
      expect(equipmentUnits(s)).toBe(units); // cached per layout
    });
  }
  it("a habitat without a storage or work room puts its equipment in the circulation, clear of every room", () => {
    const s = { ...demoScenario(T), zones: demoScenario(T).zones.filter((z) => z.type !== "storage" && z.type !== "work") };
    const inside = equipmentUnits(s).filter((u) => !u.exterior);
    expect(inside.every((u) => u.zoneId === null)).toBe(true);
    for (const u of inside) for (const z of s.zones) expect(overlaps(u.rect, z.rect)).toBe(false);
  });
  it("wallSlot: finds a wall spot clear of obstacles, else null", () => {
    const r = { x: 0, y: 0, width: 3, length: 3 };
    const a = wallSlot(r, 0.8, 0.5, []);
    expect(a!.side).toBe("north");
    expect(wallSlot(r, 0.8, 0.5, [r])).toBeNull();
  });
  it("status follows the simulation: running, off, load-shed, failed, under repair, overheating; solar and battery", () => {
    const s = ls0();
    expect(unitStatus("scrubber", s).state).toBe("running");
    expect(unitStatus("scrubber", { ...s, systems: { ...s.systems, scrubber: false } }).state).toBe("off");
    expect(unitStatus("fans", { ...s, shed: ["fans"] }).state).toBe("shed");
    expect(unitStatus("o2Generator", { ...s, failed: ["o2Generator"] }).state).toBe("failed");
    expect(unitStatus("o2Generator", { ...s, failed: ["o2Generator"] }, { repairs: [{ target: "o2Generator", progress: 0.4 }] })).toMatchObject({ state: "repair", progress: 0.4 });
    expect(unitStatus("recycler", s, { roomTempC: 60 }).state).toBe("overheat");
    expect(unitStatus("radiator", { ...s, systems: { ...s.systems, thermal: false } }).state).toBe("off");
    expect(unitStatus("solar", s, { generationKW: 3 }).state).toBe("running");
    expect(unitStatus("solar", s, { generationKW: 0 }).state).toBe("idle");
    expect(unitStatus("solar", { ...s, events: { ...s.events, powerFailure: true } }).state).toBe("failed");
    expect(unitStatus("battery", s, { batteryFrac: 0.1 })).toMatchObject({ state: "shed", level: 0.1 });
    expect(solarTilt(0, 1)).toBe(0);
    expect(solarTilt(1, 0.05)).toBeGreaterThan(1.4);
  });
  it("commands: switch, repair a failed system or the power system, nothing while a repair runs", () => {
    const s = ls0();
    expect(unitCommand("fans", s).cmd).toEqual({ type: "toggle", system: "fans" });
    expect(unitCommand("radiator", s).cmd).toEqual({ type: "toggle", system: "thermal" });
    expect(unitCommand("scrubber", { ...s, failed: ["scrubber"] }).cmd).toEqual({ type: "repair", target: "scrubber" });
    expect(unitCommand("scrubber", { ...s, failed: ["scrubber"] }, [{ target: "scrubber" }]).cmd).toBeNull();
    expect(unitCommand("solar", { ...s, events: { ...s.events, powerFailure: true } }).cmd).toEqual({ type: "repair", target: "power" });
    expect(unitCommand("battery", s).cmd).toBeNull();
  });
  it("a unit command applied to a mission is the same crew action as on the dashboard (logged)", () => {
    const m = at(mk("malfunction", { autoRepair: false }), 7);
    const k = m.state.ls!.failed![0];
    const cmd = unitCommand(k, m.state.ls!).cmd!;
    const s = applyAction(m, m.state, cmd);
    expect(s.repairs.map((r) => r.target)).toContain(k);
    expect(s.log.at(-1)!.text).toMatch(/^Repair started/);
  });
});

describe("airlocks and the walk world (M16)", () => {
  const s = demoScenario(T), al = airlocks(s);
  it("one airlock per exit, outside the hull at the exit, with an outer hatch", () => {
    expect(al).toHaveLength(s.exits.length);
    const a = al[0], e = s.exits[0];
    expect(a.side).toBe("west");
    expect(a.rect.x + a.rect.width).toBeLessThanOrEqual(0);
    expect(e.position.y).toBeGreaterThan(a.rect.y);
    expect(e.position.y).toBeLessThan(a.rect.y + a.rect.length);
    expect(a.walls).toHaveLength(3);
    const spot = airlockSpot(s, 0)!;
    expect(spot.x > a.rect.x && spot.x < a.rect.x + a.rect.width).toBe(true);
  });
  it("the astronaut can walk out through the exit into the airlock, but not past its hatch or around the hull", () => {
    const sts = buildStoreys(s, defaultWallSettings(s)), base = navWorld(s, sts), world = extendWorld(base, s, equipmentUnits(s));
    const walk = (w: typeof world, from: { x: number; y: number }, yaw: number, n = 200): Astronaut => { let a = { ...spawnAstronaut(w, "ground", { ...toScene(s.habitat, from), yaw }) }; for (let i = 0; i < n; i++) a = stepAstronaut(a, { forward: 1, right: 0 }, 1 / 30, 1.4, w); return a; };
    const west = Math.PI / 2; // yaw +π/2 looks towards −X (west)
    const inside = walk(base, { x: 1.2, y: 4 }, west), out = walk(world, { x: 1.2, y: 4 }, west);
    const plan = (a: Astronaut) => a.x + s.habitat.width / 2;
    expect(plan(inside)).toBeGreaterThan(-0.4); // M10 world: the hull bounds stop at the exit
    expect(plan(out)).toBeLessThan(-0.8); // M16: inside the airlock…
    expect(plan(out)).toBeGreaterThan(al[0].rect.x + 0.1); // …and stopped by its outer hatch
    // Outside the hull next to the airlock is vacuum: blocked.
    const fl = world.floors.get("ground")!, p = toScene(s.habitat, { x: -1, y: 1 });
    expect(fl.colliders.some((c) => p.x > c.minX && p.x < c.maxX && p.z > c.minZ && p.z < c.maxZ)).toBe(true);
  });
  it("equipment units are solid in the walk world", () => {
    const sts = buildStoreys(s, defaultWallSettings(s)), world = extendWorld(navWorld(s, sts), s, equipmentUnits(s));
    const u = equipmentUnits(s).find((x) => x.kind === "o2Generator")!, c = toScene(s.habitat, { x: u.rect.x + u.rect.width / 2, y: u.rect.y + u.rect.length / 2 });
    expect(world.floors.get("ground")!.index.query(c.x, c.x, c.z, c.z).some((q) => c.x >= q.minX && c.x <= q.maxX && c.z >= q.minZ && c.z <= q.maxZ)).toBe(true);
  });
});

describe("crew figures (M16)", () => {
  const s = demoBuilding(T);
  it("paths: same room is direct; another room goes out and in through both doors; another storey through a stair; outside through the exit", () => {
    const q = (z: string) => { const r = allZones(s).find((x) => x.id === z)!.rect; return { x: r.x + r.width / 2, y: r.y + r.length / 2 }; };
    const a = { floorId: "ground", ...q("z-food") }, b = { floorId: "ground", ...q("z-work") };
    expect(crewPath(s, a, { ...a, x: a.x + 0.3 })).toHaveLength(2);
    const p = crewPath(s, a, b);
    expect(p).toHaveLength(6); // room, inside door, outside door, outside door, inside door, room
    const c = { floorId: "deck-2", ...q("d2-medical") }, up = crewPath(s, a, c);
    expect(up.map((x) => x.floorId)).toContain("deck-2");
    const stair = s.building!.connections.find((x) => x.id === "c-stair" || x.id === "c-lift")!;
    expect(up.some((x) => Math.abs(x.x - (stair.rect.x + stair.rect.width / 2)) < 1e-9 || x.floorId === "deck-2")).toBe(true);
    const out = crewPath(s, a, { floorId: "ground", ...airlockSpot(s, 0)! });
    const exit = out.at(-2)!;
    expect(Math.hypot(exit.x - s.exits[0].position.x, exit.y - s.exits[0].position.y)).toBeLessThan(1);
    expect(pathLength(p)).toBeGreaterThan(Math.hypot(b.x - a.x, b.y - a.y) - 1e-9);
    expect(along(p, 0)).toMatchObject({ x: a.x, y: a.y, done: false });
    expect(along(p, 1e6)).toMatchObject({ x: b.x, y: b.y, done: true });
  });
  it("postures follow activities; figures pose without errors in every posture and switch to a spacesuit", () => {
    expect(POSTURE.sleep).toBe("lie");
    expect(POSTURE.repair).toBe("kneel");
    const f = makeAstronaut({ suit: "#2563eb", helmet: false });
    for (const p of Object.values(POSTURE)) { f.pose(1, 0, 2, 0.5, 0, p, 1.2); expect(Number.isFinite(f.group.position.y)).toBe(true); }
    f.pose(0, 0, 0, 0, 0, "lie"); expect(f.group.rotation.x).toBeCloseTo(-Math.PI / 2, 6);
    f.pose(0, 0, 0, 0, 0, "sit"); expect(f.group.position.y).toBeLessThan(0);
    f.setLook({ suit: "#eef1f5", helmet: true });
    f.dispose();
    const avatar = makeAstronaut(); avatar.pose(0, 0, 0, 0, 0.3); expect(avatar.group.rotation.x).toBe(0); avatar.dispose(); // the M12 call is unchanged
  });
});

describe("live input for the 3D layer (M16)", () => {
  it("a room-level fire mission: crew from the markers, flames in the burning room, smoke where the model has contaminants", () => {
    const m = at(mk("fire", { autoRepair: false }), 6.5), d = missionImmersive(m)!;
    expect(d.crew).toHaveLength(m.crew);
    const markers = missionMarkers(m).filter((k) => k.kind === "crew");
    expect(d.crew.map((c) => [c.x, c.y, c.floorId])).toEqual(markers.map((k) => [k.x, k.y, k.floorId]));
    expect(d.fire!.zoneId).toBe(m.state.fire!.zoneId);
    expect(d.rooms!.some((r) => smokeOpacity(r.values.tox) > 0)).toBe(true);
    expect(d.flows.length).toBe(buildNetwork(m.layout).links.length);
    expect(d.smokeFallback).toBeNull();
  });
  it("airflow: with a breach the flow through open doors points towards the low-pressure room", () => {
    const m = at(mk("breach"), 6.1), d = missionImmersive(m)!, b = m.state.ls!.air!.breachAt!, net = buildNetwork(m.layout);
    const link = net.links.findIndex((l) => l.a === b || l.b === b), f = d.flows[link];
    expect(f.dir).not.toBe(0);
    expect(net.links[link].a === b ? f.dir : -f.dir).toBe(-1); // flows into the breached room
    expect(d.breach!.kPa).toBeLessThan(101.3);
    expect(streamDensity(f.q)).toBeGreaterThan(0);
  });
  it("repair progress comes from crew-hours (M14+) and from elapsed time (M13); M13/M14 fires fill their room with smoke", () => {
    const m = at(mk("malfunction", { autoRepair: false }), 7), k = m.state.ls!.failed![0];
    const s = advanceMission(m, applyAction(m, m.state, { type: "repair", target: k }), H);
    const p = missionImmersive({ ...m, state: s })!.repairs[0].progress;
    expect(p).toBeGreaterThan(0); expect(p).toBeLessThan(1);
    const m13 = createMission({ id: "o", name: "old", layout: demoScenario(T), destination: "lunar", crew: 4, durationDays: 2, emergency: { kind: "fire", atHour: 1 }, seed: 1, now: T });
    const old = { ...m13, state: advanceMission(m13, m13.state, opsStart(m13) + 1.2 * H) }, d = missionImmersive(old)!;
    expect(d.spatial).toBe(false);
    expect(d.smokeFallback).toBe(old.state.fire!.zoneId);
    expect(d.crew).toEqual([]); // M13 has no individual crew
  });
  it("sandbox: no crew or events, power figures from the life-support model", () => {
    const s = demoScenario(T), h = habitatOf(s), l = initialState(h, 12), d = sandboxImmersive(l, h, "lunar");
    expect(d.inMission).toBe(false);
    expect(d.generationKW).toBeCloseTo(generationKW(l, h, "lunar"), 9);
  });
  it("effect scales: none below their thresholds, bounded above", () => {
    expect(smokeOpacity(0.5)).toBe(0); expect(smokeOpacity(10)).toBeGreaterThan(0); expect(smokeOpacity(1e6)).toBeLessThanOrEqual(0.6);
    expect(hazeOpacity(100)).toBe(0); expect(hazeOpacity(50)).toBeGreaterThan(0); expect(hazeOpacity(0)).toBeLessThanOrEqual(0.45);
    expect(streamDensity(0.001)).toBe(0); expect(streamDensity(1)).toBe(8); expect(streamSpeed(0.1)).toBeGreaterThan(streamSpeed(0.01));
    expect(ventPoint(demoScenario(T), "ground", 0.5, 4)).toMatchObject({ x: 0, dx: -1 });
  });
});

describe("Earth analog site (M16)", () => {
  it("is a life-support environment (mild outside temperature, reduced solar) and a mission destination", () => {
    expect(outsideTempC("earth", 12)).toBeGreaterThan(15);
    expect(outsideTempC("earth", 0)).toBeCloseTo(8, 6);
    const s = demoScenario(T), h = habitatOf(s), l = initialState(h, 12);
    expect(generationKW(l, h, "earth")).toBeCloseTo(solarPeakKW(h, "earth") * sunlightAt("earth", 12) * LS.earthSolarFactor, 9); // surface sizing changed the lunar array; Earth keeps the old rule
    let x = l; for (let i = 0; i < 8640; i++) x = step(x, h, "earth");
    expect(x.tempC).toBeGreaterThan(15); expect(x.tempC).toBeLessThan(30);
    const m = mk("none", {}, demoScenario(T), "earth"), done = advanceMission(m, m.state, 4 * 86400);
    expect(done.outcome).toBe("complete");
    expect(missionProblems({ ...m, state: done })).toEqual([]);
  });
});

describe("immersive layer objects and benchmark (M16)", () => {
  it("builds every object for a fire mission on the three-deck demo, updates only on change, animates cheaply", async () => {
    const THREE = await import("three");
    const { Immersive } = await import("./immersiveScene");
    const m = at(mk("fire", { autoRepair: false }), 6.5), s = m.layout;
    const floors = new Map(["ground", "deck-1", "deck-2"].map((id) => [id, { group: new THREE.Group() }]));
    const I = new Immersive(() => floors), d = missionImmersive(m)!;
    const data = { ...d, scenario: s, ls: m.state.ls, wallHeight: 2.4, sunDir: { x: 0.3, y: 0.9 } };
    let t = performance.now();
    I.setData(data, "k");
    const build = performance.now() - t;
    const names: Record<string, number> = {};
    for (const f of floors.values()) f.group.traverse((o) => { const n = o.name.split(":")[0]; names[n] = (names[n] ?? 0) + 1; });
    expect(names.unit).toBe(9);
    expect(names.airlock).toBe(1);
    expect(names.astronaut).toBe(m.crew);
    expect(names.flames).toBe(1);
    expect(names.smoke).toBeGreaterThan(0);
    expect(names.airflow).toBeGreaterThan(0);
    t = performance.now();
    I.setData(data, "k"); // nothing changed: no rebuild
    const same = performance.now() - t;
    t = performance.now();
    for (let i = 0; i < 300; i++) I.animate(1 / 30);
    const frame = (performance.now() - t) / 300;
    console.log(`M16 bench: immersive layer build ${build.toFixed(1)} ms, unchanged update ${same.toFixed(2)} ms, animation ${frame.toFixed(3)} ms/frame`);
    expect(I.pickables().length).toBe(m.crew * 2 + 9);
    I.dispose();
  });
});
