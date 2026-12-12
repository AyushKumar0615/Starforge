import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { floorScenario, withFloorScenario } from "../domain/building";
import { analyseBuildingEgress } from "../domain/buildingEgress";
import { demoBuilding, demoScenario } from "../domain/sample";
import { applyStructure, makeMaterialSet } from "./applyScene";
import { toScene } from "./coords";
import { DOOR, doorColliders, doorTarget, leafOffset, nearestDoor, stepDoor } from "./doors";
import { groundShades, LIGHTING, starPositions, SURROUNDINGS } from "./environment";
import { exitDistanceAt, headBob, NAV, navWorld, spawnAstronaut, stepAstronaut, transfer, type Astronaut } from "./navigation";
import { routePose } from "./walker";
import { buildStoreys, furnitureEverywhere } from "./storeys";
import { buildStructure, defaultWallSettings, HULL, type Part } from "./structure";
import { perfIt } from "../testing/perf";

const T = "2026-01-01T00:00:00.000Z";
const lo = (p: Part, k: "x" | "z") => p.box.centre[k] - p.box.size[k] / 2;
const hi = (p: Part, k: "x" | "z") => p.box.centre[k] + p.box.size[k] / 2;

describe("doors", () => {
  const s = demoScenario(T);
  const st = buildStructure(s, defaultWallSettings(s));
  const food = st.doors.find((d) => d.zoneId === "z-food")!;
  it("every room with a door gets one sliding leaf inside its door opening, between the jambs", () => {
    expect(st.doors.map((d) => d.zoneId).sort()).toEqual(s.zones.map((z) => z.id).sort());
    const z = s.zones.find((x) => x.id === "z-food")!; // south door centred at x 5.5, 1 m wide
    expect(food.box.centre.x).toBeCloseTo(toScene(s.habitat, { x: 5.5, y: 0 }).x, 9);
    expect(food.travel).toBeCloseTo(1 - 2 * HULL.frame, 9);
    expect(food.box.centre.z).toBeCloseTo(toScene(s.habitat, { x: 0, y: z.rect.y + z.rect.length - 0.06 }).z, 9);
    expect(food.slide).toEqual({ x: -1, z: 0 });
  });
  it("auto mode opens on approach while walking and keeps doors open in the overview; overrides win", () => {
    const c = { x: food.box.centre.x, z: food.box.centre.z };
    expect(doorTarget(food, null, "auto")).toBe(1);
    expect(doorTarget(food, { x: c.x, z: c.z + 1 }, "auto")).toBe(1);
    expect(doorTarget(food, { x: c.x, z: c.z + 3 }, "auto")).toBe(0);
    expect(doorTarget(food, null, "closed")).toBe(0);
    expect(doorTarget(food, { x: c.x, z: c.z + 3 }, "auto", "open")).toBe(1);
    expect(doorTarget(food, null, "open", "closed")).toBe(0);
  });
  it("leaves slide at a fixed speed, fully into the wall when open; a mostly closed leaf blocks walking", () => {
    expect(stepDoor(0, 1, 0.25)).toBeCloseTo(DOOR.speed * 0.25, 9);
    expect(stepDoor(0.9, 1, 1)).toBe(1);
    expect(stepDoor(0.1, 0, 1)).toBe(0);
    expect(leafOffset(food, 1)).toEqual({ x: -food.travel, z: 0 });
    expect(doorColliders([food], () => 0)).toHaveLength(1);
    expect(doorColliders([food], () => 1)).toHaveLength(0);
    expect(nearestDoor(st.doors, { x: food.box.centre.x, z: food.box.centre.z + 0.5 })).toBe(food);
    expect(nearestDoor(st.doors, { x: 100, z: 100 })).toBeNull();
  });
  it("a closed door stops the walkthrough at the doorway; an open one lets it through", () => {
    const w = buildStoreys(s, defaultWallSettings(s));
    const world = navWorld(s, w);
    const start: Astronaut = { ...spawnAstronaut(world, "ground", { x: food.box.centre.x, z: food.box.centre.z + 0.9, yaw: 0 }) };
    const walk = (extra = doorColliders([food], () => 0)) => { let a = start; for (let i = 0; i < 90; i++) a = stepAstronaut(a, { forward: 1, right: 0 }, 1 / 30, 1.4, world, extra); return a; };
    expect(walk().z).toBeGreaterThan(food.box.centre.z);
    expect(walk([]).z).toBeLessThan(food.box.centre.z - 0.5);
  });
});

