import { describe, expect, it } from "vitest";
import { audit } from "./audit";
import { ASSUMPTIONS } from "./assumptions";
import { addFloor, allZones, connectionsOn, floorOfZone, floorScenario, floorsOf, GROUND_ID, isMultiFloor, removeConnection, removeFloor, updateFloor, upsertConnection, validateBuilding, withFloorScenario } from "./building";
import { analyseBuildingEgress } from "./buildingEgress";
import { auditBuilding } from "../safety/buildingAudit";
import { analyseEgress } from "./egress";
import { demoBuilding, demoScenario } from "./sample";
import type { HabitatScenario, HabitatZone, VerticalConnection, ZoneType } from "./types";
import { scenarioProblems } from "./validate";
import { perfIt } from "../testing/perf";

const T = "2026-01-01T00:00:00.000Z";
const now = new Date(T);
const rules = (s: HabitatScenario) => validateBuilding(s).map((f) => f.ruleId);
const conn = (s: HabitatScenario, id: string) => s.building!.connections.find((c) => c.id === id)!;
const withConn = (s: HabitatScenario, id: string, patch: Partial<VerticalConnection>) => upsertConnection(s, { ...conn(s, id), ...patch });

describe("floor model: single-floor layouts are unchanged", () => {
  const s = demoScenario(T);
  it("an existing layout is one ground floor whose view is the layout itself", () => {
    expect(isMultiFloor(s)).toBe(false);
    expect(floorsOf(s)).toEqual([{ id: GROUND_ID, name: "Ground floor", elevation: 0, clearHeight: 2.4, width: 12, length: 8, isGround: true }]);
    expect(floorScenario(s, GROUND_ID)).toBe(s);
    expect(withFloorScenario(s, GROUND_ID, s)).toEqual(s);
  });
  it("building evacuation and audit give exactly the single-floor results", () => {
    const be = analyseBuildingEgress(s), eg = analyseEgress(s);
    expect(be.floors.get(GROUND_ID)!.routes).toEqual(eg.routes);
    expect(be.chains.get("z-sleep")).toEqual([{ floorId: GROUND_ID, points: eg.routes.find((r) => r.zoneId === "z-sleep")!.points }]);
    expect(auditBuilding(s, undefined, now)).toEqual(audit(s, undefined, now));
  });
  it("still validates as before (no building field needed)", () => expect(scenarioProblems(s)).toEqual([]));
});

describe("floor model: storeys", () => {
  const s = demoBuilding(T);
  it("lists storeys lowest first; each floor view has its own size, rooms and no exterior exit", () => {
    expect(floorsOf(s).map((f) => [f.id, f.elevation])).toEqual([["ground", 0], ["deck-1", 2.8], ["deck-2", 5.6]]);
    const v = floorScenario(s, "deck-1");
    expect(v.zones.map((z) => z.id)).toContain("d1-sleep-a");
    expect(v.exits).toEqual([]);
    expect(floorOfZone(s, "d2-medical")).toBe("deck-2");
    expect(floorOfZone(s, "z-sleep")).toBe(GROUND_ID);
    expect(allZones(s)).toHaveLength(17);
  });
  it("editing a floor view writes back only that floor; shared fields go to the scenario", () => {
    const v = floorScenario(s, "deck-1");
    const edited = { ...v, name: "Renamed", crewSize: 8, habitat: { ...v.habitat, width: 11 }, zones: v.zones.slice(1) };
    const next = withFloorScenario(s, "deck-1", edited);
    expect(next.name).toBe("Renamed");
    expect(next.crewSize).toBe(8);
    expect(next.zones).toBe(s.zones); // ground untouched
    expect(next.habitat).toBe(s.habitat);
    expect(floorScenario(next, "deck-1").zones).toHaveLength(4);
    expect(next.building!.floors[0].width).toBe(11);
    expect(next.building!.floors[1]).toBe(s.building!.floors[1]);
  });
  it("adds floors above and below with a default floor-to-floor height; renames and moves them", () => {
    let b = addFloor(demoScenario(T), "up", "above");
    expect(floorsOf(b).map((f) => f.elevation)).toEqual([0, 2.8]);
    b = addFloor(b, "down", "below");
    expect(floorsOf(b)[0]).toMatchObject({ id: "down", elevation: -2.8, name: "Lower level 1" });
    b = updateFloor(b, "up", { name: "Roof deck", elevation: 3.5 });
    expect(floorsOf(b).find((f) => f.id === "up")).toMatchObject({ name: "Roof deck", elevation: 3.5 });
    b = updateFloor(b, GROUND_ID, { name: "Base", width: 14 });
    expect(floorsOf(b).find((f) => f.isGround)).toMatchObject({ name: "Base", width: 14, elevation: 0 });
  });
  it("removing a floor drops its rooms and shortens connections; a connection left with one floor is removed", () => {
    const r = removeFloor(s, "deck-2");
    expect(floorsOf(r)).toHaveLength(2);
    expect(conn(r, "c-stair").floorIds).toEqual(["ground", "deck-1"]);
    expect(r.building!.connections.some((c) => c.id === "c-ladder")).toBe(false);
    expect(removeFloor(s, GROUND_ID)).toBe(s);
    // Removing the last other storey and all connections returns a plain single-floor layout.
    let one = removeFloor(removeFloor(s, "deck-2"), "deck-1");
    for (const c of one.building?.connections ?? []) one = removeConnection(one, c.id);
    one = updateFloor(one, GROUND_ID, { name: "" });
    expect(one.building).toBeUndefined();
  });
  it("connections per floor", () => expect(connectionsOn(s, "deck-1").map((c) => c.id).sort()).toEqual(["c-ladder", "c-lift", "c-riser", "c-stair"]));
});

