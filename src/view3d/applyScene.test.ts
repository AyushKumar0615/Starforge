import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { audit } from "../domain/audit";
import { analyseEgress } from "../domain/egress";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import { applyOverlayVisibility, applySceneModel, applyStructure } from "./applyScene";
import { cutawaySides, modeSpec, visibleLayers } from "./modes";
import { buildSceneModel } from "./sceneModel";
import { buildStructure } from "./structure";
import { perfIt } from "../testing/perf";

// Three.js objects can be built in Node without WebGL: these tests cover everything except pixels.
const T = "2026-01-01T00:00:00.000Z";
const named = (g: THREE.Group, name: string) => g.children.find((c) => c.name === name) as THREE.InstancedMesh;
const total = (g: THREE.Group, pred: (o: THREE.Object3D) => boolean) => g.children.filter(pred).reduce((n, o) => n + (o as THREE.InstancedMesh).count, 0);
const countDisposals = (g: THREE.Group, dispose: () => void) => {
  let geoms = 0, mats = 0;
  const seen = new Set<THREE.Material>();
  g.traverse((o) => {
    const mesh = o as THREE.Mesh;
    if (mesh.geometry) { geoms++; mesh.geometry.addEventListener("dispose", () => geoms--); }
    const m = mesh.material as THREE.Material | undefined;
    if (m && !seen.has(m)) { seen.add(m); mats++; m.addEventListener("dispose", () => mats--); }
  });
  dispose();
  return [geoms, mats];
};

describe("Three.js adapter: architecture", () => {
  const s = demoScenario(T);
  const st = buildStructure(s);
  const b = applyStructure(st);
  it("every part becomes exactly one instance, batched per layer and material (few draw calls)", () => {
    expect(total(b.group, () => true)).toBe(st.parts.length);
    expect(total(b.group, (o) => o.userData.layer === "furniture")).toBe(st.parts.filter((p) => p.layer === "furniture").length);
    expect(b.group.children.length).toBeLessThan(45);
  });
  it("instances sit where the model says, with the model's colour", () => {
    const mesh = b.group.children.find((o) => o.name === "walls:wall") as THREE.InstancedMesh;
    const first = st.parts.filter((p) => p.layer === "walls" && p.mat === "wall")[0];
    const m = new THREE.Matrix4(), p = new THREE.Vector3(), q = new THREE.Quaternion(), sc = new THREE.Vector3(), c = new THREE.Color();
    mesh.getMatrixAt(0, m); m.decompose(p, q, sc); mesh.getColorAt(0, c);
    expect([p.x, p.y, p.z]).toEqual([first.box.centre.x, first.box.centre.y, first.box.centre.z].map((v) => expect.closeTo(v, 6)));
    expect([sc.x, sc.y, sc.z]).toEqual([first.box.size.x, first.box.size.y, first.box.size.z].map((v) => expect.closeTo(v, 6)));
    expect(c.getHexString()).toBe(new THREE.Color(first.color).getHexString());
  });
  it("picking a wall returns its room; picking furniture returns the item and its room; the hull is not pickable", () => {
    const walls = named(b.group, "walls:wall");
    expect(b.pick(walls, 0)).toMatchObject({ zoneId: st.parts.filter((p) => p.layer === "walls" && p.mat === "wall")[0].zoneId });
    const furn = b.group.children.find((o) => o.userData.layer === "furniture") as THREE.InstancedMesh;
    expect(b.pick(furn, 0)).toMatchObject({ zoneId: expect.any(String), itemId: expect.any(String), label: expect.any(String) });
    expect(b.pick(b.group.children.find((o) => o.userData.layer === "shell")!, 0)).toBeNull();
  });
  it("physically based materials: metal is metallic, glass is see-through, lights are unlit", () => {
    expect((b.materials.metal as THREE.MeshStandardMaterial).metalness).toBeGreaterThan(0.5);
    expect(b.materials.glass.transparent).toBe(true);
    expect(b.materials.light).toBeInstanceOf(THREE.MeshBasicMaterial);
  });
  it("modes toggle visibility and opacity without rebuilding", () => {
    const before = b.group.children.slice();
    b.apply(visibleLayers("structural", {}), [], modeSpec("structural").shellOpacity, null);
    expect(b.group.children.filter((o) => o.userData.layer === "furniture").every((o) => !o.visible)).toBe(true);
    expect(b.materials.hull.transparent).toBe(true);
    b.apply(visibleLayers("cutaway", {}), cutawaySides({ x: 30, z: 30 }, 12, 8), null, null);
    const shell = b.group.children.filter((o) => o.userData.layer === "shell");
    expect(shell.filter((o) => o.visible).map((o) => o.userData.side).sort()).toEqual(["north", "west"]);
    expect(b.group.children.find((o) => o.userData.layer === "roof")!.visible).toBe(false);
    b.apply(visibleLayers("exterior", {}), [], null, null);
    expect(b.group.children.every((o) => o.visible)).toBe(true);
    expect(b.materials.hull.transparent).toBe(false);
    expect(b.group.children).toEqual(before);
  });
  it("dispose releases every geometry and material", () => {
    const x = applyStructure(st);
    expect(countDisposals(x.group, x.dispose)).toEqual([0, 0]);
  });
});

