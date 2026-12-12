import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { floorScenario, withFloorScenario } from "../domain/building";
import { analyseBuildingEgress } from "../domain/buildingEgress";
import { demoBuilding, demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import { applyStructure } from "./applyScene";
import { toScene } from "./coords";
import { visibleLayers } from "./modes";
import { buildStoreys, chainPoints } from "./storeys";
import { buildStructure, defaultWallSettings, HULL, subtract, type Part } from "./structure";
import { routePose } from "./walker";
import { perfIt } from "../testing/perf";

const T = "2026-01-01T00:00:00.000Z";
const lo = (p: Part, k: "x" | "y" | "z") => p.box.centre[k] - p.box.size[k] / 2;
const hi = (p: Part, k: "x" | "y" | "z") => p.box.centre[k] + p.box.size[k] / 2;
const ws = (s: HabitatScenario) => defaultWallSettings(s);
const inside = (p: Part, x: number, z: number) => x > lo(p, "x") + 1e-9 && x < hi(p, "x") - 1e-9 && z > lo(p, "z") + 1e-9 && z < hi(p, "z") - 1e-9;

describe("subtract", () => {
  it("cuts holes into non-overlapping pieces with the right total area", () => {
    const r = subtract({ x: 0, y: 0, width: 10, length: 10 }, [{ x: 2, y: 2, width: 2, length: 3 }, { x: 8, y: 8, width: 4, length: 4 }]);
    expect(r.reduce((t, q) => t + q.width * q.length, 0)).toBeCloseTo(100 - 6 - 4, 9);
    expect(subtract({ x: 0, y: 0, width: 1, length: 1 }, [{ x: 5, y: 5, width: 1, length: 1 }])).toEqual([{ x: 0, y: 0, width: 1, length: 1 }]);
  });
});

describe("storeys: single-floor layouts render exactly as in M8", () => {
  it("one storey whose parts equal the single-floor architecture", () => {
    const s = demoScenario(T);
    const [only, ...rest] = buildStoreys(s, ws(s));
    expect(rest).toEqual([]);
    expect(only.structure.parts).toEqual(buildStructure(s, ws(s)).parts);
  });
});

describe("storeys: the demo building", () => {
  const s = demoBuilding(T);
  const st = buildStoreys(s, ws(s));
  const [g, d1, d2] = st;
  const stair = s.building!.connections.find((c) => c.id === "c-stair")!;
  const sc = toScene(s.habitat, { x: stair.rect.x + stair.rect.width / 2, y: stair.rect.y + stair.rect.length / 2 });
  it("three storeys, lowest first, each with its own rooms", () => {
    expect(st.map((x) => [x.floor.id, x.rank])).toEqual([["ground", 0], ["deck-1", 1], ["deck-2", 2]]);
    expect(new Set(d2.structure.parts.filter((p) => p.zoneId).map((p) => p.zoneId))).toEqual(new Set(floorScenario(s, "deck-2").zones.map((z) => z.id)));
  });
  it("hull walls reach the next storey's slab; the roof is drawn only on the top storey (covered elsewhere)", () => {
    const shell = g.structure.parts.filter((p) => p.layer === "shell" && lo(p, "y") === 0);
    expect(Math.max(...shell.map((p) => hi(p, "y")))).toBeCloseTo(2.8 - HULL.slab, 9);
    expect(g.structure.parts.some((p) => p.layer === "roof")).toBe(false);
    expect(d2.structure.parts.some((p) => p.layer === "roof")).toBe(true);
  });
  it("slabs and roofs have openings where a connection passes", () => {
    expect(d1.structure.parts.filter((p) => p.mat === "slab").some((p) => inside(p, sc.x, sc.z))).toBe(false);
    expect(g.structure.parts.filter((p) => p.mat === "slab").some((p) => inside(p, sc.x, sc.z))).toBe(true); // ground slab is solid under the stair
  });
  it("stairs climb exactly one storey height per segment; ladder only between the upper decks; lift car on the lowest storey; riser carries 4 utilities", () => {
    const steps = g.structure.parts.filter((p) => p.connId === "c-stair");
    expect(Math.max(...steps.filter((p) => p.mat === "trim").map((p) => hi(p, "y")))).toBeCloseTo(2.8, 6); // top step (M11: flights + landing)
    expect(steps.some((p) => p.mat === "trim" && Math.abs(hi(p, "y") - 1.4) < 1e-9 && p.box.size.y === 0.15)).toBe(true); // mid-landing slab
    expect(steps.every((p) => p.label?.startsWith("Staircase “Main stair”"))).toBe(true);
    expect(g.structure.parts.some((p) => p.connId === "c-ladder")).toBe(false);
    expect(d1.structure.parts.some((p) => p.connId === "c-ladder")).toBe(true);
    expect(g.structure.parts.filter((p) => p.connId === "c-lift" && p.mat === "metal")).toHaveLength(1);
    expect(d1.structure.parts.filter((p) => p.connId === "c-lift" && p.mat === "metal")).toHaveLength(0);
    expect(new Set(g.structure.parts.filter((p) => p.layer === "utilities").map((p) => p.color)).size).toBe(4);
    // The top storey closes the lift and riser up to its clear height.
    expect(d2.structure.parts.some((p) => p.connId === "c-lift")).toBe(true);
  });
  it("all storeys share the ground floor's frame, even when a storey is smaller", () => {
    const small = withFloorScenario(s, "deck-2", { ...floorScenario(s, "deck-2"), habitat: { shape: "rectangle", width: 10, length: 8, clearHeight: 2.4 } });
    const top = buildStoreys(small, ws(small))[2];
    const wall = top.structure.parts.find((p) => p.zoneId === "d2-work" && p.layer === "walls" && p.side === "west")!;
    expect(lo(wall, "x")).toBeCloseTo(toScene(s.habitat, { x: 0, y: 0 }).x, 9);
  });
  it("walkthrough on an upper storey starts beside a stair or ladder landing, clear of every collider", () => {
    const sp = d1.structure.spawn;
    expect(d1.structure.colliders.some((c) => sp.x + 0.25 > c.minX && sp.x - 0.25 < c.maxX && sp.z + 0.25 > c.minZ && sp.z - 0.25 < c.maxZ)).toBe(false);
  });
  it("connections are pickable and report their id and label", () => {
    const b = applyStructure(g.structure);
    const mesh = b.group.children.find((o) => o.userData.layer === "vertical") as THREE.InstancedMesh;
    expect(b.pick(mesh, 0)).toMatchObject({ connId: expect.any(String), label: expect.any(String) });
    b.apply(visibleLayers("structural", {}), [], null, null);
    expect(mesh.visible).toBe(true); // structural mode keeps stairs and lifts
    b.dispose();
  });
});

describe("storeys: synchronisation and caching", () => {
  const s = demoBuilding(T);
  it("rebuilding unchanged input returns the same storey objects (no 3D rebuild)", () => {
    const a = buildStoreys(s, ws(s)), b = buildStoreys(s, ws(s));
    a.forEach((x, i) => expect(b[i].structure).toBe(x.structure));
  });
  it("a 2D edit on one storey rebuilds only that storey", () => {
    const before = buildStoreys(s, ws(s));
    const v = floorScenario(s, "deck-2");
    const moved = withFloorScenario(s, "deck-2", { ...v, zones: v.zones.map((z, i) => (i === 0 ? { ...z, rect: { ...z.rect, y: z.rect.y + 0.5 } } : z)) });
    const after = buildStoreys(moved, ws(moved));
    expect(after[0].structure).toBe(before[0].structure);
    expect(after[1].structure).toBe(before[1].structure);
    expect(after[2].structure).not.toBe(before[2].structure);
  });
  it("cross-storey routes become one 3D line, each leg at its storey's height", () => {
    const be = analyseBuildingEgress(s);
    const legs = be.chains.get("d2-medical")!;
    const pts = chainPoints(s, legs, (id) => ({ ground: 0, "deck-1": 2.8, "deck-2": 5.6 })[id as "ground"]);
    expect(pts[0].y).toBeCloseTo(5.65, 9);
    expect(pts[pts.length - 1].y).toBeCloseTo(0.05, 9);
    // Route following walks it in 3D, down the stair included.
    const total = pts.slice(1).reduce((t, p, i) => t + Math.hypot(p.x - pts[i].x, p.y - pts[i].y, p.z - pts[i].z), 0);
    expect(routePose(pts, total / 2).y).toBeGreaterThan(0);
    expect(routePose(pts, total + 1)).toMatchObject({ done: true, y: pts[pts.length - 1].y });
  });
});

describe("storeys: 2, 5 and 10 storeys of 200 rooms", () => {
  const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
  const rooms = (p: string): HabitatZone[] => Array.from({ length: 200 }, (_, i) => ({ id: `${p}z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
  for (const n of [2, 5, 10])
    perfIt(`${n} storeys: build, objects and draw calls`, () => {
      const ids = ["ground", ...Array.from({ length: n - 1 }, (_, i) => `f${i + 1}`)];
      const s: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], zones: rooms("g"),
        building: { floors: ids.slice(1).map((id, i) => ({ id, name: `L${i + 1}`, elevation: 3.4 * (i + 1), clearHeight: 3, width: 60, length: 60, zones: rooms(id) })),
          connections: [{ id: "s", name: "Stair", kind: "stair", rect: { x: 0.25, y: 0.25, width: 1.5, length: 1.5 }, floorIds: ids }, { id: "u", name: "Riser", kind: "shaft", rect: { x: 58, y: 0.25, width: 1, length: 1 }, floorIds: ids, utilities: ["power", "water"] }] } };
      let t = performance.now();
      const st = buildStoreys(s, { ...ws(s), wallHeight: 3 });
      const buildMs = performance.now() - t;
      t = performance.now();
      const built = st.map((x) => applyStructure(x.structure));
      const objMs = performance.now() - t;
      const meshes = built.reduce((m, b) => m + b.group.children.length, 0);
      const parts = st.reduce((m, x) => m + x.structure.parts.length, 0);
      expect(meshes).toBeLessThan(40 * n); // draw calls grow with storeys, not with rooms
      expect(buildMs + objMs).toBeLessThan(600 * n); // generous for parallel runs; measured numbers in TEST_PLAN
      console.log(`${n} storeys × 200 rooms: architecture ${buildMs.toFixed(0)} ms, Three.js objects ${objMs.toFixed(0)} ms, ${parts} parts in ${meshes} meshes`);
      built.forEach((b) => b.dispose());
    }, 60_000);
});
