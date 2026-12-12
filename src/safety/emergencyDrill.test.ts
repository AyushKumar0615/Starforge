import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "../domain/assumptions";
import { addFloor } from "../domain/building";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone } from "../domain/types";
import { exportJson, parseImport } from "../transfer";
import { drillGeometry } from "../view3d/drillOverlay";
import { evacuationAt, planEvacuation } from "../sim/crewEvacuation";
import { advanceDrill, containRoom, drillFrame, prepareDrill, type DrillSetup } from "../safety/emergencyDrill";

const room = (id: string, x: number): HabitatZone => ({ id, name: id, type: "work", rect: { x, y: 2, width: 2, length: 2 }, door: { side: "south", offset: 1 } });
const layout = (): HabitatScenario => ({
  ...demoScenario(), habitat: { shape: "rectangle", width: 10, length: 8, clearHeight: 2.4 }, zones: [room("control", 2), room("lab", 6)],
  exits: [{ id: "west", width: 1, position: { x: 0, y: 4 } }, { id: "south", width: 1, position: { x: 7, y: 8 } }],
});
const fire = (s = layout()) => prepareDrill(s, { event: { kind: "fire", moduleId: "core", zoneIds: ["lab"] }, minutes: 10, assignments: ["lab", "control"] });
const run = (d: DrillSetup, n: number, first = d.initial) => {
  let s = first;
  for (let i = 0; i < n; i++) s = advanceDrill(d, s);
  return drillFrame(d, s);
};
const getRoom = (frame: ReturnType<typeof drillFrame>, id: string) => frame.rooms.find((r) => r.id === id)!;

describe("timed environmental drill", () => {
  it("ignites the selected room, records first threshold crossing, and spreads through ventilation and open doors", () => {
    const d = fire();
    const f = run(d, 30);
    const lab = getRoom(f, "lab"), control = getRoom(f, "control");
    expect(f.fireRoom).toBe("lab");
    expect(lab.values.tox).toBeGreaterThan(control.values.tox);
    expect(control.values.tox).toBeGreaterThan(0);
    expect(lab.values.temp).toBeGreaterThan(lab.baseline!.temp);
    expect(lab.values.o2 / lab.values.total).toBeLessThan(lab.baseline!.o2 / lab.baseline!.total);
    expect(lab.values.co2).toBeGreaterThan(lab.baseline!.co2);
    expect(lab.exposedAt).toBeGreaterThan(0);
    expect(lab.exposedAt! % ASSUMPTIONS.drill.stepS).toBe(0);
    expect(getRoom(run(d, 35), "lab").exposedAt).toBe(lab.exposedAt);
  });

  it("reduces downstream smoke with closed doors and further reduces it with isolation", () => {
    const s = layout();
    const closed = fire({ ...s, zones: s.zones.map((z) => z.id === "lab" ? { ...z, door: { ...z.door!, state: "closed" } } : z) });
    const open = fire(s);
    const a = getRoom(run(open, 25), "control").values.tox;
    const b = getRoom(run(closed, 25), "control").values.tox;
    const isolated = getRoom(run(open, 25, containRoom(open.initial, "lab")), "control");
    expect(a).toBeGreaterThan(b);
    expect(b).toBeGreaterThan(isolated.values.tox);
  });

  it("retains configured leakage through a failed door during containment", () => {
    const s = layout();
    s.zones[1] = { ...s.zones[1], door: { ...s.zones[1].door!, state: "failed" } };
    const failed = fire(s);
    const good = fire();
    const f = run(failed, 25, containRoom(failed.initial, "lab"));
    expect(getRoom(f, "lab").containment).toBe("Failed boundary");
    expect(getRoom(f, "control").values.tox).toBeGreaterThan(getRoom(run(good, 25, containRoom(good.initial, "lab")), "control").values.tox);
    expect(failed.evacuation.inaccessible).toContain("lab");
  });

  it("is repeatable, respects the duration and leaves the saved layout and initial state intact", () => {
    const s = layout(), json = JSON.stringify(s), d = fire(s);
    expect(run(d, 80)).toEqual(run(d, 80));
    expect(run(d, 80).seconds).toBe(600);
    expect(d.initial.ls.air?.tox.every((x) => x === 0)).toBe(true);
    expect(JSON.stringify(s)).toBe(json);
    expect(parseImport(exportJson([s]), [], () => "new").ok).toBe(true);
  });

  it("reports actual battery and system availability against the matched baseline", () => {
    const d = prepareDrill(layout(), { event: { kind: "power", moduleId: "core" }, batteryPercent: 0, minutes: 1, assignments: [] });
    const f = run(d, 3);
    expect(f.battery).toBeLessThanOrEqual(f.baselineBattery);
    expect(f.running.length).toBeLessThan(f.baselineRunning.length);
  });
});