describe("structural consistency checks", () => {
  const s = demoBuilding(T);
  it("the demo building passes every structural check", () => expect(rules(s)).toEqual([]));
  it("STR-01: a storey inside the one below (elevation too low) is an error", () => {
    expect(rules(updateFloor(s, "deck-1", { elevation: 2.5 }))).toContain("STR-01");
    expect(rules(updateFloor(s, "deck-2", { elevation: 2.8 }))).toContain("STR-01"); // two floors at one elevation
  });
  it("STR-02: a storey larger than the one below is flagged as an overhang (warning)", () => {
    const f = validateBuilding(updateFloor(updateFloor(s, "deck-2", { width: 14 }), "deck-1", {})).find((x) => x.ruleId === "STR-02")!;
    expect(f.severity).toBe("warning");
    expect(f.message).toMatch(/not a structural engineering calculation/);
  });
  it("STR-03: a connection must serve two or more consecutive storeys", () => {
    expect(rules(withConn(s, "c-stair", { floorIds: ["ground", "deck-2"] }))).toContain("STR-03");
    expect(rules(withConn(s, "c-stair", { floorIds: ["ground"] }))).toContain("STR-03");
    expect(rules(withConn(s, "c-stair", { floorIds: ["ground", "nope"] }))).toContain("STR-03");
  });
  it("STR-04 / STR-05: inside every storey, and not covered by a room", () => {
    expect(rules(withConn(s, "c-stair", { rect: { x: 11.5, y: 3, width: 1, length: 2 } }))).toContain("STR-04");
    const blocked = validateBuilding(withConn(s, "c-ladder", { rect: { x: 1, y: 1, width: 1, length: 1 } })).filter((f) => f.ruleId === "STR-05");
    expect(blocked.flatMap((f) => f.affectedZoneIds).sort()).toEqual(["d1-sleep-a", "d2-work"]);
  });
  it("STR-06: a stair boxed in on every side has no access", () => {
    const boxed = { ...s, building: { ...s.building!, floors: s.building!.floors.map((f) => (f.id === "deck-1" ? { ...f, zones: [...f.zones, ...[{ x: 10, y: 3, width: 1, length: 2 }, { x: 11, y: 2.5, width: 1, length: 0.5 }, { x: 10, y: 5, width: 2, length: 0.5 }].map((rect, i) => ({ id: `x${i}`, type: "storage" as ZoneType, name: "Crate", rect }))] } : f)) } };
    expect(rules(boxed)).toContain("STR-06");
  });
  it("STR-07: two connections sharing floor area conflict", () => {
    expect(rules(withConn(s, "c-lift", { rect: { x: 11, y: 4.5, width: 1, length: 1.5 } }))).toContain("STR-07");
  });
  it("STR-08: a storey reached only by an elevator (or by nothing) has no escape connection", () => {
    const noStairs = removeConnection(removeConnection(s, "c-stair"), "c-ladder");
    const f = validateBuilding(noStairs).filter((x) => x.ruleId === "STR-08");
    expect(f.map((x) => x.id).sort()).toEqual(["STR-08:deck-1:access", "STR-08:deck-2:access"]);
    expect(f[0].message).toMatch(/Elevators and utility shafts are not evacuation routes/);
  });
});

