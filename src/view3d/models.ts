import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { colourTexture, solarCellData, withDetail } from "./materials";
import type { UnitKind } from "./immersive";

// DETAILED MODELS (M17): equipment per life-support system, exterior power system, communications antenna,
// airlock module and room control panels, built from Three.js geometry in code (no downloaded model). Static
// parts are merged into one mesh per material (a unit is about 5–7 draw calls); moving parts (fan, solar
// wings, gauge, status light, repair bar) stay separate so the M16 status logic drives them unchanged.
// Shapes are illustrative of the kind of hardware, not of any specific flight unit.

type V3 = [number, number, number];
// Collects transformed geometries per material and merges them.
export class Kit {
  private parts = new Map<THREE.Material, THREE.BufferGeometry[]>();
  add(geo: THREE.BufferGeometry, mat: THREE.Material, at: V3, rot: V3 = [0, 0, 0]): this {
    const g = geo.index ? geo.toNonIndexed() : geo;
    if (g !== geo) geo.dispose();
    if (g.attributes.uv === undefined) g.setAttribute("uv", new THREE.Float32BufferAttribute(new Float32Array(g.attributes.position.count * 2), 2));
    g.applyMatrix4(new THREE.Matrix4().compose(new THREE.Vector3(...at), new THREE.Quaternion().setFromEuler(new THREE.Euler(...rot)), new THREE.Vector3(1, 1, 1)));
    (this.parts.get(mat) ?? this.parts.set(mat, []).get(mat)!).push(g);
    return this;
  }
  box(w: number, h: number, d: number, mat: THREE.Material, at: V3, rot?: V3) { return this.add(new THREE.BoxGeometry(w, h, d), mat, at, rot); }
  cyl(r: number, h: number, mat: THREE.Material, at: V3, rot?: V3, seg = 14, r2 = r) { return this.add(new THREE.CylinderGeometry(r, r2, h, seg), mat, at, rot); }
  // Thin tube between two points.
  tube(a: V3, b: V3, r: number, mat: THREE.Material) {
    const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b), len = va.distanceTo(vb);
    if (len < 1e-6) return this;
    const g = new THREE.CylinderGeometry(r, r, len, 8);
    g.applyQuaternion(new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize()));
    return this.add(g, mat, [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
  }
  build(group: THREE.Group, tag?: Record<string, unknown>, shadows = true): THREE.Mesh[] {
    const out: THREE.Mesh[] = [];
    for (const [mat, geos] of this.parts) {
      const m = new THREE.Mesh(mergeGeometries(geos, false) ?? geos[0], mat);
      geos.forEach((g) => { if (g !== m.geometry) g.dispose(); });
      m.castShadow = shadows; m.receiveShadow = true;
      if (tag) Object.assign(m.userData, tag);
      group.add(m); out.push(m);
    }
    this.parts.clear();
    return out;
  }
}

export type UnitMats = { body: THREE.MeshStandardMaterial; light: THREE.MeshStandardMaterial; steel: THREE.MeshStandardMaterial; dark: THREE.MeshStandardMaterial; screen: THREE.MeshStandardMaterial; glass: THREE.MeshPhysicalMaterial; accent: THREE.MeshStandardMaterial };
export function unitMaterials(kind: UnitKind): UnitMats {
  return {
    body: withDetail(new THREE.MeshStandardMaterial({ color: kind === "radiator" ? "#eef2f7" : kind === "battery" ? "#3b4252" : "#8a96a8", roughness: 0.45, metalness: 0.55, emissive: "#000000" }), "brushed"),
    light: new THREE.MeshStandardMaterial({ color: "#34d399", emissive: "#34d399", emissiveIntensity: 2, toneMapped: false }),
    steel: withDetail(new THREE.MeshStandardMaterial({ color: "#c7ced8", roughness: 0.28, metalness: 0.9 }), "brushed"),
    dark: withDetail(new THREE.MeshStandardMaterial({ color: "#2a313c", roughness: 0.6, metalness: 0.3 }), "plastic"),
    screen: new THREE.MeshStandardMaterial({ color: "#0b1526", emissive: "#2563eb", emissiveIntensity: 0.7, roughness: 0.2 }),
    glass: new THREE.MeshPhysicalMaterial({ color: "#dff1ff", roughness: 0.05, transparent: true, opacity: 0.3, depthWrite: false, clearcoat: 1 }),
    accent: withDetail(new THREE.MeshStandardMaterial({ color: kind === "o2Generator" ? "#e8edf3" : kind === "recycler" ? "#38bdf8" : kind === "thermal" ? "#f59e0b" : "#cbd5e1", roughness: 0.35, metalness: 0.4 }), "plastic"),
  };
}

