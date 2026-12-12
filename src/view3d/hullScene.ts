import * as THREE from "three";
import { mergeGeometries } from "three/examples/jsm/utils/BufferGeometryUtils.js";
import { exitWall } from "../domain/egress";
import { axisHeight, bulkheads, capHeightAt, capsuleHeight, capsuleTop, inflatableWall, isTube, noseRise, rocketWall, type Hull } from "../domain/hull";
import type { HabitatScenario } from "../domain/types";

// CURVED HULL in 3D (schematic). Builds the pressure shell of a cylinder module, linked modules, an
// inflatable or a dome as a set of panels ("sectors"), each with an outward normal, so the view can cut
// away the panels facing the camera (cutaway), drop the top panels (interior) or fade the shell
// (transparent), like the box hull. Frames/ribs are drawn on the outside. Ground frame scene coordinates:
// origin at the centre of the ground deck, X = plan x, Z = plan y, Y up.

type Sector = { obj: THREE.Object3D; n: THREE.Vector3; c: THREE.Vector3; roof: boolean };
export type HullView = { floor: boolean; shell: boolean; roof: boolean; structure: boolean; cutaway: boolean; opacity: number | null; clip: THREE.Plane[]; cutY: number | null };

const DOOR_H = 2.0;

// A parametric surface patch over [u0,u1] × [v0,v1]; quads whose centre `skip` accepts are left out (openings).
function patch(f: (u: number, v: number) => THREE.Vector3, u0: number, u1: number, v0: number, v1: number, nu: number, nv: number, skip?: (p: THREE.Vector3) => boolean): THREE.BufferGeometry {
  const pos: number[] = [];
  const at = (i: number, j: number) => f(u0 + ((u1 - u0) * i) / nu, v0 + ((v1 - v0) * j) / nv);
  for (let i = 0; i < nu; i++)
    for (let j = 0; j < nv; j++) {
      const a = at(i, j), b = at(i + 1, j), c = at(i + 1, j + 1), d = at(i, j + 1);
      if (skip && skip(f(u0 + ((u1 - u0) * (i + 0.5)) / nu, v0 + ((v1 - v0) * (j + 0.5)) / nv))) continue;
      pos.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z, a.x, a.y, a.z, c.x, c.y, c.z, d.x, d.y, d.z);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}
const tube = (pts: THREE.Vector3[], r = 0.05) => new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts), Math.max(4, pts.length * 2), r, 5, false);
const arc = (f: (t: number) => THREE.Vector3, t0: number, t1: number, n = 12) => Array.from({ length: n + 1 }, (_, i) => f(t0 + ((t1 - t0) * i) / n));

export class HullScene {
  readonly group = new THREE.Group();
  // Round decks (floor discs with stair openings): one per storey, outside `group` so they stay visible in
  // the exploded view, where the shell itself is hidden.
  readonly decks = new THREE.Group();
  private deckKey = "";
  private deckMat = new THREE.MeshStandardMaterial({ color: "#3b4558", roughness: 0.8, metalness: 0.2 });
  private sectors: Sector[] = [];
  private bulk: THREE.Mesh[] = [];
  private ribs: THREE.Object3D[] = [];
  private key = "";
  private shellMat: THREE.MeshStandardMaterial;
  private bulkMat: THREE.MeshStandardMaterial;
  private ribMat = new THREE.MeshStandardMaterial({ color: "#7d8ba1", roughness: 0.5, metalness: 0.6 });
  constructor(private scene: THREE.Scene) {
    this.group.name = "curved-hull";
    this.shellMat = new THREE.MeshStandardMaterial({ color: "#c9d2e0", roughness: 0.55, metalness: 0.25, side: THREE.DoubleSide });
    this.bulkMat = new THREE.MeshStandardMaterial({ color: "#b8c3d4", roughness: 0.6, metalness: 0.3, side: THREE.DoubleSide });
    this.decks.name = "round-decks";
    scene.add(this.group, this.decks);
  }

