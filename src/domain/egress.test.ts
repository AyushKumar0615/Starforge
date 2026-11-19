import { describe, expect, it } from "vitest";
import { audit } from "./audit";
import { ASSUMPTIONS } from "./assumptions";
import { analyseEgress, doorSegment } from "./egress";
import { demoScenario } from "./sample";
import type { HabitatScenario, HabitatZone, Side } from "./types";
import { scenarioProblems } from "./validate";

const T = "2026-01-01T00:00:00.000Z";
// Habitat W × L with the exit centred on the west wall.
const hab = (W: number, L: number, zones: HabitatZone[], exitY = L / 2, exitW = 1): HabitatScenario => ({
  id: "h", name: "h", crewSize: 4, missionDurationDays: 30, habitat: { shape: "rectangle", width: W, length: L, clearHeight: 2.5 },
  exits: [{ id: "e", position: { x: 0, y: exitY }, width: exitW }], zones, createdAt: T, updatedAt: T,
});
const zone = (id: string, x: number, y: number, width: number, length: number, side?: Side, offset?: number): HabitatZone => ({
  id, type: "storage", name: id, rect: { x, y, width, length }, ...(side ? { door: { side, offset: offset ?? (side === "north" || side === "south" ? width : length) / 2 } } : {}),
});
const route = (s: HabitatScenario, id: string) => analyseEgress(s).routes.find((r) => r.zoneId === id);

describe("pathfinding", () => {
  it("open floor: distance is at least the straight line and close to it; time = distance / speed", () => {
    const s = hab(10, 4, [zone("z", 8, 0, 2, 1, "south")]);
    const r = route(s, "z")!;
    const door = doorSegment(s.zones[0].rect, s.zones[0].door!);
    const straight = Math.hypot((door[0].x + door[1].x) / 2 - 0, 1 - 2); // door centre (9, 1) to exit (0, 2)
    expect(r.status).toBe("clear");
    expect(r.distanceM).toBeGreaterThanOrEqual(straight - 0.3); // grid path ends at cell centres on the wall
    expect(r.distanceM).toBeLessThan(straight * 1.1);
    expect(r.timeS).toBeCloseTo(r.distanceM / ASSUMPTIONS.walkingSpeed, 2);
    expect(r.points[0]).toEqual({ x: 9, y: 1 }); // starts at the door
    expect(r.points.at(-1)!.x).toBe(0); // ends on the exit wall
  });

  it("walks around obstacles: a wall with one gap forces a detour", () => {
    // Wall across x = 4..5 except a 1 m gap at the bottom (y 7..8).
    const open = hab(10, 8, [zone("z", 8, 3.5, 2, 1, "west")]);
    const walled = hab(10, 8, [zone("z", 8, 3.5, 2, 1, "west"), zone("wall", 4, 0, 1, 7)]);
    const a = route(open, "z")!, b = route(walled, "z")!;
    expect(b.status).toBe("clear");
    // Shortest detour via the gap: (8,4)→(5,7)→(4,7)→(0,4) ≈ 4.2 + 1 + 5 = 10.2 m vs 8 m straight.
    expect(b.distanceM).toBeGreaterThan(10.2 - 0.3);
    expect(b.distanceM).toBeGreaterThan(a.distanceM + 2);
    for (const p of b.points) expect(p.x > 4 && p.x < 5 && p.y < 7).toBe(false); // never through the wall
  });

  it("a blocked corridor makes the zone unreachable (EGR-01)", () => {
    const s = hab(10, 8, [zone("z", 8, 3.5, 2, 1, "west"), zone("wall", 4, 0, 1, 8)]);
    const e = analyseEgress(s);
    expect(e.reachable.has("z")).toBe(false);
    expect(e.unreachable.get("z")).toBe("no-path");
    expect(audit(s).findings.find((f) => f.ruleId === "EGR-01")!.title).toMatch(/No route from z/);
    expect(e.evacuation.groupEstimateS).toBeNull();
  });

  it("diagonal moves never squeeze between two zones that only touch at a corner", () => {
    // Two blocks meet corner-to-corner at (5, 4); with walls they seal the right side off.
    const s = hab(10, 8, [zone("z", 8, 0, 2, 1, "south"), zone("a", 4, 0, 1, 4), zone("b", 5, 4, 1, 4)]);
    expect(analyseEgress(s).unreachable.get("z")).toBe("no-path");
  });

  it("respects the habitat boundary and supports the maximum 60 m habitat", () => {
    const s = hab(60, 60, [zone("far", 58, 58, 2, 2, "north"), zone("edge", 0, 0, 2, 2, "east")]);
    const e = analyseEgress(s);
    expect(e.routes.map((r) => r.status)).toEqual(["clear", "clear"]);
    for (const r of e.routes) for (const p of r.points) expect(p.x >= 0 && p.x <= 60 && p.y >= 0 && p.y <= 60).toBe(true);
    expect(route(s, "far")!.distanceM).toBeGreaterThan(Math.hypot(59, 28)); // door (59, 58) to exit (0, 30)
  });

  it("handles a habitat size that is not a multiple of the grid step", () => {
    const s = hab(10.3, 7.7, [zone("z", 8, 0, 2, 1, "south")], 3.85);
    expect(route(s, "z")!.status).toBe("clear");
  });
});

