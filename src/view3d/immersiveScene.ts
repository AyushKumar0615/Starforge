import * as THREE from "three";
import { floorsOf, GROUND_ID } from "../domain/building";
import type { HabitatScenario } from "../domain/types";
import type { Activity, Role } from "../mission/crew";
import type { NodeValues } from "../sim/atmosphere";
import type { LsState } from "../sim/lifeSupport";
import { nodeStatus, type NodeValues as NV } from "../sim/atmosphere";
import type { Status } from "../sim/lifeSupport";
import { makeAstronaut } from "./astronaut";
import { fromScene, toScene } from "./coords";
import { ROUTE_BUDGET_MS, Router } from "./crewNav";
import {
  AIRLOCK, airlocks, airlockSpot, along, antennaAim, antennaSpot, crewPath, equipmentUnits, hazeOpacity, healthColor, pathLength, POSTURE, quantise, ROLE_COLOR, roomPanels, smokeOpacity,
  solarTilt, spinning, STATE_COLOR, streamDensity, streamSpeed, unitStatus, ventPoint, PANEL, type PlanPoint, type RoomPanel, type Unit,
} from "./immersive";
import { withDetail } from "./materials";
import { airlockDetail, antenna, batteryBank, interiorUnit, panelGeometry, radiator, solarArray, unitMaterials } from "./models";
import type { NavWorld } from "./navigation";
import type { Surroundings } from "./environment";

// IMMERSIVE LAYER (M16): Three.js objects for the pure descriptions in immersive.ts. Everything is rebuilt
// only when its inputs change (keys), and animated by `animate(dt, time)`, which the 3D view calls from one
// animation loop while the layer is shown. Objects live in the storey groups, so view modes, exploded views,
// storey visibility and the section plane apply to them as to the architecture.

export type CrewInput = { id: string; name: string; role: Role; activity: Activity; health: number; fatigue: number; outside: boolean; room: string | null; floorId: string; x: number; y: number };
export type FlowInput = { kind: "door" | "stair" | "shaft" | "airlock"; open: boolean; q: number; dir: number; a: PlanPoint; b: PlanPoint; via: PlanPoint[] };
export type ImmersiveData = {
  scenario: HabitatScenario; ls: LsState | null; generationKW: number; batteryFrac: number; sunDir: { x: number; y: number };
  repairs: { target: string; progress: number }[];
  rooms: { zoneId: string | null; floorId: string; values: NodeValues; isolated: boolean; status?: Status }[] | null;
  flows: FlowInput[]; crew: CrewInput[];
  fire: { zoneId: string; floorId: string; x: number; y: number } | null;
  breach: { floorId: string; x: number; y: number; kPa: number } | null;
  smokeFallback: string | null; // non-room-level missions: the burning room fills with smoke
  presentation?: boolean;
  hiddenExterior?: ReadonlySet<string>;
  fx?: boolean; // M18 layer: smoke and low-pressure haze (default shown)
  wallHeight: number;
  surroundings?: Surroundings; overall?: Status; // M17: antenna aim; panel screens when there is no room-level data
};
type Floors = Map<string, { group: THREE.Group }>;
const disposeTree = (o: THREE.Object3D) => { o.parent?.remove(o); o.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); const mat = m.material as THREE.Material | THREE.Material[] | undefined; (Array.isArray(mat) ? mat : mat ? [mat] : []).forEach((q) => q.dispose()); }); };

type UnitObj = { unit: Unit; group: THREE.Group; light: THREE.MeshStandardMaterial; fan: THREE.Object3D | null; bar: THREE.Mesh | null; sparks: THREE.Points | null; panel: THREE.Object3D | null; body: THREE.MeshStandardMaterial; gauge: THREE.Mesh | null; level: THREE.Mesh | null; spin: boolean; failed: boolean };
type CrewObj = { fig: ReturnType<typeof makeAstronaut>; ring: THREE.Mesh; floorId: string; at: PlanPoint; target: PlanPoint; path: PlanPoint[] | null; d: number; len: number; speed: number; info: CrewInput; heading: number; face: number; walked: number };
const PANEL_COLOR = { nominal: "#22c55e", caution: "#f59e0b", unsafe: "#ef4444", isolated: "#a855f7" } as const;
type Stream = { floorId: string; pts: THREE.Vector3[]; lens: number[]; total: number; n: number; speed: number; color: string };

