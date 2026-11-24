import { describe, expect, it } from "vitest";
import { doorSegment } from "../domain/egress";
import { demoScenario } from "../domain/sample";
import { toScene } from "./coords";
import { cutawaySides, modeSpec, sectionPlane, visibleLayers, VIEW_MODES } from "./modes";
import { buildStructure, type Collider } from "./structure";
import { forwardVector, look, routePose, stepWalker, WALK, type Walker } from "./walker";

const T = "2026-01-01T00:00:00.000Z";
const open: Collider = { minX: -50, maxX: 50, minZ: -50, maxZ: 50 };
const w0: Walker = { x: 0, z: 0, yaw: 0, pitch: 0 };

describe("walker", () => {
  it("yaw 0 looks towards −Z; W moves forward at the set speed; strafing is perpendicular", () => {
    expect(forwardVector(0).z).toBeCloseTo(-1, 9);
    const a = stepWalker(w0, { forward: 1, right: 0 }, 0.5, 2, [], open);
    expect(a.x).toBeCloseTo(0, 9); expect(a.z).toBeCloseTo(-1, 9);
    const b = stepWalker(w0, { forward: 0, right: 1 }, 0.5, 2, [], open);
    expect(b.x).toBeCloseTo(1, 9);
    const c = stepWalker(w0, { forward: 1, right: 1 }, 1, 1, [], open);
    expect(Math.hypot(c.x, c.z)).toBeCloseTo(1, 9); // diagonals are not faster
  });
  it("stops at a wall (keeping the radius clear) and slides along it", () => {
    const wall: Collider = { minX: -5, maxX: 5, minZ: -1.1, maxZ: -1 };
    const a = stepWalker(w0, { forward: 1, right: 0 }, 2, 2, [wall], open);
    expect(a.z).toBeGreaterThanOrEqual(-1 + WALK.radius - 1e-6);
    expect(a.z).toBeLessThan(-0.6);
    const slide = stepWalker({ ...w0, yaw: Math.PI / 4 }, { forward: 1, right: 0 }, 2, 2, [wall], open);
    expect(slide.x).toBeLessThan(-1); // kept moving along the wall
  });
  it("cannot tunnel through a thin wall at high speed with a long frame", () => {
    const wall: Collider = { minX: -5, maxX: 5, minZ: -1.02, maxZ: -1 };
    expect(stepWalker(w0, { forward: 1, right: 0 }, 0.1, 40, [wall], open).z).toBeGreaterThan(-1);
  });
  it("can back out of a collider it starts inside; is clamped to the bounds", () => {
    const box: Collider = { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    expect(stepWalker(w0, { forward: -1, right: 0 }, 1, 1, [box], open).z).toBeCloseTo(1, 9);
    const b: Collider = { minX: -1, maxX: 1, minZ: -1, maxZ: 1 };
    expect(stepWalker(w0, { forward: 1, right: 0 }, 5, 5, [], b).z).toBeCloseTo(-1 + WALK.radius, 9);
  });
  it("mouse look turns and clamps pitch", () => {
    const l = look(w0, 100, 10000);
    expect(l.yaw).toBeLessThan(0);
    expect(l.pitch).toBe(-WALK.maxPitch);
  });
  it("in the demo habitat: walks from the exit into the Galley through its door, but not through a wall", () => {
    const s = demoScenario(T), st = buildStructure(s);
    const z = s.zones.find((x) => x.id === "z-food")!; // door on the south wall
    const [p, q] = doorSegment(z.rect, z.door!);
    const out = toScene(s.habitat, { x: (p.x + q.x) / 2, y: p.y + 0.8 });
    let w: Walker = { x: out.x, z: out.z, yaw: 0, pitch: 0 }; // facing north, towards the door
    for (let i = 0; i < 60; i++) w = stepWalker(w, { forward: 1, right: 0 }, 1 / 30, 1.4, st.colliders, st.bounds);
    expect(w.z).toBeLessThan(toScene(s.habitat, { x: 0, y: z.rect.y + z.rect.length }).z - 0.5); // through the doorway, inside
    const wallStart = toScene(s.habitat, { x: z.rect.x + 0.5, y: p.y + 0.8 });
    let v: Walker = { x: wallStart.x, z: wallStart.z, yaw: 0, pitch: 0 };
    for (let i = 0; i < 60; i++) v = stepWalker(v, { forward: 1, right: 0 }, 1 / 30, 1.4, st.colliders, st.bounds);
    expect(v.z).toBeGreaterThan(toScene(s.habitat, { x: 0, y: z.rect.y + z.rect.length }).z); // stopped by the wall
  });
});

describe("route following", () => {
  const pts = [{ x: 0, y: 0, z: 0 }, { x: 0, y: 0, z: -2 }, { x: 3, y: 0, z: -2 }];
  it("interpolates along the polyline and faces along each segment", () => {
    const a = routePose(pts, 1);
    expect([a.x, a.z, a.done]).toEqual([0, -1, false]);
    expect(a.yaw).toBeCloseTo(0, 9);
    const b = routePose(pts, 3);
    expect(b.x).toBeCloseTo(1, 9); expect(b.z).toBeCloseTo(-2, 9);
    expect(forwardVector(b.yaw).x).toBeCloseTo(1, 9);
    expect(routePose(pts, 99)).toMatchObject({ x: 3, z: -2, done: true });
    expect(routePose([], 1).done).toBe(true);
  });
});

describe("view modes", () => {
  it("each mode has sensible defaults", () => {
    expect(modeSpec("exterior").layers.roof).toBe(true);
    expect(modeSpec("interior").layers.roof).toBe(false);
    expect(modeSpec("cutaway")).toMatchObject({ cutaway: true, layers: { roof: false, ceilings: false } });
    expect(modeSpec("section").section).toBe(true);
    expect(modeSpec("transparent").shellOpacity).toBeLessThan(1);
    expect(modeSpec("structural").layers).toMatchObject({ furniture: false, walls: true, doors: true, structure: true });
    for (const m of VIEW_MODES) expect(modeSpec(m).layers.routes).toBe(true); // safety information is never hidden by a mode
  });
  it("user layer toggles override the mode", () => {
    expect(visibleLayers("structural", { furniture: true }).furniture).toBe(true);
    expect(visibleLayers("exterior", { routes: false }).routes).toBe(false);
  });
  it("cutaway removes the hull sides between the camera and the habitat", () => {
    expect(cutawaySides({ x: 20, z: 20 }, 12, 8).sort()).toEqual(["east", "south"]);
    expect(cutawaySides({ x: 0, z: 0 }, 12, 8)).toEqual([]);
    expect(cutawaySides({ x: -7, z: -1 }, 12, 8)).toEqual(["west"]);
  });
  it("the section plane keeps everything up to the chosen fraction", () => {
    const p = sectionPlane("x", 0.25, 12, 8);
    const keep = (x: number) => p.normal[0] * x + p.constant >= 0;
    expect(keep(-6)).toBe(true); expect(keep(-3.01)).toBe(true); expect(keep(-2.99)).toBe(false);
    expect(sectionPlane("z", 2, 12, 8).constant).toBe(4); // clamped
  });
});
