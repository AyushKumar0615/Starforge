import * as THREE from "three";
import type { Box } from "./coords";
import type { LayerKey, Overlay } from "./modes";
import { COLORS, type SceneModel } from "./sceneModel";
import type { Layer, Mat, Part, Structure } from "./structure";
import { withDetail } from "./materials";

// THREE.JS ADAPTER (ORBITAL M8, advanced 3D). Two independent builds:
// - applyStructure: architecture parts → one InstancedMesh per (layer, material[, hull side]) with
//   physically based materials. Rebuilt only when the layout or wall settings change.
// - applyOverlays: analysis overlays → a few instanced meshes and merged lines. Rebuilt on selection,
//   audit or preview changes (cheap).
// View modes never rebuild anything: they toggle visibility, opacity and clipping on existing objects.
// dispose() releases every geometry and material each build created.

export type Pick = { zoneId?: string; itemId?: string; connId?: string; exitId?: string; label?: string };
export type Built = { group: THREE.Group; pick: (object: THREE.Object3D, instanceId?: number) => Pick | null; dispose: () => void };
export type BuiltStructure = Built & {
  materials: Record<Mat, THREE.Material>;
  // Show/hide layers, cut away hull sides, set see-through opacity, without rebuilding.
  apply: (layers: Record<LayerKey, boolean>, cutSides: string[], shellOpacity: number | null, wallOpacity: number | null, exterior?: boolean) => void;
};

const unitBox = () => new THREE.BoxGeometry(1, 1, 1);

type Inst = { box: Box; yaw?: number; color: string; zoneId?: string; itemId?: string; connId?: string; exitId?: string; label?: string };
function instanced(items: Inst[], material: THREE.Material, name: string): THREE.InstancedMesh {
  const mesh = new THREE.InstancedMesh(unitBox(), material, Math.max(1, items.length));
  mesh.name = name;
  mesh.count = items.length;
  const m = new THREE.Matrix4(), q = new THREE.Quaternion(), c = new THREE.Color();
  items.forEach((b, i) => {
    q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), b.yaw ?? 0);
    m.compose(new THREE.Vector3(b.box.centre.x, b.box.centre.y, b.box.centre.z), q, new THREE.Vector3(Math.max(b.box.size.x, 1e-3), Math.max(b.box.size.y, 1e-3), Math.max(b.box.size.z, 1e-3)));
    mesh.setMatrixAt(i, m);
    mesh.setColorAt(i, c.set(b.color));
  });
  mesh.userData.ids = items.map((b) => (b.zoneId || b.connId || b.exitId ? { zoneId: b.zoneId, itemId: b.itemId, connId: b.connId, exitId: b.exitId, label: b.label } : null));
  mesh.instanceMatrix.needsUpdate = true;
  if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
  mesh.computeBoundingSphere();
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

const disposeAll = (group: THREE.Object3D) => group.traverse((o) => {
  const any = o as THREE.Mesh;
  any.geometry?.dispose();
  const m = any.material as THREE.Material | THREE.Material[] | undefined;
  (Array.isArray(m) ? m : m ? [m] : []).forEach((x) => x.dispose());
});

