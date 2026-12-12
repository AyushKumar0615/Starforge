import { optimizationFloor, optimizationProject } from "../optimize/moduleContext";
import { evaluateFull, gate } from "../optimize/constraints";
import { evaluationKey } from "../optimize/cache";
import { chainPoints } from "../view3d/storeys";
import { routePose } from "../view3d/walker";
import { describe, expect, it } from "vitest";
import { addFloor } from "./building";
import { auditBuilding } from "../safety/buildingAudit";
import { analyseEgress, defaultDoor } from "./egress";
import { contains, internalVolume, floorArea, radialPoint } from "./envelope";
import { analyseModuleEgress } from "./moduleEgress";
import { CORE, moduleGraph, moduleProblems, moduleScenario, removeModule } from "./modules";
import { demoScenario } from "./sample";
import type { Habitat, HabitatModule, HabitatScenario, HabitatZone, ModuleConnection } from "./types";
import { scenarioProblems } from "./validate";
import { storeyVolumes } from "./volume";
import { buildNetwork } from "../sim/atmosphere";
import { habitatOf } from "../sim/lifeSupport";
import { exportJson, parseImport } from "../transfer";
import { buildStructure } from "../view3d/structure";
import { moveBy } from "../view3d/walker";

const rectangular: Habitat = { shape: "rectangle", width: 10, length: 5, clearHeight: 3 };
const cylindrical: Habitat = { shape: "cylinder", width: 4, length: 4, clearHeight: 5, wallThickness: 0.2 };
const room: HabitatZone = { id: "room", type: "work", name: "Lab", rect: { x: 2, y: 1.5, width: 2, length: 2 }, door: { side: "south", offset: 1 } };
const layout = (): HabitatScenario => ({
  ...demoScenario(), habitat: rectangular, exits: [{ id: "west", width: 1, position: { x: 0, y: 2.5 } }], zones: [],
});
const laboratory: HabitatModule = { id: "lab", name: "Laboratory", kind: "laboratory", position: { x: 13, y: 0.5 }, habitat: cylindrical, zones: [{ ...room, rect: { x: 1.5, y: 1, width: 1, length: 1 }, door: { side: "south", offset: 0.5 } }], exits: [] };
const corridor: ModuleConnection = { id: "link", from: CORE, to: "lab", width: 1.2, height: 2, kind: "corridor", state: "open" };
const complex = (): HabitatScenario => ({ ...layout(), modules: [laboratory], moduleConnections: [corridor] });

describe("habitat volume and containment", () => {
  it("uses the reference internal volumes and omits structural wall thickness", () => {
    expect(floorArea(rectangular)).toBe(50);
    expect(internalVolume(rectangular)).toBe(150);
    expect(floorArea(cylindrical)).toBeCloseTo(4 * Math.PI, 12);
    expect(internalVolume(cylindrical)).toBeCloseTo(20 * Math.PI, 12);
  });

  it("handles degenerate, small and large envelopes", () => {
    for (const width of [0, -1, Infinity, NaN]) expect(internalVolume({ ...rectangular, width })).toBe(0);
    expect(internalVolume({ ...rectangular, clearHeight: -1 })).toBe(0);
    expect(internalVolume({ ...cylindrical, width: 0.002, length: 0.002, clearHeight: 0.001 })).toBeCloseTo(Math.PI * 1e-9, 16);
    expect(internalVolume({ ...cylindrical, width: 60, length: 60, clearHeight: 20 })).toBeCloseTo(18000 * Math.PI, 9);
  });

  it("requires every corner of a room to fit and accounts for all storeys separately", () => {
    expect(contains(cylindrical, { x: 1, y: 1, width: 2, length: 2 })).toBe(true);
    expect(contains(cylindrical, { x: 0, y: 0, width: 2, length: 2 })).toBe(false);
    const s = addFloor({ ...layout(), habitat: { ...cylindrical, floorPitch: 5.5 }, exits: [], zones: [{ ...room, rect: { x: 0, y: 0, width: 1, length: 1 } }] }, "upper");
    expect(storeyVolumes(s).map((v) => v.gross)).toEqual([20 * Math.PI, 20 * Math.PI]);
    expect(s.building?.floors[0].elevation).toBe(5.5);
    expect(auditBuilding(s).findings.some((f) => f.ruleId === "GEO-01")).toBe(true);
  });

  it("counts overlapping exclusions and connecting passages at most once", () => {
    const s = complex();
    s.zones = [{ ...room, id: "excluded", crewExcluded: true }, { ...room, id: "overlap", crewExcluded: true }];
    expect(storeyVolumes(s)[0].excluded).toBe(12);
    expect(habitatOf(s).volumeM3).toBeCloseTo(150 + 20 * Math.PI, 12);
    expect(buildNetwork(s).volumeM3).toBeCloseTo(150 + 20 * Math.PI, 12);
    expect(auditBuilding(s).metrics.volumePerCrewMember).toBeCloseTo((150 + 20 * Math.PI - 12) / s.crewSize, 2);
    expect(auditBuilding({ ...s, habitat: { ...rectangular, clearHeight: 4 } }).metrics.volumePerCrewMember).toBeGreaterThan(auditBuilding(s).metrics.volumePerCrewMember);
  });
});

