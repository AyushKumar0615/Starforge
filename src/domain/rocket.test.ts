import { describe, expect, it } from "vitest";
import { auditBuilding } from "../safety/buildingAudit";
import { floorsOf } from "./building";
import { ceilingAt, hullFindings, hullTop, hullVolume, microgravityGain, type Hull } from "./hull";
import { fitHull, HULL_EXAMPLES } from "./hullPresets";
import { demoScenario } from "./sample";
import { scenarioProblems } from "./validate";
import { freeSpots } from "../view3d/zeroG";

const NOW = "2026-12-12T00:00:00.000Z";
const skylab = () => HULL_EXAMPLES.find((x) => x.kind === "rocket")!.make(NOW);
const gaganyaan = () => HULL_EXAMPLES.find((x) => x.kind === "capsule")!.make(NOW);

describe("rocket section", () => {
  it("Skylab stage: two decks, real diameter, about 270 m³ in 0 g, safe and fully reachable", () => {
    const s = skylab();
    expect(scenarioProblems(s)).toEqual([]);
    expect(s.hull).toMatchObject({ kind: "rocket", diameter: 6.6, microgravity: true });
    expect(floorsOf(s)).toHaveLength(2);
    const g = microgravityGain(s.hull!, 6.6, 6.6, floorsOf(s));
    expect(g.zeroG).toBeGreaterThan(250);
    expect(g.zeroG).toBeLessThan(290); // NASA: about 270 m³ habitable
    expect(g.gainPct).toBeGreaterThan(50);
    const r = auditBuilding(s);
    expect(r.overallStatus).toBe("safe");
    expect(r.metrics.reachableZoneCount).toBe(r.metrics.totalZoneCount);
  });
  it("Gaganyaan capsule: about 8 m³ for 3 crew, valid, and too small to live in (AREA-01 only error)", () => {
    const s = gaganyaan();
    expect(scenarioProblems(s)).toEqual([]);
    const v = hullVolume(s.hull!, 3, 3, floorsOf(s));
    expect(v).toBeGreaterThan(7);
    expect(v).toBeLessThan(9.5);
    const r = auditBuilding(s);
    expect(r.findings.filter((f) => f.severity === "error").map((f) => f.ruleId)).toEqual(["AREA-01"]);
    expect(r.metrics.reachableZoneCount).toBe(r.metrics.totalZoneCount);
  });
  it("rocket shell: straight barrel, then a √2:1 nose; capsule: a cone", () => {
    const h: Hull = { kind: "rocket", diameter: 6.6, wallHeight: 6.5 };
    expect(ceilingAt(h, 6.6, 6.6, { x: 3.3, y: 3.3 })).toBeCloseTo(6.5 + 3.3 / Math.SQRT2, 3);
    expect(ceilingAt(h, 6.6, 6.6, { x: 0.01, y: 3.3 })).toBeCloseTo(6.5, 0);
    expect(hullTop(h, 6.6)).toBeCloseTo(6.5 + 3.3 / Math.SQRT2, 3);
    const c: Hull = { kind: "capsule", diameter: 3, wallHeight: 2.6, topDiameter: 0.8 };
    expect(ceilingAt(c, 3, 3, { x: 1.5, y: 1.5 })).toBeCloseTo(2.6);
    expect(ceilingAt(c, 3, 3, { x: 0.3, y: 1.5 })).toBeCloseTo((2.6 * 0.3) / 1.1, 3);
  });
  it("microgravity drops the standing-headroom warning (HULL-02) and counts the space above the rooms", () => {
    const s = gaganyaan();
    const fl = floorsOf(s).map((f) => ({ ...f, zones: s.zones }));
    const oneG = { ...s, hull: { ...s.hull!, microgravity: false } };
    expect(hullFindings(s, fl).some((f) => f.ruleId === "HULL-02")).toBe(false);
    expect(hullFindings(oneG, fl).some((f) => f.ruleId === "HULL-02")).toBe(true);
    expect(hullVolume(s.hull!, 3, 3, floorsOf(s), true)).toBeGreaterThan(hullVolume(s.hull!, 3, 3, floorsOf(s), false));
  });
  it("any layout can be turned into a rocket stage or capsule (round deck, 0 g on)", () => {
    for (const k of ["rocket", "capsule"] as const) {
      const s = fitHull(demoScenario(NOW), k);
      expect(s.hull).toMatchObject({ kind: k, microgravity: true });
      expect(s.habitat.shape).toBe("cylinder");
      expect(scenarioProblems(s)).toEqual([]);
    }
  });
  it("rejects a malformed microgravity flag or top diameter", () => {
    expect(scenarioProblems({ ...skylab(), hull: { kind: "rocket", diameter: 6.6, microgravity: "yes" } as unknown as Hull }).length).toBeGreaterThan(0);
    expect(scenarioProblems({ ...gaganyaan(), hull: { kind: "capsule", diameter: 3, topDiameter: 0 } }).length).toBeGreaterThan(0);
  });
  it("floating items sit inside the shell, off the rooms and the floor hatch, on both decks", () => {
    const s = skylab();
    const decks = floorsOf(s).map((f) => ({ id: f.id, elevation: f.elevation, clearHeight: f.clearHeight, zones: (f.isGround ? s.zones : s.building!.floors[0].zones).map((z) => z.rect), holes: s.building!.connections.map((c) => c.rect) }));
    const spots = freeSpots(s.hull!, 6.6, 6.6, decks, 18, 660);
    expect(spots.length).toBeGreaterThan(10);
    for (const p of spots) {
      expect(Math.hypot(p.x - 3.3, p.y - 3.3)).toBeLessThan(3.3);
      expect(p.z).toBeLessThan(ceilingAt(s.hull!, 6.6, 6.6, p));
    }
    expect(new Set(spots.map((p) => p.deck)).size).toBe(2);
    expect(freeSpots(s.hull!, 6.6, 6.6, decks, 18, 660)).toEqual(spots); // deterministic
  });
});
