import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "./assumptions";
import { audit } from "./audit";
import { analyseBuildingEgress } from "./buildingEgress";
import { analyseEgress, doorSegment } from "./egress";
import { demoBuilding, demoScenario } from "./sample";
import type { DoorState, HabitatScenario } from "./types";
import { scenarioProblems } from "./validate";
import { applyMove } from "../optimize/moves";

const T = "2026-01-01T00:00:00.000Z";
const withDoor = (s: HabitatScenario, id: string, patch: { width?: number; state?: DoorState }) => ({ ...s, zones: s.zones.map((z) => (z.id === id ? { ...z, door: { ...z.door!, ...patch } } : z)) });

describe("door states and widths in the evacuation model (M11)", () => {
  const s = demoScenario(T);
  const base = analyseEgress(s);
  it("layouts without door width/state give exactly the previous results", () => {
    expect(withDoor(s, "z-food", {}).zones).toEqual(s.zones);
    expect(analyseEgress(withDoor(s, "z-food", {})).routes).toEqual(base.routes);
  });
  it("a locked door leaves the room without an evacuation route, with its own reason and audit error", () => {
    const l = withDoor(s, "z-food", { state: "locked" });
    const eg = analyseEgress(l);
    expect(eg.unreachable.get("z-food")).toBe("door-locked");
    expect(eg.doors.get("z-food")!.locked).toBe(true);
    expect(eg.evacuation.groupEstimateS).toBeNull();
    const f = audit(l).findings.find((x) => x.ruleId === "EGR-01" && x.affectedZoneIds[0] === "z-food")!;
    expect(f.title).toBe("Door of Galley is locked");
    expect(f.severity).toBe("error");
  });
  it("a self-closing door adds its delay to that room's evacuation time, not its distance", () => {
    const eg = analyseEgress(withDoor(s, "z-sleep", { state: "self-closing" }));
    const r = eg.routes.find((x) => x.zoneId === "z-sleep")!, r0 = base.routes.find((x) => x.zoneId === "z-sleep")!;
    expect(r.distanceM).toBe(r0.distanceM);
    expect(r.timeS).toBeCloseTo(r0.timeS + ASSUMPTIONS.selfClosingDelay, 6);
    expect(eg.evacuation.longestTimeS).toBeCloseTo(r.timeS, 6);
  });
  it("door width sets the opening; a door narrower than the passage model restricts the route; below the accessible width warns", () => {
    const n = withDoor(s, "z-food", { width: 0.8 });
    const [p, q] = doorSegment(n.zones[1].rect, n.zones[1].door!);
    expect(q.x - p.x).toBeCloseTo(0.8, 9);
    expect(analyseEgress(n).routes.find((r) => r.zoneId === "z-food")!.status).toBe("restricted");
    const fs = audit(n).findings;
    expect(fs.find((f) => f.ruleId === "EGR-04" && f.affectedZoneIds[0] === "z-food")!.title).toMatch(/narrower than the passage model/);
    expect(fs.find((f) => f.ruleId === "ACC-01")!.affectedZoneIds).toEqual(["z-food"]);
    const wide = withDoor(s, "z-food", { width: 1.4 });
    expect(audit(wide).findings.some((f) => f.ruleId === "ACC-01")).toBe(false);
    expect(analyseEgress(wide).routes.find((r) => r.zoneId === "z-food")!.status).toBe("clear");
  });
  it("door states apply on every storey of a building", () => {
    const b = demoBuilding(T);
    const lb = { ...b, building: { ...b.building!, floors: b.building!.floors.map((f) => (f.id === "deck-2" ? { ...f, zones: f.zones.map((z) => (z.id === "d2-medical" ? { ...z, door: { ...z.door!, state: "locked" as const } } : z)) } : f)) } };
    const be = analyseBuildingEgress(lb);
    expect(be.unreachable).toEqual([{ floorId: "deck-2", zoneId: "d2-medical" }]);
  });
  it("validation accepts widths 0.5–3 m and known states only", () => {
    expect(scenarioProblems(withDoor(s, "z-food", { width: 0.9, state: "self-closing" }))).toEqual([]);
    expect(scenarioProblems(withDoor(s, "z-food", { width: 0.2 }))[0]).toMatch(/invalid zone/);
    expect(scenarioProblems(withDoor(s, "z-food", { state: "jammed" as DoorState }))[0]).toMatch(/invalid zone/);
  });
  it("the optimizer keeps a door's width and state when it moves or rotates the door", () => {
    const d = withDoor(s, "z-food", { width: 0.8, state: "self-closing" });
    const moved = applyMove(d, { kind: "door", zoneId: "z-food", door: { side: "north", offset: 1 } });
    expect(moved.zones.find((z) => z.id === "z-food")!.door).toEqual({ side: "north", offset: 1, width: 0.8, state: "self-closing" });
  });
});
