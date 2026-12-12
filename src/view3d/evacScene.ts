import * as THREE from "three";
import { agentAt, EXTRA_EXIT_ID, type DrillPlan } from "../domain/evacSim";
import { servedFloors } from "../domain/building";
import type { HabitatScenario, Point } from "../domain/types";
import { makeAstronaut } from "./astronaut";
import { toScene, type Vec3 } from "./coords";
import { routePose } from "./walker";

// EVACUATION DRILL LAYER (P0). Draws a DrillPlan (domain/evacSim.ts) in the 3D scene: crew figures walking
// their engine-computed routes, the routes themselves (green = normal, amber = rerouted by a hazard; the
// normal route of a rerouted room as a dashed red line), blocked exits and stairs (red), the what-if exit
// (cyan) and rooms whose crew cannot get out (red floor tint). Display only: every number is in the plan.

export const EVAC_COLORS = { route: "#22c55e", diverted: "#f59e0b", original: "#ef4444", blocked: "#ef4444", whatIf: "#22d3ee", stranded: "#ef4444" };
const SUIT: Record<string, string> = { waiting: "#e5e7eb", moving: "#f97316", queueing: "#facc15", out: "#22c55e", stranded: "#ef4444" };
const LIFT = 0.08; // m above the floor (above the normal route overlay)

type Fig = ReturnType<typeof makeAstronaut>;
type AgentObj = { beacon: THREE.Sprite; fig: Fig; pts: Vec3[]; len: number; start: Vec3; phase: string; walkedM: number };

function label(text: string, color: string): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 512; c.height = 96;
  const g = c.getContext("2d");
  if (g) {
    g.fillStyle = "rgba(8,12,20,0.82)"; g.fillRect(0, 0, 512, 96);
    g.strokeStyle = color; g.lineWidth = 6; g.strokeRect(3, 3, 506, 90);
    g.fillStyle = color; g.font = "bold 44px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, 256, 50);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(2.4, 0.45, 1);
  s.renderOrder = 10;
  return s;
}

let dot: THREE.CanvasTexture | null = null;
function beaconTexture() {
  if (dot) return dot;
  const c = document.createElement("canvas"); c.width = c.height = 64;
  const g = c.getContext("2d");
  if (g) { g.fillStyle = "#ffffff"; g.beginPath(); g.arc(32, 32, 26, 0, Math.PI * 2); g.fill(); g.lineWidth = 6; g.strokeStyle = "#111827"; g.stroke(); }
  dot = new THREE.CanvasTexture(c);
  return dot;
}

function tube(pts: Vec3[], color: string, radius: number, opacity = 0.95): THREE.Mesh | null {
  const v = pts.map((p) => new THREE.Vector3(p.x, p.y, p.z)).filter((p, i, a) => i === 0 || p.distanceTo(a[i - 1]) > 1e-4);
  if (v.length < 2) return null;
  const path = new THREE.CurvePath<THREE.Vector3>();
  for (let i = 1; i < v.length; i++) path.add(new THREE.LineCurve3(v[i - 1], v[i]));
  const m = new THREE.Mesh(new THREE.TubeGeometry(path, Math.min(400, v.length * 4), radius, 6, false), new THREE.MeshBasicMaterial({ color, transparent: true, opacity, depthTest: false, depthWrite: false }));
  m.renderOrder = 5; // drawn through walls and slabs ("x-ray"), so routes on every deck stay visible
  return m;
}

export class EvacScene {
  readonly group = new THREE.Group();
  private agents = new Map<string, AgentObj>();
  private statics = new THREE.Group();
  private pulse: THREE.Mesh[] = [];

  constructor(private scene: THREE.Scene) {
    this.group.name = "evacuation-drill";
    this.group.add(this.statics);
    scene.add(this.group);
  }

