import { describe, expect, it } from "vitest";
import { demoBuilding, demoScenario } from "../domain/sample";
import { engOverlay, ENG_KINDS, hullShare, ROOM_HEAT_W } from "./engOverlays";
import { habitatOf, initialState } from "./lifeSupport";

describe("engineering overlays (P1)", () => {
  const s = demoBuilding("t"), life = initialState(habitatOf(s));
  it("every overlay covers every room and names its source", () => {
    for (const k of ENG_KINDS) {
      const o = engOverlay(k, { scenario: s, life, env: "lunar" });
      expect(o.rooms).toHaveLength(17);
      expect(o.method.length).toBeGreaterThan(40);
      expect(o.source).toBe(k === "radiation" ? "illustrative" : "calculated");
      for (const r of o.rooms) { expect(r.level).toBeGreaterThanOrEqual(0); expect(r.level).toBeLessThanOrEqual(2); }
    }
  });
  it("uses the running room-level simulation when a mission provides rooms", () => {
    const o = engOverlay("temperature", { scenario: s, life, env: "lunar", rooms: [{ zoneId: "z-food", values: { o2: 21, co2: 0.1, total: 100, temp: 30.5, tox: 0 } }] });
    expect(o.source).toBe("simulated");
    expect(o.rooms).toEqual([expect.objectContaining({ zoneId: "z-food", value: 30.5 })]);
  });
  it("temperature estimate = cabin + Q / (ρc·flow); hotter rooms have larger assumed loads", () => {
    const o = engOverlay("temperature", { scenario: demoScenario("t"), life, env: "lunar" });
    const galley = o.rooms.find((r) => r.zoneId === "z-food")!, sleep = o.rooms.find((r) => r.zoneId === "z-sleep")!;
    expect(galley.value - life.tempC).toBeCloseTo(ROOM_HEAT_W.food / 120, 5);
    expect(galley.value).toBeGreaterThan(sleep.value);
  });
  it("pressure loss: interior rooms have no hull wall; bigger sealed rooms take longer to depressurise", () => {
    const d = demoScenario("t");
    const o = engOverlay("pressure", { scenario: d, life, env: "lunar" });
    expect(hullShare(d, d.zones.find((z) => z.id === "z-medical")!)).toBe(0);
    expect(o.rooms.find((r) => r.zoneId === "z-medical")!.text).toBe("interior");
    expect(o.rooms.find((r) => r.zoneId === "z-sleep")!.value).toBeGreaterThan(o.rooms.find((r) => r.zoneId === "z-hygiene")!.value);
  });
  it("radiation index: the top deck is more exposed than the deck below it", () => {
    const o = engOverlay("radiation", { scenario: s, life, env: "lunar" });
    expect(o.rooms.find((r) => r.zoneId === "d2-medical")!.value).toBeGreaterThan(o.rooms.find((r) => r.zoneId === "z-medical")!.value);
  });
});