describe("multi-storey evacuation", () => {
  const s = demoBuilding(T);
  const be = analyseBuildingEgress(s);
  it("every room on every storey reaches the exterior exit; upper rooms via a stair or ladder", () => {
    expect(be.unreachable).toEqual([]);
    expect(be.disconnectedFloors).toEqual([]);
    for (const r of be.floors.get("deck-2")!.routes) expect(["c-stair", "c-ladder"]).toContain(r.via);
    expect(be.floors.get(GROUND_ID)!.routes.every((r) => !r.via)).toBe(true);
  });
  it("landings cost more the higher they are; vertical travel uses the stair factor", () => {
    const g = be.landingCost.get("c-stair@ground")!, l1 = be.landingCost.get("c-stair@deck-1")!, l2 = be.landingCost.get("c-stair@deck-2")!;
    expect(l1).toBeCloseTo(g + 2.8 * 2, 6);
    expect(l2).toBeCloseTo(l1 + 2.8 * 2, 6);
  });
  it("route chains run storey by storey and end at the exterior exit", () => {
    const c = be.chains.get("d2-medical")!;
    expect(c[0].floorId).toBe("deck-2");
    expect(c[c.length - 1].floorId).toBe(GROUND_ID);
    expect(c[c.length - 1].points.at(-1)).toEqual({ x: 0, y: 3.75 });
    // A room's total distance is its own route plus the landing's remaining distance.
    const r = be.floors.get("deck-2")!.routes.find((x) => x.zoneId === "d2-food")!;
    expect(r.distanceM).toBeGreaterThan(be.landingCost.get(`${r.via}@deck-2`)!);
  });
  it("a storey with only an elevator is disconnected and its rooms are unreachable", () => {
    const lift = removeConnection(removeConnection(s, "c-stair"), "c-ladder");
    const b = analyseBuildingEgress(lift);
    expect(b.disconnectedFloors.sort()).toEqual(["deck-1", "deck-2"]);
    expect(b.unreachable.filter((u) => u.floorId !== GROUND_ID)).toHaveLength(10);
    expect(b.evacuation.groupEstimateS).toBeNull();
  });
  it("a room on the stair landing blocks it: the storey falls back to the ladder", () => {
    const blocked = { ...s, building: { ...s.building!, floors: s.building!.floors.map((f) => (f.id === "deck-2" ? { ...f, zones: [...f.zones, { id: "x", type: "storage" as ZoneType, name: "Crate", rect: { x: 10.5, y: 2.5, width: 1.5, length: 3 } }] } : f)) } };
    const b = analyseBuildingEgress(blocked);
    expect(b.floors.get("deck-2")!.routes.filter((r) => r.zoneId !== "x").every((r) => r.via === "c-ladder")).toBe(true);
  });
  it("ladders count as slower than stairs", () => {
    const onlyLadder = withConn(removeConnection(s, "c-stair"), "c-ladder", { floorIds: ["ground", "deck-1", "deck-2"], rect: { x: 10.5, y: 3.5, width: 1, length: 1 } });
    const b = analyseBuildingEgress(onlyLadder);
    expect(b.landingCost.get("c-ladder@deck-1")! - b.landingCost.get("c-ladder@ground")!).toBeCloseTo(2.8 * 4, 6);
  });
  it("elevators and shafts are obstacles on every floor they serve", () => {
    const eg = be.floors.get("deck-1")!;
    const k = Math.floor(6 / 0.5) * eg.grid.nx + Math.floor(11.5 / 0.5); // a cell inside the lift
    expect(eg.grid.free[k]).toBe(0);
  });
});

describe("building audit", () => {
  const s = demoBuilding(T);
  const r = auditBuilding(s, undefined, now);
  it("audits every storey, labels findings with the storey, and checks space for the whole building", () => {
    expect(r.metrics.totalZoneCount).toBe(17);
    expect(r.metrics.totalFloorArea).toBe(288);
    expect(r.findings.find((f) => f.ruleId === "GEO-02")!.title).toMatch(/^Ground deck: /);
    expect(r.findings.some((f) => f.ruleId === "REQ-01")).toBe(false); // all types exist somewhere in the building
    expect(r.findings.some((f) => f.ruleId === "EGR-01")).toBe(false); // upper storeys evacuate by stairs
    expect(new Set(r.findings.map((f) => f.id)).size).toBe(r.findings.length);
    expect(r.routes).toHaveLength(17);
  });
  // P0-1 (audit SC-01): before P0 structural findings were listed but never scored (this test asserted that).
  it("structural findings are scored in Structure & pressure, and an unsafe building's score is capped", () => {
    const bad = auditBuilding(updateFloor(s, "deck-1", { elevation: 2.5 }), undefined, now);
    expect(bad.findings.some((f) => f.category === "structure" && f.severity === "error")).toBe(true);
    expect(bad.overallStatus).toBe("unsafe");
    const row = bad.scoreBreakdown.find((b) => b.category === "structure")!;
    expect(row.maxScore).toBe(ASSUMPTIONS.categoryMax.structure);
    expect(row.score).toBeLessThan(row.maxScore);
    // The demo is already unsafe (deliberate overlap), so both are capped; the category sums show the deduction.
    expect(bad.scoreCappedFrom!).toBeLessThan(r.scoreCappedFrom!);
    expect(bad.score).toBe(ASSUMPTIONS.unsafeScoreCap);
  });
});

