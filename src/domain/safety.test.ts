import { exportJson, parseImport } from "../transfer";
import { describe, expect, it } from "vitest";
import { pressureLoss, pressureSafety } from "../sim/pressureSafety";
import { auditBuilding } from "../safety/buildingAudit";
import { addFloor } from "./building";
import { CORE, moduleScenario, passageOpenings } from "./modules";
import { demoScenario } from "./sample";
import { compareEmergency } from "../safety/resilience";
import { structuralSafety } from "./structuralSafety";
import type { HabitatScenario, HabitatZone } from "./types";
import { scenarioProblems } from "./validate";

const room: HabitatZone = { id: "room", name: "Workroom", type: "work", rect: { x: 3, y: 2, width: 2, length: 2 }, door: { side: "south", offset: 1 } };
const baseline = (): HabitatScenario => ({
  ...demoScenario(), habitat: { shape: "rectangle", width: 10, length: 8, clearHeight: 2.4 }, zones: [room],
  exits: [{ id: "primary", position: { x: 0, y: 4 }, width: 1 }, { id: "secondary", position: { x: 6, y: 8 }, width: 1 }],
});
const modular = (): HabitatScenario => ({
  ...baseline(), modules: [{ id: "lab", name: "Lab", kind: "laboratory", position: { x: 13, y: 0 }, habitat: baseline().habitat,
    zones: [{ ...room, id: "lab-room" }], exits: [] }],
  moduleConnections: [{ id: "hallway", from: CORE, to: "lab", state: "open", kind: "airlock", height: 2, width: 1.2 }],
});

describe("structural screening and legacy layout compatibility", () => {
  it("measures normal loading without emitting new risks", () => {
    const s = baseline(), r = structuralSafety(s);
    expect(r.findings).toEqual([]);
    expect(r.floors[0]).toMatchObject({ occupiedM2: 4, equipmentKg: 0, loadKgM2: 1.25 });
    expect(scenarioProblems(JSON.parse(JSON.stringify(s)))).toEqual([]);
  });

  // P0-1 (audit SC-01): before P0 these findings deducted no points (this test asserted equal scores).
  it("finds excessive, concentrated and off-centre loading, deducts Structure & pressure points and caps the unsafe score", () => {
    const s = baseline();
    const loaded = { ...s, zones: [{ ...room, rect: { ...room.rect, x: 0, y: 0 }, equipmentKg: 20_000 }] };
    expect(structuralSafety(loaded).findings.map((f) => f.ruleId)).toEqual(["STR-09", "STR-10", "STR-11"]);
    const heavy = auditBuilding(loaded), light = auditBuilding({ ...loaded, zones: [{ ...loaded.zones[0], equipmentKg: undefined }] });
    const structure = (r: typeof heavy) => r.scoreBreakdown.find((b) => b.category === "structure")!.score;
    // STR-09 error (−15) + STR-10 and STR-11 warnings (−5 each), floored at 0 of 20.
    expect(structure(heavy)).toBe(Math.max(0, structure(light) - 15 - 5 - 5));
    expect(heavy.overallStatus).toBe("unsafe");
    expect(heavy.score).toBeLessThan(light.score);
    expect(heavy.score).toBeLessThanOrEqual(49);
  });

  it("samples a cylindrical upper storey and locates invalid supports and long spans", () => {
    const s = addFloor({ ...baseline(), exits: [], habitat: { shape: "cylinder", width: 10, length: 10, clearHeight: 3 } }, "upper");
    s.building!.floors[0].supports = [{ x: 0, y: 0 }, { x: 5, y: 5 }];
    const findings = structuralSafety(s).findings;
    expect(findings.map((f) => f.ruleId)).toEqual(["STR-12", "STR-13"]);
    expect(findings.every((f) => f.location?.floorId === "upper")).toBe(true);
  });

  it("round-trips a modular upper deck and preserves the passage reservation", () => {
    const s = modular();
    const deck = addFloor(moduleScenario(s, s.modules![0]), "upper");
    deck.building!.floors[0].supports = [{ x: 4, y: 4 }];
    s.modules![0].building = deck.building;
    const imported = parseImport(exportJson([s]), [], () => "copy");
    expect(imported).toMatchObject({ ok: true, added: [s] });
    expect(structuralSafety(s).floors.some((f) => f.moduleId === "lab" && f.floorId === "upper")).toBe(true);
    expect(passageOpenings(s, CORE)).toEqual([{ id: "hallway", width: 1.2, position: { x: 10, y: 4 } }]);
  });

  it("uses existing invalid-module rules once and checks narrow, long valid junctions", () => {
    const s = modular();
    const malformed = { ...s, modules: [{ ...s.modules![0], position: { x: 13, y: 3 } }] };
    expect(auditBuilding(malformed).findings.filter((f) => f.ruleId === "MOD-03")).toHaveLength(1);
    const long = { ...s, modules: [{ ...s.modules![0], position: { x: 18, y: 0 } }], moduleConnections: [{ ...s.moduleConnections![0], width: 0.8 }] };
    expect(structuralSafety(long).findings.find((f) => f.ruleId === "STR-14")?.evidence).toMatchObject({ widthM: 0.8, spanM: 8 });
  });
});

