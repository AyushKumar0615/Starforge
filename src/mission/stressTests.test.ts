import { describe, expect, it } from "vitest";
import { CORE } from "../domain/modules";
import { demoBuilding, demoScenario } from "../domain/sample";
import { customFrom, PROFILES } from "../domain/thresholds";
import type { HabitatScenario, HabitatZone } from "../domain/types";
import { defaultAssignments, listCases, runCase, runStressTests, sensitivity, STRESS_KINDS } from "./stressTests";

const room: HabitatZone = { id: "room", name: "Workroom", type: "work", rect: { x: 3, y: 2, width: 2, length: 2 }, door: { side: "south", offset: 1 } };
const twoExits = (): HabitatScenario => ({ ...demoScenario(), crewSize: 2, habitat: { shape: "rectangle", width: 10, length: 8, clearHeight: 2.4 }, zones: [room],
  exits: [{ id: "primary", position: { x: 0, y: 4 }, width: 1 }, { id: "secondary", position: { x: 6, y: 8 }, width: 1 }] });
const modular = (): HabitatScenario => ({ ...twoExits(), modules: [{ id: "lab", name: "Lab", kind: "laboratory", position: { x: 13, y: 0 }, habitat: twoExits().habitat,
  zones: [{ ...room, id: "lab-room", name: "Lab room" }], exits: [] }],
  moduleConnections: [{ id: "hallway", from: CORE, to: "lab", state: "open", kind: "airlock", height: 2, width: 1.2 }] });

describe("M19 stress tests", () => {
  it("lists every place each emergency can happen, in a fixed order", () => {
    const s = modular(), ids = listCases(s).map((c) => c.id);
    expect(ids).toEqual([
      "primary:core", "exit:core:primary", "exit:core:secondary", "doors:room", "doors:lab-room", "passage:hallway",
      "isolation:core", "isolation:lab", "pressure:core", "pressure:lab", "fire:room", "fire:lab-room", "power",
    ]);
    expect(listCases(twoExits()).some((c) => c.event.kind === "isolation")).toBe(false); // single module: nothing to isolate
    expect(listCases(s, ["fire"]).every((c) => c.event.kind === "fire")).toBe(true);
  });

  it("is deterministic", () => {
    const s = demoBuilding(new Date(0).toISOString());
    expect(JSON.stringify(runStressTests(s, PROFILES.nasa))).toBe(JSON.stringify(runStressTests(s, PROFILES.nasa)));
  });

  it("fails when crew have no route, passes when a second exit takes over", () => {
    const single = { ...twoExits(), exits: [twoExits().exits[0]] };
    const blockedSingle = runCase(single, listCases(single, ["primary"])[0]);
    expect(blockedSingle.verdict).toBe("fail");
    expect(blockedSingle.evacuation.stranded).toBe(2);
    expect(blockedSingle.reasons[0]).toMatch(/no evacuation route/);
    const blockedOne = runCase(twoExits(), listCases(twoExits(), ["exit"])[0]);
    expect(blockedOne.evacuation.stranded).toBe(0);
    expect(blockedOne.verdict).not.toBe("fail");
  });

  it("judges a fire by spread outside the burning room and records the origin", () => {
    const r = runCase(demoScenario(new Date(0).toISOString()), listCases(demoScenario(), ["fire"])[0]);
    expect(r.originNames).toHaveLength(1);
    expect(r.outside.map((e) => e.key)).toEqual(["o2", "co2", "pressure", "temp", "tox"]);
    expect(r.origin.find((e) => e.key === "tox")!.value).toBeGreaterThan(r.outside.find((e) => e.key === "tox")!.value);
  });

  it("the threshold profile changes the verdict, not the simulated values", () => {
    const s = demoScenario(new Date(0).toISOString()), c = listCases(s, ["fire"])[0];
    const strict = customFrom(PROFILES.prototype.thresholds);
    const lax = { ...strict, thresholds: strict.thresholds.map((t) => t.key === "tox" ? { ...t, caution: 900, unsafe: 1000 } : t) };
    const a = runCase(s, c, PROFILES.prototype), b = runCase(s, c, lax);
    expect(b.outside.map((e) => e.value)).toEqual(a.outside.map((e) => e.value));
    expect(a.outside.find((e) => e.key === "tox")!.status).toBe("unsafe");
    expect(b.outside.find((e) => e.key === "tox")!.status).toBe("nominal");
  });

  it("summarises, records the profile fingerprint and truncates large suites", () => {
    const s = demoBuilding(new Date(0).toISOString());
    const r = runStressTests(s, PROFILES.nasa, { maxCases: 5 });
    expect(r.cases).toHaveLength(5);
    expect(r.truncated).toBe(listCases(s).length - 5);
    expect(r.counts.pass + r.counts.caution + r.counts.fail).toBe(5);
    expect(r.profile.fingerprint).toMatch(/^nasa-/);
    expect(r.options.kinds).toEqual(STRESS_KINDS);
    expect(runStressTests(s, PROFILES.nasa, { maxCases: 1, environment: "lunar" }).model).toMatch(/environment: lunar/);
  });

  it("deals crew round-robin over the rooms", () => {
    const s = { ...modular(), crewSize: 3 };
    expect(defaultAssignments(s)).toEqual(["room", "lab-room", "room"]);
  });
});

describe("M20 sensitivity", () => {
  it("varies one assumption at a time and moves evacuation time the expected way", () => {
    const s = demoScenario(new Date(0).toISOString()), c = listCases(s, ["fire"])[1];
    const r = sensitivity(s, c);
    const row = (id: string) => r.rows.find((x) => x.param === id)!;
    expect(r.rows).toHaveLength(8);
    expect(row("responseTime").low).toBeCloseTo(24, 6);
    expect(row("responseTime").metrics.evacuationS.high!).toBeGreaterThan(row("responseTime").metrics.evacuationS.low!);
    expect(row("drill.walkingMps").metrics.evacuationS.high!).toBeLessThan(row("drill.walkingMps").metrics.evacuationS.low!);
    expect(row("drill.smokeMgS").metrics.outsideTox.high!).toBeGreaterThan(row("drill.smokeMgS").metrics.outsideTox.low!);
    expect(JSON.stringify(sensitivity(s, c))).toBe(JSON.stringify(r));
  });
});