describe("validation of saved and imported buildings", () => {
  const s = demoBuilding(T);
  it("a valid building passes; malformed parts are rejected with a reason", () => {
    expect(scenarioProblems(s)).toEqual([]);
    expect(scenarioProblems({ ...s, building: { floors: "x", connections: [] } })).toEqual(["building must have floors and connections lists"]);
    const badFloor = { ...s, building: { ...s.building!, floors: [{ ...s.building!.floors[0], clearHeight: -1 }] } };
    expect(scenarioProblems(badFloor)[0]).toMatch(/invalid floor/);
    const badConn = { ...s, building: { ...s.building!, connections: [{ ...s.building!.connections[0], kind: "slide" }] } };
    expect(scenarioProblems(badConn)[0]).toMatch(/invalid vertical connection/);
  });
  it("zone ids must be unique across storeys; floor ids may not reuse 'ground'", () => {
    const dup = { ...s, building: { ...s.building!, floors: s.building!.floors.map((f, i) => (i === 0 ? { ...f, zones: [...f.zones, s.zones[0]] } : f)) } };
    expect(scenarioProblems(dup)).toContain("duplicate zone id z-hygiene");
    const g = { ...s, building: { ...s.building!, floors: [{ ...s.building!.floors[0], id: "ground" }] } };
    expect(scenarioProblems(g)[0]).toMatch(/invalid floor/);
  });
  it("at most 10 storeys", () => {
    const many = { ...s, building: { ...s.building!, connections: [], floors: Array.from({ length: 10 }, (_, i) => ({ ...s.building!.floors[0], id: `f${i}`, elevation: 3 * (i + 1), zones: [] })) } };
    expect(scenarioProblems(many)).toContain("at most 10 storeys including the ground floor");
  });
});

describe("performance: 2, 5 and 10 storeys of 200 rooms", () => {
  const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
  const rooms = (p: string): HabitatZone[] => Array.from({ length: 200 }, (_, i) => ({ id: `${p}z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
  const tower = (n: number): HabitatScenario => {
    const g = demoScenario(T);
    const ids = ["ground", ...Array.from({ length: n - 1 }, (_, i) => `f${i + 1}`)];
    return { ...g, habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones: rooms("g"),
      building: { floors: ids.slice(1).map((id, i) => ({ id, name: `L${i + 1}`, elevation: 3.4 * (i + 1), clearHeight: 3, width: 60, length: 60, zones: rooms(id) })),
        connections: [
          { id: "s1", name: "Stair A", kind: "stair", rect: { x: 0.25, y: 0.25, width: 1.5, length: 1.5 }, floorIds: ids },
          { id: "s2", name: "Stair B", kind: "stair", rect: { x: 58, y: 58, width: 1.5, length: 1.5 }, floorIds: ids },
          { id: "lift", name: "Lift", kind: "elevator", rect: { x: 58, y: 0.25, width: 1.5, length: 1.5 }, floorIds: ids },
        ] } };
  };
  for (const n of [2, 5, 10])
    perfIt(`${n} storeys × 200 rooms: every room reaches the exit; evacuation and audit timings`, () => {
      const s = tower(n);
      expect(scenarioProblems(s)).toEqual([]);
      let t = performance.now();
      const be = analyseBuildingEgress(s);
      const egMs = performance.now() - t;
      t = performance.now();
      const r = auditBuilding(s, undefined, now, be);
      const auditMs = performance.now() - t;
      expect(be.unreachable).toEqual([]);
      expect(r.metrics.totalZoneCount).toBe(200 * n);
      expect(egMs).toBeLessThan(400 * n); // generous for parallel runs; measured numbers in TEST_PLAN
      console.log(`${n} storeys × 200 rooms: building evacuation ${egMs.toFixed(0)} ms, building audit ${auditMs.toFixed(0)} ms`);
    }, 60_000);
});

describe("persistence: old single-floor records and new buildings", async () => {
  const { loadLayouts, saveLayouts, SCHEMA_VERSION } = await import("../storage");
  const { exportJson, parseImport } = await import("../transfer");
  const kv = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
  it("a record saved before M9 (schema 1, no building) loads unchanged", () => {
    const store = kv();
    const old = demoScenario(T);
    store.setItem("orbital.layouts", JSON.stringify({ schemaVersion: 1, savedAt: T, scenarios: [old] }));
    expect(SCHEMA_VERSION).toBe(3); // version 1 records are upgraded on read (1 → 2 → 3)
    expect(loadLayouts(store)).toEqual({ scenarios: [old], kept: [] });
  });
  it("a building round-trips through browser storage and through export/import", () => {
    const store = kv(), b = demoBuilding(T);
    saveLayouts([b], store);
    expect(loadLayouts(store).scenarios).toEqual([b]);
    const r = parseImport(exportJson([b]), [], () => "new");
    expect(r.ok && r.added[0]).toEqual(b);
  });
});