export type UnitModel = { fan: THREE.Object3D | null; panel: THREE.Object3D | null; gauge: THREE.Mesh | null; bar: THREE.Mesh | null; level: THREE.Mesh | null };

// Interior unit, local frame: x along the wall (width w), y up (height h), +z out of the wall (depth d, front face
// at z = d/2). Every part stays inside w × h × d.
export function interiorUnit(g: THREE.Group, kind: UnitKind, w: number, h: number, d: number, M: UnitMats, tag: Record<string, unknown>): UnitModel {
  const k = new Kit(), f = d / 2;
  let fan: THREE.Object3D | null = null, level: THREE.Mesh | null = null;
  const plinth = 0.08;
  k.box(w - 0.04, plinth, d - 0.06, M.dark, [0, plinth / 2, -0.01]); // recessed kick plate
  const cab = kind === "fans" ? h : kind === "scrubber" || kind === "thermal" ? h - 0.06 : h * 0.52; // cabinet height
  k.box(w, cab - plinth, d - 0.04, M.body, [0, plinth + (cab - plinth) / 2, -0.02]);
  k.box(w + 0.0, 0.03, d - 0.02, M.steel, [0, cab - 0.015, -0.01]); // top trim
  // Front service panel with seams, a label plate and a display.
  k.box(w - 0.06, (cab - plinth) * 0.55, 0.012, M.body, [0, plinth + (cab - plinth) * 0.32, f - 0.03]);
  k.box(w * 0.4, 0.05, 0.006, M.accent, [-w * 0.22, cab - 0.09, f - 0.02]);
  k.box(w * 0.36, 0.16, 0.01, M.dark, [w * 0.2, cab - 0.16, f - 0.025]);
  k.box(w * 0.32, 0.12, 0.004, M.screen, [w * 0.2, cab - 0.16, f - 0.019]);
  for (let i = 0; i < 3; i++) k.cyl(0.015, 0.012, M.steel, [-w / 2 + 0.08 + i * 0.05, cab - 0.16, f - 0.022], [Math.PI / 2, 0, 0], 8); // buttons
  const grille = (y0: number, y1: number, x0: number, x1: number) => { for (let y = y0; y < y1; y += 0.035) k.box(x1 - x0, 0.012, 0.01, M.dark, [(x0 + x1) / 2, y, f - 0.018]); };
  const fanAt = (y: number, r: number) => {
    const fg = new THREE.Group(); fg.position.set(0, y, f - 0.01);
    const blades = new Kit(); for (let i = 0; i < 5; i++) blades.box(0.06, r * 0.85, 0.008, M.steel, [Math.cos((i * 2 * Math.PI) / 5) * r * 0.42, Math.sin((i * 2 * Math.PI) / 5) * r * 0.42, 0], [0, 0.3, (i * 2 * Math.PI) / 5 - Math.PI / 2]);
    blades.cyl(r * 0.18, 0.03, M.dark, [0, 0, 0], [Math.PI / 2, 0, 0]);
    blades.build(fg, tag);
    const ring = new Kit(); ring.add(new THREE.TorusGeometry(r, 0.018, 6, 28), M.steel, [0, y, f - 0.01]);
    for (const a of [0, Math.PI / 2]) ring.box(2 * r, 0.01, 0.006, M.dark, [0, y, f - 0.002], [0, 0, a + Math.PI / 4]); // guard
    ring.build(g, tag);
    g.add(fg);
    return fg;
  };
  const top = (y: number) => Math.min(h - 0.02, y);
  switch (kind) {
    case "o2Generator": { // electrolysis: two pressure vessels (O₂ white, H₂ with red bands), manifold, gauges
      const r = Math.min(0.13, f - 0.05), th = top(h) - cab - 0.05;
      for (const [x, col] of [[-w / 4, M.accent], [w / 4, M.steel]] as const) {
        k.cyl(r, th, col, [x, cab + th / 2, 0]); k.add(new THREE.SphereGeometry(r, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2), col, [x, cab + th, 0]);
        k.cyl(0.035, 0.015, M.dark, [x, cab + th * 0.5, r], [Math.PI / 2, 0, 0], 12); // gauge
      }
      for (const y of [cab + th * 0.3, cab + th * 0.7]) k.cyl(r + 0.006, 0.03, M.dark, [w / 4, y, 0]); // H₂ vessel bands
      k.tube([-w / 4, cab + th + r, 0], [w / 4, cab + th + r, 0], 0.02, M.steel);
      k.tube([0, cab + th + r, 0], [0, cab, -f + 0.08], 0.02, M.steel);
      grille(plinth + 0.08, plinth + 0.3, -w / 2 + 0.06, w / 2 - 0.06);
      break;
    }
    case "scrubber": { // cartridge bay behind glass, intake fan below
      const bay = cab * 0.32;
      k.box(w - 0.1, bay, 0.01, M.dark, [0, cab - 0.3 - bay / 2, f - 0.03]);
      for (let i = 0; i < 4; i++) k.cyl(0.045, bay - 0.06, M.accent, [-w / 2 + 0.14 + i * ((w - 0.28) / 3), cab - 0.3 - bay / 2, f - 0.09]);
      k.box(w - 0.12, bay - 0.02, 0.006, M.glass, [0, cab - 0.3 - bay / 2, f - 0.015]);
      fan = fanAt(plinth + cab * 0.28, Math.min(w, cab) * 0.22);
      break;
    }
    case "recycler": { // distillation drum on top, sight glass with the water level, pipework
      const r = Math.min(0.2, (top(h) - cab) / 2 - 0.02, f - 0.04);
      k.cyl(r, w - 0.12, M.steel, [0, cab + r + 0.02, 0], [0, 0, Math.PI / 2], 18);
      for (const s of [-1, 1]) k.cyl(r + 0.01, 0.03, M.dark, [s * (w / 2 - 0.08), cab + r + 0.02, 0], [0, 0, Math.PI / 2], 18);
      k.add(new THREE.CylinderGeometry(0.04, 0.04, cab * 0.5, 12), M.glass, [-w / 2 + 0.1, plinth + cab * 0.35, f - 0.05]);
      level = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 10), new THREE.MeshStandardMaterial({ color: "#38bdf8", emissive: "#0c4a6e", roughness: 0.1, transparent: true, opacity: 0.85 }));
      level.position.set(-w / 2 + 0.1, plinth + cab * 0.1, f - 0.05); level.userData = { ...tag }; level.scale.y = cab * 0.3; level.position.y += (cab * 0.3) / 2; g.add(level);
      k.tube([w / 2 - 0.1, cab, f - 0.1], [w / 2 - 0.1, cab + r, f - 0.1], 0.02, M.steel);
      k.tube([-w / 2 + 0.1, plinth + cab * 0.6, f - 0.05], [-w / 2 + 0.1, cab, f - 0.12], 0.015, M.steel);
      grille(plinth + 0.06, plinth + 0.2, 0, w / 2 - 0.06);
      break;
    }
    case "thermal": { // heat-exchanger fin pack, coolant loop pipes, fan
      const fins = Math.max(6, Math.floor((w - 0.16) / 0.04));
      for (let i = 0; i < fins; i++) k.box(0.006, cab * 0.3, 0.06, M.steel, [-w / 2 + 0.08 + i * ((w - 0.16) / (fins - 1)), cab - 0.32 - cab * 0.15, f - 0.06]);
      for (const [x, c] of [[-w / 2 + 0.05, M.accent], [w / 2 - 0.05, M.steel]] as const) k.tube([x, plinth + 0.1, f - 0.06], [x, cab - 0.05, f - 0.06], 0.02, c); // supply / return
      fan = fanAt(plinth + cab * 0.25, Math.min(w, cab) * 0.2);
      break;
    }
    case "fans": { // ventilation: inlet grille, fan, duct up the wall
      grille(cab * 0.62, cab - 0.25, -w / 2 + 0.08, w / 2 - 0.08);
      fan = fanAt(cab * 0.38, Math.min(w, cab) * 0.28);
      break;
    }
  }
  // Repair progress bar (above the unit) and the status light (top right of the front).
  const bar = new THREE.Mesh(new THREE.BoxGeometry(w * 0.8, 0.05, 0.02), new THREE.MeshBasicMaterial({ color: "#38bdf8", toneMapped: false }));
  bar.position.set(0, Math.min(h, cab + 0.6) + 0.12, f); bar.visible = false; bar.userData = { ...tag }; g.add(bar);
  const light = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.035, 0.02, 14), M.light);
  light.rotation.x = Math.PI / 2; light.position.set(w / 2 - 0.08, cab - 0.06, f - 0.005); light.userData = { ...tag }; g.add(light);
  k.build(g, tag);
  return { fan, panel: null, gauge: null, bar, level };
}