describe("atmospheric safety analysis", () => {
  it("groups open modules and separates closed and isolated pressure boundaries", () => {
    const s = modular();
    expect(pressureSafety(s).zones.some((z) => z.moduleIds.length === 2)).toBe(true);
    const closed = { ...s, moduleConnections: [{ ...s.moduleConnections![0], state: "closed" as const }] };
    expect(pressureSafety(closed).zones.every((z) => z.moduleIds.length === 1)).toBe(true);
    expect(pressureSafety({ ...s, coreIsolated: true }).boundaries.some((b) => b.state === "isolated")).toBe(true);
  });

  it("finds failed isolation boundaries and unsafe hatch positions", () => {
    const s = modular();
    s.moduleConnections![0].state = "failed";
    s.coreIsolated = true;
    s.exits[0] = { ...s.exits[0], kind: "airlock", hatches: { inner: true, outer: true } };
    const report = pressureSafety(s);
    expect(report.findings.map((f) => f.ruleId)).toEqual(expect.arrayContaining(["PRE-01", "PRE-02"]));
    const link = report.net.links.find((l) => l.ref === "hallway");
    expect(link).toMatchObject({ sealed: false, doorOpen: false });
    expect(scenarioProblems(s)).toEqual([]);
  });

  it("propagates pressure loss through an open connection and contains it after isolation", () => {
    const p = pressureLoss(modular(), CORE)!;
    const remote = (rows: typeof p.current) => Math.max(...rows.filter((r) => r.moduleId === "lab").map((r) => r.lossKPa));
    expect(remote(p.current)).toBeGreaterThan(1);
    expect(remote(p.isolated)).toBeCloseTo(0, 5);
  });
});

describe("deterministic emergency comparisons", () => {
  it("keeps alternatives after blocking the primary and loses routes when all exits are unavailable", () => {
    const s = baseline(), saved = JSON.stringify(s);
    const alternate = compareEmergency(s, { kind: "primary", moduleId: CORE });
    expect(alternate.alternatives).toEqual(["room"]);
    expect(alternate.lostRoutes).toEqual([]);
    const none = compareEmergency(s, { kind: "exit", moduleId: CORE, exitId: "*" });
    expect(none.lostRoutes).toEqual(["room"]);
    expect(none.status).toBe("unsafe");
    expect(JSON.stringify(s)).toBe(saved);
  });

  it("can fail one opening without disabling the other door in the same room", () => {
    const s = baseline();
    s.zones = [{ ...room, additionalDoors: [{ id: "backup", side: "east", offset: 1 }] }];
    const failOne = compareEmergency(s, { kind: "doors", moduleId: CORE, doors: [{ zoneId: room.id, index: 0 }] });
    expect(failOne.lostRoutes).toEqual([]);
    expect(failOne.alternatives).toEqual([room.id]);
    expect(failOne.layout.zones[0].additionalDoors?.[0].state).toBeUndefined();
  });

  it("reports failed doors, closed passages, and explicitly isolated modules", () => {
    const s = modular();
    expect(compareEmergency(s, { kind: "doors", moduleId: "lab", zoneIds: ["lab-room"] }).lostRoutes).toEqual(["lab-room"]);
    const cut = compareEmergency(s, { kind: "passage", moduleId: CORE, passageId: "hallway" });
    expect(cut.disconnected).toEqual(["lab"]);
    expect(cut.inaccessible).toContain("lab-room");
    expect(compareEmergency(s, { kind: "isolation", moduleId: "lab" }).isolated).toEqual(["lab"]);
  });

  it("runs a selected-room fire and the existing mission evacuation action", () => {
    const scenario = modular();
    const event = { kind: "fire", moduleId: "lab", zoneIds: ["lab-room"] } as const;
    const r = compareEmergency(scenario, { ...event, zoneIds: [...event.zoneIds] });
    expect(r.findings.some((f) => f.ruleId === "RES-02")).toBe(true);
    expect(r.affectedModules).toContain("lab");
    expect(r.affectedPressureZones.length).toBeGreaterThan(0);
    expect(r.evacuated).toEqual({ sheltered: scenario.crewSize, stranded: 0 });
  });

  it("reports battery depletion/load shedding and the pressure isolation comparison", () => {
    const s = baseline();
    const failure = compareEmergency(s, { kind: "power", moduleId: CORE });
    expect(failure.unavailableSystems).toContain("Primary power generation");
    expect(failure.unavailableSystems.length).toBeGreaterThan(1);
    expect(compareEmergency(modular(), { kind: "pressure", moduleId: CORE }).pressure?.isolated.length).toBeGreaterThan(0);
  });
});
