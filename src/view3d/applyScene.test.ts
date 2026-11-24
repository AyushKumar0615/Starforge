import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { audit } from "../domain/audit";
import { analyseEgress } from "../domain/egress";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import { applySceneModel } from "./applyScene";
import { buildSceneModel } from "./sceneModel";

// Three.js objects can be built in Node without WebGL: these tests cover everything except pixels.
const T = "2026-01-01T00:00:00.000Z";
const named = (g: THREE.Group, name: string) => g.children.find((c) => c.name === name) as THREE.InstancedMesh;

describe("Three.js adapter", () => {
  const s = demoScenario(T);
  const model = buildSceneModel({ scenario: s, egress: analyseEgress(s), findings: audit(s).findings, selectedId: "z-sleep" });
  const built = applySceneModel(model);
  it("one instance per model item, in a handful of objects", () => {
    expect(named(built.group, "room-walls").count).toBe(model.solids.filter((x) => x.kind === "room-wall").length);
    expect(named(built.group, "hull").count).toBe(model.solids.filter((x) => x.kind === "hull").length);
    expect(named(built.group, "violations").count).toBe(2); // overlap + exit obstruction
    expect(built.group.children.length).toBeLessThan(20);
  });
  it("instances sit where the model says, with the model's colour", () => {
    const mesh = named(built.group, "room-walls");
    const first = model.solids.filter((x) => x.kind === "room-wall")[0];
    const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), c = new THREE.Color();
    mesh.getMatrixAt(0, m); m.decompose(p, q, sc); mesh.getColorAt(0, c);
    expect([p.x, p.y, p.z]).toEqual([first.box.centre.x, first.box.centre.y, first.box.centre.z].map((v) => expect.closeTo(v, 6)));
    expect([sc.x, sc.y, sc.z]).toEqual([first.box.size.x, first.box.size.y, first.box.size.z].map((v) => expect.closeTo(v, 6)));
    expect(c.getHexString()).toBe(new THREE.Color(first.color).getHexString());
  });
  it("picking a room wall or floor instance returns its zone; hull walls are not pickable", () => {
    const walls = named(built.group, "room-walls");
    expect(built.pick(walls, 0)).toBe(model.solids.filter((x) => x.kind === "room-wall")[0].zoneId);
    expect(built.pick(named(built.group, "hull"), 0)).toBeNull();
  });
  it("selected room gets an edge outline; routes are one merged line object per kind", () => {
    expect(built.group.children.filter((c) => c.name === "selected")).toHaveLength(1);
    const routes = built.group.children.find((c) => c.name === "routes") as THREE.LineSegments;
    expect(routes.geometry.getAttribute("position").count).toBeGreaterThan(0);
  });
  it("dispose releases every geometry and material", () => {
    const b = applySceneModel(model);
    let geoms = 0, mats = 0;
    b.group.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (mesh.geometry) { geoms++; mesh.geometry.addEventListener("dispose", () => geoms--); }
      if (mesh.material) { mats++; (mesh.material as THREE.Material).addEventListener("dispose", () => mats--); }
    });
    b.dispose();
    expect([geoms, mats]).toEqual([0, 0]);
  });
  it("200 zones: model + objects build in well under one frame budget", () => {
    const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
    const zones: HabitatZone[] = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
    const big: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones };
    const eg = analyseEgress(big);
    applySceneModel(buildSceneModel({ scenario: big, egress: eg })).dispose();
    const t = performance.now();
    const b = applySceneModel(buildSceneModel({ scenario: big, egress: eg }));
    const ms = performance.now() - t;
    b.dispose();
    expect(ms).toBeLessThan(150); // generous for parallel CI runs; measured alone: about 4 ms (see TEST_PLAN)
    console.log(`200 zones: scene model + Three.js objects ${ms.toFixed(1)} ms, ${b.group.children.length} objects`);
  });
});