describe("module passages", () => {
  it("detects overlapping modules, duplicate edges and misaligned passages", () => {
    const s = complex();
    expect(scenarioProblems(s)).toEqual([]);
    expect(moduleProblems({ ...s, moduleConnections: [corridor, { ...corridor, id: "reverse", from: "lab", to: CORE }] })).toContain("A pair of modules may have one connection.");
    expect(moduleProblems({ ...s, modules: [{ ...laboratory, position: { x: 8, y: 0.5 } }] }).join(" ")).toMatch(/overlaps/);
    expect(moduleProblems({ ...s, modules: [{ ...laboratory, position: { x: 13, y: 2 } }] }).join(" ")).toMatch(/aligned/);
  });

  it("updates grid routes for closure, isolation, disconnection and deletion", () => {
    const s = complex();
    const reachable = (project: HabitatScenario) => analyseModuleEgress(project).get("lab")!.floors.get("ground")!.reachable.has("room");
    expect(reachable(s)).toBe(true);
    expect(moduleGraph(s)).toMatchObject({ disconnected: [], bridges: ["link"], singleConnection: [CORE, "lab"] });
    const closed = { ...s, moduleConnections: [{ ...corridor, state: "closed" as const }] };
    expect(reachable(closed)).toBe(false);
    expect(buildNetwork(s).refs.has("link")).toBe(true);
    expect(buildNetwork(closed).refs.has("link")).toBe(false);
    expect(reachable({ ...s, moduleConnections: [] })).toBe(false);
    const isolated = { ...s, modules: [{ ...laboratory, isolated: true }] };
    expect(reachable(isolated)).toBe(false);
    expect(auditBuilding(isolated).metrics.volumePerCrewMember).toBe(150 / s.crewSize);
    expect(removeModule(s, "lab")).toMatchObject({ modules: [], moduleConnections: [] });
  });

  it("round-trips cylindrical modules without migrating rectangular fields", () => {
    const s = complex();
    expect(parseImport(exportJson([s]), [], () => "new")).toMatchObject({ ok: true, added: [s] });
    const original = layout();
    expect(parseImport(exportJson([original]), [], () => "new")).toMatchObject({ ok: true, added: [original] });
  });
});

describe("room doors and hull openings", () => {
  it("routes through another door when the first is closed, then reports an unreachable zone when both fail", () => {
    const s: HabitatScenario = { ...layout(), zones: [{ ...room, door: { ...room.door!, state: "closed" as const },
      additionalDoors: [{ ...defaultDoor(room.rect, "north"), id: "alternate", state: "open" as const }] }] };
    expect(analyseEgress(s).reachable.has(room.id)).toBe(true);
    s.zones[0].additionalDoors![0] = { ...s.zones[0].additionalDoors![0], state: "failed" };
    expect(analyseEgress(s).unreachable.get(room.id)).toBe("door-locked");
  });

  it("uses an alternate cylindrical emergency exit and validates radial placement", () => {
    const e = { id: "east", width: 1, position: radialPoint(cylindrical, 0) };
    const w = { id: "west", width: 1, position: radialPoint(cylindrical, Math.PI) };
    const s: HabitatScenario = { ...layout(), habitat: cylindrical, exits: [e, w], zones: laboratory.zones };
    expect(scenarioProblems(s)).toEqual([]);
    expect(analyseEgress({ ...s, exits: [{ ...e, state: "failed" }, w] }).reachable.has("room")).toBe(true);
    expect(analyseEgress({ ...s, exits: [{ ...e, state: "failed" }, { ...w, emergency: false }] }).reachable.has("room")).toBe(false);
    expect(scenarioProblems({ ...s, exits: [{ ...e, position: { x: 2, y: 2 } }] })).toContain("exit opening must lie fully on one habitat wall");
  });

  it("builds cylindrical slabs and prevents a walker from crossing the circular boundary", () => {
    const st = buildStructure({ ...layout(), habitat: cylindrical, exits: [] });
    expect(st.parts.some((part) => part.layer === "floor" && part.disk)).toBe(true);
    expect(st.parts.some((part) => part.layer === "shell" && part.yaw)).toBe(true);
    const point = moveBy({ x: 0, z: 0 }, 4, 4, [], st.bounds);
    expect(Math.hypot(point.x, point.z)).toBeLessThan(2);
  });
});

