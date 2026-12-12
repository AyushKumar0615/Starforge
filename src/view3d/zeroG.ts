import * as THREE from "three";
import { ceilingAt, isRound, rocketWall, type Hull } from "../domain/hull";
import type { HabitatScenario, Rect } from "../domain/types";
import { makeAstronaut } from "./astronaut";

// MICROGRAVITY (0 g) DRESSING for a hull marked `microgravity` (rocket stage, capsule). Illustrative only:
// nothing here changes a check. Two ideas a 1 g plan cannot show:
//  - wall-mounted stowage: a ring of lockers on the shell above the rooms of the top deck (Skylab carried a
//    ring of water tanks and lockers round the top of its forward compartment), and
//  - loose items that float in the free volume (cargo bags, a water globule, a laptop, food packs, a tool),
//    gently drifting and turning, plus one floating crew member.
// Scene coordinates of the ground frame: origin at the centre of the ground deck, X = plan x, Z = plan y, Y up.

export type ZeroGDeck = { id: string; elevation: number; clearHeight: number; zones: Rect[]; holes: Rect[] };
type Floater = { obj: THREE.Object3D; base: THREE.Vector3; phase: number; amp: number; spin: THREE.Vector3 };

// Deterministic pseudo-random numbers so the same layout always gets the same items.
function rng(seed: number) {
  let s = seed >>> 0 || 1;
  return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296);
}
const inside = (r: Rect, x: number, y: number, m = 0) => x > r.x - m && x < r.x + r.width + m && y > r.y - m && y < r.y + r.length + m;

// Free points: inside the shell (with a margin), not inside a room box or a floor hatch on that deck, and
// not crossing a deck. Pure, exported for tests.
export function freeSpots(h: Hull, W: number, L: number, decks: ZeroGDeck[], count: number, seed = 7): { x: number; y: number; z: number; deck: string }[] {
  if (!isRound(h) || !decks.length) return [];
  const rand = rng(seed), out: { x: number; y: number; z: number; deck: string }[] = [];
  const levels = [...decks].sort((a, b) => a.elevation - b.elevation);
  for (let tries = 0; tries < count * 60 && out.length < count; tries++) {
    const x = rand() * W, y = rand() * L, d = levels[Math.floor(rand() * levels.length)];
    const i = levels.indexOf(d), next = levels[i + 1];
    const roof = Math.min(ceilingAt(h, W, L, { x, y }), next ? next.elevation - 0.25 : Infinity) - 0.35;
    const lo = d.elevation + 0.5;
    if (!(roof > lo + 0.2)) continue;
    const z = lo + rand() * (roof - lo);
    if (Math.hypot(x - W / 2, y - L / 2) > h.diameter / 2 - 0.5) continue;
    if (z < d.elevation + d.clearHeight + 0.1 && d.zones.some((r) => inside(r, x, y, 0.15))) continue;
    if (d.holes.some((r) => inside(r, x, y, 0.3))) continue;
    if (out.some((p) => Math.hypot(p.x - x, p.y - y, p.z - z) < 0.7)) continue;
    out.push({ x, y, z, deck: d.id });
  }
  return out;
}

export class ZeroGScene {
  readonly group = new THREE.Group();
  private floaters: Floater[] = [];
  private key = "";
  private mats: THREE.Material[] = [];
  private crewDispose: (() => void) | null = null;
  constructor(private scene: THREE.Scene) {
    this.group.name = "zero-g";
    scene.add(this.group);
  }
  private mat(color: string, o: Partial<THREE.MeshStandardMaterialParameters> = {}) {
    const m = new THREE.MeshStandardMaterial({ color, roughness: 0.7, metalness: 0.1, ...o });
    this.mats.push(m);
    return m;
  }

