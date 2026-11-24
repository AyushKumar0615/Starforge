import { describe, expect, it } from "vitest";
import { cameraPreset } from "./cameraPresets";
import { fromScene, rectToBox, toScene } from "./coords";

const h = { shape: "rectangle" as const, width: 12, length: 8, clearHeight: 2.4 };

describe("2D → 3D mapping", () => {
  it("habitat corners and centre", () => {
    expect(toScene(h, { x: 0, y: 0 })).toEqual({ x: -6, y: 0, z: -4 }); // 2D top-left = back-left
    expect(toScene(h, { x: 12, y: 8 })).toEqual({ x: 6, y: 0, z: 4 }); // 2D bottom-right = front-right
    expect(toScene(h, { x: 6, y: 4 }, 1.2)).toEqual({ x: 0, y: 1.2, z: 0 });
  });
  it("round trip preserves metres", () => {
    for (const p of [{ x: 0, y: 0 }, { x: 3.25, y: 7.5 }, { x: 12, y: 0 }]) expect(fromScene(h, toScene(h, p))).toEqual(p);
  });
  it("a zone rect becomes a box with the same footprint (1 unit = 1 m)", () => {
    expect(rectToBox(h, { x: 8, y: 0, width: 4, length: 3 }, 0, 2.4)).toEqual({ centre: { x: 4, y: 1.2, z: -2.5 }, size: { x: 4, y: 2.4, z: 3 } });
  });
});

describe("camera presets", () => {
  it("plan looks straight down with the 2D top at the top of the screen", () => {
    const p = cameraPreset(h, "plan");
    expect(p.position.x).toBe(0);
    expect(Math.abs(p.position.z)).toBeLessThan(0.01);
    expect(p.position.y).toBeGreaterThan(h.clearHeight);
  });
  it("other presets look at the habitat centre from far enough away to see all of it", () => {
    const r = 0.5 * Math.hypot(12, 8, 2.4);
    for (const name of ["iso", "front", "side", "fit"] as const) {
      const p = cameraPreset(h, name);
      expect(p.target).toEqual({ x: 0, y: 1.2, z: 0 });
      const d = Math.hypot(p.position.x - p.target.x, p.position.y - p.target.y, p.position.z - p.target.z);
      expect(d * Math.sin((45 * Math.PI) / 360)).toBeGreaterThanOrEqual(r); // bounding sphere inside the view cone
      expect(p.position.y).toBeGreaterThan(0); // above the floor
    }
    expect(cameraPreset(h, "front").position.x).toBe(0);
    expect(cameraPreset(h, "side").position.z).toBe(0);
  });
  it("a narrow viewport (mobile) pulls the camera back", () => {
    const wide = cameraPreset(h, "plan", 16 / 9), narrow = cameraPreset(h, "plan", 375 / 500);
    expect(narrow.position.y).toBeGreaterThan(wide.position.y);
  });
});
