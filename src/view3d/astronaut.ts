import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import type { Posture } from "./immersive";

// ASTRONAUT FIGURE (M12; M16 crew; M17 articulated). Built from primitives (no downloaded model), with human
// proportions for a 1.8 m figure: tapered torso, pelvis, two-segment arms (shoulder, elbow) and legs (hip,
// knee), gloves and boots. Suited look: helmet with a gold visor, neck ring, life-support backpack and chest
// control box; flight-suit look: head, no helmet or backpack. Parts that move together are merged into one
// mesh with vertex colours (suit / trim), so a figure is 12 draw calls. Proportions are illustrative; the
// figure never collides or affects any check.

// Leg and arm swing (radians) for a distance walked and a stride frequency (from the gait).
export const swing = (walked: number, stride: number, moving: boolean) => (moving ? 0.5 * Math.sin(walked * Math.PI * stride) : 0);

export type FigureOpts = { suit?: string; trim?: string; helmet?: boolean };
const SKIN = "#c89f7c";
export const BODY = { hip: 0.92, thigh: 0.44, shin: 0.44, shoulder: 1.44, upperArm: 0.29, forearm: 0.27, helmetY: 1.7 };

// Joint angles (radians) for a posture. Positive hip/shoulder swings the limb forward (towards −Z, the facing
// direction); knees bend backward (negative); elbows bend forward (positive). Pure, so it is unit-tested.
export type Joints = { dy: number; pitch: number; lean: number; bob: number; hip: [number, number]; knee: [number, number]; shoulder: [number, number]; elbow: [number, number] };
// Crouch: thighs 1.1 rad forward, shins 0.7 rad back, which puts the feet on the floor at the crouch height
// (dy −0.33); thigh + shin vertical reach in thigh lengths, kept constant while walking crouched.
const CROUCH_HIP = 1.1, CROUCH_REACH = Math.cos(1.1) + Math.cos(-0.7);
export function joints(posture: Posture, a: number, time: number): Joints {
  const j: Joints = { dy: 0, pitch: 0, lean: 0, bob: 0, hip: [a, -a], knee: [-1.1 * Math.max(0, -a), -1.1 * Math.max(0, a)], shoulder: [-a * 0.8, a * 0.8], elbow: [0.15 + 0.4 * Math.max(0, a), 0.15 + 0.4 * Math.max(0, -a)] };
  switch (posture) {
    case "work": { const w = 0.08 * Math.sin(time * 6); return { ...j, hip: [0, 0], knee: [0, 0], shoulder: [0.9 + w, 0.9 - w], elbow: [0.9, 0.9], lean: -0.05 }; } // hands at a console
    case "run": { const s = 0.75 * Math.sin(time * 9); return { ...j, hip: [s, -s], knee: [-0.3 - 1.3 * Math.max(0, -s), -0.3 - 1.3 * Math.max(0, s)], shoulder: [-s * 0.9, s * 0.9], elbow: [1.4, 1.4], bob: 0.04 * Math.abs(Math.sin(time * 9)), lean: -0.12 }; }
    case "sit": return { ...j, dy: -0.45, hip: [Math.PI / 2, Math.PI / 2], knee: [-Math.PI / 2, -Math.PI / 2], shoulder: [0.35, 0.35], elbow: [0.8, 0.8] };
    case "kneel": { const w = 0.25 * Math.sin(time * 5); return { ...j, dy: -0.41, hip: [0, Math.PI / 2], knee: [-Math.PI / 2, -Math.PI / 2], shoulder: [1.2 + w, 1.0 - w], elbow: [0.5, 0.6], lean: -0.25 }; } // one knee down, working on a unit
    case "crouch": { // M17.3: crouch-walk; each knee is solved so its foot stays on the floor while the hips swing
      const hip: [number, number] = [CROUCH_HIP + 0.45 * a, CROUCH_HIP - 0.45 * a];
      const knee = hip.map((h) => -Math.acos(Math.min(1, Math.max(-1, CROUCH_REACH - Math.cos(h)))) - h) as [number, number];
      return { ...j, dy: -0.33, hip, knee, shoulder: [0.6 - 0.4 * a, 0.6 + 0.4 * a], elbow: [1.0, 1.0], lean: -0.35 };
    }
    case "lie": return { ...j, dy: 0.55, pitch: -Math.PI / 2, hip: [0, 0], knee: [0, 0], shoulder: [0.08, 0.08], elbow: [0.1, 0.1] }; // on a bunk, along the facing direction
    default: return j;
  }
}

// One mesh from parts, each with its own vertex colour (merged so the figure stays cheap to draw).
function merged(parts: [THREE.BufferGeometry, string, number, number, number][], mat: THREE.Material): THREE.Mesh {
  const geos = parts.map(([g, col, x, y, z]) => {
    const c = new THREE.Color(col), q = g.index ? g.toNonIndexed() : g;
    if (q !== g) g.dispose();
    const n = q.attributes.position.count, arr = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) arr.set([c.r, c.g, c.b], i * 3);
    q.setAttribute("color", new THREE.BufferAttribute(arr, 3));
    q.translate(x, y, z);
    return q;
  });
  const m = new THREE.Mesh(mergeGeometries(geos, false) ?? geos[0], mat);
  geos.forEach((g) => g.dispose());
  m.castShadow = true;
  return m;
}