describe("Three.js adapter: overlays", () => {
  const s = demoScenario(T);
  const model = buildSceneModel({ scenario: s, egress: analyseEgress(s), findings: audit(s).findings, selectedId: "z-sleep" });
  const built = applySceneModel(model);
  it("violations, selection outline and merged route lines", () => {
    expect(named(built.group, "violations").count).toBe(2); // overlap + exit obstruction
    expect(built.group.children.filter((c) => c.name === "selected")).toHaveLength(1);
    const routes = built.group.children.find((c) => c.name === "routes") as THREE.LineSegments;
    expect(routes.geometry.getAttribute("position").count).toBeGreaterThan(0);
    expect(built.pick(named(built.group, "room-errors"), 0)).toMatchObject({ zoneId: expect.any(String) });
  });
  it("overlay layer toggles hide routes / safety / analysis, never the selection", () => {
    applyOverlayVisibility(built, visibleLayers("exterior", { routes: false, safety: false }));
    expect(built.group.children.find((c) => c.name === "routes")!.visible).toBe(false);
    expect(named(built.group, "violations").visible).toBe(false);
    expect(built.group.children.find((c) => c.name === "selected")!.visible).toBe(true);
    expect(named(built.group, "walkable").visible).toBe(true);
  });
  it("dispose releases every geometry and material", () => {
    const b = applySceneModel(model);
    expect(countDisposals(b.group, b.dispose)).toEqual([0, 0]);
  });
});

describe("Three.js adapter: 200 zones", () => {
  perfIt("architecture + overlays + objects build quickly; selection changes rebuild only overlays", () => {
    const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
    const zones: HabitatZone[] = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
    const big: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones };
    const eg = analyseEgress(big);
    applyStructure(buildStructure(big)).dispose();
    let t = performance.now();
    const st = applyStructure(buildStructure(big));
    const full = performance.now() - t;
    t = performance.now();
    const ov = applySceneModel(buildSceneModel({ scenario: big, egress: eg, selectedId: "z5" }));
    const sel = performance.now() - t;
    expect(st.group.children.length).toBeLessThan(45); // draw calls stay bounded however many rooms
    expect(full).toBeLessThan(400); // generous for parallel runs (see TEST_PLAN for measured numbers)
    expect(sel).toBeLessThan(150);
    console.log(`200 zones: architecture + objects ${full.toFixed(1)} ms (${st.group.children.length} meshes, ${total(st.group, () => true)} instances); overlays for a selection change ${sel.toFixed(1)} ms`);
    st.dispose(); ov.dispose();
  });
});