  // (Re)builds everything for a plan; y(floorId) is the world height of that storey's floor.
  setPlan(s: HabitatScenario, plan: DrillPlan, y: (floorId: string) => number, normalChains: Map<string, { floorId: string; points: Point[] }[]>) {
    this.clearStatics();
    const h = s.habitat;
    const at = (floorId: string, p: Point, lift = LIFT): Vec3 => toScene(h, p, y(floorId) + lift);
    const seen = new Set<string>();
    for (const ag of plan.agents) {
      if (!ag.legs.length || seen.has(ag.zoneId)) continue;
      seen.add(ag.zoneId);
      const pts = ag.legs.flatMap((l) => l.points.map((p) => at(l.floorId, p)));
      const t = tube(pts, ag.diverted ? EVAC_COLORS.diverted : EVAC_COLORS.route, 0.08, 0.85);
      if (t) this.statics.add(t);
      if (ag.diverted) {
        const old = normalChains.get(ag.zoneId);
        if (old?.length) {
          const g = new THREE.BufferGeometry().setFromPoints(old.flatMap((l) => l.points.map((p) => { const v = at(l.floorId, p, LIFT - 0.02); return new THREE.Vector3(v.x, v.y, v.z); })));
          const line = new THREE.Line(g, new THREE.LineDashedMaterial({ color: EVAC_COLORS.original, dashSize: 0.3, gapSize: 0.2, transparent: true, opacity: 0.8 }));
          line.computeLineDistances();
          this.statics.add(line);
        }
      }
    }
    // Exits: blocked (red barrier + label), what-if (cyan frame + label), open (green label).
    const exits = [...s.exits, ...plan.scenario.exits.filter((e) => e.id === EXTRA_EXIT_ID)];
    for (const e of exits) {
      const use = plan.exitUse.find((u) => u.id === e.id);
      const blocked = !!use?.blocked, whatIf = e.id === EXTRA_EXIT_ID;
      const p = at("ground", e.position, 0);
      const color = blocked ? EVAC_COLORS.blocked : whatIf ? EVAC_COLORS.whatIf : EVAC_COLORS.route;
      const post = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.6, e.width), 2.1, Math.max(0.6, e.width)), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: blocked ? 0.45 : 0.22, depthWrite: false }));
      post.position.set(p.x, p.y + 1.05, p.z);
      this.statics.add(post);
      if (blocked) this.pulse.push(post);
      const l = label(`${use?.label ?? "Exit"}${blocked ? " · BLOCKED" : whatIf ? " · WHAT-IF" : ""}`, color);
      l.position.set(p.x, p.y + 2.6, p.z);
      this.statics.add(l);
    }
    // Blocked stairs and ladders: a red box over the footprint on every storey they serve.
    for (const c of s.building?.connections ?? []) {
      if (!plan.scenario.building?.connections.some((k) => k.id === c.id && k.kind === "shaft" && c.kind !== "shaft")) continue;
      for (const f of servedFloors(s, c)) {
        const v = at(f.id, { x: c.rect.x + c.rect.width / 2, y: c.rect.y + c.rect.length / 2 }, 0);
        const b = new THREE.Mesh(new THREE.BoxGeometry(c.rect.width, 2.2, c.rect.length), new THREE.MeshBasicMaterial({ color: EVAC_COLORS.blocked, transparent: true, opacity: 0.4, depthWrite: false }));
        b.position.set(v.x, v.y + 1.1, v.z);
        this.statics.add(b); this.pulse.push(b);
      }
      const top = servedFloors(s, c).slice(-1)[0];
      if (top) { const v = at(top.id, { x: c.rect.x + c.rect.width / 2, y: c.rect.y + c.rect.length / 2 }, 0); const l = label(`${c.name} · BLOCKED`, EVAC_COLORS.blocked); l.position.set(v.x, v.y + 2.8, v.z); this.statics.add(l); }
    }
    // Rooms with no way out: red floor tint.
    for (const zid of plan.strandedZones) {
      const ag = plan.agents.find((a) => a.zoneId === zid);
      const z = [...s.zones, ...(s.building?.floors.flatMap((f) => f.zones) ?? [])].find((q) => q.id === zid);
      if (!z) continue;
      const fid = ag?.floorId ?? (s.zones.some((q) => q.id === zid) ? "ground" : s.building?.floors.find((f) => f.zones.some((q) => q.id === zid))?.id ?? "ground");
      const c = at(fid, { x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 }, 0.1);
      const m = new THREE.Mesh(new THREE.PlaneGeometry(z.rect.width, z.rect.length).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: EVAC_COLORS.stranded, transparent: true, opacity: 0.35, depthWrite: false }));
      m.position.set(c.x, c.y, c.z);
      this.statics.add(m); this.pulse.push(m);
    }
    // Crew figures (kept across rebuilds when the crew is the same).
    const ids = new Set(plan.agents.map((a) => a.id));
    for (const [id, o] of this.agents) if (!ids.has(id)) { o.fig.group.removeFromParent(); o.fig.dispose(); o.beacon.removeFromParent(); o.beacon.material.dispose(); this.agents.delete(id); }
    for (const ag of plan.agents) {
      let o = this.agents.get(ag.id);
      if (!o) {
        const fig = makeAstronaut({ suit: SUIT.waiting, trim: "#1f2937", helmet: false });
        fig.group.traverse((x) => { x.userData.evacCrew = ag.id; (x as THREE.Mesh).castShadow = false; });
        this.group.add(fig.group);
        // A coloured beacon over the head, visible through walls (status colour).
        const beacon = new THREE.Sprite(new THREE.SpriteMaterial({ map: beaconTexture(), color: SUIT.waiting, depthTest: false, transparent: true }));
        beacon.scale.set(0.32, 0.32, 1); beacon.renderOrder = 11;
        this.group.add(beacon);
        o = { beacon, fig, pts: [], len: 0, start: { x: 0, y: 0, z: 0 }, phase: "", walkedM: 0 };
        this.agents.set(ag.id, o);
      }
      o.start = at(ag.floorId, ag.start, 0);
      o.pts = ag.legs.flatMap((l) => l.points.map((p) => at(l.floorId, p, 0)));
      o.len = o.pts.reduce((n, p, i) => (i ? n + Math.hypot(p.x - o!.pts[i - 1].x, p.y - o!.pts[i - 1].y, p.z - o!.pts[i - 1].z) : 0), 0);
      o.phase = "";
    }
  }

  // Poses every figure for drill time t (s after the alarm). `clock` drives the warning pulse.
  update(plan: DrillPlan, t: number, clock: number) {
    for (const ag of plan.agents) {
      const o = this.agents.get(ag.id);
      if (!o) continue;
      const { phase, frac } = agentAt(ag, t);
      if (phase !== o.phase) { o.fig.setLook({ suit: SUIT[phase] }); (o.beacon.material as THREE.SpriteMaterial).color.set(SUIT[phase]); o.phase = phase; }
      o.fig.group.visible = o.beacon.visible = phase !== "out";
      if (phase === "out") continue;
      const place = (x: number, y: number, z: number) => o!.beacon.position.set(x, y + 2.15, z);
      if (phase === "waiting" || phase === "stranded" || o.pts.length < 2) {
        const first = o.pts[1] ?? o.pts[0];
        const yaw = first ? Math.atan2(-(first.x - o.start.x), -(first.z - o.start.z)) : 0;
        o.fig.pose(o.start.x, o.start.y, o.start.z, yaw, 0, "stand", clock);
        place(o.start.x, o.start.y, o.start.z);
        continue;
      }
      const d = frac * o.len;
      const p = routePose(o.pts, d);
      const moving = phase === "moving";
      o.fig.pose(p.x, p.y, p.z, p.yaw, 0, moving ? "run" : "stand", clock + ag.startS);
      place(p.x, p.y, p.z);
    }
    const k = 0.3 + 0.2 * (1 + Math.sin(clock * 5)) / 2;
    for (const m of this.pulse) (m.material as THREE.MeshBasicMaterial).opacity = k;
  }

  private clearStatics() {
    for (const o of [...this.statics.children]) {
      o.removeFromParent();
      o.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); const mat = m.material as THREE.Material & { map?: THREE.Texture }; mat?.map?.dispose(); mat?.dispose?.(); });
    }
    this.pulse = [];
  }

  dispose() {
    this.clearStatics();
    for (const o of this.agents.values()) { o.fig.dispose(); o.beacon.material.dispose(); }
    this.agents.clear();
    this.scene.remove(this.group);
  }
}