export class Immersive {
  private units = new Map<string, UnitObj>();
  private unitKey = "";
  private crew = new Map<string, CrewObj>();
  private fx: THREE.Object3D[] = [];
  private fxKey = "";
  private flames: { group: THREE.Group; light: THREE.PointLight; embers: THREE.Points; cones: THREE.Mesh[] } | null = null;
  private vent: { points: THREE.Points; origin: THREE.Vector3; dir: THREE.Vector3; strength: number } | null = null;
  private streams: { points: THREE.Points; list: Stream[] }[] = [];
  private streamKey = "";
  private airlockObjs: THREE.Object3D[] = [];
  private airlockKey = "";
  private data: ImmersiveData | null = null;
  private time = 0;
  // Room panels: per storey one instanced body mesh and one instanced screen mesh (shared geometry/materials).
  private panels: { zoneId: string; floorId: string; index: number; status: string }[] = [];
  private panelMeshes = new Map<string, { body: THREE.InstancedMesh; screen: THREE.InstancedMesh }>();
  private panelShared: { body: THREE.BufferGeometry; screen: THREE.BufferGeometry; bodyMat: THREE.Material; screenMat: THREE.Material } | null = null;
  private panelKey = "";
  private panelList: RoomPanel[] | null = null;
  private antennaObj: THREE.Group | null = null;
  private antennaKey = "";
  private nav: NavWorld | null = null;
  private routers = new Map<string, Router>();
  // M17.2: crew whose route must be (re)computed; served by animate() within ROUTE_BUDGET_MS per frame.
  private routeQueue = new Set<string>();
  selected: string | null = null;
  constructor(private floors: () => Floors) {}

  private floor(id: string) { return this.floors().get(id)?.group ?? null; }
  private scene(p: { x: number; y: number }, y = 0) { const v = toScene(this.data!.scenario.habitat, p, y); return new THREE.Vector3(v.x, v.y, v.z); }
  private elevation(id: string) { return floorsOf(this.data!.scenario).find((f) => f.id === id)?.elevation ?? 0; }

  // M17: the walk world (colliders per storey) for crew routing around furniture, units and walls.
  setNav(world: NavWorld | null) { if (world !== this.nav) { this.nav = world; this.routers.clear(); } }
  private router(floorId: string): Router | null {
    const fl = this.nav?.floors.get(floorId);
    if (!fl) return null;
    let r = this.routers.get(floorId);
    if (!r) { r = new Router([...fl.colliders, ...(this.nav!.obstacles.get(floorId) ?? [])], fl.bounds); this.routers.set(floorId, r); }
    return r;
  }
  // Same-storey legs (not on a stair) are replaced by a routed path; a leg with no route stays straight.
  refine(path: PlanPoint[]): PlanPoint[] {
    if (!this.nav || !this.data) return path;
    const h = this.data.scenario.habitat, out: PlanPoint[] = [path[0]];
    for (let i = 1; i < path.length; i++) {
      const a = path[i - 1], b = path[i], g = a.floorId === b.floorId && !a.h && !b.h ? this.router(a.floorId) : null;
      if (g) {
        const A = toScene(h, a), B = toScene(h, b), r = g.route({ x: A.x, z: A.z }, { x: B.x, z: B.z });
        if (r) for (const q of r.slice(1, -1)) out.push({ floorId: a.floorId, ...fromScene(h, { x: q.x, y: 0, z: q.z }) });
      }
      out.push(b);
    }
    return out;
  }

  setData(d: ImmersiveData, storeysKey: string) {
    this.data = d;
    this.buildAirlocks(storeysKey);
    this.buildUnits(storeysKey);
    this.buildPanels(storeysKey);
    this.buildAntenna(storeysKey);
    if (this.antennaObj) this.antennaObj.visible = !d.hiddenExterior?.has("antenna");
    this.updateUnits();
    this.updateCrew();
    this.buildEffects(storeysKey);
    this.buildStreams(storeysKey);
  }