  set(s: HabitatScenario, decks: ZeroGDeck[]) {
    const h = s.hull;
    const key = JSON.stringify([h, s.habitat.width, s.habitat.length, decks]);
    if (key === this.key) return;
    this.key = key;
    this.clear();
    if (!h?.microgravity || !isRound(h)) return;
    const { width: W, length: L } = s.habitat, R = h.diameter / 2;
    const at = (x: number, y: number, z: number) => new THREE.Vector3(x - W / 2, z, y - L / 2);

    // Wall-mounted lockers round the top deck of a rocket stage, above its rooms.
    const top = [...decks].sort((a, b) => b.elevation - a.elevation)[0];
    if (h.kind === "rocket" && top) {
      const y0 = top.elevation + top.clearHeight + 0.25, y1 = rocketWall(h) - 0.15;
      if (y1 - y0 > 0.6) {
        const n = Math.max(8, Math.round((2 * Math.PI * R) / 0.75)), depth = 0.4, hgt = y1 - y0;
        const body = this.mat("#c7ced8", { metalness: 0.35 }), door = this.mat("#9fb0c6", { metalness: 0.4 }), tank = this.mat("#e2e7ee", { metalness: 0.5, roughness: 0.4 });
        for (let i = 0; i < n; i++) {
          const a = (2 * Math.PI * (i + 0.5)) / n, w = 2 * Math.PI * (R - depth) / n - 0.06;
          const g = new THREE.Group();
          // Alternate lockers and water tanks, as on Skylab's ring.
          if (i % 3 === 2) {
            const c = new THREE.Mesh(new THREE.CylinderGeometry(depth / 2, depth / 2, hgt * 0.9, 16), tank);
            c.position.set(0, hgt / 2, 0);
            g.add(c);
          } else {
            const b = new THREE.Mesh(new THREE.BoxGeometry(w, hgt, depth), body);
            b.position.set(0, hgt / 2, 0);
            const f = new THREE.Mesh(new THREE.BoxGeometry(w * 0.86, hgt * 0.86, 0.02), door);
            f.position.set(0, hgt / 2, -depth / 2 - 0.01);
            g.add(b, f);
          }
          g.position.set((R - depth / 2 - 0.05) * Math.cos(a), y0, (R - depth / 2 - 0.05) * Math.sin(a));
          g.rotation.y = -a - Math.PI / 2;
          g.name = "zero-g:locker";
          g.userData.deck = top.id;
          this.group.add(g);
        }
      }
    }

    // Floating items in the free volume.
    const spots = freeSpots(h, W, L, decks, h.kind === "capsule" ? 6 : 18, Math.round(h.diameter * 100));
    const rand = rng(99);
    const kinds = [
      () => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.3, 0.35), this.mat("#e8dcc2", { roughness: 0.95 })); m.name = "cargo bag"; return m; },
      () => { const m = new THREE.Mesh(new THREE.SphereGeometry(0.11, 20, 14), this.mat("#7cc4ff", { transparent: true, opacity: 0.65, roughness: 0.05, metalness: 0 })); m.scale.set(1.15, 0.9, 1); m.name = "water globule"; return m; },
      () => { const g = new THREE.Group(); const base = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.02, 0.24), this.mat("#2b2f36")); const lid = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.22, 0.015), this.mat("#38bdf8", { emissive: "#0c4a6e", emissiveIntensity: 0.6 })); lid.position.set(0, 0.11, -0.12); lid.rotation.x = -0.3; g.add(base, lid); g.name = "laptop"; return g; },
      () => { const m = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.24, 0.04), this.mat("#f59e0b", { roughness: 0.6 })); m.name = "food pack"; return m; },
      () => { const m = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.3, 8), this.mat("#9ca3af", { metalness: 0.8, roughness: 0.3 })); m.name = "tool"; return m; },
    ];
    spots.forEach((p, i) => {
      const obj = kinds[i % kinds.length]();
      obj.rotation.set(rand() * 6, rand() * 6, rand() * 6);
      const base = at(p.x, p.y, p.z);
      obj.position.copy(base);
      obj.userData.deck = p.deck;
      obj.traverse((o) => { if ((o as THREE.Mesh).isMesh) (o as THREE.Mesh).castShadow = true; });
      this.group.add(obj);
      this.floaters.push({ obj, base, phase: rand() * Math.PI * 2, amp: 0.05 + rand() * 0.08, spin: new THREE.Vector3(rand() - 0.5, rand() - 0.5, rand() - 0.5).multiplyScalar(0.5) });
    });

    // One crew member floating head-down in the biggest free space (the top deck of a rocket stage).
    if (h.kind === "rocket" && spots.length) {
      const p = spots.reduce((b, q) => (q.z > b.z ? q : b), spots[0]);
      const fig = makeAstronaut({ helmet: false });
      this.crewDispose = fig.dispose;
      const crew = fig.group;
      crew.name = "zero-g:crew";
      crew.userData.deck = p.deck;
      const base = at(p.x, p.y, Math.max(p.z - 0.9, top ? top.elevation + top.clearHeight + 0.1 : p.z));
      crew.position.copy(base);
      crew.rotation.set(0.6, 0.8, 2.4);
      this.group.add(crew);
      this.floaters.push({ obj: crew, base, phase: 1, amp: 0.12, spin: new THREE.Vector3(0.02, 0.06, 0.02) });
    }
  }

  // Shows only the items of the storeys that are visible.
  showDecks(visible: (id: string) => boolean) {
    for (const o of this.group.children) o.visible = visible(o.userData.deck);
  }

  get active() { return this.floaters.length > 0; }

  // Gentle drift and tumble; `t` in seconds.
  animate(t: number, dt: number) {
    for (const f of this.floaters) {
      f.obj.position.set(f.base.x + Math.sin(t * 0.31 + f.phase) * f.amp, f.base.y + Math.sin(t * 0.47 + f.phase * 1.3) * f.amp, f.base.z + Math.cos(t * 0.27 + f.phase) * f.amp);
      f.obj.rotation.x += f.spin.x * dt; f.obj.rotation.y += f.spin.y * dt; f.obj.rotation.z += f.spin.z * dt;
    }
  }

  private clear() {
    this.crewDispose?.(); this.crewDispose = null;
    this.group.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.group.clear();
    this.floaters = [];
    this.mats.forEach((m) => m.dispose());
    this.mats = [];
  }
  dispose() {
    this.clear();
    this.scene.remove(this.group);
  }
}