// Physically based look per material class (restrained: matte walls, brushed metal, clear glass).
// Lights and exit signs are unlit so they read as glowing; they still take per-instance colours.
// M17: every lit class carries procedural surface detail (materials.ts: normal, albedo and roughness variation,
// world-space triplanar, so instanced boxes of any size get the same real-world texel size).
export function makeMaterials(): Record<Mat, THREE.Material> {
  const std = (p: THREE.MeshStandardMaterialParameters) => new THREE.MeshStandardMaterial({ color: "#ffffff", ...p });
  return {
    slab: withDetail(std({ roughness: 0.95, metalness: 0 }), "slab"),
    floor: withDetail(std({ roughness: 0.6, metalness: 0.15 }), "floor"),
    // M12: coated hull panels and soft-sheen fabrics (physically based, still one material per class).
    hull: withDetail(new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.55, metalness: 0.25, clearcoat: 0.25, clearcoatRoughness: 0.5, sheen: 0.3, sheenRoughness: 0.6, sheenColor: new THREE.Color("#ffffff") }), "hull"),
    wall: withDetail(std({ roughness: 0.8, metalness: 0.02 }), "panel"),
    trim: withDetail(std({ roughness: 0.35, metalness: 0.75 }), "brushed"),
    // M17: thicker-looking glazing: index of refraction, a faint blue-green edge tint, strong reflections.
    glass: new THREE.MeshPhysicalMaterial({ color: "#e6f4ff", roughness: 0.03, metalness: 0, transparent: true, opacity: 0.22, depthWrite: false, clearcoat: 1, clearcoatRoughness: 0.02, ior: 1.52, reflectivity: 0.6, specularIntensity: 1, envMapIntensity: 1.8 }),
    metal: withDetail(std({ roughness: 0.3, metalness: 0.9 }), "brushed"),
    fabric: withDetail(new THREE.MeshPhysicalMaterial({ color: "#ffffff", roughness: 0.95, metalness: 0, sheen: 0.6, sheenRoughness: 0.8, sheenColor: new THREE.Color("#ffffff") }), "fabric"),
    plastic: withDetail(std({ roughness: 0.45, metalness: 0 }), "plastic"),
    plant: std({ roughness: 0.8, metalness: 0, emissive: new THREE.Color("#0b3d1c") }),
    light: new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false }),
    exit: new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false }),
    emergency: withDetail(std({ roughness: 0.5, metalness: 0.1, emissive: new THREE.Color("#3a0606") }), "plastic"),
  };
}

const NO_SHADOW = new Set<Mat>(["glass", "light", "exit"]);
const SIDED = new Set<Layer>(["shell", "windows"]);
// Clickable architecture: anything that belongs to a room (walls, doors, floor finish, ceilings, furniture).
const PICKABLE = new Set<Layer>(["floor", "walls", "doors", "ceilings", "furniture", "lighting", "vertical", "utilities"]);

// A material set (plus the roof and ceiling copies a mode fades separately). M10: the view shares one set
// between all storeys, so 10 storeys use 15 materials instead of 150; modes fade every storey together.
export type MaterialSet = { materials: Record<Mat, THREE.Material>; roof: THREE.Material; ceiling: THREE.Material; dispose: () => void };
export function makeMaterialSet(): MaterialSet {
  // (Clones do not keep the shader patch, so the faded roof and ceiling copies get their own detail.)
  const materials = makeMaterials(), roof = withDetail(materials.hull.clone() as THREE.MeshPhysicalMaterial, "hull"), ceiling = withDetail(materials.wall.clone() as THREE.MeshStandardMaterial, "panel");
  return { materials, roof, ceiling, dispose: () => [...Object.values(materials), roof, ceiling].forEach((m) => m.dispose()) };
}