  // Floor discs for round hulls. `y` = world height of each storey's floor; holes = stair/ladder openings.
  setDecks(s: HabitatScenario, decks: { id: string; y: number; width: number; length: number; holes: { x: number; y: number; width: number; length: number }[]; visible: boolean }[]) {
    const h = s.hull;
    const list = h && !isTube(h) ? decks : [];
    const key = JSON.stringify([s.habitat.width, s.habitat.length, list.map((d) => [d.width, d.length, d.holes])]);
    if (key !== this.deckKey) {
      this.deckKey = key;
      this.decks.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
      this.decks.clear();
      const { width: GW, length: GL } = s.habitat;
      for (const d of list) {
        // Shape coordinates: x = plan x − W/2, y = −(plan y − L/2) (the shape is laid flat below).
        const shape = new THREE.Shape().absellipse(d.width / 2 - GW / 2, -(d.length / 2 - GL / 2), d.width / 2, d.length / 2, 0, Math.PI * 2, false, 0);
        for (const r of d.holes) {
          const x0 = r.x - GW / 2, x1 = x0 + r.width, y0 = -(r.y - GL / 2), y1 = y0 - r.length;
          shape.holes.push(new THREE.Path().moveTo(x0, y0).lineTo(x0, y1).lineTo(x1, y1).lineTo(x1, y0).lineTo(x0, y0));
        }
        const g = new THREE.ExtrudeGeometry(shape, { depth: 0.2, bevelEnabled: false, curveSegments: 48 });
        g.rotateX(-Math.PI / 2); g.translate(0, -0.2, 0);
        const m = new THREE.Mesh(g, this.deckMat);
        m.name = `deck:${d.id}`; m.receiveShadow = true; m.castShadow = true;
        this.decks.add(m);
      }
    }
    for (const d of list) { const m = this.decks.getObjectByName(`deck:${d.id}`); if (m) { m.position.y = d.y; m.visible = d.visible; } }
  }

  // Rebuilds only when the hull, the deck or the exits change.
  set(s: HabitatScenario, decks: number[]) {
    const h = s.hull;
    const key = JSON.stringify([h, s.habitat.width, s.habitat.length, s.exits, decks]);
    if (key === this.key) return;
    this.key = key;
    this.clear();
    if (!h) return;
    this.shellMat.color.set(h.kind === "inflatable" ? "#ece7dc" : h.kind === "rocket" ? "#eef1f4" : h.kind === "capsule" ? "#dfe3e8" : "#c9d2e0");
    this.shellMat.roughness = h.kind === "inflatable" ? 0.9 : 0.55;
    this.shellMat.metalness = h.kind === "inflatable" ? 0 : 0.25;
    if (isTube(h)) this.buildTube(s, h);
    else this.buildRound(s, h, decks);
  }

  private add(geo: THREE.BufferGeometry, n: THREE.Vector3, c: THREE.Vector3, roof: boolean, ribs: THREE.BufferGeometry[]) {
    const g = new THREE.Group();
    const m = new THREE.Mesh(geo, this.shellMat);
    m.receiveShadow = true;
    g.add(m);
    if (ribs.length) { const r = new THREE.Mesh(mergeGeometries(ribs), this.ribMat); r.userData.rib = true; g.add(r); ribs.forEach((x) => x.dispose()); this.ribs.push(r); }
    this.group.add(g);
    this.sectors.push({ obj: g, n: n.normalize(), c, roof });
  }