// Solar array: footing, three-leg truss mast, gimbal, two wings of cells on a central beam (the wing group
// tilts to the sun). Wing size from the unit footprint.
export function solarArray(g: THREE.Group, w: number, l: number, M: UnitMats, tag: Record<string, unknown>): THREE.Object3D {
  const k = new Kit(), mast = 1.7;
  k.cyl(0.35, 0.08, M.dark, [0, 0.04, 0], undefined, 16);
  const legs: V3[] = [0, 1, 2].map((i) => [Math.cos((i * 2 * Math.PI) / 3) * 0.12, 0, Math.sin((i * 2 * Math.PI) / 3) * 0.12]);
  for (const p of legs) k.tube([p[0], 0.08, p[2]], [p[0], mast - 0.1, p[2]], 0.018, M.steel);
  for (let y = 0.25; y < mast - 0.2; y += 0.35) for (let i = 0; i < 3; i++) { const a = legs[i], b = legs[(i + 1) % 3]; k.tube([a[0], y, a[2]], [b[0], y + 0.35, b[2]], 0.008, M.steel); }
  k.box(0.22, 0.14, 0.22, M.dark, [0, mast - 0.05, 0]); // gimbal drive
  k.build(g, tag);
  const wings = new THREE.Group(); wings.position.set(0, mast + 0.1, 0);
  const cellsTex = colourTexture(solarCellData(6, 10), 6 * 16, 10 * 16);
  const cells = new THREE.MeshStandardMaterial({ map: cellsTex, roughness: 0.22, metalness: 0.55, color: "#ffffff" });
  const back = new THREE.MeshStandardMaterial({ color: "#e5e7eb", roughness: 0.6 });
  const half = (w - 0.2) / 2;
  const wk = new Kit();
  wk.box(0.12, 0.08, l, M.steel, [0, 0, 0]); // central beam
  for (const s of [-1, 1]) {
    const cx = s * (0.1 + half / 2);
    const top = new THREE.PlaneGeometry(half, l); top.rotateX(-Math.PI / 2);
    wk.add(top, cells, [cx, 0.026, 0]);
    wk.box(half, 0.04, l, back, [cx, 0, 0]);
    for (const z of [-l / 2, l / 2]) wk.box(half + 0.02, 0.05, 0.03, M.steel, [cx, 0.005, z]); // frame
    wk.box(0.03, 0.05, l, M.steel, [s * (0.1 + half), 0.005, 0]);
  }
  wk.build(wings, tag);
  wings.userData.dispose = () => cellsTex.dispose();
  g.add(wings);
  return wings;
}

