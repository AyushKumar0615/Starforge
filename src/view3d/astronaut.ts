import * as THREE from "three";

// ASTRONAUT AVATAR (M12): a simple suited figure for the third-person view (T while walking): white suit,
// life-support backpack, helmet with a gold visor, arms and legs that swing with the stride.
// Proportions are illustrative; it never collides or affects any check.

// Leg and arm swing (radians) for a distance walked and a stride frequency (from the gait).
export const swing = (walked: number, stride: number, moving: boolean) => (moving ? 0.5 * Math.sin(walked * Math.PI * stride) : 0);

export function makeAstronaut() {
  const g = new THREE.Group();
  g.name = "astronaut";
  const suit = new THREE.MeshStandardMaterial({ color: "#eef1f5", roughness: 0.7, metalness: 0 });
  const dark = new THREE.MeshStandardMaterial({ color: "#5b6472", roughness: 0.6, metalness: 0.3 });
  const visor = new THREE.MeshPhysicalMaterial({ color: "#d4a017", roughness: 0.1, metalness: 0.9, clearcoat: 1 });
  const mats = [suit, dark, visor];
  const part = (geo: THREE.BufferGeometry, m: THREE.Material, x: number, y: number, z: number) => { const o = new THREE.Mesh(geo, m); o.position.set(x, y, z); o.castShadow = true; g.add(o); return o; };
  part(new THREE.BoxGeometry(0.46, 0.62, 0.3), suit, 0, 1.18, 0); // torso
  part(new THREE.BoxGeometry(0.42, 0.55, 0.2), dark, 0, 1.2, 0.24); // backpack (life support), behind (+Z is behind when facing −Z)
  part(new THREE.SphereGeometry(0.17, 20, 14), suit, 0, 1.66, 0); // helmet
  part(new THREE.SphereGeometry(0.13, 20, 14, 0, Math.PI * 2, 0, Math.PI / 2), visor, 0, 1.67, -0.07).rotation.x = -Math.PI / 2; // visor, facing −Z
  // Limbs pivot at the hip / shoulder: geometry shifted down so rotation swings them.
  const limb = (w: number, h: number, x: number, y: number) => {
    const pivot = new THREE.Group(); pivot.position.set(x, y, 0);
    const geo = new THREE.BoxGeometry(w, h, w); geo.translate(0, -h / 2, 0);
    const m = new THREE.Mesh(geo, suit); m.castShadow = true; pivot.add(m); g.add(pivot); return pivot;
  };
  const legs = [limb(0.17, 0.86, -0.12, 0.87), limb(0.17, 0.86, 0.12, 0.87)];
  const arms = [limb(0.12, 0.6, -0.31, 1.45), limb(0.12, 0.6, 0.31, 1.45)];
  return {
    group: g,
    pose(x: number, y: number, z: number, yaw: number, a: number) {
      g.position.set(x, y, z); g.rotation.set(0, yaw, 0);
      legs[0].rotation.x = a; legs[1].rotation.x = -a; arms[0].rotation.x = -a * 0.7; arms[1].rotation.x = a * 0.7;
    },
    dispose() { g.traverse((o) => (o as THREE.Mesh).geometry?.dispose()); mats.forEach((m) => m.dispose()); },
  };
}