describe("structural frame (illustrative)", () => {
  const s = demoScenario(T);
  const st = buildStructure(s, defaultWallSettings(s));
  it("hull ribs stand at the window piers (never across a window or the exit); a ring beam tops each side", () => {
    const ribs = st.parts.filter((p) => p.label === "Hull rib"), glass = st.parts.filter((p) => p.layer === "windows");
    expect(ribs.length).toBeGreaterThan(0);
    for (const r of ribs) for (const g of glass) if (r.side === g.side) expect(hi(r, "x") <= lo(g, "x") + 1e-9 || lo(r, "x") >= hi(g, "x") - 1e-9 || hi(r, "z") <= lo(g, "z") + 1e-9 || lo(r, "z") >= hi(g, "z") - 1e-9).toBe(true);
    expect(st.parts.filter((p) => p.label === "Ring beam")).toHaveLength(4);
  });
  it("floor beams run under the slab every 3 m and stop at slab openings", () => {
    expect(st.parts.filter((p) => p.label === "Floor beam")).toHaveLength(3); // x = 3, 6, 9 in a 12 m habitat
    const b = demoBuilding(T), deck = buildStoreys(b, defaultWallSettings(b))[1];
    const stair = toScene(b.habitat, { x: 11.5, y: 4 });
    expect(deck.structure.parts.filter((p) => p.label === "Floor beam").some((p) => stair.x > lo(p, "x") && stair.x < hi(p, "x") && stair.z > lo(p, "z") && stair.z < hi(p, "z"))).toBe(false);
  });
});