// Battery bank: rack frame with stacked modules (each with LEDs), a charge gauge bar and a cable conduit.
export function batteryBank(g: THREE.Group, w: number, h: number, l: number, M: UnitMats, tag: Record<string, unknown>): THREE.Mesh {
  const k = new Kit(), n = 4, mh = (h - 0.2) / n;
  for (const x of [-w / 2 + 0.03, w / 2 - 0.03]) for (const z of [-l / 2 + 0.03, l / 2 - 0.03]) k.box(0.05, h, 0.05, M.steel, [x, h / 2, z]);
  for (let i = 0; i < n; i++) {
    const y = 0.1 + mh * (i + 0.5);
    k.box(w - 0.1, mh - 0.04, l - 0.1, M.body, [0, y, 0]);
    k.box(w - 0.16, 0.02, 0.01, M.steel, [0, y + mh / 2 - 0.05, l / 2 - 0.045]);
    for (let j = 0; j < 4; j++) k.box(0.03, 0.03, 0.01, M.screen, [-w / 2 + 0.15 + j * 0.06, y, l / 2 - 0.045]);
  }
  // Shield the rack on three sides and leave the service face accessible.
  k.box(w, 0.075, l, M.steel, [0, h + 0.03, 0]);
  k.box(w, h - 0.12, 0.04, M.steel, [0, h / 2, -l / 2]);
  for (const side of [-1, 1]) {
    k.box(0.04, h - 0.12, l - 0.07, M.steel, [side * w / 2, h / 2, 0]);
    k.box(0.045, 0.055, l - 0.12, M.dark, [side * w / 2, h * 0.26, 0]);
  }
  k.box(w * 0.64, h * 0.32, 0.025, M.dark, [0, h * 0.28, l / 2]);
  k.box(w * 0.28, 0.035, 0.02, M.steel, [0, h * 0.4, l / 2 + 0.02]);
  k.tube([w / 2 - 0.1, h, 0], [w / 2 - 0.1, h + 0.4, 0], 0.03, M.dark);
  k.build(g, tag);
  const gauge = new THREE.Mesh(new THREE.BoxGeometry(w * 0.8, 0.08, 0.02), M.light);
  gauge.position.set(0, h * 0.86, l / 2 + 0.02); gauge.userData = { ...tag }; g.add(gauge);
  return gauge;
}