  // AIRLOCKS: a pressurised module per exit: insulated walls and roof, deck plate floor, outer hatch with a ring
  // and hand wheel, external ribs, handrails, light strips and a status light (green: crew inside, else amber).
  private buildAirlocks(storeysKey: string) {
    const s = this.data!.scenario, list = airlocks(s), inside = this.data!.crew.some((c) => c.outside);
    const key = storeysKey + JSON.stringify(list) + inside;
    if (key === this.airlockKey) return;
    this.airlockKey = key;
    this.airlockObjs.forEach(disposeTree); this.airlockObjs = [];
    const g0 = this.floor(GROUND_ID);
    if (!g0) return;
    const shell = withDetail(new THREE.MeshPhysicalMaterial({ color: "#dcd7c9", roughness: 0.66, metalness: 0.16, clearcoat: 0.16 }), "hull");
    for (const a of list) {
      const g = new THREE.Group(); g.name = `airlock:${a.exitId}`;
      const box = (r: { x: number; y: number; width: number; length: number }, y0: number, h: number, m: THREE.Material) => { const c = this.scene({ x: r.x + r.width / 2, y: r.y + r.length / 2 }, y0 + h / 2); const o = new THREE.Mesh(new THREE.BoxGeometry(r.width, h, r.length), m); o.position.copy(c); o.castShadow = o.receiveShadow = true; g.add(o); return o; };
      box(a.rect, -0.02, 0.04, withDetail(new THREE.MeshStandardMaterial({ color: "#8a94a6", roughness: 0.7, metalness: 0.3 }), "floor"));
      for (const w of a.walls) box(w, 0, AIRLOCK.height, shell);
      box(a.rect, AIRLOCK.height, 0.12, shell);
      box(a.hatch, 0.05, 2.0, withDetail(new THREE.MeshStandardMaterial({ color: "#5b6472", roughness: 0.4, metalness: 0.6 }), "brushed"));
      const lamp = box({ x: a.hatch.x + a.hatch.width / 2 - 0.1, y: a.hatch.y + a.hatch.length / 2 - 0.1, width: 0.2, length: 0.2 }, 2.15, 0.12, new THREE.MeshStandardMaterial({ color: inside ? "#34d399" : "#fbbf24", emissive: inside ? "#34d399" : "#fbbf24", emissiveIntensity: 2 }));
      lamp.castShadow = false;
      // Detail in the module's own frame: local +z points away from the hull.
      const horiz = a.side === "north" || a.side === "south", S = horiz ? a.rect.width : a.rect.length, D = horiz ? a.rect.length : a.rect.width;
      const local = new THREE.Group(); local.position.copy(this.scene({ x: a.rect.x + a.rect.width / 2, y: a.rect.y + a.rect.length / 2 }));
      local.rotation.y = { south: 0, north: Math.PI, east: Math.PI / 2, west: -Math.PI / 2 }[a.side];
      airlockDetail(local, S, D, AIRLOCK.height, -1);
      g.add(local);
      g0.add(g); this.airlockObjs.push(g);
    }
  }

