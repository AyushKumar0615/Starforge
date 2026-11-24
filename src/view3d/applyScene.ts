import * as THREE from "three";
import type { Box } from "./coords";
import { COLORS, type SceneModel } from "./sceneModel";

// THREE.JS ADAPTER (ORBITAL M8): scene model → Three.js objects. One InstancedMesh per kind of box
// (per-instance colours), lines merged per kind, so the whole habitat is about a dozen draw calls.
// Rebuilds create fresh objects and `dispose()` releases every geometry and material.

export type Built = { group: THREE.Group; pick: (object: THREE.Object3D, instanceId?: number) => string | null; dispose: () => void };

const unitBox = () => new THREE.BoxGeometry(1, 1, 1);

function instanced(boxes: { box: Box; color: string; zoneId?: string }[], material: THREE.Material, name: string): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(unitBox(), material, Math.max(1, boxes.length));
  mesh.name = name;
  mesh.count = boxes.length;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  boxes.forEach((b, i) => {
    m.compose(new THREE.Vector3(b.box.centre.x, b.box.centre.y, b.box.centre.z), q, new THREE.Vector3(Math.max(b.box.size.x, 1e-3), Math.max(b.box.size.y, 1e-3), Math.max(b.box.size.z, 1e-3)));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.set(b.color));
  });
  mesh.userData.zoneIds = boxes.map((b) => b.zoneId ?? null);
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  return mesh;
}

function lineSegments(polylines: { x: number; y: number; z: number }[][], color: string, name: string): THREE.LineSegments {
  const pos: number[] = [];
  for (const pts of polylines) for (let i = 0; i + 1 < pts.length; i++) pos.push(pts[i].x, pts[i].y, pts[i].z, pts[i + 1].x, pts[i + 1].y, pts[i + 1].z);
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  const l = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color }));
  l.name = name;
  return l;
}

export function applySceneModel(model: SceneModel): Built {
  const group = new THREE.Group();
  const mat = (opacity: number, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, ...extra });

  const floor = new THREE.Mesh(unitBox(), mat(1, { color: COLORS.floor }));
  floor.name = "floor";
  floor.position.set(model.floor.centre.x, model.floor.centre.y, model.floor.centre.z);
  floor.scale.set(model.floor.size.x, model.floor.size.y, model.floor.size.z);
  group.add(floor);

  const by = <T extends { kind: string }>(xs: T[], ...kinds: string[]) => xs.filter((x) => kinds.includes(x.kind));
  group.add(instanced(by(model.solids, "hull"), mat(0.22), "hull"));
  group.add(instanced(by(model.solids, "room-wall"), mat(0.92), "room-walls"));
  group.add(instanced(by(model.solids, "door", "exit"), mat(1, { emissive: new THREE.Color("#203040") }), "openings"));
  group.add(instanced(by(model.patches, "walk"), mat(0.55), "walkable"));
  group.add(instanced(by(model.patches, "room-floor"), mat(0.35), "room-floors"));
  group.add(instanced(by(model.patches, "exit-clear", "bottleneck"), mat(0.6), "floor-marks"));
  group.add(instanced(by(model.volumes, "overlap", "obstruction").map((v) => ({ ...v, zoneId: v.zoneIds[0] })), mat(0.45), "violations"));
  group.add(instanced(by(model.volumes, "ghost").map((v) => ({ ...v, zoneId: v.zoneIds[0] })), mat(0.22), "ghosts"));
  group.add(instanced(model.markers.map((m) => ({ box: { centre: m.position, size: { x: 0.35, y: 0.35, z: 0.35 } }, color: COLORS.error, zoneId: m.zoneId })), mat(1, { emissive: new THREE.Color("#5a1010") }), "markers"));

  // Selected room: white edges around its walls' volume.
  for (const v of by(model.volumes, "selected")) {
    const e = new THREE.LineSegments(new THREE.EdgesGeometry(unitBox()), new THREE.LineBasicMaterial({ color: COLORS.selected }));
    e.name = "selected";
    e.position.set(v.box.centre.x, v.box.centre.y, v.box.centre.z);
    e.scale.set(v.box.size.x + 0.04, v.box.size.y + 0.04, v.box.size.z + 0.04);
    group.add(e);
  }

  const pl = (...kinds: string[]) => by(model.lines, ...kinds).map((l) => l.points);
  group.add(lineSegments(pl("route", "preview-route"), COLORS.route, "routes"));
  group.add(lineSegments(pl("route-narrow"), COLORS.narrow, "routes-narrow"));
  group.add(lineSegments(pl("route-active"), COLORS.selected, "route-active"));
  group.add(lineSegments(pl("preview-arrow"), COLORS.ghost, "preview-arrows"));

  // Only room walls, room floors and markers are clickable (they carry zone ids).
  const pickable = new Set(["room-walls", "room-floors", "markers", "ghosts"]);
  return {
    group,
    pick: (object, instanceId) => (pickable.has(object.name) && instanceId !== undefined ? (object.userData.zoneIds?.[instanceId] ?? null) : null),
    dispose: () => group.traverse((o) => {
      const any = o as THREE.Mesh;
      any.geometry?.dispose();
      const m = any.material as THREE.Material | THREE.Material[] | undefined;
      (Array.isArray(m) ? m : m ? [m] : []).forEach((x) => x.dispose());
    }),
  };
}