// Heat radiator: two panels with coolant tubes and manifolds on struts.
export function radiator(g: THREE.Group, w: number, h: number, M: UnitMats, tag: Record<string, unknown>) {
  const k = new Kit(), y0 = 0.3;
  k.box(w, h, 0.045, M.body, [0, y0 + h / 2, 0]);
  // The pump and valves sit below the radiator face to keep the emitting surface exposed.
  k.box(w * 0.32, 0.25, 0.42, M.dark, [0, 0.125, 0.07]);
  k.box(w * 0.32, 0.04, 0.42, M.steel, [0, 0.25, 0.07]);
  for (const side of [-1, 1]) k.tube([side * w * 0.12, 0.22, 0.15], [side * (w / 2 - 0.04), y0 + 0.05, 0.04], 0.023, M.steel);
  for (let y = y0 + 0.1; y < y0 + h - 0.05; y += 0.12) k.tube([-w / 2 + 0.05, y, 0.03], [w / 2 - 0.05, y, 0.03], 0.008, M.steel);
  for (const x of [-w / 2 + 0.04, w / 2 - 0.04]) k.tube([x, y0 + 0.05, 0.04], [x, y0 + h - 0.05, 0.04], 0.025, M.steel); // manifolds
  for (const x of [-w / 2 + 0.2, w / 2 - 0.2]) { k.box(0.08, y0, 0.08, M.dark, [x, y0 / 2, 0]); k.tube([x, y0, 0.0], [x * 0.5, y0 + h * 0.5, -0.05], 0.015, M.steel); }
  k.build(g, tag);
}

// Communications antenna: tripod, mast, elevation joint and a parabolic dish with feed struts, aimed along `aim`.
export function antenna(aim: THREE.Vector3): THREE.Group {
  const g = new THREE.Group(); g.name = "antenna";
  const mats = { steel: withDetail(new THREE.MeshStandardMaterial({ color: "#c7ced8", roughness: 0.3, metalness: 0.85 }), "brushed"), dish: withDetail(new THREE.MeshStandardMaterial({ color: "#f1f5f9", roughness: 0.45, metalness: 0.2, side: THREE.DoubleSide }), "carbon", 0.4), dark: new THREE.MeshStandardMaterial({ color: "#2a313c", roughness: 0.6 }) };
  const k = new Kit(), H = 2.6;
  for (let i = 0; i < 3; i++) { const a = (i * 2 * Math.PI) / 3; k.tube([Math.cos(a) * 0.7, 0, Math.sin(a) * 0.7], [0, 0.9, 0], 0.03, mats.steel); }
  k.cyl(0.06, H - 0.6, mats.steel, [0, 0.6 + (H - 0.6) / 2, 0]);
  k.box(0.2, 0.2, 0.2, mats.dark, [0, H, 0]);
  k.build(g);
  // Dish group: pointing along +Y locally, then turned to `aim`.
  const dish = new THREE.Group(); dish.position.set(0, H + 0.1, 0);
  const R = 0.9, depth = 0.22, prof: THREE.Vector2[] = [];
  for (let i = 0; i <= 12; i++) { const r = (R * i) / 12; prof.push(new THREE.Vector2(r, depth * (r / R) ** 2)); }
  const dk = new Kit();
  dk.add(new THREE.LatheGeometry(prof, 32), mats.dish, [0, 0, 0]);
  dk.add(new THREE.TorusGeometry(R, 0.02, 6, 40), mats.steel, [0, depth, 0], [Math.PI / 2, 0, 0]);
  const focus = (R * R) / (4 * depth);
  for (let i = 0; i < 3; i++) { const a = (i * 2 * Math.PI) / 3; dk.tube([Math.cos(a) * R * 0.95, depth * 0.9, Math.sin(a) * R * 0.95], [0, focus, 0], 0.012, mats.steel); }
  dk.cyl(0.06, 0.16, mats.dark, [0, focus, 0]);
  dk.build(dish);
  dish.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), aim.clone().normalize());
  g.add(dish);
  return g;
}

