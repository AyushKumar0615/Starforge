import { describe, expect, it } from "vitest";
import { doorSegment } from "../domain/egress";
import { overlapArea } from "../domain/geometry";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, Rect } from "../domain/types";
import { toScene } from "./coords";
import { FURNISH, layoutFurniture, placeFurniture } from "./furniture";
import { buildStructure, cut, defaultWallSettings, HULL, itemBounds, type Part } from "./structure";
import { best, perfIt } from "../testing/perf";

const T = "2026-01-01T00:00:00.000Z";
const close = (a: number, b: number) => expect(a).toBeCloseTo(b, 9);
const lo = (p: Part, k: "x" | "y" | "z") => p.box.centre[k] - p.box.size[k] / 2;
const hi = (p: Part, k: "x" | "y" | "z") => p.box.centre[k] + p.box.size[k] / 2;

describe("cut", () => {
  it("removes gaps, clips them to the span and drops empty pieces", () => {
    expect(cut(0, 10, [[2, 3], [6, 7]])).toEqual([[0, 2], [3, 6], [7, 10]]);
    expect(cut(0, 10, [[-1, 1], [9, 12]])).toEqual([[1, 9]]);
    expect(cut(0, 10, [[0, 10]])).toEqual([]);
  });
});

describe("architecture: rooms", () => {
  const s = demoScenario(T);
  const ws = defaultWallSettings(s);
  const st = buildStructure(s, ws);
  it("room walls are full wall height (default: the clear height), on all four sides, inside the room", () => {
    for (const z of s.zones) {
      const walls = st.parts.filter((p) => p.layer === "walls" && p.zoneId === z.id && lo(p, "y") === 0);
      expect(walls.length).toBeGreaterThanOrEqual(4);
      for (const w of walls) {
        close(w.box.size.y, s.habitat.clearHeight);
        const a = toScene(s.habitat, { x: z.rect.x, y: z.rect.y }), b = toScene(s.habitat, { x: z.rect.x + z.rect.width, y: z.rect.y + z.rect.length });
        expect(lo(w, "x")).toBeGreaterThanOrEqual(a.x - 1e-9); expect(hi(w, "x")).toBeLessThanOrEqual(b.x + 1e-9);
        expect(lo(w, "z")).toBeGreaterThanOrEqual(a.z - 1e-9); expect(hi(w, "z")).toBeLessThanOrEqual(b.z + 1e-9);
      }
    }
  });
  it("the door is a real opening: the wall is cut exactly at the engine's door segment, with a lintel above door height", () => {
    const z = s.zones.find((x) => x.id === "z-food")!; // south door, 1 m wide
    const [p, q] = doorSegment(z.rect, z.door!);
    const a = toScene(s.habitat, p), b = toScene(s.habitat, q);
    const southZ = toScene(s.habitat, { x: 0, y: z.rect.y + z.rect.length }).z;
    const south = st.parts.filter((x) => x.layer === "walls" && x.zoneId === z.id && x.side === "south");
    const full = south.filter((x) => lo(x, "y") === 0).sort((u, v) => lo(u, "x") - lo(v, "x"));
    expect(full).toHaveLength(2);
    close(hi(full[0], "x"), a.x); close(lo(full[1], "x"), b.x);
    const lintel = south.find((x) => lo(x, "y") > 0)!;
    close(lo(lintel, "y"), ws.doorHeight); close(hi(lintel, "y"), ws.wallHeight);
    close(lintel.box.size.x, b.x - a.x);
    expect(hi(lintel, "z")).toBeCloseTo(southZ, 9);
    // Nothing that blocks walking sits in the opening.
    const mid = { x: (a.x + b.x) / 2, z: southZ - ws.wallThickness / 2 };
    expect(st.colliders.some((c) => mid.x > c.minX && mid.x < c.maxX && mid.z > c.minZ && mid.z < c.maxZ)).toBe(false);
    // Frame jambs on both sides, a head and a threshold.
    expect(st.parts.filter((x) => x.layer === "doors" && x.zoneId === z.id)).toHaveLength(4);
  });
  it("each room has a ceiling and a light panel just below wall height", () => {
    for (const z of s.zones) {
      const c = st.parts.find((p) => p.layer === "ceilings" && p.zoneId === z.id)!;
      close(hi(c, "y"), ws.wallHeight);
      expect(st.parts.some((p) => p.layer === "ceilings" && p.mat === "light" && p.zoneId === z.id)).toBe(true); // hidden with the ceiling
    }
  });
  it("rooms without a door (older layouts) get four unbroken walls and no frame", () => {
    const legacy = { ...s, zones: s.zones.map(({ door: _d, ...z }) => z as HabitatZone) };
    const l = buildStructure(legacy);
    for (const z of legacy.zones) expect(l.parts.filter((p) => p.layer === "walls" && p.zoneId === z.id)).toHaveLength(4);
    expect(l.parts.some((p) => p.layer === "doors" && p.zoneId)).toBe(false);
  });
  it("wall settings are applied and clamped: never taller than the habitat, thickness 4–30 cm", () => {
    const tall = buildStructure(s, { ...ws, wallHeight: 10, wallThickness: 2 });
    expect(tall.wallHeight).toBe(s.habitat.clearHeight);
    const w = tall.parts.find((p) => p.layer === "walls" && p.side === "west")!;
    close(w.box.size.x, 0.3);
    const low = buildStructure(s, { ...ws, wallHeight: 2.2 });
    expect(Math.max(...low.parts.filter((p) => p.layer === "walls").map((p) => hi(p, "y")))).toBeCloseTo(2.2, 9);
  });
  it("is deterministic", () => expect(buildStructure(s)).toEqual(buildStructure(s)));
});