describe("astronaut navigation across storeys", () => {
  const s = demoBuilding(T);
  const storeys = buildStoreys(s, defaultWallSettings(s));
  const world = navWorld(s, storeys);
  const stairSide = toScene(s.habitat, { x: 10.7, y: 3.6 }); // corridor, just west of the main stair (x 11–12, y 3–5)
  const clear = (a: Astronaut) => [...world.floors.get(a.floorId)!.colliders, ...world.obstacles.get(a.floorId)!].every((c) => a.x + 0.25 <= c.minX || a.x - 0.25 >= c.maxX || a.z + 0.25 <= c.minZ || a.z - 0.25 >= c.maxZ);
  it("stairs, ladder and lift are links; shafts are only obstacles; footprints are solid on every storey they serve", () => {
    expect(world.links.map((l) => [l.name, l.kind, l.floors.map((f) => f.id).join(">")])).toEqual([["Main stair", "stair", "ground>deck-1>deck-2"], ["Cargo lift", "elevator", "ground>deck-1>deck-2"], ["Escape ladder", "ladder", "deck-1>deck-2"]]);
    expect(world.obstacles.get("deck-1")).toHaveLength(4);
    let a = spawnAstronaut(world, "deck-1", { x: stairSide.x, z: stairSide.z, yaw: -Math.PI / 2 }); // facing +X into the stairwell
    for (let i = 0; i < 60; i++) a = stepAstronaut(a, { forward: 1, right: 0 }, 1 / 30, 1.4, world);
    expect(a.x).toBeLessThanOrEqual(world.links[0].area.minX - 0.25 + 1e-9);
  });
  it("E on the ground floor beside the stair climbs the flight to the Habitation deck and steps off at its top end", () => {
    const a = spawnAstronaut(world, "ground", { x: stairSide.x, z: stairSide.z, yaw: 0 });
    const t = transfer(world, a, 1)!;
    expect(t.link.kind).toBe("stair");
    expect(t.to).toMatchObject({ floorId: "deck-1", y: 2.8 });
    expect(clear(t.to)).toBe(true);
    // The path climbs along the flight, from its low end (z min) to its high end (z max), rising with it.
    const ys = t.path.map((q) => q.y);
    expect(ys[0]).toBe(0);
    expect(ys[ys.length - 1]).toBeCloseTo(2.8, 9);
    expect(ys.some((y) => Math.abs(y - 1.4) < 1e-9)).toBe(true); // passes the mid-landing (M11)
    ys.slice(1).forEach((y, i) => expect(y).toBeGreaterThanOrEqual(ys[i] - 1e-9)); // never goes down on the way up
    expect(t.path[1].z).toBeLessThan(t.path[t.path.length - 2].z); // climbs from the low end towards +Z
    expect(t.seconds).toBeGreaterThan(Math.hypot(2, 2.8) / NAV.stairSpeed - 1e-9);
    // Following the path in 3D passes through the middle height.
    const L = t.path.slice(1).reduce((m, q, i) => m + Math.hypot(q.x - t.path[i].x, q.y - t.path[i].y, q.z - t.path[i].z), 0);
    expect(routePose(t.path, L / 2).y).toBeGreaterThan(0.5);
    // Down again from deck-1 (Q): back to the ground floor at the low end.
    const down = transfer(world, { ...t.to }, -1)!;
    expect(down.to).toMatchObject({ floorId: "ground", y: 0 });
    expect(clear(down.to)).toBe(true);
  });
  it("ladder and lift transfers; nothing in reach or nowhere further to go returns null", () => {
    const ladder = toScene(s.habitat, { x: 8, y: 4 });
    const at = spawnAstronaut(world, "deck-1", { x: ladder.x - 0.9, z: ladder.z, yaw: 0 });
    const up = transfer(world, at, 1)!;
    expect(up.link.kind).toBe("ladder");
    expect(up.to.floorId).toBe("deck-2");
    expect(up.seconds).toBeGreaterThanOrEqual(2.8 / NAV.ladderSpeed);
    expect(transfer(world, { ...up.to }, 1)).toBeNull(); // top storey
    const lift = toScene(s.habitat, { x: 10.6, y: 6.25 });
    const down = transfer(world, spawnAstronaut(world, "deck-2", { x: lift.x, z: lift.z, yaw: 0 }), -1)!;
    expect(down.link.kind).toBe("elevator");
    expect(down.to).toMatchObject({ floorId: "deck-1", y: 2.8 });
    expect(down.seconds).toBeCloseTo(2.8 / NAV.liftSpeed + NAV.liftDoors + (down.path.slice(1).reduce((m, q, i) => m + Math.hypot(q.x - down.path[i].x, q.y - down.path[i].y, q.z - down.path[i].z), 0) - 2.8), 6);
    expect(transfer(world, spawnAstronaut(world, "ground", { x: -4, z: -2, yaw: 0 }), 1)).toBeNull();
  });
  it("movement accelerates and decelerates smoothly", () => {
    const a = stepAstronaut(spawnAstronaut(world, "ground", { x: 0, z: 0, yaw: 0 }), { forward: 1, right: 0 }, 1 / 30, 1.4, world);
    expect(Math.hypot(a.vx, a.vz)).toBeLessThan(1.4);
    expect(Math.hypot(a.vx, a.vz)).toBeGreaterThan(0);
    const b = stepAstronaut(a, { forward: 0, right: 0 }, 1 / 30, 1.4, world);
    expect(Math.hypot(b.vx, b.vz)).toBeLessThan(Math.hypot(a.vx, a.vz));
    expect(headBob(0)).toBe(0);
  });
  it("the HUD's exit distance comes from the evacuation model, stairs included", () => {
    const be = analyseBuildingEgress(s);
    const nearExit = toScene(s.habitat, { x: 0.75, y: 3.75 });
    expect(exitDistanceAt(s, be.floors.get("ground")!, "ground", nearExit.x, nearExit.z)!).toBeLessThan(1.5);
    const upstairs = toScene(s.habitat, { x: 9, y: 4 });
    expect(exitDistanceAt(s, be.floors.get("deck-2")!, "deck-2", upstairs.x, upstairs.z)!).toBeGreaterThan(be.landingCost.get("c-stair@deck-2")!);
    expect(exitDistanceAt(s, be.floors.get("ground")!, "ground", 100, 100)).toBeNull();
  });
});