  // EQUIPMENT UNITS (M17 models, models.ts): per-system hardware with a status light, spinning fan when
  // running, sparks when failed, repair progress bar, overheating glow; exterior solar arrays (wings tilt to the
  // sun), battery bank (charge gauge) and radiator.
  private buildUnits(storeysKey: string) {
    const units = equipmentUnits(this.data!.scenario), key = storeysKey + JSON.stringify(units.map((u) => [u.id, u.floorId, u.rect]));
    if (key === this.unitKey) return;
    this.unitKey = key;
    for (const u of this.units.values()) { (u.panel?.userData.dispose as (() => void) | undefined)?.(); disposeTree(u.group); }
    this.units.clear();
    for (const u of units) {
      const parent = this.floor(u.floorId);
      if (!parent) continue;
      const g = new THREE.Group(); g.name = u.id; g.userData.unitId = u.id;
      const c = this.scene({ x: u.rect.x + u.rect.width / 2, y: u.rect.y + u.rect.length / 2 });
      g.position.copy(c);
      g.rotation.y = u.side === "south" ? Math.PI : u.side === "west" ? Math.PI / 2 : u.side === "east" ? -Math.PI / 2 : 0;
      const w = u.side === "west" || u.side === "east" ? u.rect.length : u.rect.width, d = u.side === "west" || u.side === "east" ? u.rect.width : u.rect.length;
      const M = unitMaterials(u.kind), tag = { unitId: u.id };
      let fan: THREE.Object3D | null = null, bar: THREE.Mesh | null = null, panel: THREE.Object3D | null = null, gauge: THREE.Mesh | null = null, level: THREE.Mesh | null = null;
      if (u.kind === "solar") {
        panel = solarArray(g, u.rect.width, u.rect.length, M, tag);
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.06), M.light); l.position.set(0, 0.6, 0.16); l.userData = { ...tag }; g.add(l);
      } else if (u.kind === "battery") gauge = batteryBank(g, u.rect.width, u.height, u.rect.length, M, tag);
      else if (u.kind === "radiator") {
        radiator(g, u.rect.width, u.height, M, tag);
        const l = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.16, 0.06), M.light); l.position.set(0, 0.2, 0.08); l.userData = { ...tag }; g.add(l);
      } else ({ fan, bar, level } = interiorUnit(g, u.kind, w, u.height, d, M, tag));
      const sg = new THREE.BufferGeometry(); sg.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(24 * 3), 3));
      const sparks = new THREE.Points(sg, new THREE.PointsMaterial({ color: "#ffd166", size: 0.05, toneMapped: false, transparent: true }));
      sparks.position.set(0, u.exterior ? 1.2 : u.height * 0.8, (u.exterior ? 0 : d / 2) + 0.05); sparks.visible = false; g.add(sparks);
      parent.add(g);
      this.units.set(u.id, { unit: u, group: g, light: M.light, fan, bar, sparks, panel, body: M.body, gauge, level, spin: false, failed: false });
    }
  }

  // ROOM CONTROL PANELS: screen colour = the room's live status (M15 room-level missions: nominal / caution /
  // unsafe, purple when isolated); without room-level data, the habitat's overall life-support status.
  private buildPanels(storeysKey: string) {
    const s = this.data!.scenario, list = roomPanels(s);
    if (list !== this.panelList || storeysKey !== this.panelKey) {
      this.panelKey = storeysKey; this.panelList = list;
      this.clearPanels();
      if (!this.panelShared) { const g = panelGeometry(); this.panelShared = { ...g, bodyMat: new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.45, metalness: 0.4 }), screenMat: new THREE.MeshBasicMaterial({ color: "#ffffff", toneMapped: false }) }; }
      const P = this.panelShared, byFloor = new Map<string, RoomPanel[]>();
      for (const p of list) byFloor.set(p.floorId, [...(byFloor.get(p.floorId) ?? []), p]);
      const m = new THREE.Matrix4(), q = new THREE.Quaternion(), one = new THREE.Vector3(1, 1, 1), up = new THREE.Vector3(0, 1, 0);
      for (const [fid, ps] of byFloor) {
        const parent = this.floor(fid);
        if (!parent) continue;
        const body = new THREE.InstancedMesh(P.body, P.bodyMat, ps.length), screen = new THREE.InstancedMesh(P.screen, P.screenMat, ps.length);
        body.name = "panel:body"; screen.name = "panel:screen";
        ps.forEach((p, i) => {
          m.compose(this.scene(p, PANEL.y), q.setFromAxisAngle(up, { north: 0, south: Math.PI, west: -Math.PI / 2, east: Math.PI / 2 }[p.side]), one); // face into the room
          body.setMatrixAt(i, m); screen.setMatrixAt(i, m); screen.setColorAt(i, new THREE.Color(PANEL_COLOR.nominal));
          this.panels.push({ zoneId: p.zoneId, floorId: fid, index: i, status: "nominal" });
        });
        body.computeBoundingSphere(); screen.computeBoundingSphere();
        parent.add(body, screen); this.panelMeshes.set(fid, { body, screen });
      }
    }
    const d = this.data!, c = new THREE.Color(), dirty = new Set<THREE.InstancedMesh>();
    for (const p of this.panels) {
      const r = d.rooms?.find((x) => x.zoneId === p.zoneId);
      const st = r ? (r.isolated ? "isolated" : r.status ?? nodeStatus(r.values as NV).status) : d.overall ?? "nominal"; // M21: the mission's status (its own limits)
      if (st === p.status) continue;
      p.status = st;
      const mesh = this.panelMeshes.get(p.floorId)!.screen;
      mesh.setColorAt(p.index, c.set(PANEL_COLOR[st])); dirty.add(mesh);
    }
    for (const mesh of dirty) mesh.instanceColor!.needsUpdate = true;
  }
  private clearPanels() {
    for (const { body, screen } of this.panelMeshes.values()) { body.parent?.remove(body); screen.parent?.remove(screen); body.dispose(); screen.dispose(); }
    this.panelMeshes.clear(); this.panels = [];
  }

  // COMMUNICATIONS ANTENNA outside the hull, aimed per place.
  private buildAntenna(storeysKey: string) {
    const d = this.data!, key = storeysKey + (d.surroundings ?? "orbit") + d.scenario.habitat.width + "x" + d.scenario.habitat.length;
    if (key === this.antennaKey) return;
    this.antennaKey = key;
    if (this.antennaObj) { disposeTree(this.antennaObj); this.antennaObj = null; }
    const g0 = this.floor(GROUND_ID);
    if (!g0) return;
    const a = antenna(new THREE.Vector3(...antennaAim(d.surroundings ?? "orbit")));
    a.position.copy(this.scene(antennaSpot(d.scenario)));
    g0.add(a); this.antennaObj = a;
  }

  private updateUnits() {
    const d = this.data!, ls = d.ls;
    if (!ls) { for (const u of this.units.values()) u.group.visible = false; return; }
    for (const o of this.units.values()) {
      o.group.visible = d.presentation ? o.unit.exterior && !d.hiddenExterior?.has(o.unit.id) : true;
      const room = o.unit.zoneId ? d.rooms?.find((r) => r.zoneId === o.unit.zoneId) : null;
      const st = unitStatus(o.unit.kind, ls, { repairs: d.repairs, roomTempC: room ? room.values.temp : null, generationKW: d.generationKW / 2, batteryFrac: d.batteryFrac });
      const col = STATE_COLOR[st.state];
      o.light.color.set(col); o.light.emissive.set(col);
      o.body.emissive.set(st.state === "overheat" ? "#7c2d12" : "#000000");
      o.spin = spinning(o.unit.kind, ls);
      o.failed = st.state === "failed";
      if (o.sparks) o.sparks.visible = o.failed && o.unit.kind !== "battery";
      if (o.bar) { o.bar.visible = st.progress !== null; if (st.progress !== null) o.bar.scale.x = Math.max(0.02, st.progress); }
      if (o.gauge && st.level !== null) { o.gauge.scale.x = Math.max(0.02, st.level); }
      if (o.level) o.level.visible = st.state !== "off" && st.state !== "failed"; // recycler sight glass: water present while it runs
      if (o.panel) o.panel.rotation.z = st.state === "running" || st.state === "idle" ? solarTilt(d.sunDir.x, d.sunDir.y) * (o.unit.rect.x < 0 ? 1 : 1) : 0;
      o.group.userData.status = st;
    }
  }

  // CREW: one figure per crew member; walks along a door-to-door path when its room changes.
  private updateCrew() {
    const d = this.data!, seen = new Set<string>();
    d.crew.forEach((c, i) => {
      seen.add(c.id);
      const spot = c.outside ? airlockSpot(d.scenario, i) : null;
      const target: PlanPoint = spot ? { floorId: GROUND_ID, ...spot } : { floorId: c.floorId, x: c.x, y: c.y };
      let o = this.crew.get(c.id);
      if (!o) {
        const fig = makeAstronaut({ suit: ROLE_COLOR[c.role], trim: "#1f2937", helmet: false });
        fig.group.traverse((x) => { x.userData.crewId = c.id; (x as THREE.Mesh).castShadow = false; });
        const ring = new THREE.Mesh(new THREE.RingGeometry(0.28, 0.36, 24), new THREE.MeshBasicMaterial({ color: healthColor(c.health), toneMapped: false, side: THREE.DoubleSide }));
        ring.rotation.x = -Math.PI / 2; ring.userData.crewId = c.id;
        o = { fig, ring, floorId: "", at: target, target, path: null, d: 0, len: 0, speed: 1, info: c, heading: 0, face: 0, walked: 0 };
        this.crew.set(c.id, o);
        this.place(o, target);
      } else if (Math.hypot(target.x - o.target.x, target.y - o.target.y) > 0.05 || target.floorId !== o.target.floorId) {
        this.routeQueue.add(c.id); // M17.2: routed in animate(), a few per frame (no freeze when everyone moves)
      }
      o.target = target; o.info = c;
      o.fig.setLook({ suit: c.outside ? "#eef1f5" : ROLE_COLOR[c.role], helmet: c.outside });
      (o.ring.material as THREE.MeshBasicMaterial).color.set(this.selected === c.id ? "#ffffff" : healthColor(c.health));
    });
    for (const [id, o] of this.crew) if (!seen.has(id)) { disposeTree(o.ring); o.fig.dispose(); o.fig.group.parent?.remove(o.fig.group); this.crew.delete(id); this.routeQueue.delete(id); }
  }
  // Routes queued crew from where they are now (mid-stair height kept) until the frame's budget is spent;
  // at least one per call, so every request is served. Returns how many were routed.
  routePending(budgetMs = ROUTE_BUDGET_MS): number {
    const t0 = performance.now();
    let n = 0;
    for (const id of this.routeQueue) {
      if (n > 0 && performance.now() - t0 > budgetMs) break;
      this.routeQueue.delete(id);
      const o = this.crew.get(id);
      if (!o) continue;
      const p = this.refine(crewPath(this.data!.scenario, o.at, o.target)), len = pathLength(p); // around obstacles; from mid-stair the first leg descends smoothly
      o.path = p; o.d = 0; o.len = len; o.speed = len / Math.min(Math.max(len / 1.3, 0.6), 4); // real seconds: at most 4 s per move
      n++;
    }
    return n;
  }
  get routesPending() { return this.routeQueue.size; }
  // Placement; while walking the figure turns smoothly towards its heading (at most ≈ 1.5 turns/s) and its
  // feet follow the stair height (h).
  private place(o: CrewObj, p: PlanPoint & { heading?: number }, moving = false, dt = 0) {
    const g = this.floor(p.floorId);
    if (!g) return;
    if (o.floorId !== p.floorId) { g.add(o.fig.group); g.add(o.ring); o.floorId = p.floorId; }
    const v = this.scene(p);
    o.at = { floorId: p.floorId, x: p.x, y: p.y, h: p.h };
    if (p.heading !== undefined) o.heading = p.heading;
    const diff = Math.atan2(Math.sin(o.heading - o.face), Math.cos(o.heading - o.face));
    o.face = dt > 0 ? o.face + Math.sign(diff) * Math.min(Math.abs(diff), dt * 9) : o.heading;
    const posture = moving ? "stand" : POSTURE[o.info.activity];
    const y = p.h ?? 0;
    o.fig.pose(v.x, y, v.z, o.face, moving ? 0.5 * Math.sin(o.walked * Math.PI * 1.8) : 0, posture, this.time);
    o.ring.position.set(v.x, y + 0.03, v.z);
  }

  // EFFECTS that follow the simulation: smoke and haze per room, flames, breach venting, failure sparks.
  private buildEffects(storeysKey: string) {
    const d = this.data!, s = d.scenario;
    const roomFx = (d.fx === false ? [] : d.rooms ?? []).filter((r) => r.zoneId).map((r) => ({ z: r.zoneId!, f: r.floorId, smoke: quantise(smokeOpacity(r.values.tox)), haze: quantise(hazeOpacity(r.values.total)) })).filter((r) => r.smoke || r.haze);
    if (d.smokeFallback) roomFx.push({ z: d.smokeFallback, f: d.fire?.floorId ?? GROUND_ID, smoke: 0.35, haze: 0 });
    const key = storeysKey + JSON.stringify([roomFx, d.fire, d.breach && { ...d.breach, kPa: Math.round(d.breach.kPa / 5) }]);
    if (key === this.fxKey) return;
    this.fxKey = key;
    this.fx.forEach(disposeTree); this.fx = [];
    if (this.flames) { disposeTree(this.flames.group); this.flames = null; }
    if (this.vent) { disposeTree(this.vent.points); this.vent = null; }
    const zones = new Map([...s.zones, ...(s.building?.floors.flatMap((f) => f.zones) ?? [])].map((z) => [z.id, z]));
    for (const r of roomFx) {
      const z = zones.get(r.z), g = this.floor(r.f);
      if (!z || !g) continue;
      for (const [op, col] of [[r.smoke, "#7c7c7c"], [r.haze, "#d7ecff"]] as const) {
        if (!op) continue;
        const m = new THREE.Mesh(new THREE.BoxGeometry(Math.max(0.1, z.rect.width - 0.3), d.wallHeight - 0.1, Math.max(0.1, z.rect.length - 0.3)), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: op, depthWrite: false }));
        m.position.copy(this.scene({ x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 }, d.wallHeight / 2)); m.name = col === "#7c7c7c" ? `smoke:${z.name}` : `haze:${z.name}`; m.renderOrder = 2;
        g.add(m); this.fx.push(m);
      }
    }
    if (d.fire) {
      const g = this.floor(d.fire.floorId);
      if (g) {
        const group = new THREE.Group(); group.name = "flames"; group.position.copy(this.scene(d.fire));
        const cones = [0, 1, 2].map((i) => { const c = new THREE.Mesh(new THREE.ConeGeometry(0.3 - i * 0.07, 1.0 - i * 0.2, 10), new THREE.MeshBasicMaterial({ color: ["#ff6a00", "#ffa31a", "#ffe08a"][i], transparent: true, opacity: 0.85 - i * 0.15, toneMapped: false, depthWrite: false })); c.position.set((i - 1) * 0.15, 0.5, (i % 2) * 0.1); group.add(c); return c; });
        const light = new THREE.PointLight("#ff7a1a", 8, 10, 2); light.position.set(0, 1.0, 0); group.add(light);
        const eg = new THREE.BufferGeometry(); eg.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(40 * 3), 3));
        const embers = new THREE.Points(eg, new THREE.PointsMaterial({ color: "#ffb347", size: 0.05, toneMapped: false })); group.add(embers);
        g.add(group); this.flames = { group, light, embers, cones };
      }
    }
    if (d.breach) {
      const g = this.floor(d.breach.floorId);
      if (g) {
        const v = ventPoint(s, d.breach.floorId, d.breach.x, d.breach.y);
        const pg = new THREE.BufferGeometry(); pg.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(60 * 3), 3));
        const points = new THREE.Points(pg, new THREE.PointsMaterial({ color: "#e0f2ff", size: 0.06, transparent: true, opacity: 0.8 }));
        points.name = "venting"; g.add(points);
        this.vent = { points, origin: this.scene(v, 1.4), dir: new THREE.Vector3(v.dx, 0, v.dy), strength: Math.max(0.05, Math.min(1, d.breach.kPa / 101.3)) };
      }
    }
  }

  // AIRFLOW: particles along each ventilation link with modelled flow, in the direction of the pressure
  // difference (room → circulation for pure duct exchange); density and speed from the link's flow.
  private buildStreams(storeysKey: string) {
    const d = this.data!, list: Stream[] = [];
    for (const f of d.flows) {
      const n = streamDensity(f.q);
      if (!n || !f.open) continue;
      if (f.kind === "door" || f.kind === "airlock") { // M18: an airlock's inner hatch streams like a door
        const door = f.via[0], out = { x: door.x + (door.x - f.a.x) * 0.25, y: door.y + (door.y - f.a.y) * 0.25 };
        let pts = [this.scene(f.a, 1.9), this.scene(door, 1.9), this.scene(out, 1.9)];
        if (f.dir < 0) pts = pts.reverse();
        list.push({ floorId: f.a.floorId, pts, lens: [], total: 0, n, speed: streamSpeed(f.q), color: f.dir !== 0 ? "#fbbf24" : "#7dd3fc" });
      } else if (f.via.length >= 2) {
        const h = this.elevation(f.via[1].floorId) - this.elevation(f.via[0].floorId);
        let pts = [this.scene(f.via[0], 0.4), this.scene(f.via[0], h + 0.4)];
        if (f.dir < 0) pts = pts.reverse();
        list.push({ floorId: f.via[0].floorId, pts, lens: [], total: 0, n: n * 2, speed: streamSpeed(f.q), color: "#7dd3fc" });
      }
    }
    for (const st of list) { st.lens = st.pts.slice(1).map((p, i) => p.distanceTo(st.pts[i])); st.total = st.lens.reduce((a, b) => a + b, 0) || 1; }
    const key = storeysKey + JSON.stringify(list.map((x) => [x.floorId, x.n, Math.round(x.speed * 10), x.color, x.pts.map((p) => [Math.round(p.x * 10), Math.round(p.y * 10), Math.round(p.z * 10)])]));
    if (key === this.streamKey) return;
    this.streamKey = key;
    for (const s of this.streams) disposeTree(s.points);
    this.streams = [];
    const byFloor = new Map<string, Stream[]>();
    for (const st of list) byFloor.set(st.floorId, [...(byFloor.get(st.floorId) ?? []), st]);
    for (const [fid, ss] of byFloor) {
      const g = this.floor(fid);
      if (!g) continue;
      const count = ss.reduce((t, x) => t + x.n, 0), geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(count * 3), 3));
      geo.setAttribute("color", new THREE.Float32BufferAttribute(new Float32Array(ss.flatMap((x) => Array.from({ length: x.n }, () => new THREE.Color(x.color).toArray()).flat())), 3));
      const points = new THREE.Points(geo, new THREE.PointsMaterial({ size: 0.07, vertexColors: true, transparent: true, opacity: 0.85, toneMapped: false, depthWrite: false }));
      points.name = "airflow"; g.add(points);
      this.streams.push({ points, list: ss });
    }
  }

  // One animation frame. Returns true while something moves (the caller keeps rendering).
  animate(dt: number): boolean {
    if (!this.data) return false;
    this.time += dt;
    const T = this.time;
    if (this.routeQueue.size) this.routePending();
    for (const o of this.units.values()) {
      if (o.fan && o.spin) o.fan.rotation.z -= dt * 12;
      if (o.sparks?.visible) { const a = o.sparks.geometry.attributes.position as THREE.BufferAttribute; for (let i = 0; i < a.count; i++) { const k = (T * 3 + i * 0.37) % 1; a.setXYZ(i, Math.sin(i * 12.9 + T * 20) * 0.15 * k, -k * 0.5, Math.cos(i * 7.3 + T * 17) * 0.15 * k); } a.needsUpdate = true; }
    }
    for (const o of this.crew.values()) {
      if (o.path) {
        o.d += o.speed * dt; o.walked += o.speed * dt;
        const p = along(o.path, o.d);
        this.place(o, p, !p.done, dt);
        if (p.done) { o.path = null; this.place(o, o.target); }
      } else if (o.info.activity === "exercise" || o.info.activity === "work" || o.info.activity === "repair") this.place(o, { ...o.at, heading: o.heading }, false, dt);
    }
    if (this.flames) {
      this.flames.cones.forEach((c, i) => { const f = 0.85 + 0.3 * Math.abs(Math.sin(T * (7 + i * 3) + i)); c.scale.set(1, f, 1); c.position.y = 0.5 * f; });
      this.flames.light.intensity = 6 + 4 * Math.abs(Math.sin(T * 11)) + 2 * Math.sin(T * 23);
      const a = this.flames.embers.geometry.attributes.position as THREE.BufferAttribute;
      for (let i = 0; i < a.count; i++) { const k = (T * 0.6 + i * 0.137) % 1; a.setXYZ(i, Math.sin(i * 3.1) * 0.35 * (1 - k), 0.3 + k * 2.0, Math.cos(i * 2.3) * 0.35 * (1 - k)); }
      a.needsUpdate = true;
    }
    if (this.vent) {
      const a = this.vent.points.geometry.attributes.position as THREE.BufferAttribute, { origin, dir, strength } = this.vent;
      for (let i = 0; i < a.count; i++) { const k = (T * (0.8 + strength) + i * 0.0731) % 1, spread = 0.6 * k; a.setXYZ(i, origin.x + dir.x * k * 3 * strength + Math.sin(i * 5.1) * spread * (dir.z !== 0 ? 1 : 0.2), origin.y + Math.cos(i * 3.7) * spread * 0.5, origin.z + dir.z * k * 3 * strength + Math.sin(i * 4.3) * spread * (dir.x !== 0 ? 1 : 0.2)); }
      a.needsUpdate = true;
    }
    for (const s of this.streams) {
      const a = s.points.geometry.attributes.position as THREE.BufferAttribute;
      let i = 0;
      for (const st of s.list) for (let j = 0; j < st.n; j++, i++) {
        let left = (((T * st.speed) / st.total + j / st.n) % 1) * st.total, k = 0;
        while (k < st.lens.length - 1 && left > st.lens[k]) { left -= st.lens[k]; k++; }
        const p = st.pts[k].clone().lerp(st.pts[k + 1], st.lens[k] ? Math.min(1, left / st.lens[k]) : 0);
        a.setXYZ(i, p.x, p.y, p.z);
      }
      a.needsUpdate = true;
    }
    return true;
  }

  // Picking: crew figures and equipment units (ids), nearest first.
  pickables(): THREE.Object3D[] { return [...[...this.crew.values()].flatMap((o) => [o.fig.group, o.ring]), ...[...this.units.values()].filter((u) => u.group.visible).map((u) => u.group)]; }
  crewInfo(id: string) { return this.crew.get(id)?.info ?? null; }
  unitInfo(id: string) { const u = this.units.get(id); return u ? { unit: u.unit, status: u.group.userData.status as ReturnType<typeof unitStatus> | undefined } : null; }
  crewWorld(id: string): THREE.Vector3 | null { const o = this.crew.get(id); if (!o) return null; const v = new THREE.Vector3(); o.fig.group.getWorldPosition(v); return v; }
  // Units on a storey in scene X/Z (for V in the walkthrough).
  // Crew figures on a storey in scene X/Z (doors open for them while the user walks, M17).
  crewOn(floorId: string) { return [...this.crew.values()].filter((o) => o.floorId === floorId).map((o) => ({ x: o.fig.group.position.x, z: o.fig.group.position.z })); }
  panelStatus(zoneId: string) { return this.panels.find((p) => p.zoneId === zoneId)?.status ?? null; }
  unitsOn(floorId: string) { return [...this.units.values()].filter((u) => u.unit.floorId === floorId).map((u) => ({ id: u.unit.id, kind: u.unit.kind, label: u.unit.label, x: u.group.position.x, z: u.group.position.z })); }

  dispose() {
    for (const u of this.units.values()) disposeTree(u.group);
    for (const o of this.crew.values()) { disposeTree(o.ring); o.fig.group.parent?.remove(o.fig.group); o.fig.dispose(); }
    this.fx.forEach(disposeTree); this.airlockObjs.forEach(disposeTree); this.clearPanels();
    if (this.panelShared) { const P = this.panelShared; [P.body, P.screen, P.bodyMat, P.screenMat].forEach((x) => x.dispose()); this.panelShared = null; }
    if (this.antennaObj) disposeTree(this.antennaObj);
    for (const u of this.units.values()) (u.panel?.userData.dispose as (() => void) | undefined)?.();
    if (this.flames) disposeTree(this.flames.group);
    if (this.vent) disposeTree(this.vent.points);
    for (const s of this.streams) disposeTree(s.points);
    this.units.clear(); this.crew.clear();
  }
}