describe("architecture: hull, exit, windows, slab, roof", () => {
  const s = demoScenario(T);
  const st = buildStructure(s);
  const H = s.habitat.clearHeight;
  it("the hull is full height outside the floor and leaves the exit opening (west wall, 2D y 3.5–4.5) with a lintel", () => {
    const west = st.parts.filter((p) => p.layer === "shell" && p.side === "west");
    const full = west.filter((p) => lo(p, "y") === 0 && Math.abs(p.box.size.y - H) < 1e-9);
    for (const p of west) expect(hi(p, "x")).toBeLessThanOrEqual(-s.habitat.width / 2 + 1e-9); // outside the floor
    // No full-height piece crosses the exit opening (scene z −0.5…0.5).
    expect(full.some((p) => lo(p, "z") < 0.5 - 1e-9 && hi(p, "z") > -0.5 + 1e-9)).toBe(false);
    const lintel = west.find((p) => lo(p, "y") > 0 && lo(p, "z") >= -0.5 - 1e-9 && hi(p, "z") <= 0.5 + 1e-9 && Math.abs(p.box.size.z - 1) < 1e-9)!;
    expect(lintel).toBeDefined();
    close(lo(lintel, "y"), 2.0);
    expect(st.parts.some((p) => p.layer === "lighting" && p.mat === "exit" && p.label === "Emergency exit")).toBe(true);
    expect(st.parts.some((p) => p.layer === "doors" && p.mat === "exit")).toBe(true);
  });
  it("windows are glazed openings between sill and head, regularly spaced, and never next to the exit", () => {
    const glass = st.parts.filter((p) => p.layer === "windows");
    expect(glass.length).toBeGreaterThan(0);
    for (const g of glass) {
      close(lo(g, "y"), HULL.sill);
      expect(hi(g, "y")).toBeLessThanOrEqual(H - 0.3 + 1e-9);
      if (g.side === "west") expect(hi(g, "z") < -0.5 - 0.6 + 1e-9 || lo(g, "z") > 0.5 + 0.6 - 1e-9).toBe(true);
    }
    expect(buildStructure(s, { ...defaultWallSettings(s), windows: false }).parts.some((p) => p.layer === "windows")).toBe(false);
  });
  it("a low habitat (no room for a window between sill and head) gets no windows", () => {
    const low: HabitatScenario = { ...s, habitat: { ...s.habitat, clearHeight: 1.8 } };
    expect(buildStructure(low).parts.some((p) => p.layer === "windows")).toBe(false);
  });
  it("the floor slab has thickness and its top is the floor; the roof sits on the clear height; four columns", () => {
    const slab = st.parts.find((p) => p.mat === "slab")!;
    close(hi(slab, "y"), 0); close(slab.box.size.y, HULL.slab);
    const roof = st.parts.find((p) => p.layer === "roof")!;
    close(lo(roof, "y"), H);
    expect(st.parts.filter((p) => p.label === "Corner column")).toHaveLength(4);
  });
  it("the walkthrough starts inside the habitat near the exit, facing in, clear of every collider (the demo's exit area is obstructed)", () => {
    const exit = toScene(s.habitat, s.exits[0].position);
    expect(st.spawn.x).toBeGreaterThan(exit.x); // inside (exit is on the west wall)
    expect(Math.hypot(st.spawn.x - exit.x, st.spawn.z - exit.z)).toBeLessThanOrEqual(3.1);
    close(st.spawn.yaw, -Math.PI / 2);
    expect(st.colliders.some((c) => st.spawn.x + 0.25 > c.minX && st.spawn.x - 0.25 < c.maxX && st.spawn.z + 0.25 > c.minZ && st.spawn.z - 0.25 < c.maxZ)).toBe(false);
    const clear = buildStructure({ ...s, zones: [] });
    close(clear.spawn.x, toScene(s.habitat, { x: 1.2, y: 4 }).x); // unobstructed: 1.2 m in
  });
});