describe("cross-module route chains", () => {
  it("joins both hull crossings, an intermediate module and the actual exterior exit", () => {
    const outer: HabitatModule = { ...laboratory, id: "outer", position: { x: 20, y: 0.5 }, zones: [{ ...laboratory.zones[0], id: "outer-room" }] };
    const middle = { ...laboratory, zones: [] };
    const s = { ...complex(), modules: [middle, outer], moduleConnections: [corridor, { ...corridor, id: "outer-link", from: middle.id, to: outer.id }] };
    const legs = analyseModuleEgress(s).get(outer.id)!.chains.get("outer-room")!;
    expect([...new Set(legs.map((leg) => leg.moduleId))]).toEqual(["outer", "lab", CORE]);
    expect(legs.at(-1)?.points.at(-1)).toMatchObject({ x: 0 });
    const world = chainPoints(moduleScenario(s, outer), legs, () => 0, s, outer.id);
    expect(world.at(-1)?.x).toBe(-22);
    expect(routePose(world, 1e3)).toMatchObject({ x: -22, done: true });
    expect(analyseModuleEgress({ ...s, moduleConnections: [{ ...corridor, state: "locked" }, s.moduleConnections[1]] }).get(outer.id)!.chains.has("outer-room")).toBe(false);
  });

  it("continues from an upper storey through the ground-floor passage", () => {
    const base = addFloor(moduleScenario(complex(), { ...laboratory, zones: [] }), "upper");
    const building = { ...base.building!, floors: base.building!.floors.map((f) => ({ ...f, zones: laboratory.zones })), connections: [{
      id: "ladder", name: "Ladder", kind: "ladder" as const, rect: { x: 2, y: 2, width: 1, length: 1 }, floorIds: ["ground", "upper"],
    }] };
    const s = { ...complex(), modules: [{ ...laboratory, zones: [], building }] };
    const legs = analyseModuleEgress(s).get("lab")!.chains.get("room")!;
    expect(legs[0]).toMatchObject({ moduleId: "lab", floorId: "upper" });
    expect(legs.at(-1)).toMatchObject({ moduleId: CORE, floorId: "ground" });
  });

  it("rechecks candidate landings and invalidates optimization keys when a passage closes", () => {
    const s = { ...complex(), zones: [room], modules: [{ ...laboratory, zones: [{ ...laboratory.zones[0], id: "remote" }] }] };
    const local = optimizationFloor(s, CORE, "ground");
    const before = evaluateFull(local);
    const obstructed = evaluateFull({ ...local, zones: [{ ...room, rect: { x: 8, y: 1.5, width: 2, length: 2 } }] });
    expect(before.networkRoutes?.some((r) => r.zoneId === "remote")).toBe(true);
    expect(gate(before, obstructed, false).reasons).toContain("worsens evacuation outside the edited floor");
    expect(obstructed.audit.findings.some((f) => f.ruleId === "EGR-08")).toBe(true);
    const closed = optimizationFloor({ ...s, moduleConnections: [{ ...corridor, state: "closed" }] }, CORE, "ground");
    expect(evaluationKey(local)).not.toBe(evaluationKey(closed));
    expect(evaluateFull(closed).networkRoutes?.some((r) => r.zoneId === "remote")).toBe(false);
    expect(optimizationProject(obstructed.scenario).moduleConnections).toEqual(s.moduleConnections);
  });
});
