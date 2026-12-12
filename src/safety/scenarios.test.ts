import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "../domain/assumptions";
import { allZones } from "../domain/building";
import { analyseBuildingEgress } from "../domain/buildingEgress";
import { demoBuilding, demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone } from "../domain/types";
import type { Status } from "../sim/lifeSupport";
import { egressScenarios, egressSummary, type EgressScenarioKind, type EgressScenarioResult } from "./scenarios";

// D-08 — the five emergencies that change the way out rather than the air.
const T = "2026-01-01T00:00:00.000Z";
const demo = demoScenario(T), deck = demoBuilding(T);
const byKind = (s: HabitatScenario, a = ASSUMPTIONS) => new Map(egressScenarios(s, a).map((e) => [e.kind, e]));

describe("egress emergency scenarios (D-08)", () => {
  it("a single-storey layout gets the two scenarios it can express, not a third empty one", () => {
    const rs = egressScenarios(demo);
    expect(rs.map((e) => e.kind)).toEqual(["exit-blocked", "doors-shut"]);
    expect(demo.building).toBeUndefined(); // nothing to block vertically, so no row at all
  });

  it("a multi-storey layout also gets the vertical-link scenario", () => {
    expect(egressScenarios(deck).map((e) => e.kind)).toEqual(["exit-blocked", "doors-shut", "link-blocked"]);
  });

  it("losing the only exit strands every room", () => {
    const e = byKind(demo).get("exit-blocked")!;
    expect(e.reachable).toBe(0);
    expect(e.totalRooms).toBe(allZones(demo).length);
    expect(e.stranded).toHaveLength(allZones(demo).length);
    expect(e.score).toBe(0);
    expect(e.status).toBe("unsafe");
    expect(e.baselineGroupEstimateS).toBe(analyseBuildingEgress(demo, ASSUMPTIONS).evacuation.groupEstimateS);
  });

  it("doors failing shut strands exactly the rooms that have a door", () => {
    const e = byKind(demo).get("doors-shut")!;
    expect(e.stranded.sort()).toEqual(allZones(demo).filter((z) => z.door).map((z) => z.name).sort());
    expect(e.what).toContain(`${allZones(demo).filter((z) => z.door).length} openable internal door(s)`);
  });

  it("blocking one vertical link strands the storeys it served, and names that link", () => {
    const e = byKind(deck).get("link-blocked")!;
    expect(e.stranded.length).toBeGreaterThan(0);
    expect(e.reachable).toBeGreaterThan(0); // the ground floor still reaches the exit, so this discriminates
    expect(e.score).toBe(Math.round((e.reachable / e.totalRooms) * 100));
    const named = deck.building!.connections.some((c) => e.what.includes(c.name));
    expect(named).toBe(true);
  });

  it("the score is the share of rooms that still reach an exit", () => {
    for (const e of egressScenarios(deck)) expect(e.score).toBe(Math.round((e.reachable / e.totalRooms) * 100));
  });

  it("a degradation that strands nobody but pushes the group estimate past the EGR-06 target is caution", () => {
    // Two exits on opposite walls: losing the far one leaves every room reachable by the near one, but the
    // longest walk grows. A low target makes the slower-but-safe case observable.
    const twoExits: HabitatScenario = { ...demo, exits: [{ id: "e1", position: { x: 0, y: 4 }, width: 1 }, { id: "e2", position: { x: 12, y: 4 }, width: 1 }] };
    const e = byKind(twoExits, { ...ASSUMPTIONS, evacuationTarget: 40 }).get("exit-blocked")!;
    expect(e.stranded).toEqual([]);
    expect(e.reachable).toBe(e.totalRooms);
    expect(e.groupEstimateS).not.toBeNull();
    expect(e.groupEstimateS!).toBeGreaterThan(40);
    expect(e.baselineGroupEstimateS!).toBeLessThan(40); // the baseline was inside the target; this emergency pushed it out
    expect(e.status).toBe("caution");
    expect(e.what).toContain("One of 2 emergency exits");
  });

  it("the same layout with a generous target leaves that case nominal", () => {
    const twoExits: HabitatScenario = { ...demo, exits: [{ id: "e1", position: { x: 0, y: 4 }, width: 1 }, { id: "e2", position: { x: 12, y: 4 }, width: 1 }] };
    expect(byKind(twoExits).get("exit-blocked")!.status).toBe("nominal");
  });

  it("the summary is the worst scenario, not the mean", () => {
    const rs = egressScenarios(deck);
    expect(rs.length).toBeGreaterThan(1);
    const sum = egressSummary(rs)!;
    expect(sum.score).toBe(Math.min(...rs.map((e) => e.score))); // the worst score, never an average
    expect(rs.some((e) => e.kind === sum.worst && e.score === sum.score && e.status === sum.status)).toBe(true);
    expect(egressSummary([])).toBeNull();
  });

  // REGRESSION (M24): the summary ranked on score alone, so a caution scenario hid behind an equal-scoring
  // nominal one and the panel showed "Resilient". Asserted on egressSummary directly because it is an
  // exported pure function and this is the pair that broke it; the earlier version of this test re-used the
  // implementation's own comparison, so it passed with the bug in place.
  it("the summary never reports a status better than the worst one it was given", () => {
    const row = (kind: EgressScenarioKind, status: Status, score: number): EgressScenarioResult =>
      ({ kind, label: kind, what: "", score, status, reachable: score, baselineReachable: 100, totalRooms: 100, stranded: [], groupEstimateS: null, baselineGroupEstimateS: null, recommendation: "" });
    expect(egressSummary([row("exit-blocked", "nominal", 100), row("link-blocked", "caution", 100)])!.status).toBe("caution");
    expect(egressSummary([row("exit-blocked", "caution", 100), row("link-blocked", "unsafe", 100)])!.status).toBe("unsafe");
    expect(egressSummary([row("exit-blocked", "nominal", 100), row("doors-shut", "unsafe", 100), row("link-blocked", "caution", 100)])!.worst).toBe("doors-shut");
    // Order must not matter: the same set reversed gives the same verdict.
    const set = [row("exit-blocked", "nominal", 100), row("link-blocked", "caution", 100)];
    expect(egressSummary([...set].reverse())!.status).toBe(egressSummary(set)!.status);
  });

  // REGRESSION (M24): only stairs and ladders are escape routes — buildingEgress treats lifts and utility
  // shafts as obstacles. The scenario offered every connection as blockable, so a deck whose only vertical
  // links were a lift and a shaft reported "The Cargo lift (elevator) is blocked … the other 1 vertical
  // connection(s) still work" at status nominal with 7 of 17 rooms reaching an exit. Blocking a lift cannot
  // change an evacuation, so that row was measuring nothing.
  it("only a stair or ladder can be the blocked vertical link", () => {
    const liftOnly: HabitatScenario = { ...deck, building: { ...deck.building!,
      connections: deck.building!.connections.filter((c) => c.kind === "elevator" || c.kind === "shaft") } };
    expect(liftOnly.building!.connections.length).toBeGreaterThan(0); // there are links; none is a route
    expect(egressScenarios(liftOnly).map((e) => e.kind)).toEqual(["exit-blocked", "doors-shut"]);
    // On the real deck the blocked link is the stair, and the count of survivors excludes lift and shaft.
    const e = byKind(deck).get("link-blocked")!;
    expect(e.what).toContain("Main stair");
    expect(e.what).toContain("the other 1 vertical connection(s)"); // the escape ladder, not the lift or riser
  });

  // REGRESSION (M24): a door saved already locked cannot "fail shut". With every door locked the scenario
  // still appeared, claiming all 17 doors had failed while the degradation was a no-op.
  it("doors already locked in the saved layout are not a door failure", () => {
    const lock = (z: HabitatZone) => (z.door ? { ...z, door: { ...z.door, state: "locked" as const } } : z);
    const allLocked: HabitatScenario = { ...deck, zones: deck.zones.map(lock),
      building: { ...deck.building!, floors: deck.building!.floors.map((f) => ({ ...f, zones: f.zones.map(lock) })) } };
    expect(egressScenarios(allLocked).map((e) => e.kind)).not.toContain("doors-shut");
    const one: HabitatScenario = { ...demo, zones: demo.zones.map((z) => (z.id === "z-food" ? lock(z) : z)) };
    expect(byKind(one).get("doors-shut")!.what).toContain(`All ${allZones(demo).filter((z) => z.door).length - 1} openable`);
  });

  // REGRESSION (M24, D-044): a saved layout with every door locked read "0 / 100 — Resilient", because no
  // room was NEWLY stranded. The emergency is still not blamed for it (caution, not unsafe), but a layout
  // with rooms that cannot reach an exit may not be reported as resilient.
  it("a nominal scenario always means every room reaches an exit, so the score is 100", () => {
    const lock = (z: HabitatZone) => (z.door ? { ...z, door: { ...z.door, state: "locked" as const } } : z);
    const allLocked: HabitatScenario = { ...deck, zones: deck.zones.map(lock),
      building: { ...deck.building!, floors: deck.building!.floors.map((f) => ({ ...f, zones: f.zones.map(lock) })) } };
    for (const e of egressScenarios(allLocked)) {
      expect(e.reachable).toBe(0);
      expect(e.stranded).toHaveLength(0); // nothing is newly cut off
      expect(e.status).toBe("caution"); // but it is not resilient either
    }
    const twoExits: HabitatScenario = { ...demo, exits: [{ id: "e1", position: { x: 0, y: 4 }, width: 1 }, { id: "e2", position: { x: 12, y: 4 }, width: 1 }] };
    for (const s of [demo, deck, allLocked, twoExits])
      for (const e of egressScenarios(s)) if (e.status === "nominal") expect(e.score).toBe(100);
  });

  it("reports what was already unreachable before the emergency", () => {
    const pre: HabitatScenario = { ...demo, zones: demo.zones.map((z) => (z.id === "z-food" ? { ...z, door: { ...z.door!, state: "locked" as const } } : z)) };
    const e = byKind(pre).get("exit-blocked")!;
    expect(e.baselineReachable).toBe(allZones(demo).length - 1); // one room was stranded before anything failed
    expect(byKind(demo).get("exit-blocked")!.baselineReachable).toBe(allZones(demo).length);
  });

  it("is pure and deterministic: the layout is never mutated and two runs agree", () => {
    const before = JSON.stringify(deck);
    const a = egressScenarios(deck), b = egressScenarios(deck);
    expect(JSON.stringify(deck)).toBe(before);
    expect(a).toEqual(b);
  });

  it("stranded counts only rooms the emergency cut off, not ones already unreachable", () => {
    // Lock one door first: that room is stranded in the baseline, so no scenario may claim it as its own.
    const pre: HabitatScenario = { ...demo, zones: demo.zones.map((z) => (z.id === "z-food" ? { ...z, door: { ...z.door!, state: "locked" as const } } : z)) };
    const e = byKind(pre).get("exit-blocked")!;
    expect(e.stranded).not.toContain(demo.zones.find((z) => z.id === "z-food")!.name);
    expect(e.stranded).toHaveLength(allZones(demo).length - 1);
  });
});