export function makeAstronaut(o: FigureOpts = {}) {
  const g = new THREE.Group();
  g.name = "astronaut";
  g.rotation.order = "YXZ";
  const WHITE = "#ffffff", trim = o.trim ?? "#5b6472";
  // Suit colour on the material; trim parts are darker via vertex colour (multiplied by the suit colour).
  const suit = new THREE.MeshStandardMaterial({ color: o.suit ?? "#eef1f5", roughness: 0.75, metalness: 0, vertexColors: true });
  const visor = new THREE.MeshPhysicalMaterial({ color: "#d4a017", roughness: 0.08, metalness: 0.95, clearcoat: 1 });
  const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.8 });
  const mats = [suit, visor, skin];
  const B = BODY;
  // Upper body pivots at the hips (lean); everything in it is placed relative to the hip height.
  const body = new THREE.Group(); body.position.y = B.hip; g.add(body);
  const r = (y: number) => y - B.hip;
  const torsoGeo = new THREE.CylinderGeometry(0.2, 0.16, 0.5, 14); torsoGeo.scale(1, 1, 0.68);
  const chestGeo = new THREE.SphereGeometry(0.2, 14, 8, 0, Math.PI * 2, 0, Math.PI / 2); chestGeo.scale(1.05, 0.55, 0.72);
  body.add(merged([
    [torsoGeo, WHITE, 0, r(1.2), 0],
    [chestGeo, WHITE, 0, r(1.44), 0], // shoulders
    [new THREE.BoxGeometry(0.34, 0.16, 0.22), trim, 0, r(0.97), 0], // pelvis / belt
    [new THREE.CylinderGeometry(0.09, 0.1, 0.1, 10), WHITE, 0, r(1.52), 0], // neck
  ], suit));
  // Suited-only parts in one mesh: helmet shell, neck ring, backpack (two stacked units), chest control box.
  const kit = merged([
    [new THREE.SphereGeometry(0.17, 20, 14), WHITE, 0, r(B.helmetY), 0],
    [new THREE.TorusGeometry(0.13, 0.03, 8, 20).rotateX(Math.PI / 2), trim, 0, r(1.56), 0],
    [new THREE.BoxGeometry(0.42, 0.5, 0.2), WHITE, 0, r(1.22), 0.24],
    [new THREE.BoxGeometry(0.38, 0.14, 0.18), trim, 0, r(1.53), 0.23],
    [new THREE.BoxGeometry(0.22, 0.12, 0.08), trim, 0, r(1.3), -0.16],
  ], suit);
  body.add(kit);
  const shield = new THREE.Mesh(new THREE.SphereGeometry(0.135, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2), visor);
  shield.rotation.x = -Math.PI / 2; shield.position.set(0, r(B.helmetY + 0.01), -0.06); shield.castShadow = true; body.add(shield);
  const head = new THREE.Mesh(new THREE.SphereGeometry(0.11, 16, 12), skin);
  head.scale.set(1, 1.15, 1.05); head.position.set(0, r(1.68), 0); head.castShadow = true; body.add(head);
  // Two-segment limbs: pivot → upper segment → joint pivot → lower segment (+ glove or boot).
  const capsule = (rad: number, len: number) => { const c = new THREE.CapsuleGeometry(rad, Math.max(0.01, len - 2 * rad), 4, 10); c.translate(0, -len / 2, 0); return c; };
  const limb = (x: number, y: number, parent: THREE.Object3D, upper: [number, number], lower: [number, number], end: THREE.BufferGeometry, endY: number) => {
    const p = new THREE.Group(); p.position.set(x, y, 0); parent.add(p);
    const u = merged([[capsule(upper[0], upper[1]), WHITE, 0, 0, 0]], suit); p.add(u);
    const j = new THREE.Group(); j.position.y = -upper[1]; p.add(j);
    j.add(merged([[capsule(lower[0], lower[1]), WHITE, 0, 0, 0], [end, trim, 0, endY, 0]], suit));
    return { pivot: p, joint: j };
  };
  const boot = () => { const b = new THREE.BoxGeometry(0.13, 0.1, 0.27); b.translate(0, 0, -0.05); return b; };
  const legs = [-0.1, 0.1].map((x) => limb(x, B.hip, g, [0.085, B.thigh], [0.07, B.shin], boot(), -B.shin + 0.03));
  const arms = [-0.25, 0.25].map((x) => limb(x, r(B.shoulder), body, [0.065, B.upperArm], [0.058, B.forearm], new THREE.SphereGeometry(0.06, 10, 8), -B.forearm));
  const look = (h: boolean) => { kit.visible = h; shield.visible = h; head.visible = !h; };
  look(o.helmet ?? true);
  return {
    group: g,
    // M12 call (x, y, z, yaw, swing) is unchanged; M16 adds a posture and a time (s) for cyclic motions.
    pose(x: number, y: number, z: number, yaw: number, a: number, posture: Posture = "stand", time = 0) {
      const j = joints(posture, a, time);
      g.position.set(x, y + j.dy, z); g.rotation.set(j.pitch, yaw, 0);
      body.position.y = B.hip + j.bob; body.rotation.x = j.lean;
      legs.forEach((l, i) => { l.pivot.rotation.x = j.hip[i]; l.joint.rotation.x = j.knee[i]; });
      arms.forEach((l, i) => { l.pivot.rotation.x = j.shoulder[i]; l.joint.rotation.x = j.elbow[i]; });
    },
    // M16: flight suit indoors (no helmet), spacesuit outside.
    setLook(o2: { suit?: string; helmet?: boolean }) { if (o2.suit) suit.color.set(o2.suit); if (o2.helmet !== undefined) look(o2.helmet); },
    dispose() { g.traverse((x) => (x as THREE.Mesh).geometry?.dispose()); mats.forEach((m) => m.dispose()); },
  };
}