describe("lighting, surroundings and detail", () => {
  it("presets: night and emergency switch the sun off and turn the helmet lamp on; emergency tints panels red", () => {
    expect(LIGHTING.day.sun).toBeGreaterThan(0);
    expect(LIGHTING.night).toMatchObject({ sun: 0 });
    expect(LIGHTING.emergency.lamp).toBeGreaterThan(0);
    expect(LIGHTING.emergency.panel).not.toBe("#ffffff");
    expect(SURROUNDINGS.orbit.ground).toBeNull();
  });
  it("stars and ground shading are deterministic and in range", () => {
    const a = starPositions(100, 50), b = starPositions(100, 50);
    expect(a).toEqual(b);
    for (let i = 0; i < 100; i++) { expect(Math.hypot(a[i * 3], a[i * 3 + 1], a[i * 3 + 2])).toBeCloseTo(50, 3); expect(a[i * 3 + 1]).toBeGreaterThanOrEqual(0); }
    const g = groundShades(50, 0.2);
    expect(Math.min(...g)).toBeGreaterThanOrEqual(0.9); expect(Math.max(...g)).toBeLessThanOrEqual(1.1);
  });
  it("furniture detail: everywhere for normal buildings, only the edited storey for very large ones (auto)", () => {
    const b = demoBuilding(T), st = buildStoreys(b, defaultWallSettings(b));
    expect(furnitureEverywhere(st, "auto")).toBe(true);
    expect(furnitureEverywhere(st, "edited")).toBe(false);
    const fake = Array.from({ length: 10 }, () => ({ ...st[0], structure: { ...st[0].structure, parts: Array.from({ length: 2000 }, () => ({ layer: "furniture" }) as Part) } }));
    expect(furnitureEverywhere(fake, "auto")).toBe(false);
    expect(furnitureEverywhere(fake, "all")).toBe(true);
  });
});

describe("performance fixes", () => {
  it("building evacuation re-analyses only the edited storey", () => {
    const s = demoBuilding(T);
    const a = analyseBuildingEgress(s);
    const v = floorScenario(s, "deck-2");
    const edited = withFloorScenario(s, "deck-2", { ...v, zones: v.zones.map((z, i) => (i === 0 ? { ...z, name: "Renamed lab" } : z)) });
    const b = analyseBuildingEgress(edited);
    expect(b.floors.get("ground")).toBe(a.floors.get("ground"));
    expect(b.floors.get("deck-1")).toBe(a.floors.get("deck-1"));
    expect(b.floors.get("deck-2")).not.toBe(a.floors.get("deck-2"));
    expect(b.floors.get("deck-2")!.routes).toEqual(a.floors.get("deck-2")!.routes);
  });
  it("storeys can share one material set; disposing a storey leaves the shared materials intact", () => {
    const s = demoBuilding(T), set = makeMaterialSet();
    const built = buildStoreys(s, defaultWallSettings(s)).map((x) => applyStructure(x.structure, set));
    const mats = new Set<THREE.Material>();
    for (const b of built) b.group.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m) mats.add(m); });
    expect(mats.size).toBeLessThanOrEqual(15);
    let disposed = 0;
    set.materials.wall.addEventListener("dispose", () => disposed++);
    built.forEach((b) => b.dispose());
    expect(disposed).toBe(0);
    set.dispose();
    expect(disposed).toBe(1);
  });
});

