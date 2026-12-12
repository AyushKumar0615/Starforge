import { describe, expect, it } from "vitest";
import { audit } from "../domain/audit";
import { analyseEgress, exitClearance } from "../domain/egress";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import { rectToBox, toScene, VIEW3D } from "./coords";
import { buildSceneModel, COLORS } from "./sceneModel";
import { best, perfIt } from "../testing/perf";

const T = "2026-01-01T00:00:00.000Z";
const build = (s: HabitatScenario, extra: Partial<Parameters<typeof buildSceneModel>[0]> = {}) => buildSceneModel({ scenario: s, egress: analyseEgress(s), ...extra });
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9);

describe("overlays: exit and empty habitat", () => {
  const s = demoScenario(T);
  it("the exit keep-clear area is the engine's exitClearance", () => {
    const clear = build(s).patches.find((p) => p.kind === "exit-clear")!;
    expect(clear.box.size.x).toBe(exitClearance(s.exits[0], 12, 8).width);
  });
  it("an empty habitat has no routes, markers or violations", () => {
    const e = build({ ...s, zones: [] });
    expect([e.lines, e.markers, e.volumes, e.solids]).toEqual([[], [], [], []]);
  });
  it("wall height (3D setting) drives the selection and violation volume heights", () => {
    const m = build(s, { selectedId: "z-sleep", wallHeight: 2.1 });
    close(m.volumes.find((v) => v.kind === "selected")!.box.size.y, 2.1);
  });
});

describe("scene model: safety overlays", () => {
  const s = demoScenario(T);
  const m = build(s, { findings: audit(s).findings });
  it("overlap (GEO-02) is the exact intersection of Storage and Lab / work", () => {
    const o = m.volumes.find((v) => v.kind === "overlap")!;
    expect(o.zoneIds.sort()).toEqual(["z-storage", "z-work"]);
    const expected = rectToBox(s.habitat, { x: 5, y: 5, width: 0.5, length: 3 }, 0, 0);
    close(o.box.centre.x, expected.centre.x); close(o.box.centre.z, expected.centre.z);
    close(o.box.size.x, 0.5); close(o.box.size.z, 3);
  });
  it("exit obstruction (EGR-02) is the part of Medical bay inside the keep-clear area", () => {
    const o = m.volumes.find((v) => v.kind === "obstruction")!;
    expect(o.zoneIds).toEqual(["z-medical"]);
    close(o.box.size.x, 0.5); close(o.box.size.z, 0.5); // x 1–1.5, y 4–4.5
  });
  it("rooms with an error get a red floor tint; a blocked door gets a red threshold and a marker", () => {
    expect(m.patches.filter((p) => p.kind === "room-error").map((p) => p.zoneId)).toContain("z-medical");
    expect(build(s).patches.some((p) => p.kind === "room-error")).toBe(false); // no audit, no tint
    const blocked = { ...s, zones: s.zones.map((z) => (z.id === "z-food" ? { ...z, door: { side: "north" as const, offset: 1.5 } } : z)) };
    const bm = build(blocked);
    expect(bm.solids.find((x) => x.kind === "door-blocked" && x.zoneId === "z-food")!.color).toBe(COLORS.blocked);
    expect(m.solids).toEqual([]); // no blocked doors in the demo
    expect(bm.markers).toEqual([expect.objectContaining({ kind: "door-blocked", zoneId: "z-food" })]);
  });
  it("bottleneck cells match the engine's bottlenecks", () => {
    const narrow = { ...s, zones: s.zones.map((z) => (z.id === "z-exercise" ? { ...z, rect: { ...z.rect, y: 3.5 } } : z)) };
    const eg = analyseEgress(narrow);
    expect(eg.bottlenecks.length).toBeGreaterThan(0);
    expect(buildSceneModel({ scenario: narrow, egress: eg }).patches.filter((p) => p.kind === "bottleneck")).toHaveLength(eg.bottlenecks.length);
  });
});

describe("scene model: routes, selection, preview", () => {
  const s = demoScenario(T);
  const eg = analyseEgress(s);
  it("one floor line per route, on the engine's points, lifted above the floor; the selected room's route is highlighted", () => {
    const m = buildSceneModel({ scenario: s, egress: eg, selectedId: "z-sleep" });
    expect(m.lines).toHaveLength(eg.routes.length);
    const r = eg.routes.find((x) => x.zoneId === "z-sleep")!;
    const line = m.lines.find((l) => l.zoneId === "z-sleep")!;
    expect(line.kind).toBe("route-active");
    expect(line.points).toEqual(r.points.map((p) => toScene(s.habitat, p, VIEW3D.routeLift)));
    expect(m.volumes.filter((v) => v.kind === "selected").map((v) => v.zoneIds[0])).toEqual(["z-sleep"]);
  });
  it("a preview replaces the routes and adds ghost volumes and an arrow for moved zones", () => {
    const moved = { ...s.zones[3], rect: { ...s.zones[3].rect, y: 4.5 } }; // Medical bay
    const m = buildSceneModel({ scenario: s, egress: eg, preview: { to: [moved], routes: eg.routes.slice(0, 2), valid: true } });
    expect(m.lines.filter((l) => l.kind === "preview-route")).toHaveLength(2);
    expect(m.lines.some((l) => l.kind === "route")).toBe(false);
    expect(m.volumes.filter((v) => v.kind === "ghost")).toHaveLength(1);
    expect(m.lines.filter((l) => l.kind === "preview-arrow")).toHaveLength(1);
  });
  it("is deterministic and has a text summary for screen readers", () => {
    expect(buildSceneModel({ scenario: s, egress: eg })).toEqual(buildSceneModel({ scenario: s, egress: eg }));
    expect(buildSceneModel({ scenario: s, egress: eg }).summary).toMatch(/^3D view of 7 rooms in a 12 by 8 metre habitat, 2.4 metres high\. 7 evacuation routes/);
  });
});

describe("scene model: 200 zones", () => {
  perfIt("builds quickly", () => {
    const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
    const zones: HabitatZone[] = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
    const big: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones };
    const eg = analyseEgress(big);
    const m = buildSceneModel({ scenario: big, egress: eg });
    const ms = best(() => buildSceneModel({ scenario: big, egress: eg }), 5);
    expect(m.lines.length).toBeGreaterThan(0);
    expect(ms).toBeLessThan(50);
    console.log(`overlays, 200 zones: ${ms.toFixed(1)} ms, ${m.patches.length} patches, ${m.lines.length} lines`);
  });
});