// Airlock module around its plan rect (local frame: centred, x across the module, z from the hull outwards,
// length D, width S, height H): wall ribs, hatch ring with a hand wheel, handrails, light strips.
export function airlockDetail(g: THREE.Group, S: number, D: number, H: number, inwardZ: number): { mats: THREE.Material[] } {
  const steel = withDetail(new THREE.MeshStandardMaterial({ color: "#aeb8c6", roughness: 0.35, metalness: 0.8 }), "brushed");
  const dark = new THREE.MeshStandardMaterial({ color: "#2a313c", roughness: 0.6, metalness: 0.3 });
  const glow = new THREE.MeshBasicMaterial({ color: "#e6f0ff", toneMapped: false });
  const yellow = new THREE.MeshStandardMaterial({ color: "#facc15", roughness: 0.5 });
  const k = new Kit(), outerZ = -inwardZ * D / 2;
  for (const z of [-D / 2 + 0.1, 0, D / 2 - 0.1]) { // external ribs
    k.box(S + 0.12, 0.1, 0.1, steel, [0, H + 0.13, z]);
    for (const s of [-1, 1]) k.box(0.1, H + 0.1, 0.1, steel, [s * (S / 2 + 0.06), H / 2, z]);
  }
  for (const s of [-1, 1]) { // handrails and yellow-black hazard posts inside
    k.tube([s * (S / 2 - 0.2), 1.0, -D / 2 + 0.3], [s * (S / 2 - 0.2), 1.0, D / 2 - 0.3], 0.02, yellow);
    for (const z of [-D / 2 + 0.3, D / 2 - 0.3]) k.tube([s * (S / 2 - 0.2), 1.0, z], [s * (S / 2 - 0.16), 1.0, z], 0.02, steel);
    k.box(0.05, 0.03, D - 0.4, glow, [s * (S / 2 - 0.18), H - 0.1, 0]); // light strips
  }
  // Outer hatch: ring and hand wheel facing inwards.
  const hz = outerZ + inwardZ * 0.18;
  k.add(new THREE.TorusGeometry(0.55, 0.05, 8, 32), steel, [0, 1.05, hz]);
  k.add(new THREE.TorusGeometry(0.16, 0.02, 6, 20), dark, [0, 1.05, hz + inwardZ * 0.05]);
  for (const a of [0, Math.PI / 3, (2 * Math.PI) / 3]) k.box(0.32, 0.02, 0.02, dark, [0, 1.05, hz + inwardZ * 0.05], [0, 0, a]);
  k.build(g);
  return { mats: [steel, dark, glow, yellow] };
}

// Room control panel (wall-mounted beside the door): housing, bezel and three keys in ONE geometry (vertex
// colours), plus the screen as a separate plane. Shared by every panel and drawn instanced per storey (the
// layer colours each screen instance from its room's live status), so panels cost 2 draw calls per storey
// whatever the number of rooms. Local frame: +z out of the wall, origin at the panel centre on the wall face.
export function panelGeometry(): { body: THREE.BufferGeometry; screen: THREE.BufferGeometry } {
  const part = (g: THREE.BufferGeometry, col: string, x: number, y: number, z: number) => {
    const q = g.toNonIndexed(); g.dispose(); q.translate(x, y, z);
    const c = new THREE.Color(col), n = q.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
    q.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    return q;
  };
  const parts = [part(new THREE.BoxGeometry(0.28, 0.22, 0.035), "#cfd6e0", 0, 0, 0.0175), part(new THREE.BoxGeometry(0.22, 0.13, 0.006), "#1f2937", 0, 0.025, 0.037),
    ...[0, 1, 2].map((i) => part(new THREE.BoxGeometry(0.04, 0.025, 0.012), "#1f2937", -0.07 + i * 0.07, -0.075, 0.04))];
  const body = mergeGeometries(parts, false)!;
  parts.forEach((g) => g.dispose());
  const screen = new THREE.PlaneGeometry(0.2, 0.11); screen.translate(0, 0.025, 0.0405);
  return { body, screen };
}