describe("performance at scale: 10 storeys × 200 rooms", () => {
  perfIt("an edit on one storey re-runs evacuation for that storey only (measured against a cold run)", () => {
    const types = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"] as const;
    const rooms = (p: string) => Array.from({ length: 200 }, (_, i) => ({ id: `${p}z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south" as const, offset: 0.75 } }));
    const ids = ["ground", ...Array.from({ length: 9 }, (_, i) => `f${i + 1}`)];
    const s = { ...demoScenario(T), habitat: { shape: "rectangle" as const, width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones: rooms("g"),
      building: { floors: ids.slice(1).map((id, i) => ({ id, name: `L${i + 1}`, elevation: 3.4 * (i + 1), clearHeight: 3, width: 60, length: 60, zones: rooms(id) })), connections: [{ id: "s", name: "Stair", kind: "stair" as const, rect: { x: 0.25, y: 0.25, width: 1.5, length: 1.5 }, floorIds: ids }] } };
    let t = performance.now();
    analyseBuildingEgress(s);
    const cold = performance.now() - t;
    const v = floorScenario(s, "f9");
    const edited = withFloorScenario(s, "f9", { ...v, zones: v.zones.map((z, i) => (i === 0 ? { ...z, rect: { ...z.rect, y: z.rect.y + 0.5 } } : z)) });
    t = performance.now();
    analyseBuildingEgress(edited);
    const warm = performance.now() - t;
    expect(warm).toBeLessThan(cold);
    console.log(`10 storeys × 200 rooms: building evacuation cold ${cold.toFixed(0)} ms, after editing one storey ${warm.toFixed(0)} ms`);
  }, 60_000);
});

describe("M11 movement: collision index, gait, crouch", async () => {
  const { ColliderIndex, GAIT, CROUCH } = await import("./navigation");
  const { moveBy } = await import("./walker");
  const types = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"] as const;
  const big = { ...demoScenario(T), habitat: { shape: "rectangle" as const, width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }],
    zones: Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south" as const, offset: 0.75 } })) };
  const st = buildStoreys(big, defaultWallSettings(big));
  const world = navWorld(big, st);
  const all = st[0].structure.colliders, idx = world.floors.get("ground")!.index;
  it("the index returns every collider that intersects a query box (no misses)", () => {
    for (let k = 0; k < 200; k++) {
      const x = -30 + (k * 7.3) % 60, z = -30 + (k * 11.7) % 60, b = { minX: x - 0.4, maxX: x + 0.4, minZ: z - 0.4, maxZ: z + 0.4 };
      const truth = all.filter((c) => c.maxX > b.minX && c.minX < b.maxX && c.maxZ > b.minZ && c.minZ < b.maxZ);
      const got = new Set(idx.query(b.minX, b.maxX, b.minZ, b.maxZ));
      for (const c of truth) expect(got.has(c)).toBe(true);
    }
  });
  it("walking with the index gives the same positions as testing every collider", () => {
    let a = spawnAstronaut(world, "ground", { ...st[0].structure.spawn }), b = { ...a };
    for (let i = 0; i < 300; i++) {
      const input = { forward: 1, right: i % 60 < 30 ? 0.5 : -0.5 }, yaw = (i % 90) * 0.05;
      a = stepAstronaut({ ...a, yaw }, input, 1 / 30, 1.4, world);
      const plain = { ...b, yaw };
      const f = stepAstronaut(plain, input, 1 / 30, 1.4, { ...world, floors: new Map([["ground", { ...world.floors.get("ground")!, index: new ColliderIndex([...all, ...world.obstacles.get("ground")!], 1000) }]]) });
      b = f;
    }
    expect([a.x, a.z]).toEqual([b.x, b.z]);
  });
  perfIt("benchmark: 10,000 collision steps on a 200-room storey, linear scan vs index", () => {
    const pos = { x: st[0].structure.spawn.x, z: st[0].structure.spawn.z };
    let t = performance.now();
    for (let i = 0; i < 10_000; i++) moveBy(pos, 0.02 * Math.cos(i), 0.02 * Math.sin(i), all, st[0].structure.bounds);
    const linear = performance.now() - t;
    t = performance.now();
    for (let i = 0; i < 10_000; i++) moveBy(pos, 0.02 * Math.cos(i), 0.02 * Math.sin(i), idx.query(pos.x - 0.3, pos.x + 0.3, pos.z - 0.3, pos.z + 0.3), st[0].structure.bounds);
    const indexed = performance.now() - t;
    expect(indexed).toBeLessThan(linear);
    console.log(`collision, 200-room storey (${all.length} colliders), 10,000 steps: linear ${linear.toFixed(0)} ms, indexed ${indexed.toFixed(0)} ms`);
  });
  it("reduced gravity gives a slower, bouncier gait; crouching lowers the eye and slows you", () => {
    expect(GAIT.moon.speed).toBeLessThan(GAIT.earth.speed);
    expect(GAIT.moon.bob).toBeGreaterThan(GAIT.earth.bob);
    expect(Math.abs(headBob(0.3, "moon"))).toBeGreaterThan(Math.abs(headBob(0.3, "earth")));
    expect(CROUCH.eye).toBeLessThan(1.6);
    expect(CROUCH.speed).toBeLessThan(1);
  });
});