describe("crew egress and overlay integration", () => {
  it("queues individual arrivals at the same exit", () => {
    const s = layout(), lone = planEvacuation(s, ["lab"]), group = planEvacuation(s, Array(5).fill("lab"));
    const first = lone.crew[0].finishS;
    expect(evacuationAt(group, first)).toMatchObject({ total: 5, evacuated: 1, stranded: 0, evacuating: 4 });
    expect(evacuationAt(group, 100)).toMatchObject({ evacuated: 5, completionS: first + 4 });
    expect(group.bottlenecks.some((b) => b.label === "Emergency exit" && b.peakWaitS > 0)).toBe(true);
  });

  it("reroutes around a blocked exit and identifies stranded crew when all exits or their door fail", () => {
    const config = { minutes: 3, assignments: ["control", "lab"] };
    const d = prepareDrill(layout(), { ...config, event: { kind: "primary", moduleId: "core" } });
    expect(d.changed.some((r) => r.roomId === "control")).toBe(true);
    expect(evacuationAt(d.evacuation, 180).evacuated).toBe(2);
    const failed = prepareDrill(layout(), { ...config, event: { kind: "doors", moduleId: "core", doors: [{ zoneId: "lab", index: 0 }] } });
    expect(evacuationAt(failed.evacuation, 180).stranded).toBe(1);
    const noExit = prepareDrill(layout(), { ...config, event: { kind: "exit", moduleId: "core", exitId: "*" } });
    expect(evacuationAt(noExit.evacuation, 180).stranded).toBe(2);
  });

  it("handles a cylindrical module, a remote upper storey, and isolation without changing the baseline", () => {
    const s = layout();
    const base = addFloor({ ...s, habitat: { shape: "cylinder", width: 8, length: 8, clearHeight: 2.4 }, exits: [], zones: [] }, "upper");
    base.building!.floors[0].zones = [room("upper-lab", 2)];
    base.building!.connections = [{ id: "ladder", name: "Ladder", kind: "ladder", rect: { x: 4, y: 4, width: 1, length: 1 }, floorIds: ["ground", "upper"] }];
    s.modules = [{ id: "annex", name: "Annex", kind: "laboratory", habitat: base.habitat, building: base.building, exits: [], zones: [], position: { x: 13, y: 0 } }];
    s.moduleConnections = [{ id: "passage", from: "core", to: "annex", kind: "corridor", width: 1.2, height: 2, state: "open" }];
    const d = prepareDrill(s, { event: { kind: "isolation", moduleId: "annex" }, minutes: 1, assignments: ["upper-lab"] });
    expect(d.evacuation.crew[0].finishS).toBe(Infinity);
    expect(d.baselinePlan.crew[0].finishS).toBeLessThan(Infinity);
    const overlay = drillGeometry(d, drillFrame(d, d.initial), s, "core", null, () => 0);
    expect(overlay.lines.find((l) => l.layer === "isolation")?.points).toHaveLength(49);
    expect(overlay.lines.some((l) => l.layer === "blocked" && l.points.some((p) => p.y > 2))).toBe(true);
  });

  it("uses measured smoke, temperature and pressure for overlay geometry", () => {
    const s = layout(), d = fire(s);
    const f = run(d, 30);
    const patches = drillGeometry(d, f, s, "core", "lab", () => 0).patches;
    expect(patches.some((p) => p.layer === "fire" && p.selected)).toBe(true);
    expect(patches.some((p) => p.layer === "smoke" && p.intensity > 0.12)).toBe(true);
    expect(patches.some((p) => p.layer === "temperature")).toBe(true);
    const breach = prepareDrill(s, { event: { kind: "pressure", moduleId: "core" }, minutes: 15, assignments: [] });
    const pressure = drillGeometry(breach, run(breach, 90), s, "core", null, () => 0);
    expect(pressure.patches.some((p) => p.layer === "pressure")).toBe(true);
  });
});
