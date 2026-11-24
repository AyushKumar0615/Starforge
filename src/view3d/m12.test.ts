import { describe, expect, it } from "vitest";
import { demoBuilding } from "../domain/sample";
import { habitatOf, initialState } from "../sim/lifeSupport";
import { swing } from "./astronaut";
import { EQUIPMENT, equipmentOf, nearestEquipment, statusColor } from "./equipment";
import { buildStoreys } from "./storeys";
import { defaultWallSettings } from "./structure";
import { craters, SKY, terrainHeight } from "./terrain";

const T = "2026-01-01T00:00:00.000Z";

describe("terrain and sky (M12)", () => {
  const list = craters(3, 120, 12);
  it("the habitat stands on a flat pad; the ground rolls beyond it; orbit has no terrain", () => {
    for (const [x, z] of [[0, 0], [8, -5], [-11, 3]]) expect(terrainHeight("lunar", x, z, 12, list)).toBe(0);
    const far = [...Array(50)].map((_, i) => terrainHeight("mars", 40 + i, 30 - i, 12));
    expect(Math.max(...far) - Math.min(...far)).toBeGreaterThan(0.5);
    expect(terrainHeight("orbit", 80, 80, 12)).toBe(0);
  });
  it("craters are deterministic, never on the pad, and dip below their rims", () => {
    expect(craters(3, 120, 12)).toEqual(list);
    expect(list.length).toBeGreaterThan(5);
    for (const c of list) expect(Math.hypot(c.x, c.z) - c.r).toBeGreaterThan(12);
    const c = list[0];
    expect(terrainHeight("lunar", c.x, c.z, 12, list)).toBeLessThan(terrainHeight("lunar", c.x + c.r * 1.2, c.z, 12, list));
  });
  it("sky per place: black lunar sky with Earth, dusty Mars sky, Earth below in orbit", () => {
    expect(SKY.lunar.earth!.dir[1]).toBeGreaterThan(0);
    expect(SKY.mars.earth).toBeNull();
    expect(SKY.orbit.earth!.dir[1]).toBe(-1);
  });
});

describe("habitat equipment wired to life support (M12)", () => {
  const s = demoBuilding(T);
  const st = buildStoreys(s, defaultWallSettings(s));
  const ls0 = initialState(habitatOf(s));
  it("finds the life-support units, technical racks and emergency kits from the furniture", () => {
    const all = st.flatMap((x) => equipmentOf(x.structure));
    expect(all.some((e) => e.label === "Life-support unit")).toBe(true);
    expect(all.some((e) => e.label === "Technical rack")).toBe(true);
    expect(all.filter((e) => e.label === "Emergency kit").length).toBeGreaterThan(5);
    expect(new Set(all.map((e) => e.itemId)).size).toBe(all.length);
    const e = all[0];
    expect(nearestEquipment(all, { x: e.x + 0.5, z: e.z })).toBe(e);
    expect(nearestEquipment(all, { x: 1000, z: 1000 })).toBeNull();
  });
  it("each piece names what V will do for the current state", () => {
    expect(EQUIPMENT["Life-support unit"].verb(ls0)).toBe("switch life support off");
    expect(EQUIPMENT["Technical rack"].verb({ ...ls0, systems: { ...ls0.systems, fans: false } })).toBe("switch ventilation on");
    expect(EQUIPMENT["Emergency kit"].verb({ ...ls0, reserveO2Kg: 0 })).toBe("emergency O₂ reserve empty");
  });
  it("status lights: green when running, amber when half, grey when off or shed, red in an alarm", () => {
    expect(statusColor("Life-support unit", ls0, "nominal")).toBe("#34d399");
    expect(statusColor("Life-support unit", { ...ls0, systems: { ...ls0.systems, scrubber: false } }, "nominal")).toBe("#fbbf24");
    expect(statusColor("Life-support unit", { ...ls0, shed: ["o2Generator", "scrubber"] }, "caution")).toBe("#4b5563");
    expect(statusColor("Life-support unit", ls0, "unsafe")).toBe("#ef4444");
    expect(statusColor("Technical rack", { ...ls0, systems: { ...ls0.systems, fans: false } }, "nominal")).toBe("#4b5563");
    expect(statusColor("Emergency kit", { ...ls0, events: { ...ls0.events, releasing: true } }, "nominal")).toBe("#ff2d2d");
    expect(statusColor("Bed", ls0, "nominal")).toBeNull();
  });
});

describe("astronaut avatar (M12)", () => {
  it("limbs swing with the stride while moving and rest when standing", () => {
    expect(swing(0.25, 1.8, false)).toBe(0);
    expect(Math.abs(swing(0.25, 1.8, true))).toBeGreaterThan(0.1);
    expect(Math.abs(swing(1, 1.8, true))).toBeLessThanOrEqual(0.5);
  });
});