describe("zone doors", () => {
  it("the route starts at the door, so door placement changes the distance", () => {
    const near = route(hab(10, 8, [zone("z", 6, 3, 2, 2, "west")]), "z")!;
    const far = route(hab(10, 8, [zone("z", 6, 3, 2, 2, "east")]), "z")!;
    expect(near.points[0]).toEqual({ x: 6, y: 4 });
    expect(far.points[0]).toEqual({ x: 8, y: 4 });
    expect(far.distanceM).toBeGreaterThan(near.distanceM + 3); // walk round the zone
  });

  it("a door facing the habitat wall or another zone is blocked (EGR-01, reason given)", () => {
    const wall = hab(10, 8, [zone("z", 8, 3, 2, 2, "east")]);
    expect(analyseEgress(wall).unreachable.get("z")).toBe("door-blocked");
    const neighbour = hab(10, 8, [zone("z", 4, 3, 2, 2, "east"), zone("n", 6, 2, 2, 4)]);
    expect(analyseEgress(neighbour).unreachable.get("z")).toBe("door-blocked");
    expect(audit(neighbour).findings.find((f) => f.ruleId === "EGR-01")!.title).toBe("Door of z is blocked");
  });

  it("door offset is clamped to the side after a resize", () => {
    const [p, q] = doorSegment({ x: 0, y: 0, width: 2, length: 2 }, { side: "north", offset: 9 });
    expect([p, q]).toEqual([{ x: 1, y: 0 }, { x: 2, y: 0 }]);
  });

  it("legacy zones without a door are reachable from any side and flagged EGR-05 (info, no score change)", () => {
    const s = hab(10, 8, [zone("z", 8, 3, 2, 2)]); // no door; open on three sides
    expect(route(s, "z")!.status).toBe("clear");
    const r = audit(s);
    const f = r.findings.find((x) => x.ruleId === "EGR-05")!;
    expect(f.severity).toBe("info");
    expect(r.scoreBreakdown.find((b) => b.category === "egress")!.score).toBe(25);
  });

  it("old saved layouts without doors still validate; bad doors are rejected", () => {
    const legacy = demoScenario(T);
    legacy.zones = legacy.zones.map(({ door: _d, ...z }) => z);
    expect(scenarioProblems(legacy)).toEqual([]);
    const bad = (door: unknown) => scenarioProblems({ ...legacy, zones: [{ ...legacy.zones[0], door }] });
    expect(bad({ side: "up", offset: 1 })).not.toEqual([]);
    expect(bad({ side: "north", offset: -1 })).not.toEqual([]);
    expect(bad({ side: "north", offset: 1 })).toEqual([]);
  });
});

