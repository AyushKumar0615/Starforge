import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario } from "../domain/types";
import { bestRoom, defaultSettings, options, recommendations, roomShielding, SHIELD, stormDrill } from "./shielding";

const box = (): HabitatScenario => {
  const s = demoScenario();
  return { ...s, modules: undefined, moduleConnections: undefined, building: undefined, habitat: { ...s.habitat, shape: "rectangle", width: 10, length: 10, clearHeight: 2.5 },
    zones: [
      { id: "a", type: "sleep", name: "Edge", rect: { x: 0, y: 0, width: 3, length: 3 } },
      { id: "b", type: "work", name: "Middle", rect: { x: 4, y: 4, width: 2, length: 2 } },
    ] };
};

describe("M27a shielding (areal density, not dose)", () => {
  it("hull room vs interior room on the Moon", () => {
    const r = roomShielding(box(), "lunar");
    const edge = r.find((x) => x.zoneId === "a")!, mid = r.find((x) => x.zoneId === "b")!;
    expect(edge.onHull).toBe(true); expect(mid.onHull).toBe(false);
    expect(edge.side).toBe(SHIELD.hullGcm2); expect(mid.side).toBe(SHIELD.hullGcm2 + SHIELD.partitionGcm2);
    expect(edge.below).toBeNull(); // the Moon itself shields from below
    expect(edge.weakest).toBe(SHIELD.hullGcm2);
  });
  it("Mars adds its atmosphere overhead; orbit has a floor path", () => {
    const m = roomShielding(box(), "mars")[0], o = roomShielding(box(), "orbit")[0];
    expect(m.overhead).toBe(SHIELD.hullGcm2 + SHIELD.marsAtmosGcm2);
    expect(o.below).toBe(SHIELD.hullGcm2);
  });
  it("a storey above adds a deck overhead", () => {
    const s = box();
    s.building = { floors: [{ id: "f2", name: "Upper", elevation: 3, clearHeight: 2.5, width: 10, length: 10, zones: [] }], connections: [] };
    const r = roomShielding(s, "lunar").find((x) => x.zoneId === "a")!;
    expect(r.decksAbove).toBe(1); expect(r.overhead).toBe(SHIELD.hullGcm2 + SHIELD.deckGcm2);
  });
  it("options: water wall mass and regolith tonnes follow the geometry", () => {
    const set = { ...defaultSettings(), waterCm: 10, coverM: 0.5 };
    const o = options(box(), "lunar", set);
    const water = o.find((x) => x.option === "water")!, cover = o.find((x) => x.option === "cover")!;
    // single storey: the ceiling (hull) limits both rooms, so the larger room wins. Walls 2*(3+3)*2.5 = 30 m² + ceiling 9 m² = 39 m² × 10 cm × 10 kg
    expect(water.launchKg).toBeCloseTo(3900, 6);
    expect(water.shelter.some((r) => r.zoneId === "a" && r.weakest === SHIELD.hullGcm2 + 10)).toBe(true);
    // cover: (11*11*0.5 + 2*(10+10+1)*2.5*0.5) m³ × 1.5 t/m³
    expect(cover.regolithT).toBeCloseTo((11 * 11 * 0.5 + 2 * 21 * 2.5 * 0.5) * 1.5, 6);
    expect(cover.shelter.every((r) => r.weakest >= set.targetGcm2)).toBe(true);
    expect(options(box(), "orbit", set).find((x) => x.option === "cover")!.available).toBe(false);
  });
  it("storm drill: time to shelter grows with distance", () => {
    const r = roomShielding(box(), "lunar"), b = bestRoom(r)!;
    const d = stormDrill(r, [b], 30);
    expect(d.legs).toHaveLength(1); expect(d.legs[0].to).toBe("Edge");
    expect(d.worstS).toBe(30); expect(d.ok).toBe(true); // already inside: response time only
    const far = stormDrill(r, [r.find((x) => x.zoneId === "b")!], 30);
    expect(far.worstS).toBeGreaterThan(30); expect(stormDrill(r, [r.find((x) => x.zoneId === "b")!], 0.5).ok).toBe(false);
  });
  it("demo layout and every environment run without errors", () => {
    for (const env of ["lunar", "mars", "orbit", "earth"] as const) {
      const s = demoScenario(), rooms = roomShielding(s, env), o = options(s, env, defaultSettings());
      expect(rooms.length).toBeGreaterThan(0);
      for (const r of rooms) expect(Number.isFinite(r.weakest)).toBe(true);
      expect(recommendations(rooms, o, env).length).toBeGreaterThan(0);
    }
  });
});
