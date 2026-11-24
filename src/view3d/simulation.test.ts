import { describe, expect, it } from "vitest";
import { analyseBuildingEgress } from "../domain/buildingEgress";
import { demoBuilding } from "../domain/sample";
import { toScene } from "./coords";
import { exitDistanceAt, navWorld, spawnAstronaut, transfer } from "./navigation";
import { atExit, drillResult, nearestLights, roomAt, simState, sunAt } from "./simulation";
import { buildStoreys } from "./storeys";
import { defaultWallSettings } from "./structure";

const T = "2026-01-01T00:00:00.000Z";
const s = demoBuilding(T);

describe("simulation modes (M11)", () => {
  it("normal changes nothing; power failure and fire drill switch to emergency lighting and stop the lifts", () => {
    expect(simState("normal")).toMatchObject({ lighting: null, liftsWork: true, doorMode: null, drill: false });
    expect(simState("power-failure")).toMatchObject({ lighting: "emergency", liftsWork: false, doorMode: "open" });
    expect(simState("fire-drill")).toMatchObject({ lighting: "emergency", liftsWork: false, drill: true });
  });
  it("with lifts out of service, the lift transfer is refused but stairs still work", () => {
    const world = navWorld(s, buildStoreys(s, defaultWallSettings(s)));
    const lift = toScene(s.habitat, { x: 10.6, y: 6.25 });
    const at = spawnAstronaut(world, "deck-2", { x: lift.x, z: lift.z, yaw: 0 });
    expect(transfer(world, at, -1, true)?.link.kind).toBe("elevator");
    expect(transfer(world, at, -1, false)?.link.kind ?? null).not.toBe("elevator");
    const stair = toScene(s.habitat, { x: 10.7, y: 3.6 });
    expect(transfer(world, spawnAstronaut(world, "ground", { x: stair.x, z: stair.z, yaw: 0 }), 1, false)?.link.kind).toBe("stair");
  });
  it("drill: reaching the exit on the ground floor ends it; the result compares walked time with the model", () => {
    const e = toScene(s.habitat, s.exits[0].position);
    expect(atExit(s, "ground", { x: e.x + 1, z: e.z })).toBe(true);
    expect(atExit(s, "ground", { x: e.x + 2, z: e.z })).toBe(false);
    expect(atExit(s, "deck-1", { x: e.x, z: e.z })).toBe(false);
    const be = analyseBuildingEgress(s);
    const start = toScene(s.habitat, { x: 9, y: 4 });
    const d = exitDistanceAt(s, be.floors.get("deck-2")!, "deck-2", start.x, start.z)!;
    expect(drillResult(2 * d, d)).toEqual({ elapsedS: Math.round(20 * d) / 10, modelS: Math.round(d * 10) / 10, ratio: 2 });
    expect(drillResult(10, null)).toEqual({ elapsedS: 10, modelS: null, ratio: null });
  });
  it("room light switch finds the room you stand in", () => {
    const inside = toScene(s.habitat, { x: 5.5, y: 1.5 });
    expect(roomAt(s, "deck-2", inside)).toBe("d2-medical");
    expect(roomAt(s, "ground", inside)).toBe("z-food");
    expect(roomAt(s, "ground", toScene(s.habitat, { x: 6, y: 4 }))).toBeNull(); // corridor
  });
  it("sun: rises east at 06:00, highest at noon, below the horizon at night", () => {
    expect(sunAt(6).daylight).toBe(0);
    expect(sunAt(6).dir.x).toBeGreaterThan(0.9);
    expect(sunAt(12).dir.y).toBeGreaterThan(0.9);
    expect(sunAt(12).daylight).toBe(1);
    expect(sunAt(0).daylight).toBe(0);
    expect(sunAt(18).dir.x).toBeLessThan(-0.9);
  });
  it("light pool picks the panels nearest the camera", () => {
    const panels = [{ x: 0, y: 2, z: 0, id: "a" }, { x: 10, y: 2, z: 0, id: "b" }, { x: 3, y: 2, z: 0, id: "c" }];
    expect(nearestLights(panels, { x: 9, y: 1.6, z: 0 }, 2).map((p) => p.id)).toEqual(["b", "c"]);
  });
});

describe("locked doors in 3D (M11)", async () => {
  const { buildStructure } = await import("./structure");
  const { doorTarget } = await import("./doors");
  const { demoScenario } = await import("../domain/sample");
  it("a locked door's leaf is marked locked and stays shut in every mode and override", () => {
    const d0 = demoScenario(T);
    const l = { ...d0, zones: d0.zones.map((z) => (z.id === "z-food" ? { ...z, door: { ...z.door!, state: "locked" as const } } : z)) };
    const leaf = buildStructure(l, defaultWallSettings(l)).doors.find((d) => d.zoneId === "z-food")!;
    expect(leaf.locked).toBe(true);
    expect([doorTarget(leaf, null, "auto"), doorTarget(leaf, null, "open"), doorTarget(leaf, null, "auto", "open")]).toEqual([0, 0, 0]);
    expect(buildStructure(d0, defaultWallSettings(d0)).doors.every((d) => !d.locked)).toBe(true);
  });
});
