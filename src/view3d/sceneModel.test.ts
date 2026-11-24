import { describe, expect, it } from "vitest";
import { audit } from "../domain/audit";
import { analyseEgress, doorSegment, exitClearance } from "../domain/egress";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import { rectToBox, toScene, VIEW3D } from "./coords";
import { buildSceneModel, COLORS } from "./sceneModel";

const T = "2026-01-01T00:00:00.000Z";
const build = (s: HabitatScenario, extra: Partial<Parameters<typeof buildSceneModel>[0]> = {}) => buildSceneModel({ scenario: s, egress: analyseEgress(s), ...extra });
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9);

describe("scene model: rooms, doors, hull", () => {
  const s = demoScenario(T);
  const m = build(s);
  it("each room gets a floor patch and inset walls; the door side is split around the opening", () => {
    for (const z of s.zones) {
      const walls = m.solids.filter((x) => x.kind === "room-wall" && x.zoneId === z.id);
      expect(walls.length).toBeGreaterThanOrEqual(4); // 3 full sides + 1–2 pieces beside the door
      expect(walls.length).toBeLessThanOrEqual(5);
      for (const w of walls) close(w.box.size.y, s.habitat.clearHeight * VIEW3D.roomWallRatio);
      expect(m.patches.filter((p) => p.kind === "room-floor" && p.zoneId === z.id)).toHaveLength(1);
    }
  });
  it("the door strip is exactly the engine's door opening", () => {
    const z = s.zones.find((x) => x.id === "z-food")!; // south door, centre (5.5, 2.5), 1 m wide
    const [p, q] = doorSegment(z.rect, z.door!);
    const door = m.solids.find((x) => x.kind === "door" && x.zoneId === z.id)!;
    const a = toScene(s.habitat, p), b = toScene(s.habitat, q);
    close(door.box.centre.x, (a.x + b.x) / 2);
    close(door.box.size.x, b.x - a.x);
    expect(door.color).toBe(COLORS.door);
  });
  it("the hull leaves exactly the exit opening open (west wall, y 3.5–4.5) and marks it green", () => {
    const west = m.solids.filter((x) => x.kind === "hull" && x.box.centre.x < -6);
    expect(west).toHaveLength(2);
    const ends = west.map((w) => [w.box.centre.z - w.box.size.z / 2, w.box.centre.z + w.box.size.z / 2]).sort((u, v) => u[0] - v[0]);
    close(ends[0][1], 3.5 - 4); // gap starts at 2D y 3.5 → scene z −0.5
    close(ends[1][0], 4.5 - 4);
    expect(m.solids.some((x) => x.kind === "exit")).toBe(true);
    const clear = m.patches.find((p) => p.kind === "exit-clear")!;
    expect(clear.box.size.x).toBe(exitClearance(s.exits[0], 12, 8).width);
  });
  it("rooms without a door (older layouts) get four full walls and no door strip", () => {
    const legacy = { ...s, zones: s.zones.map(({ door: _d, ...z }) => z as HabitatZone) };
    const lm = build(legacy);
    for (const z of legacy.zones) expect(lm.solids.filter((x) => x.kind === "room-wall" && x.zoneId === z.id)).toHaveLength(4);
    expect(lm.solids.some((x) => x.kind === "door")).toBe(false);
  });
  it("an empty habitat is just floor, hull and exit", () => {
    const e = build({ ...s, zones: [] });
    expect(e.solids.every((x) => x.kind === "hull" || x.kind === "exit")).toBe(true);
    expect(e.lines).toEqual([]);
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
  it("rooms with an error are red; a blocked door is red with a marker", () => {
    expect(m.solids.filter((x) => x.zoneId === "z-medical" && x.kind === "room-wall").every((x) => x.flagged && x.color === COLORS.error)).toBe(true);
    const blocked = { ...s, zones: s.zones.map((z) => (z.id === "z-food" ? { ...z, door: { side: "north" as const, offset: 1.5 } } : z)) };
    const bm = build(blocked);
    expect(bm.solids.find((x) => x.kind === "door" && x.zoneId === "z-food")!.color).toBe(COLORS.blocked);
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
  it("builds quickly", () => {
    const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
    const zones: HabitatZone[] = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
    const big: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones };
    const eg = analyseEgress(big);
    buildSceneModel({ scenario: big, egress: eg });
    const t = performance.now();
    const m = buildSceneModel({ scenario: big, egress: eg });
    const ms = performance.now() - t;
    expect(m.solids.filter((x) => x.kind === "room-wall").length).toBeGreaterThanOrEqual(800);
    expect(ms).toBeLessThan(50);
    console.log(`scene model, 200 zones: ${ms.toFixed(1)} ms, ${m.solids.length} solids, ${m.patches.length} patches, ${m.lines.length} lines`);
  });
});