// `shared`: materials owned by the caller (not disposed here); without it the build owns its own set.
export function applyStructure(st: Structure, shared?: MaterialSet): BuiltStructure {
  const group = new THREE.Group();
  group.name = "structure";
  const set = shared ?? makeMaterialSet();
  const materials = set.materials;
  const buckets = new Map<string, { layer: Layer; mat: Mat; side?: string; parts: Part[] }>();
  for (const p of st.parts) {
    const side = SIDED.has(p.layer) || p.mat === "exit" ? p.side : undefined;
    const key = `${p.layer}|${p.mat}|${side ?? ""}`;
    const b = buckets.get(key) ?? buckets.set(key, { layer: p.layer, mat: p.mat, side, parts: [] }).get(key)!;
    if (!p.disk) b.parts.push(p);
  }
  // Materials whose opacity a mode may change: one copy per layer group so walls and hull fade separately.
  const fading = { shell: materials.hull, wall: materials.wall };
  const roofMat = set.roof, ceilingMat = set.ceiling;
  for (const b of buckets.values()) {
    const material = b.layer === "roof" ? roofMat : b.layer === "ceilings" && b.mat === "wall" ? ceilingMat : materials[b.mat];
    const mesh = instanced(b.parts, material, `${b.layer}:${b.mat}${b.side ? `:${b.side}` : ""}`);
    mesh.userData.layer = b.layer;
    mesh.userData.side = b.side;
    mesh.userData.exteriorPortal = b.mat === "exit";
    mesh.castShadow = !NO_SHADOW.has(b.mat) && b.layer !== "floor";
    mesh.receiveShadow = !NO_SHADOW.has(b.mat);
    group.add(mesh);
  }
  for (const p of st.parts.filter((part) => part.disk)) {
    const { centre, size } = p.box;
    const shape = new THREE.Shape();
    shape.absarc(0, 0, size.x / 2, 0, Math.PI * 2, false);
    const radius = size.x / 2;
    for (const hole of p.holes ?? []) {
      const x = hole.x - size.x / 2 + (size.x - st.bounds.circle!.radius * 2) / 2;
      const y = size.z / 2 - hole.y - (size.z - st.bounds.circle!.radius * 2) / 2;
      if ([[x, y], [x + hole.width, y], [x, y - hole.length], [x + hole.width, y - hole.length]].some(([px, py]) => Math.hypot(px, py) >= radius)) continue;
      const path = new THREE.Path();
      path.moveTo(x, y);
      path.lineTo(x + hole.width, y);
      path.lineTo(x + hole.width, y - hole.length);
      path.lineTo(x, y - hole.length);
      path.closePath();
      shape.holes.push(path);
    }
    const geo = new THREE.ExtrudeGeometry(shape, { depth: size.y, bevelEnabled: false, curveSegments: 32 });
    geo.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geo, p.layer === "roof" ? roofMat : materials[p.mat]);
    mesh.position.set(centre.x, centre.y - size.y / 2, centre.z);
    mesh.userData.layer = p.layer;
    mesh.receiveShadow = true;
    group.add(mesh);
  }
  const setOpacity = (m: THREE.Material, o: number | null) => {
    const want = o ?? 1, transparent = o !== null;
    if (m.opacity === want && m.transparent === transparent) return;
    m.opacity = want; m.transparent = transparent; m.depthWrite = !transparent; m.needsUpdate = true;
  };
  return {
    group,
    materials: { ...materials },
    pick: (object, instanceId) => (PICKABLE.has(object.userData.layer) && instanceId !== undefined ? (object.userData.ids?.[instanceId] ?? null) : null),
    apply: (layers, cutSides, shellOpacity, wallOpacity, exterior = false) => {
      for (const o of group.children) {
        o.visible = layers[o.userData.layer as Layer] !== false
          && !(o.userData.side && cutSides.includes(o.userData.side))
          && (!exterior || o.userData.exteriorPortal);
      }
      setOpacity(fading.shell, shellOpacity); setOpacity(roofMat, shellOpacity);
      setOpacity(fading.wall, wallOpacity); setOpacity(ceilingMat, wallOpacity);
    },
    // Materials are shared between meshes: dispose geometries per mesh, materials once each.
    dispose: () => { group.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); if (!shared) set.dispose(); },
  };
}