  // Horizontal cylinder(s) along X; flat deck at Y = 0 spanning the chord; end caps and bulkheads.
  private buildTube(s: HabitatScenario, h: Hull) {
    const { width: W, length: L } = s.habitat, R = h.diameter / 2, ay = axisHeight(h, L);
    const b = bulkheads(h, W, L);
    const joints = [0, ...b.xs, W];
    const N = 24;
    // Openings for an exit in a side wall (north/south): quads near the exit below door height.
    const sideExits = s.exits.filter((e) => ["north", "south"].includes(exitWall(e, W, L))).map((e) => ({ x: e.position.x - W / 2, z: e.position.y - L / 2, w: e.width }));
    const skip = (p: THREE.Vector3) => sideExits.some((e) => Math.abs(p.x - e.x) < e.w / 2 && Math.sign(p.z) === Math.sign(e.z) && p.y > -0.05 && p.y < DOOR_H);
    for (let m = 0; m < joints.length - 1; m++) {
      const xa = joints[m] - W / 2, xb = joints[m + 1] - W / 2;
      const nx = Math.max(2, Math.ceil((xb - xa) / 0.5));
      const ribXs: number[] = [];
      for (let x = xa; x <= xb + 1e-6; x += Math.max(1, (xb - xa) / Math.max(1, Math.round((xb - xa) / 1.5)))) ribXs.push(x);
      for (let k = 0; k < N; k++) {
        const p0 = (2 * Math.PI * k) / N, p1 = (2 * Math.PI * (k + 1)) / N, pm = (p0 + p1) / 2;
        const f = (u: number, v: number) => new THREE.Vector3(u, ay + R * Math.sin(v), R * Math.cos(v));
        const geo = patch(f, xa, xb, p0, p1, nx, 3, skip);
        const ribs = ribXs.map((x) => tube(arc((t) => new THREE.Vector3(x, ay + (R + 0.04) * Math.sin(t), (R + 0.04) * Math.cos(t)), p0, p1, 4), m === 0 && x === xa ? 0.07 : 0.045));
        this.add(geo, new THREE.Vector3(0, Math.sin(pm), Math.cos(pm)), new THREE.Vector3((xa + xb) / 2, ay + R * Math.sin(pm), R * Math.cos(pm)), Math.sin(pm) > 0.7, ribs);
      }
      // End caps (outer ends of the string) with the exit hatch cut out when the exit is on that end.
      for (const [x, end] of [[xa, m === 0], [xb, m === joints.length - 2]] as const) {
        if (!end) continue;
        const wall = x < 0 ? "west" : "east";
        const e = s.exits.find((q) => exitWall(q, W, L) === wall);
        const shape = new THREE.Shape().absarc(0, 0, R, 0, Math.PI * 2, false);
        if (e) { const z0 = e.position.y - L / 2 - e.width / 2; shape.holes.push(new THREE.Path().moveTo(z0, -ay).lineTo(z0 + e.width, -ay).lineTo(z0 + e.width, -ay + DOOR_H).lineTo(z0, -ay + DOOR_H).lineTo(z0, -ay)); }
        const g = new THREE.ShapeGeometry(shape, 32);
        g.rotateY(Math.PI / 2); // shape x → scene −z, shape y → scene y
        g.scale(1, 1, -1); // so shape x → scene +z (plan y grows south)
        g.translate(x, ay, 0);
        const ring = tube(arc((t) => new THREE.Vector3(x, ay + (R + 0.05) * Math.sin(t), (R + 0.05) * Math.cos(t)), 0, Math.PI * 2, 48), 0.08);
        this.add(g, new THREE.Vector3(Math.sign(x) || -1, 0, 0), new THREE.Vector3(x, ay, 0), false, [ring]);
      }
    }
    // Bulkheads between modules: a disc with the hatch cut out (clipped at the room-wall height in cutaway).
    for (const bx of b.xs) {
      const x = bx - W / 2, hw = (b.hatch[1] - b.hatch[0]) / 2;
      const shape = new THREE.Shape().absarc(0, 0, R, 0, Math.PI * 2, false);
      shape.holes.push(new THREE.Path().moveTo(-hw, -ay).lineTo(hw, -ay).lineTo(hw, -ay + 1.9).lineTo(-hw, -ay + 1.9).lineTo(-hw, -ay));
      const g = new THREE.ShapeGeometry(shape, 32);
      g.rotateY(Math.PI / 2); g.scale(1, 1, -1); g.translate(x, ay, 0);
      const m = new THREE.Mesh(g, this.bulkMat);
      m.name = "bulkhead";
      this.group.add(m);
      this.bulk.push(m);
      const frame = new THREE.Mesh(mergeGeometries([
        tube([new THREE.Vector3(x, 0, -hw), new THREE.Vector3(x, 1.9, -hw)], 0.05), tube([new THREE.Vector3(x, 0, hw), new THREE.Vector3(x, 1.9, hw)], 0.05),
        tube([new THREE.Vector3(x, 1.9, -hw), new THREE.Vector3(x, 1.9, hw)], 0.05),
      ]), new THREE.MeshStandardMaterial({ color: "#fbbf24", roughness: 0.5, metalness: 0.3 }));
      frame.name = "hatch-frame";
      this.group.add(frame);
    }
  }

