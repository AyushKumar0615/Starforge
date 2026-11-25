import * as THREE from "three";
import type { Posture } from "./immersive";

// ASTRONAUT FIGURE (M12; M16 crew). A jointed figure built from primitives (no downloaded model): torso,
// life-support backpack, head or helmet with a gold visor, arms and legs that pivot at shoulder and hip.
// M12: the user's suited avatar in third person. M16: crew members in role-coloured flight suits (no
// helmet indoors), switched to a white spacesuit with visor when sheltering outside; postures per activity.
// Proportions are illustrative; it never collides or affects any check.

// Leg and arm swing (radians) for a distance walked and a stride frequency (from the gait).
export const swing = (walked: number, stride: number, moving: boolean) => (moving ? 0.5 * Math.sin(walked * Math.PI * stride) : 0);

export type FigureOpts = { suit?: string; trim?: string; helmet?: boolean };
const SKIN = "#c89f7c";

export function makeAstronaut(o: FigureOpts = {}) {
  const g = new THREE.Group();
  g.name = "astronaut";
  g.rotation.order = "YXZ";
  const suit = new THREE.MeshStandardMaterial({ color: o.suit ?? "#eef1f5", roughness: 0.7, metalness: 0 });
  const dark = new THREE.MeshStandardMaterial({ color: o.trim ?? "#5b6472", roughness: 0.6, metalness: 0.3 });
  const visor = new THREE.MeshPhysicalMaterial({ color: "#d4a017", roughness: 0.1, metalness: 0.9, clearcoat: 1 });
  const skin = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.8 });
  const mats = [suit, dark, visor, skin];
  const body = new THREE.Group(); // everything above the hips moves together (bob, lean)
  g.add(body);
  const part = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number, parent: THREE.Object3D = body) => { const p = new THREE.Mesh(geo, m); p.position.set(x, y, z); p.castShadow = true; parent.add(p); return p; };
  part(new THREE.BoxGeometry(0.46, 0.62, 0.3), suit, 0, 1.18, 0); // torso
  const pack = part(new THREE.BoxGeometry(0.42, 0.55, 0.2), dark, 0, 1.2, 0.24); // backpack (life support), behind (+Z is behind when facing −Z)
  const helmet = part(new THREE.SphereGeometry(0.17, 20, 14), suit, 0, 1.66, 0);
  const shield = part(new THREE.SphereGeometry(0.13, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2), visor, 0, 1.67, -0.07); // visor, facing −Z
  shield.rotation.x = -Math.PI / 2;
  const head = part(new THREE.SphereGeometry(0.12, 16, 12), skin, 0, 1.64, 0);
  // Limbs pivot at the hip / shoulder: geometry shifted down so rotation swings them.
  const limb = (w: number, h: number, x: number, y: number, parent: THREE.Object3D) => {
    const pivot = new THREE.Group(); pivot.position.set(x, y, 0);
    const geo = new THREE.BoxGeometry(w, h, w); geo.translate(0, -h / 2, 0);
    const m = new THREE.Mesh(geo, suit); m.castShadow = true; pivot.add(m); parent.add(pivot); return pivot;
  };
  const legs = [limb(0.17, 0.86, -0.12, 0.87, g), limb(0.17, 0.86, 0.12, 0.87, g)];
  const arms = [limb(0.12, 0.6, -0.31, 1.45, body), limb(0.12, 0.6, 0.31, 1.45, body)];
  const look = (h: boolean) => { helmet.visible = h; shield.visible = h; pack.visible = h; head.visible = !h; };
  look(o.helmet ?? true);
  return {
    group: g,
    // M12 call (x, y, z, yaw, swing) is unchanged; M16 adds a posture and a time (s) for cyclic motions.
    pose(x: number, y: number, z: number, yaw: number, a: number, posture: Posture = "stand", time = 0) {
      let dy = 0, pitch = 0, bob = 0, legA: [number, number] = [a, -a], armA: [number, number] = [-a * 0.7, a * 0.7];
      switch (posture) {
        case "work": armA = [1.1 + 0.1 * Math.sin(time * 6), 1.1 - 0.1 * Math.sin(time * 6)]; break; // hands on a console
        case "run": { const s = 0.8 * Math.sin(time * 9); legA = [s, -s]; armA = [-s * 0.8, s * 0.8]; bob = 0.04 * Math.abs(Math.sin(time * 9)); break; }
        case "sit": dy = -0.42; legA = [Math.PI / 2, Math.PI / 2]; armA = [0.5, 0.5]; break;
        case "kneel": dy = -0.4; legA = [-1.2, -1.2]; armA = [1.3 + 0.25 * Math.sin(time * 5), 1.0 - 0.25 * Math.sin(time * 5)]; break; // working on a unit
        case "crouch": dy = -0.3; legA = [0.6, 0.6]; armA = [0.4, 0.4]; break;
        case "lie": dy = 0.55; pitch = -Math.PI / 2; legA = [0, 0]; armA = [0.1, 0.1]; break; // on a bunk, along the facing direction
      }
      g.position.set(x, y + dy, z); g.rotation.set(pitch, yaw, 0);
      body.position.y = bob;
      legs[0].rotation.x = legA[0]; legs[1].rotation.x = legA[1]; arms[0].rotation.x = armA[0]; arms[1].rotation.x = armA[1];
    },
    // M16: flight suit indoors (no helmet), spacesuit outside.
    setLook(o2: { suit?: string; helmet?: boolean }) { if (o2.suit) suit.color.set(o2.suit); if (o2.helmet !== undefined) look(o2.helmet); },
    dispose() { g.traverse((x) => (x as THREE.Mesh).geometry?.dispose()); mats.forEach((m) => m.dispose()); },
  };
}