export function applySceneModel(model: SceneModel): Built {
  const group = new THREE.Group();
  group.name = "overlays";
  const mat = (opacity: number, extra: THREE.MeshStandardMaterialParameters = {}) => new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, transparent: opacity < 1, opacity, depthWrite: opacity >= 1, ...extra });
  const add = (o: THREE.Object3D, overlay?: Overlay) => { o.userData.overlay = overlay; group.add(o); };
  const by = <T extends { kind: string }>(xs: T[], ...kinds: string[]) => xs.filter((x) => kinds.includes(x.kind));

  add(instanced(by(model.patches, "walk"), mat(0.5), "walkable"), "analysis");
  add(instanced(by(model.patches, "bottleneck"), mat(0.75), "bottlenecks"), "analysis");
  add(instanced(by(model.patches, "exit-clear"), mat(0.5, { emissive: new THREE.Color("#0b3d2a") }), "exit-clear"), "safety");
  add(instanced(by(model.patches, "room-error"), mat(0.45), "room-errors"), "safety");
  add(instanced(model.solids, mat(1, { emissive: new THREE.Color("#5a1010") }), "doors-blocked"), "safety");
  add(instanced(by(model.volumes, "overlap", "obstruction").map((v) => ({ ...v, zoneId: v.zoneIds[0] })), mat(0.45), "violations"), "safety");
  add(instanced(model.markers.map((m) => ({ box: { centre: m.position, size: { x: 0.35, y: 0.35, z: 0.35 } }, color: COLORS.error, zoneId: m.zoneId })), mat(1, { emissive: new THREE.Color("#5a1010") }), "markers"), "safety");
  add(instanced(by(model.volumes, "ghost").map((v) => ({ ...v, zoneId: v.zoneIds[0] })), mat(0.22), "ghosts"));

  // Selected room: a glowing cyan floor, a faint tinted volume and bright edges, so the pick reads at a glance
  // against white walls. One group named "selected" (not raycast: picks test direct children only).
  for (const v of by(model.volumes, "selected")) {
    const g = new THREE.Group();
    g.name = "selected";
    g.position.set(v.box.centre.x, v.box.centre.y, v.box.centre.z);
    g.scale.set(v.box.size.x + 0.04, v.box.size.y + 0.04, v.box.size.z + 0.04);
    g.add(new THREE.LineSegments(new THREE.EdgesGeometry(unitBox()), new THREE.LineBasicMaterial({ color: "#5eead4" })));
    g.add(new THREE.Mesh(unitBox(), new THREE.MeshBasicMaterial({ color: "#22d3ee", transparent: true, opacity: 0.14, depthWrite: false })));
    // P3: bright corner posts (≈ 6 cm square whatever the room size) so the selection reads on any GPU.
    for (const [px, pz] of [[-0.5, -0.5], [0.5, -0.5], [-0.5, 0.5], [0.5, 0.5]]) {
      const m = new THREE.Mesh(unitBox(), new THREE.MeshBasicMaterial({ color: "#67e8f9" })); // own material: disposed once
      m.scale.set(0.07 / Math.max(v.box.size.x, 0.1), 1, 0.07 / Math.max(v.box.size.z, 0.1));
      m.position.set(px, 0, pz);
      g.add(m);
    }
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), new THREE.MeshBasicMaterial({ color: "#22d3ee", transparent: true, opacity: 0.5, depthWrite: false, side: THREE.DoubleSide }));
    glow.rotation.x = -Math.PI / 2;
    glow.position.y = -0.5 + 0.02 / Math.max(v.box.size.y, 0.1);
    g.add(glow);
    add(g);
  }

  const pl = (...kinds: string[]) => by(model.lines, ...kinds).map((l) => l.points);
  add(lineSegments(pl("route", "preview-route"), COLORS.route, "routes"), "routes");
  add(lineSegments(pl("route-narrow"), COLORS.narrow, "routes-narrow"), "routes");
  add(lineSegments(pl("route-active"), COLORS.selected, "route-active"), "routes");
  add(lineSegments(pl("preview-arrow"), COLORS.ghost, "preview-arrows"));

  const pickable = new Set(["markers", "ghosts", "room-errors"]);
  return {
    group,
    pick: (object, instanceId) => (pickable.has(object.name) && instanceId !== undefined ? (object.userData.ids?.[instanceId] ?? null) : null),
    dispose: () => disposeAll(group),
  };
}

// Overlay groups follow the overlay layer toggles (routes / safety / analysis); ghosts and selection always show.
export function applyOverlayVisibility(b: Built, layers: Record<LayerKey, boolean>) {
  for (const o of b.group.children) o.visible = !o.userData.overlay || layers[o.userData.overlay as Overlay] !== false;
}