  // Inflatable (vertical cylinder with a shallow cap) or dome: azimuth sectors; the exit opening is cut out.
  private buildRound(s: HabitatScenario, h: Hull, decks: number[]) {
    const { width: W, length: L } = s.habitat, R = h.diameter / 2, N = 16;
    const exits = s.exits.map((e) => ({ a: Math.atan2(e.position.y - L / 2, e.position.x - W / 2), w: e.width }));
    const angDist = (a: number, b: number) => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));
    const skip = (p: THREE.Vector3) => p.y > -0.05 && p.y < DOOR_H && exits.some((e) => angDist(Math.atan2(p.z, p.x), e.a) * R < e.w / 2 + 0.05);
    if (h.kind === "rocket") { this.buildRocket(h, decks, skip); return; }
    if (h.kind === "capsule") { this.buildCapsule(h, skip); return; }
    if (h.kind === "inflatable") {
      const top = inflatableWall(h), k = top + capHeightAt(h, 0) - top;
      const hoops = [0, ...decks.filter((y) => y > 0.1 && y < top - 0.1), top];
      for (let i = 0; i < N; i++) {
        const t0 = (2 * Math.PI * i) / N, t1 = (2 * Math.PI * (i + 1)) / N, tm = (t0 + t1) / 2;
        const wall = patch((u, v) => new THREE.Vector3(R * Math.cos(u), v, R * Math.sin(u)), t0, t1, -0.2, top, 6, Math.ceil(top / 0.25), skip);
        const ribs = [
          ...hoops.map((y) => tube(arc((t) => new THREE.Vector3((R + 0.04) * Math.cos(t), y, (R + 0.04) * Math.sin(t)), t0, t1, 4), 0.05)),
          tube([new THREE.Vector3((R + 0.04) * Math.cos(t0), 0, (R + 0.04) * Math.sin(t0)), new THREE.Vector3((R + 0.04) * Math.cos(t0), top, (R + 0.04) * Math.sin(t0))], 0.035),
        ];
        this.add(wall, new THREE.Vector3(Math.cos(tm), 0, Math.sin(tm)), new THREE.Vector3(R * Math.cos(tm), top / 2, R * Math.sin(tm)), false, ribs);
        const cap = patch((u, v) => new THREE.Vector3(v * Math.cos(u), top + capHeightAt(h, v), v * Math.sin(u)), t0, t1, R, 0.01, 6, 6);
        const strap = tube(arc((v) => new THREE.Vector3((v + 0.03) * Math.cos(t0), top + capHeightAt(h, v) + 0.03, (v + 0.03) * Math.sin(t0)), R, 0, 8), 0.035);
        this.add(cap, new THREE.Vector3(Math.cos(tm) * 0.4, 1, Math.sin(tm) * 0.4), new THREE.Vector3(R * 0.6 * Math.cos(tm), top + k * 0.6, R * 0.6 * Math.sin(tm)), true, [strap]);
      }
      return;
    }
    // Dome: 16 azimuth × 3 latitude bands; the top band counts as roof.
    const bands = [0, Math.PI / 6, Math.PI / 3, Math.PI / 2];
    for (let i = 0; i < N; i++)
      for (let b = 0; b < 3; b++) {
        const t0 = (2 * Math.PI * i) / N, t1 = (2 * Math.PI * (i + 1)) / N, tm = (t0 + t1) / 2, l0 = bands[b], l1 = bands[b + 1], lm = (l0 + l1) / 2;
        const f = (u: number, v: number) => new THREE.Vector3(R * Math.cos(v) * Math.cos(u), R * Math.sin(v), R * Math.cos(v) * Math.sin(u));
        const geo = patch(f, t0, t1, l0, l1, 6, 6, b === 0 ? skip : undefined);
        const rr = R + 0.04;
        const ribs = [
          tube(arc((v) => new THREE.Vector3(rr * Math.cos(v) * Math.cos(t0), rr * Math.sin(v), rr * Math.cos(v) * Math.sin(t0)), l0, l1, 6), 0.05),
          tube(arc((u) => new THREE.Vector3(rr * Math.cos(l0) * Math.cos(u), rr * Math.sin(l0), rr * Math.cos(l0) * Math.sin(u)), t0, t1, 4), b === 0 ? 0.08 : 0.045),
        ];
        this.add(geo, new THREE.Vector3(Math.cos(lm) * Math.cos(tm), Math.sin(lm), Math.cos(lm) * Math.sin(tm)), f(tm, lm), b === 2, ribs);
      }
  }

  // Rocket stage (Skylab-style): upright barrel, ellipsoidal forward dome on top, and below the lowest deck
  // the aft dome of the old propellant tank inside a skirt, so it reads as a rocket section.
  private buildRocket(h: Hull, decks: number[], skip: (p: THREE.Vector3) => boolean) {
    const R = h.diameter / 2, N = 16, top = rocketWall(h), k = noseRise(h), aft = -0.2, skirt = aft - k - 0.6;
    const hoops = [0, ...decks.filter((y) => y > 0.1 && y < top - 0.1), top];
    const dark = new THREE.MeshStandardMaterial({ color: "#2b3442", roughness: 0.6, metalness: 0.4 });
    for (let i = 0; i < N; i++) {
      const t0 = (2 * Math.PI * i) / N, t1 = (2 * Math.PI * (i + 1)) / N, tm = (t0 + t1) / 2;
      const wall = patch((u, v) => new THREE.Vector3(R * Math.cos(u), v, R * Math.sin(u)), t0, t1, skirt, top, 6, Math.ceil((top - skirt) / 0.25), skip);
      const rr = R + 0.04;
      const ribs = [
        ...hoops.map((y) => tube(arc((t) => new THREE.Vector3(rr * Math.cos(t), y, rr * Math.sin(t)), t0, t1, 4), 0.05)),
        tube(arc((t) => new THREE.Vector3(rr * Math.cos(t), skirt, rr * Math.sin(t)), t0, t1, 4), 0.09),
        tube([new THREE.Vector3(rr * Math.cos(t0), skirt, rr * Math.sin(t0)), new THREE.Vector3(rr * Math.cos(t0), top, rr * Math.sin(t0))], 0.035),
      ];
      this.add(wall, new THREE.Vector3(Math.cos(tm), 0, Math.sin(tm)), new THREE.Vector3(R * Math.cos(tm), (top + skirt) / 2, R * Math.sin(tm)), false, ribs);
      const nose = patch((u, v) => new THREE.Vector3(v * Math.cos(u), top + k * Math.sqrt(Math.max(0, 1 - (v / R) ** 2)), v * Math.sin(u)), t0, t1, R, 0.01, 6, 8);
      this.add(nose, new THREE.Vector3(Math.cos(tm) * 0.4, 1, Math.sin(tm) * 0.4), new THREE.Vector3(R * 0.6 * Math.cos(tm), top + k * 0.7, R * 0.6 * Math.sin(tm)), true, []);
    }
    // Aft dome (old tank bulkhead) under the lowest deck, and a docking port on the nose.
    const dome = new THREE.Mesh(new THREE.SphereGeometry(R * 0.99, 32, 12, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2), dark);
    dome.scale.set(1, k / R, 1); dome.position.y = aft; dome.name = "aft-dome";
    const port = new THREE.Mesh(new THREE.CylinderGeometry(0.55, 0.65, 0.7, 24), this.ribMat);
    port.position.y = top + k + 0.3; port.name = "docking-port";
    const g = new THREE.Group(); g.add(dome, port);
    this.group.add(g);
    this.sectors.push({ obj: port, n: new THREE.Vector3(0, 1, 0), c: port.position.clone(), roof: true });
  }

  // Crew capsule: a cone from the deck to its flat top, a heat shield under the deck.
  private buildCapsule(h: Hull, skip: (p: THREE.Vector3) => boolean) {
    const R = h.diameter / 2, N = 16, H = capsuleHeight(h), rt = capsuleTop(h);
    const rAt = (y: number) => R - ((R - rt) * Math.max(0, y)) / H;
    for (let i = 0; i < N; i++) {
      const t0 = (2 * Math.PI * i) / N, t1 = (2 * Math.PI * (i + 1)) / N, tm = (t0 + t1) / 2;
      const cone = patch((u, v) => new THREE.Vector3(rAt(v) * Math.cos(u), v, rAt(v) * Math.sin(u)), t0, t1, -0.2, H, 4, Math.ceil(H / 0.25), skip);
      const slope = (R - rt) / H;
      const ribs = [tube([new THREE.Vector3((R + 0.04) * Math.cos(t0), -0.2, (R + 0.04) * Math.sin(t0)), new THREE.Vector3((rt + 0.04) * Math.cos(t0), H, (rt + 0.04) * Math.sin(t0))], 0.035)];
      this.add(cone, new THREE.Vector3(Math.cos(tm), slope, Math.sin(tm)), new THREE.Vector3(rAt(H / 2) * Math.cos(tm), H / 2, rAt(H / 2) * Math.sin(tm)), false, ribs);
    }
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(rt, rt, 0.12, 32), this.shellMat);
    lid.position.y = H + 0.06;
    this.add(new THREE.BufferGeometry(), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, H, 0), true, []);
    this.sectors[this.sectors.length - 1].obj.add(lid);
    const shield = new THREE.Mesh(new THREE.CylinderGeometry(R + 0.12, R * 0.95, 0.35, 40), new THREE.MeshStandardMaterial({ color: "#5b4636", roughness: 0.9 }));
    shield.position.y = -0.4; shield.name = "heat-shield";
    this.group.add(shield);
  }

  // Per frame: which panels show, opacity and clipping (section plane, and the cut at room-wall height).
  update(camera: THREE.Vector3, v: HullView) {
    const local = camera.clone().sub(this.group.position);
    for (const s of this.sectors) {
      const flat = new THREE.Vector2(s.n.x, s.n.z), to = new THREE.Vector2(local.x - s.c.x, local.z - s.c.z);
      const facing = flat.length() > 0.3 && flat.normalize().dot(to.normalize()) > 0.05;
      s.obj.visible = v.shell && !(v.cutaway && (facing || s.roof)) && !(!v.roof && s.roof);
    }
    for (const r of this.ribs) r.visible = v.structure;
    const want = v.opacity ?? 1, transparent = v.opacity !== null;
    for (const m of [this.shellMat, this.bulkMat]) if (m.opacity !== want || m.transparent !== transparent) { m.opacity = want; m.transparent = transparent; m.depthWrite = !transparent; m.needsUpdate = true; }
    const cut = v.cutY !== null ? [new THREE.Plane(new THREE.Vector3(0, -1, 0), v.cutY + this.group.position.y)] : [];
    const setClip = (m: THREE.Material, planes: THREE.Plane[]) => { if (m.clippingPlanes?.length !== planes.length || planes.some((p, i) => !m.clippingPlanes![i].equals(p))) { m.clippingPlanes = planes; m.needsUpdate = true; } };
    setClip(this.shellMat, v.clip); setClip(this.ribMat, v.clip); setClip(this.bulkMat, [...v.clip, ...cut]);
    for (const b of this.bulk) b.visible = v.shell;
    this.decks.visible = v.floor;
    setClip(this.deckMat, v.clip);
  }

  cutHeight = 2.6; // m above the ground deck: bulkheads are cut here in cutaway/interior views
  private clear() {
    this.group.traverse((o) => { (o as THREE.Mesh).geometry?.dispose(); if (["hatch-frame", "aft-dome", "heat-shield"].includes(o.name)) ((o as THREE.Mesh).material as THREE.Material).dispose(); });
    this.group.clear();
    this.sectors = []; this.bulk = []; this.ribs = [];
  }
  dispose() {
    this.clear();
    this.decks.traverse((o) => (o as THREE.Mesh).geometry?.dispose());
    this.shellMat.dispose(); this.bulkMat.dispose(); this.ribMat.dispose(); this.deckMat.dispose();
    this.scene.remove(this.group, this.decks);
  }
}