describe("furniture", () => {
  const s = demoScenario(T);
  const t = defaultWallSettings(s).wallThickness;
  const inside = (r: Rect, z: HabitatZone) => r.x >= z.rect.x + t - 1e-9 && r.y >= z.rect.y + t - 1e-9 && r.x + r.width <= z.rect.x + z.rect.width - t + 1e-9 && r.y + r.length <= z.rect.y + z.rect.length - t + 1e-9;
  it("every demo room is furnished, with items inside its walls, not overlapping, and clear of the door", () => {
    for (const z of s.zones) {
      const items = layoutFurniture(z, t);
      expect(items.filter((i) => i.item !== "Emergency kit").length, z.name).toBeGreaterThan(0);
      for (const i of items) expect(inside(i.rect, z), `${z.name}: ${i.item}`).toBe(true);
      for (let a = 0; a < items.length; a++) for (let b = a + 1; b < items.length; b++) expect(overlapArea(items[a].rect, items[b].rect)).toBe(0);
      const [p, q] = doorSegment(z.rect, z.door!);
      const doorPoint = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
      const inward = { north: [0, 1], south: [0, -1], west: [1, 0], east: [-1, 0] }[z.door!.side];
      // A point 0.8 m inside the doorway is free of furniture.
      const probe: Rect = { x: doorPoint.x + inward[0] * 0.8 - 0.05, y: doorPoint.y + inward[1] * 0.8 - 0.05, width: 0.1, length: 0.1 };
      for (const i of items) expect(overlapArea(i.rect, probe), `${z.name}: ${i.item} blocks the door`).toBe(0);
    }
  });
  it("items on different walls leave a walking aisle between them", () => {
    for (const z of s.zones) {
      const items = layoutFurniture(z, t);
      for (const a of items) for (const b of items) if (a !== b && a.side !== b.side) {
        const gx = Math.max(b.rect.x - (a.rect.x + a.rect.width), a.rect.x - (b.rect.x + b.rect.width));
        const gy = Math.max(b.rect.y - (a.rect.y + a.rect.length), a.rect.y - (b.rect.y + b.rect.length));
        expect(Math.max(gx, gy)).toBeGreaterThanOrEqual(FURNISH.aisle - 1e-9);
      }
    }
  });
  it("furniture follows the room type (beds in sleep, treadmill in exercise, medical bed in medical, …)", () => {
    const has = (id: string, name: string) => layoutFurniture(s.zones.find((z) => z.id === id)!, t).some((i) => i.item === name);
    expect(has("z-sleep", "Bed")).toBe(true);
    expect(has("z-medical", "Medical bed") || has("z-medical", "Medical cabinet")).toBe(true);
    expect(has("z-food", "Galley counter")).toBe(true);
    expect(has("z-work", "Workstation")).toBe(true);
  });
  it("a room too small for anything stays empty rather than overfilled; placement is deterministic", () => {
    const tiny: HabitatZone = { id: "t", type: "sleep", name: "T", rect: { x: 0, y: 0, width: 1, length: 1 }, door: { side: "south", offset: 0.5 } };
    expect(layoutFurniture(tiny, t).filter((i) => i.item === "Bed")).toEqual([]);
    const z = s.zones[0];
    expect(placeFurniture(z, { wallThickness: t, wallHeight: 2.4, doorHeight: 2 })).toEqual(placeFurniture(z, { wallThickness: t, wallHeight: 2.4, doorHeight: 2 }));
  });
  it("furniture parts carry their room, item id and label, and never poke through a low ceiling", () => {
    const parts = placeFurniture(s.zones.find((z) => z.id === "z-storage")!, { wallThickness: t, wallHeight: 1.9, doorHeight: 1.9 });
    for (const p of parts) { expect(p.zoneId).toBe("z-storage"); expect(p.itemId).toMatch(/^z-storage:\d+$/); expect(p.y0 + p.height).toBeLessThanOrEqual(1.85 + 1e-9); }
    const st = buildStructure(s);
    const id = st.parts.find((p) => p.layer === "furniture")!.itemId!;
    expect(itemBounds(st, id)!.size.y).toBeGreaterThan(0);
    expect(itemBounds(st, "nope")).toBeNull();
  });
});

describe("architecture: 200 zones", () => {
  perfIt("builds in well under a frame budget per rebuild and stays instancing-friendly", () => {
    const types = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"] as const;
    const zones: HabitatZone[] = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
    const big: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones };
    const st = buildStructure(big);
    const ms = best(() => buildStructure(big), 5);
    expect(new Set(st.parts.filter((p) => p.zoneId).map((p) => p.zoneId)).size).toBe(200);
    expect(ms).toBeLessThan(200); // generous for parallel runs
    console.log(`architecture, 200 zones: ${ms.toFixed(1)} ms, ${st.parts.length} parts, ${st.colliders.length} colliders`);
  });
});