describe("bottlenecks", () => {
  // Wall across x = 4..5 with a gap: 0.5 m wide (narrow) or 1 m wide (clear).
  const withGap = (gap: number) => hab(10, 8, [zone("z", 8, 3.5, 2, 1, "west"), zone("top", 4, 0, 1, 4), zone("bottom", 4, 4 + gap, 1, 4 - gap)]);

  it("a 0.5 m gap gives a restricted route, hatched bottleneck cells and an EGR-04 warning", () => {
    const s = withGap(0.5);
    const e = analyseEgress(s);
    const r = e.routes[0];
    expect(r.status).toBe("restricted");
    expect(r.narrowCells.some((c) => c.x >= 4 && c.x < 5 && c.y === 4)).toBe(true);
    expect(e.bottlenecks.length).toBeGreaterThan(0);
    const f = audit(s).findings.find((x) => x.ruleId === "EGR-04")!;
    expect(f.severity).toBe("warning");
    expect(f.affectedZoneIds).toEqual(["z"]);
    expect(f.message).toMatch(/narrower than 1 m/);
  });

  it("a 1 m gap is not a bottleneck", () => {
    const e = analyseEgress(withGap(1));
    expect(e.routes[0].status).toBe("clear");
    expect(e.bottlenecks).toEqual([]);
  });

  it("prefers a longer clear route over a shorter narrow one (alternate routes)", () => {
    // Short way: 0.5 m gap in the middle. Long way: 1 m gap at the very bottom.
    const s = hab(10, 8, [zone("z", 8, 3.5, 2, 1, "west"), zone("top", 4, 0, 1, 4), zone("mid", 4, 4.5, 1, 2.5)]);
    const r = route(s, "z")!;
    expect(r.status).toBe("clear");
    expect(r.narrowCells).toEqual([]);
    expect(r.points.some((p) => p.y > 7)).toBe(true); // went through the bottom gap
  });
});

describe("evacuation time", () => {
  it("group estimate = response + longest walk + (crew − 1) × exit headway", () => {
    const s = demoScenario(T);
    const e = analyseEgress(s);
    const a = ASSUMPTIONS;
    expect(e.evacuation.longestTimeS).toBeCloseTo(Math.max(...e.routes.map((r) => r.distanceM)) / a.walkingSpeed, 1);
    expect(e.evacuation.groupEstimateS).toBeCloseTo(a.responseTime + e.evacuation.longestTimeS + (s.crewSize - 1) * a.exitHeadway, 1);
  });

  it("flags EGR-06 when the estimate exceeds the target", () => {
    const s = { ...demoScenario(T), crewSize: 120 };
    const f = audit(s).findings.find((x) => x.ruleId === "EGR-06")!;
    expect(f.severity).toBe("warning");
    expect(f.message).toMatch(/Indicative estimate/);
    expect(audit(demoScenario(T)).findings.some((x) => x.ruleId === "EGR-06")).toBe(false);
  });
});

describe("hand-calculated distances (demo layout, see docs/TEST_PLAN.md)", () => {
  const d = (id: string) => analyseEgress(demoScenario(T)).routes.find((r) => r.zoneId === id)!.distanceM;
  it("Medical bay: door (2, 4) → cell (1.75, 3.75) → 3 steps west → wall: 0.354 + 1.5 + 0.25 = 2.10 m", () => expect(d("z-medical")).toBeCloseTo(2.1, 2));
  it("Hygiene: door (1.25, 2.5) → cell (1.25, 2.75) → 2 diagonals → wall: 0.25 + 1.414 + 0.25 = 1.91 m", () => expect(d("z-hygiene")).toBeCloseTo(1.91, 2));
});
