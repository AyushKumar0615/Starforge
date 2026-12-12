import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { allZones, floorScenario, floorsOf } from "../domain/building";
import { demoBuilding } from "../domain/sample";
import { advanceMission, createMission, opsStart } from "../mission/mission";
import { missionImmersive } from "./immersiveInput";
import { makeMaterials } from "./applyScene";
import { BODY, joints, makeAstronaut } from "./astronaut";
import { toScene } from "./coords";
import { BOOM, boomCamera, boomLength, buildGrid, CREW_NAV, findPath, isFree, lineFree, Router, routeStats, stepBoom } from "./crewNav";
import { doorColliders, doorTargetWith } from "./doors";
import { SKY } from "./terrain";
import { milkyWay, starColours } from "./environment";
import { layoutFurniture, placeFurniture } from "./furniture";
import { along, antennaAim, antennaSpot, airlocks, crewPath, equipmentUnits, extendWorld, PANEL, roomPanels, type PlanPoint } from "./immersive";
import { DETAIL, detailData, earthData, moonData, patchShader, sampleDetail, solarCellData, type DetailKind } from "./materials";
import { antenna, interiorUnit, unitMaterials } from "./models";
import { ColliderIndex, navWorld } from "./navigation";
import { buildStoreys } from "./storeys";
import { defaultWallSettings, type Collider } from "./structure";
import { craters, MOONS, ROCK_COUNT, rocks } from "./terrain";
import { benchDescribe, benchIt } from "../testing/bench";

const T = "2026-01-01T00:00:00.000Z";
const KINDS = Object.keys(DETAIL) as DetailKind[];
const tris = (o: THREE.Object3D) => { let n = 0; o.traverse((x) => { const g = (x as THREE.Mesh).geometry; if (g && (x as THREE.Mesh).isMesh) n += (g.index ? g.index.count : g.attributes.position.count) / 3; }); return n; };
const meshes = (o: THREE.Object3D) => { let n = 0; o.traverse((x) => { if ((x as THREE.Mesh).isMesh) n++; }); return n; };

describe("procedural PBR materials (M17)", () => {
  it("every texture is exactly tileable, deterministic, and encodes unit-length normals", () => {
    for (const k of KINDS) {
      for (const v of [0, 0.13, 0.5, 0.77]) {
        const a = sampleDetail(k, 0, v), b = sampleDetail(k, 1, v), c = sampleDetail(k, v, 0), d = sampleDetail(k, v, 1);
        a.forEach((x, i) => expect(x, `${k} u-seam`).toBeCloseTo(b[i], 6));
        c.forEach((x, i) => expect(x, `${k} v-seam`).toBeCloseTo(d[i], 6));
      }
      const data = detailData(k, 32);
      expect(data).toEqual(detailData(k, 32));
      for (let i = 0; i < data.length; i += 4) { const x = data[i] / 127.5 - 1, y = data[i + 1] / 127.5 - 1; expect(x * x + y * y).toBeLessThanOrEqual(1.02); }
    }
  });
  it("texture generation fits the start-up budget and GPU memory budget (P3)", () => {
    const t0 = performance.now();
    for (const k of KINDS) detailData(k);
    earthData(); moonData(); solarCellData(6, 10);
    const ms = performance.now() - t0;
    const bytes = KINDS.reduce((n, k) => n + DETAIL[k].size ** 2 * 4 * (4 / 3), 0) + (256 * 128 + 128 * 64 + 96 * 160) * 4 * (4 / 3);
    console.log(`M17 textures: ${ms.toFixed(0)} ms to generate all, ${(bytes / 1048576).toFixed(2)} MB with mipmaps`);
    expect(ms).toBeLessThan(600); // budget 150 ms in a browser; generous here for parallel test runs
    expect(bytes).toBeLessThan(8 * 1048576);
  });
  it("the triplanar patch finds all its anchors in Three.js's standard and physical shaders, and refuses unknown shaders", () => {
    for (const lib of [THREE.ShaderLib.standard, THREE.ShaderLib.physical]) {
      const p = patchShader(lib.vertexShader, lib.fragmentShader);
      expect(p).not.toBeNull();
      expect(p!.vs).toContain("vTpPos = ( modelMatrix * tpP ).xyz;");
      expect(p!.fs).toContain("vec4 tpS = tpSample();");
      expect(p!.fs).toContain("roughnessFactor = clamp(");
      expect(p!.fs).toContain("normal = normalize( normal + tpStrength.x");
    }
    expect(patchShader("void main(){}", "void main(){}")).toBeNull();
  });
  it("every lit architectural class carries surface detail; glass, lights, signs and plants do not (V1)", () => {
    const m = makeMaterials();
    for (const [k, mat] of Object.entries(m)) expect(!!mat.userData.detail, k).toBe(!["glass", "light", "exit", "plant"].includes(k));
    expect(m.hull.userData.detail.kind).toBe("hull");
    expect(m.floor.userData.detail.kind).toBe("floor");
  });
});

describe("detailed models (M17)", () => {
  it("furniture pieces stay inside their item's footprint (layout, aisles and door clearance unchanged)", () => {
    const s = demoBuilding(T);
    for (const z of allZones(s)) {
      const placed = layoutFurniture(z, 0.12), parts = placeFurniture(z, { wallThickness: 0.12, wallHeight: 3, doorHeight: 2 });
      for (const p of parts) {
        const it = placed[Number(p.itemId.split(":").pop())].rect;
        expect(p.rect.x >= it.x - 1e-9 && p.rect.y >= it.y - 1e-9 && p.rect.x + p.rect.width <= it.x + it.width + 1e-9 && p.rect.y + p.rect.length <= it.y + it.length + 1e-9, `${z.name}: ${p.label}`).toBe(true);
      }
    }
  });
  it("each interior unit is a detailed model (≥ 600 triangles) in ≤ 12 draw calls, inside its footprint (V3)", () => {
    for (const k of ["o2Generator", "scrubber", "recycler", "thermal", "fans"] as const) {
      const g = new THREE.Group(), M = unitMaterials(k), w = 0.8, h = 1.8, d = 0.5;
      const r = interiorUnit(g, k, w, h, d, M, { unitId: k });
      expect(tris(g), k).toBeGreaterThanOrEqual(600);
      expect(meshes(g), k).toBeLessThanOrEqual(12);
      if (k === "scrubber" || k === "thermal" || k === "fans") expect(r.fan).not.toBeNull();
      const b = new THREE.Box3().setFromObject(g);
      expect(b.min.x).toBeGreaterThanOrEqual(-w / 2 - 0.03); expect(b.max.x).toBeLessThanOrEqual(w / 2 + 0.03);
      expect(b.min.z).toBeGreaterThanOrEqual(-d / 2 - 0.03); expect(b.max.z).toBeLessThanOrEqual(d / 2 + 0.03);
      g.traverse((x) => { if ((x as THREE.Mesh).isMesh && x.userData.unitId !== undefined) expect(x.userData.unitId).toBe(k); });
    }
  });
  it("the antenna dish points along its aim; panels sit beside every door, clear of furniture at panel height", () => {
    const aim = new THREE.Vector3(-0.45, 0.62, -0.64).normalize(), a = antenna(aim), dish = a.children.find((c) => c.type === "Group")!;
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(dish.quaternion).dot(aim)).toBeCloseTo(1, 6);
    const s = demoBuilding(T), sp = antennaSpot(s);
    for (const al of airlocks(s)) expect(sp.x > al.rect.x + al.rect.width + 0.7 || sp.y < al.rect.y - 0.7 || sp.x < al.rect.x - 0.7).toBe(true);
    const panels = roomPanels(s), withDoor = allZones(s).filter((z) => z.door);
    expect(panels.length).toBeGreaterThanOrEqual(withDoor.length * 0.8);
    for (const p of panels) {
      const z = allZones(s).find((q) => q.id === p.zoneId)!;
      expect(p.x).toBeGreaterThanOrEqual(z.rect.x); expect(p.x).toBeLessThanOrEqual(z.rect.x + z.rect.width);
      expect(p.y).toBeGreaterThanOrEqual(z.rect.y); expect(p.y).toBeLessThanOrEqual(z.rect.y + z.rect.length);
      const at = placeFurniture(z, { wallThickness: 0.12, wallHeight: 3, doorHeight: 2 }).filter((f) => f.y0 < PANEL.y + PANEL.half && f.y0 + f.height > PANEL.y - PANEL.half);
      for (const f of at) expect(p.x > f.rect.x + f.rect.width || p.x < f.rect.x || p.y > f.rect.y + f.rect.length || p.y < f.rect.y, `${z.name}`).toBe(true);
    }
  });
});

describe("astronaut joints (M17)", () => {
  it("sitting bends hips and knees to right angles with feet on the floor; walking only ever bends knees backwards", () => {
    const sit = joints("sit", 0, 0);
    expect(sit.hip[0]).toBeCloseTo(Math.PI / 2, 6); expect(sit.knee[0]).toBeCloseTo(-Math.PI / 2, 6);
    expect(BODY.hip + sit.dy - BODY.shin).toBeCloseTo(0.03, 1); // feet ≈ on the floor
    for (const a of [-0.5, -0.2, 0, 0.3, 0.5]) { const j = joints("stand", a, 0); expect(Math.max(...j.knee)).toBeLessThanOrEqual(0); }
    expect(joints("lie", 0, 0).pitch).toBeCloseTo(-Math.PI / 2, 6);
    const f = makeAstronaut({ helmet: false });
    let n = 0; f.group.traverse((x) => { if ((x as THREE.Mesh).isMesh) n++; });
    expect(n).toBeLessThanOrEqual(12); // merged per moving part
    f.pose(0, 0, 0, 0, 0, "kneel", 1); f.dispose();
  });
});

describe("crew navigation and stairs (M17)", () => {
  const s = demoBuilding(T), sts = buildStoreys(s, defaultWallSettings(s)), world = extendWorld(navWorld(s, sts), s, equipmentUnits(s));
  const inside = (cs: Collider[], x: number, z: number, m: number) => cs.some((c) => x > c.minX - m && x < c.maxX + m && z > c.minZ - m && z < c.maxZ + m);
  it("routes around a box between two points, and leaves straight lines alone when they are clear", () => {
    const box: Collider = { minX: -0.5, maxX: 0.5, minZ: -2, maxZ: 2 }, g = buildGrid([box], { minX: -5, maxX: 5, minZ: -5, maxZ: 5 });
    const p = findPath(g, { x: -3, z: 0 }, { x: 3, z: 0 })!;
    expect(p.length).toBeGreaterThan(2);
    for (let i = 1; i < p.length; i++) expect(lineFree(g, p[i - 1], p[i]) || i === 1 || i === p.length - 1).toBe(true);
    for (const q of p) expect(inside([box], q.x, q.z, 0.15)).toBe(false);
    expect(findPath(g, { x: -3, z: 3 }, { x: 3, z: 3 })).toHaveLength(2);
  });
  it("crew legs between every pair of rooms on each storey never cross a collider when a route exists (V4)", () => {
    let legs = 0, routed = 0;
    for (const f of floorsOf(s)) {
      const fl = world.floors.get(f.id)!, cs = [...fl.colliders, ...(world.obstacles.get(f.id) ?? [])], g = buildGrid(cs, fl.bounds);
      const zs = floorScenario(s, f.id).zones.filter((z) => z.door);
      const t0 = performance.now();
      for (const a of zs) for (const b of zs) {
        if (a === b) continue;
        const pa: PlanPoint = { floorId: f.id, x: a.rect.x + a.rect.width / 2, y: a.rect.y + a.rect.length / 2 }, pb: PlanPoint = { floorId: f.id, x: b.rect.x + b.rect.width / 2, y: b.rect.y + b.rect.length / 2 };
        const path = crewPath(s, pa, pb);
        for (let i = 1; i < path.length; i++) {
          const A = toScene(s.habitat, path[i - 1]), B = toScene(s.habitat, path[i]), r = findPath(g, { x: A.x, z: A.z }, { x: B.x, z: B.z });
          legs++;
          if (!r) continue;
          routed++;
          // Inner legs (not the first/last short hop from a seat or bunk) stay clear of every collider.
          for (let k = 2; k < r.length - 1; k++) for (let t = 0; t <= 20; t++) {
            const x = r[k - 1].x + (r[k].x - r[k - 1].x) * (t / 20), z = r[k - 1].z + (r[k].z - r[k - 1].z) * (t / 20);
            expect(inside(cs, x, z, 0.1), `${a.name} → ${b.name}`).toBe(false);
          }
        }
      }
      console.log(`M17 crew routing ${f.name}: ${zs.length * (zs.length - 1)} room pairs in ${(performance.now() - t0).toFixed(0)} ms`);
    }
    expect(routed / legs).toBeGreaterThan(0.95);
  });
  it("a storey change climbs continuously along the stair (no jump in height) (V5)", () => {
    const z = (id: string) => { const r = allZones(s).find((x) => x.id === id)!.rect; return { x: r.x + r.width / 2, y: r.y + r.length / 2 }; };
    const g = allZones(s).find((x) => floorScenario(s, "ground").zones.includes(x))!;
    const up = crewPath(s, { floorId: "ground", ...z(g.id) }, { floorId: "deck-2", ...z("d2-medical") });
    const elev = new Map(floorsOf(s).map((f) => [f.id, f.elevation]));
    let prev: number | null = null, maxStep = 0, total = 0;
    for (let d = 0; d < 200; d += 0.05) {
      const p = along(up, d), y = (elev.get(p.floorId) ?? 0) + (p.h ?? 0);
      if (prev !== null) maxStep = Math.max(maxStep, Math.abs(y - prev));
      prev = y; total = d;
      if (p.done) break;
    }
    expect(prev).toBeCloseTo(elev.get("deck-2")!, 6);
    expect(maxStep).toBeLessThan(0.06); // ≤ one 5 cm sample of travel
    expect(total).toBeGreaterThan(0);
  });
  it("third-person boom stops short of a wall behind the astronaut and is full length in the open (V6)", () => {
    const wall: Collider = { minX: -0.1, maxX: 0.1, minZ: -5, maxZ: 5 }, idx = new ColliderIndex([wall]);
    expect(boomLength(idx, { x: 1, z: 0 }, { x: -1, z: 0 })).toBeCloseTo(0.9 - BOOM.clearance, 6);
    expect(boomLength(idx, { x: 1, z: 0 }, { x: 1, z: 0 })).toBe(BOOM.length - BOOM.clearance);
    expect(boomLength(idx, { x: 0, z: 0 }, { x: 1, z: 0 })).toBe(BOOM.min);
    const g = buildGrid([wall], { minX: -5, maxX: 5, minZ: -5, maxZ: 5 });
    expect(isFree(g, { x: 0, z: 0 })).toBe(false); expect(isFree(g, { x: 2, z: 0 })).toBe(true);
  });
});

describe("planetary environment (M17)", () => {
  it("rock fields are deterministic, off the pad and out of crater floors; none in orbit; moons only where they are seen", () => {
    const list = craters(7, 80, 12);
    const a = rocks("lunar", 31, 80, 12, list);
    expect(a).toEqual(rocks("lunar", 31, 80, 12, list));
    expect(a.length).toBe(ROCK_COUNT.lunar);
    for (const r of a) { expect(Math.hypot(r.x, r.z)).toBeGreaterThan(12); for (const c of list) expect(Math.hypot(r.x - c.x, r.z - c.z)).toBeGreaterThanOrEqual(c.r * 0.8); }
    expect(rocks("orbit", 31, 80, 12)).toEqual([]);
    expect(MOONS.earth).not.toBeNull(); expect(MOONS.mars).not.toBeNull(); expect(MOONS.lunar).toBeNull();
    expect(starColours(100)).toEqual(starColours(100));
    const band = milkyWay(500, 1);
    for (let i = 0; i < 500; i++) { expect(Math.hypot(band[i * 3], band[i * 3 + 1], band[i * 3 + 2])).toBeCloseTo(1, 5); expect(band[i * 3 + 1]).toBeGreaterThanOrEqual(0); }
  });
});

describe("immersive layer with M17 models: objects, draw calls and benchmark", () => {
  it("builds units, panels, antenna and routed crew on the three-deck fire mission within budget", async () => {
    const { Immersive } = await import("./immersiveScene");
    const layout = demoBuilding(T);
    const m0 = createMission({ id: "m17", name: "3D", layout, destination: "lunar", crew: layout.crewSize, durationDays: 3, emergency: { kind: "fire", atHour: 6 }, seed: 42, now: T, ops: { shifts: "staggered", resupplyDays: 0, failures: false, spares: 4, spatial: true, autoRepair: false } });
    const m = { ...m0, state: advanceMission(m0, m0.state, opsStart(m0) + 6.5 * 3600) };
    const floors = new Map(["ground", "deck-1", "deck-2"].map((id) => [id, { group: new THREE.Group() }]));
    const I = new Immersive(() => floors), d = missionImmersive(m)!;
    const sts = buildStoreys(layout, defaultWallSettings(layout));
    I.setNav(extendWorld(navWorld(layout, sts), layout, equipmentUnits(layout)));
    const data = { ...d, scenario: layout, ls: m.state.ls, wallHeight: 2.4, sunDir: { x: 0.3, y: 0.9 }, surroundings: "lunar" as const, overall: "nominal" as const };
    let t = performance.now();
    I.setData(data, "k");
    const build = performance.now() - t;
    let draws = 0, tri = 0;
    for (const f of floors.values()) { f.group.traverse((o) => { if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) draws++; }); tri += tris(f.group); }
    const names: Record<string, number> = {};
    for (const f of floors.values()) f.group.traverse((o) => { const n = o.name.split(":")[0]; names[n] = (names[n] ?? 0) + 1; });
    expect(names.unit).toBe(9); expect(names.antenna).toBe(1); expect(names.panel).toBeGreaterThan(0);
    // Move every crew member to another room: paths are routed (more than the bare door points).
    const moved = { ...data, crew: data.crew.map((c, i) => { const z = floorScenario(layout, c.floorId).zones[(i + 3) % floorScenario(layout, c.floorId).zones.length]; return { ...c, x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 }; }) };
    t = performance.now();
    I.setData(moved, "k"); I.routePending(1e9); // M17.2: routes are queued; run them all here to time the work
    const reroute = performance.now() - t;
    t = performance.now();
    for (let i = 0; i < 300; i++) I.animate(1 / 30);
    const frame = (performance.now() - t) / 300;
    console.log(`M17 bench: immersive layer build ${build.toFixed(1)} ms, ${draws} draw calls, ${Math.round(tri)} triangles; reroute all crew ${reroute.toFixed(1)} ms; animation ${frame.toFixed(3)} ms/frame`);
    expect(draws).toBeLessThan(482 - 135); // P2: ≤ 2× the M16 frame (241) minus the architecture's ≈ 135 draw calls
    I.dispose();
  });
});

describe("review fixes (M17.1)", () => {
  const layout = demoBuilding(T);
  const crewBase = { name: "A", role: "engineer" as const, activity: "work" as const, health: 100, fatigue: 0, outside: false, room: null };
  const setup = async () => {
    const { Immersive } = await import("./immersiveScene");
    const floors = new Map(floorsOf(layout).map((f) => { const g = new THREE.Group(); g.position.y = f.elevation; g.updateMatrixWorld(); return [f.id, { group: g }]; }));
    const I = new Immersive(() => floors);
    I.setNav(extendWorld(navWorld(layout, buildStoreys(layout, defaultWallSettings(layout))), layout, equipmentUnits(layout)));
    const base = { scenario: layout, ls: null, generationKW: 0, batteryFrac: 0, sunDir: { x: 0, y: 1 }, repairs: [], rooms: null, flows: [], crew: [], fire: null, breach: null, smokeFallback: null, wallHeight: 2.4, overall: "nominal" as const };
    return { I, floors, base };
  };
  it("fix 1: room panels are two instanced meshes per storey, shared geometry and materials, coloured per room", async () => {
    const { I, floors, base } = await setup();
    I.setData(base, "k");
    const list = roomPanels(layout), perFloor = new Set(list.map((p) => p.floorId));
    let bodies = 0, instances = 0; const geos = new Set<THREE.BufferGeometry>(), mats = new Set<THREE.Material>();
    for (const f of floors.values()) for (const o of f.group.children) if (o.name.startsWith("panel:")) { const m = o as THREE.InstancedMesh; geos.add(m.geometry); mats.add(m.material as THREE.Material); if (o.name === "panel:body") { bodies++; instances += m.count; } }
    expect(bodies).toBe(perFloor.size);
    expect(instances).toBe(list.length);
    expect(geos.size).toBe(2); expect(mats.size).toBe(2); // shared across every storey
    // Every instance faces into its own room (its +z axis points towards the room centre).
    const m4 = new THREE.Matrix4();
    for (const [fid, f] of floors) {
      const body = f.group.children.find((o) => o.name === "panel:body") as THREE.InstancedMesh | undefined, mine = list.filter((p) => p.floorId === fid);
      mine.forEach((p, i) => {
        body!.getMatrixAt(i, m4); const e = m4.elements, r = allZones(layout).find((z) => z.id === p.zoneId)!.rect, c = toScene(layout.habitat, { x: r.x + r.width / 2, y: r.y + r.length / 2 });
        expect((c.x - e[12]) * e[8] + (c.z - e[14]) * e[10], p.zoneId).toBeGreaterThan(0);
      });
    }
    const z = list[0].zoneId, room = { zoneId: z, floorId: list[0].floorId, values: { o2: 21, co2: 0.4, total: 101.3, temp: 22, tox: 0 } as never, isolated: true };
    I.setData({ ...base, rooms: [room] }, "k");
    expect(I.panelStatus(z)).toBe("isolated");
    const scr = [...floors.get(list[0].floorId)!.group.children].find((o) => o.name === "panel:screen") as THREE.InstancedMesh, c = new THREE.Color();
    scr.getColorAt(list.filter((p) => p.floorId === list[0].floorId).findIndex((p) => p.zoneId === z), c);
    expect(c.getHexString()).toBe("a855f7");
    I.dispose();
  });
  it("fix 2: a shut door behind the astronaut shortens the camera boom like a wall", () => {
    const idx = new ColliderIndex([]), door: Collider = { minX: -1.03, maxX: -0.97, minZ: -0.5, maxZ: 0.5 };
    expect(boomLength(idx, { x: 0, z: 0 }, { x: -1, z: 0 })).toBe(BOOM.length - BOOM.clearance);
    expect(boomLength(idx, { x: 0, z: 0 }, { x: -1, z: 0 }, BOOM.length, [door])).toBeCloseTo(0.97 - BOOM.clearance, 6);
  });
  it("fix 3: re-routing a crew member half-way up a stair keeps their height continuous (no drop)", async () => {
    const { I, base } = await setup();
    const centre = (id: string) => { const r = allZones(layout).find((x) => x.id === id)!.rect; return { x: r.x + r.width / 2, y: r.y + r.length / 2 }; };
    const g0 = floorScenario(layout, "ground").zones[0];
    I.setData({ ...base, crew: [{ ...crewBase, id: "c1", floorId: "ground", ...centre(g0.id) }] }, "k");
    I.setData({ ...base, crew: [{ ...crewBase, id: "c1", floorId: "deck-2", ...centre("d2-medical") }] }, "k");
    let y = I.crewWorld("c1")!.y, n = 0;
    while (y < 0.8 && n++ < 2000) { I.animate(1 / 60); y = I.crewWorld("c1")!.y; }
    expect(y).toBeGreaterThan(0.8); // on the stair, well above the ground floor
    I.setData({ ...base, crew: [{ ...crewBase, id: "c1", floorId: "ground", ...centre(floorScenario(layout, "ground").zones[1].id) }] }, "k");
    let prev = y, maxStep = 0;
    for (let i = 0; i < 600; i++) { I.animate(1 / 60); const v = I.crewWorld("c1")!.y; maxStep = Math.max(maxStep, Math.abs(v - prev)); prev = v; }
    expect(maxStep).toBeLessThan(0.15); // before the fix: an instant drop of the whole climbed height
    expect(prev).toBeCloseTo(0, 1); // ends back on the ground floor
    I.dispose();
  });
});

benchDescribe("benchmark: room panels and layer, three-deck demo and a 200-room habitat (M17.1)", () => {
  const types = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"] as const;
  const zones = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 1 + (i % 20) * 2.9, y: 1 + Math.floor(i / 20) * 5.6, width: 2.6, length: 4 }, door: { side: "south" as const, offset: 0.8 } }));
  const big = { ...demoBuilding(T), building: undefined, habitat: { shape: "rectangle" as const, width: 60, length: 58, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 29 }, width: 1 }], crewSize: 40, zones };
  it("panels cost 2 draw calls per storey whatever the room count", async () => {
    const { Immersive } = await import("./immersiveScene");
    for (const [name, s] of [["three-deck demo", demoBuilding(T)], ["200-room habitat", big]] as const) {
      const floors = new Map(floorsOf(s).map((f) => [f.id, { group: new THREE.Group() }]));
      const I = new Immersive(() => floors);
      const base = { scenario: s, ls: null, generationKW: 0, batteryFrac: 0, sunDir: { x: 0, y: 1 }, repairs: [], rooms: null, flows: [], crew: [], fire: null, breach: null, smokeFallback: null, wallHeight: 2.4, overall: "nominal" as const };
      const t0 = performance.now(); I.setData(base, "k"); const build = performance.now() - t0;
      const t1 = performance.now(); for (let i = 0; i < 20; i++) I.setData({ ...base, overall: i % 2 ? "caution" : "nominal" }, "k"); const tick = (performance.now() - t1) / 20;
      let panelDraws = 0, draws = 0;
      for (const f of floors.values()) f.group.traverse((o) => { if ((o as THREE.Mesh).isMesh || (o as THREE.Points).isPoints) { draws++; if (o.name.startsWith("panel:")) panelDraws++; } });
      const n = roomPanels(s).length;
      console.log(`M17.1 bench ${name}: ${n} panels → ${panelDraws} panel draw calls (before the fix: ${3 * n}); layer ${draws} draw calls; build ${build.toFixed(1)} ms; per-tick update (status change) ${tick.toFixed(2)} ms`);
      expect(panelDraws).toBe(2 * new Set(roomPanels(s).map((p) => p.floorId)).size);
      I.dispose();
    }
    expect(roomPanels(big).length).toBeGreaterThan(50); // narrow 2.6 m rooms: furniture often fills the wall beside the door at panel height
  });
});


describe("crew routing performance (M17.2)", () => {
  const types = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"] as const;
  const grid = (n: number, cols: number) => ({ ...demoBuilding(T), building: undefined, habitat: { shape: "rectangle" as const, width: cols * 2.9 + 2, length: Math.ceil(n / cols) * 5.6 + 2, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 3 }, width: 1 }], crewSize: 40,
    zones: Array.from({ length: n }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 1 + (i % cols) * 2.9, y: 1 + Math.floor(i / cols) * 5.6, width: 2.6, length: 4 }, door: { side: "south" as const, offset: 0.8 } })) });
  const big = grid(200, 20);
  const world = extendWorld(navWorld(big, buildStoreys(big, defaultWallSettings(big))), big, equipmentUnits(big)), fl = world.floors.get("ground")!;
  const cs = [...fl.colliders, ...(world.obstacles.get("ground") ?? [])];
  const centre = (z: { rect: { x: number; y: number; width: number; length: number } }): PlanPoint => ({ floorId: "ground", x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 });
  it("large storeys route on the coarse grid and legs still keep ≥ 0.1 m from every collider", () => {
    const R = new Router(cs, fl.bounds);
    expect(R.coarse).not.toBeNull();
    expect(R.coarse!.cell).toBe(CREW_NAV.coarseCell);
    let routed = 0, legs = 0;
    for (let k = 0; k < 40; k++) {
      const p = crewPath(big, centre(big.zones[(k * 7) % 200]), centre(big.zones[(k * 37 + 11) % 200]));
      for (let i = 1; i < p.length; i++) {
        const A = toScene(big.habitat, p[i - 1]), B = toScene(big.habitat, p[i]), r = R.route({ x: A.x, z: A.z }, { x: B.x, z: B.z });
        legs++;
        if (!r) continue;
        routed++;
        for (let q = 2; q < r.length - 1; q++) for (let t = 0; t <= 20; t++) {
          const x = r[q - 1].x + (r[q].x - r[q - 1].x) * (t / 20), z = r[q - 1].z + (r[q].z - r[q - 1].z) * (t / 20);
          expect(cs.some((c) => x > c.minX - 0.1 && x < c.maxX + 0.1 && z > c.minZ - 0.1 && z < c.maxZ + 0.1)).toBe(false);
        }
      }
    }
    expect(routed / legs).toBeGreaterThan(0.95);
  });
  it("a door too narrow for the coarse grid falls back to the fine grid (doors stay passable)", () => {
    const wall: Collider[] = [{ minX: -0.06, maxX: 0.06, minZ: -25, maxZ: -0.275 }, { minX: -0.06, maxX: 0.06, minZ: 0.275, maxZ: 25 }]; // 0.55 m gap
    const bounds = { minX: -25, maxX: 25, minZ: -25, maxZ: 25 }, R = new Router(wall, bounds);
    expect(R.coarse).not.toBeNull();
    expect(findPath(R.coarse!, { x: -3, z: 5 }, { x: 3, z: 5 })).toBeNull();
    const p = R.route({ x: -3, z: 5 }, { x: 3, z: 5 })!;
    expect(p).not.toBeNull();
    for (let i = 1; i < p.length; i++) if (Math.sign(p[i - 1].x) !== Math.sign(p[i].x)) { const t = -p[i - 1].x / (p[i].x - p[i - 1].x); expect(Math.abs(p[i - 1].z + (p[i].z - p[i - 1].z) * t)).toBeLessThan(0.275); }
  });
  it("searches reuse the grid's buffers and repeated routes come from the cache", () => {
    const box: Collider = { minX: -0.5, maxX: 0.5, minZ: -2, maxZ: 2 }, g = buildGrid([box], { minX: -5, maxX: 5, minZ: -5, maxZ: 5 });
    const s0 = routeStats.searches, h0 = routeStats.cacheHits;
    const p1 = findPath(g, { x: -3, z: 0 }, { x: 3, z: 0 })!, buf = g.scratch!.g;
    findPath(g, { x: -3, z: 1 }, { x: 3, z: -1 });
    expect(g.scratch!.g).toBe(buf); // no new buffers for a second search
    const p2 = findPath(g, { x: -3, z: 0 }, { x: 3, z: 0 })!;
    expect(p2).toEqual(p1);
    expect(routeStats.searches - s0).toBe(2); expect(routeStats.cacheHits - h0).toBe(1);
  });
  it("40 crew changing route at once: no work in the simulation update, every animation frame bounded, all routed", async () => {
    const { Immersive } = await import("./immersiveScene");
    const floors = new Map([["ground", { group: new THREE.Group() }]]), I = new Immersive(() => floors);
    I.setNav(world);
    const base = { scenario: big, ls: null, generationKW: 0, batteryFrac: 0, sunDir: { x: 0, y: 1 }, repairs: [], rooms: null, flows: [], fire: null, breach: null, smokeFallback: null, wallHeight: 2.4, overall: "nominal" as const };
    const crew = (shift: number) => Array.from({ length: 40 }, (_, k) => ({ id: `c${k}`, name: "c", role: "engineer" as const, activity: "work" as const, health: 100, fatigue: 0, outside: false, room: null, ...centre(big.zones[(k * 7 + shift * 37) % 200]) }));
    I.setData({ ...base, crew: crew(0) }, "k");
    let t = performance.now(); I.setData({ ...base, crew: crew(1) }, "k"); const update = performance.now() - t;
    expect(I.routesPending).toBe(40);
    let worst = 0, frames = 0;
    while (I.routesPending && frames < 200) { t = performance.now(); I.animate(1 / 60); worst = Math.max(worst, performance.now() - t); frames++; }
    console.log(`M17.2: 40 re-routes on 200 rooms: simulation update ${update.toFixed(2)} ms, ${frames} frames to route all, worst frame ${worst.toFixed(1)} ms (before: one ≈ 330 ms freeze)`);
    expect(update).toBeLessThan(10);
    expect(I.routesPending).toBe(0);
    expect(worst).toBeLessThan(40); // budget 4 ms + at most one move; generous for parallel test load
    I.dispose();
  });
  benchIt("benchmark: 40 moves on the 3-deck demo, 200 rooms and 800 rooms (before M17.2: 2.6 / 326 / 1164 ms)", () => {
    for (const [name, s, fid] of [["3-deck demo", demoBuilding(T), "ground"], ["200 rooms", big, "ground"], ["800 rooms", grid(800, 40), "ground"]] as const) {
      const w = name === "200 rooms" ? world : extendWorld(navWorld(s, buildStoreys(s, defaultWallSettings(s))), s, equipmentUnits(s)), f = w.floors.get(fid)!;
      const R = new Router([...f.colliders, ...(w.obstacles.get(fid) ?? [])], f.bounds), zs = floorScenario(s, fid).zones, st = { ...routeStats };
      let total = 0, worst = 0;
      for (let k = 0; k < 40; k++) {
        const p = crewPath(s, centre(zs[(k * 7) % zs.length]), centre(zs[(k * 37 + 11) % zs.length])), t = performance.now();
        for (let i = 1; i < p.length; i++) { const A = toScene(s.habitat, p[i - 1]), B = toScene(s.habitat, p[i]); R.route({ x: A.x, z: A.z }, { x: B.x, z: B.z }); }
        const ms = performance.now() - t; total += ms; worst = Math.max(worst, ms);
      }
      const g = R.coarse ?? R.fineGrid();
      console.log(`M17.2 bench ${name}: grid ${g.cell} m ${g.nx}×${g.nz}; 40 moves ${total.toFixed(1)} ms, worst move ${worst.toFixed(1)} ms; ${routeStats.searches - st.searches} searches, ${routeStats.cacheHits - st.cacheHits} cache hits, ${routeStats.expanded - st.expanded} nodes expanded; buffers ${((g.nx * g.nz * 12) / 1048576).toFixed(2)} MB once`);
      expect(total).toBeLessThan(name === "800 rooms" ? 600 : 300); // generous under parallel load
    }
  }, 60000);
});


describe("3D view logic and review fixes 5–7 (M17.3)", () => {
  const s = demoBuilding(T), sts = buildStoreys(s, defaultWallSettings(s)), world = extendWorld(navWorld(s, sts), s, equipmentUnits(s));
  const leaf = sts.find((x) => x.floor.id === "ground")!.structure.doors[0], at = { x: leaf.box.centre.x, z: leaf.box.centre.z }, far = { x: at.x + 20, z: at.z };
  it("doors: open for a crew figure near them only while the astronaut walks on that storey; locks, overrides and fixed modes win", () => {
    expect(doorTargetWith(leaf, far, [], "auto")).toBe(0); // astronaut far away, no crew: shut
    expect(doorTargetWith(leaf, far, [at], "auto")).toBe(1); // a crew member at the door opens it
    expect(doorTargetWith(leaf, null, [], "auto")).toBe(1); // nobody walking: overview keeps doors open
    expect(doorTargetWith(leaf, far, [at], "auto", "closed")).toBe(0);
    expect(doorTargetWith(leaf, far, [at], "closed")).toBe(0);
    expect(doorTargetWith({ ...leaf, locked: true }, at, [at], "open")).toBe(0);
  });
  it("camera: the boom shortens at once behind a shut door, eases back out, and the camera never ends up past the door", () => {
    // Astronaut walks away from a shut door with the door behind; the camera stays on the astronaut's side.
    const fl = world.floors.get("ground")!, shut = doorColliders([leaf], () => 0), c0 = shut[0];
    const alongX = c0.maxX - c0.minX > c0.maxZ - c0.minZ; // door spans x: it separates along z
    const n = alongX ? { x: 0, z: 1 } : { x: 1, z: 0 }; // try both sides of the door
    for (const sgn of [1, -1]) {
      let boom: number = BOOM.length;
      for (let k = 0; k < 30; k++) {
        const d = 0.28 + k * 0.02, a = { x: at.x + n.x * sgn * d, z: at.z + n.z * sgn * d }, back = { x: -n.x * sgn, z: -n.z * sgn };
        const want = boomLength(fl.index, a, back, BOOM.length, shut);
        const prev = boom; boom = stepBoom(boom, want, 1 / 30);
        expect(boom).toBeLessThanOrEqual(Math.max(want, prev) + 1e-9);
        const cam = boomCamera(a, back, 0, 1.6, boom);
        expect((cam.x - at.x) * n.x * sgn + (cam.z - at.z) * n.z * sgn, `side ${sgn} step ${k}`).toBeGreaterThan(0); // same side as the astronaut
        expect(cam.y).toBeLessThanOrEqual(2.1 + 1e-9); // below a 2.4 m ceiling
      }
    }
    expect(stepBoom(0.5, 2.4, 1 / 30)).toBeGreaterThan(0.5); expect(stepBoom(0.5, 2.4, 1 / 30)).toBeLessThan(2.4); expect(stepBoom(2, 0.6, 1 / 30)).toBe(0.6);
  });
  it("crew routing in the layer: a figure moving between rooms never passes through furniture, units or walls on the way", async () => {
    const { Immersive } = await import("./immersiveScene");
    const floors = new Map(floorsOf(s).map((f) => [f.id, { group: new THREE.Group() }])), I = new Immersive(() => floors);
    I.setNav(world);
    const fl = world.floors.get("ground")!, cs = [...fl.colliders, ...(world.obstacles.get("ground") ?? [])];
    const base = { scenario: s, ls: null, generationKW: 0, batteryFrac: 0, sunDir: { x: 0, y: 1 }, repairs: [], rooms: null, flows: [], fire: null, breach: null, smokeFallback: null, wallHeight: 2.4, overall: "nominal" as const };
    const zs = floorScenario(s, "ground").zones, c = (z: typeof zs[0]) => ({ x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 });
    let checked = 0;
    for (let k = 0; k < zs.length; k++) {
      const A = zs[k], B = zs[(k + 3) % zs.length], crew = (p: { x: number; y: number }) => [{ id: "c", name: "c", role: "engineer" as const, activity: "work" as const, health: 100, fatigue: 0, outside: false, room: null, floorId: "ground", ...p }];
      I.setData({ ...base, crew: crew(c(A)) }, `k${k}`); I.animate(0); I.setData({ ...base, crew: crew(c(B)) }, `k${k}`);
      const a = toScene(s.habitat, c(A)), b = toScene(s.habitat, c(B));
      for (let f = 0; f < 400; f++) {
        I.animate(1 / 60);
        const p = I.crewWorld("c")!;
        if (Math.hypot(p.x - a.x, p.z - a.z) < 0.9 || Math.hypot(p.x - b.x, p.z - b.z) < 0.9) continue; // the short hop off a seat or bunk
        expect(cs.some((q) => p.x > q.minX + 0.02 && p.x < q.maxX - 0.02 && p.z > q.minZ + 0.02 && p.z < q.maxZ - 0.02), `${A.name} → ${B.name}`).toBe(false);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(200);
    I.dispose();
  });
  it("fix 6: crouch-walking swings the hips and keeps both feet on the floor (no sliding)", () => {
    const foot = (j: ReturnType<typeof joints>, i: number) => ({ y: BODY.hip + j.dy - BODY.thigh * Math.cos(j.hip[i]) - BODY.shin * Math.cos(j.hip[i] + j.knee[i]), z: -(BODY.thigh * Math.sin(j.hip[i]) + BODY.shin * Math.sin(j.hip[i] + j.knee[i])) });
    const zs: number[] = [];
    for (const a of [-0.5, -0.25, 0, 0.25, 0.5]) {
      const j = joints("crouch", a, 0);
      for (const i of [0, 1]) { const f = foot(j, i); expect(Math.abs(f.y), `a=${a} leg ${i}`).toBeLessThan(0.08); expect(j.knee[i]).toBeLessThan(0); }
      zs.push(foot(j, 0).z);
    }
    expect(Math.max(...zs) - Math.min(...zs)).toBeGreaterThan(0.15); // the foot travels with the swing (before: fixed legs)
    expect(joints("crouch", 0, 0)).toMatchObject({ hip: [1.1, 1.1] }); // standing still crouched: unchanged pose
  });
  it("fix 7: the antenna aims at the Earth drawn in the sky (one source), in the layer too", async () => {
    expect(antennaAim("lunar")).toBe(SKY.lunar.earth!.dir);
    expect(antennaAim("orbit")).toBe(SKY.orbit.earth!.dir);
    expect(antennaAim("mars")).toHaveLength(3); expect(antennaAim("earth")).toHaveLength(3);
    const { Immersive } = await import("./immersiveScene");
    const floors = new Map(floorsOf(s).map((f) => [f.id, { group: new THREE.Group() }])), I = new Immersive(() => floors);
    I.setData({ scenario: s, ls: null, generationKW: 0, batteryFrac: 0, sunDir: { x: 0, y: 1 }, repairs: [], rooms: null, flows: [], crew: [], fire: null, breach: null, smokeFallback: null, wallHeight: 2.4, overall: "nominal", surroundings: "lunar" }, "k");
    const ant = floors.get("ground")!.group.children.find((o) => o.name === "antenna")!, dish = ant.children.find((c) => c.type === "Group")!;
    expect(new THREE.Vector3(0, 1, 0).applyQuaternion(dish.quaternion).dot(new THREE.Vector3(...SKY.lunar.earth!.dir).normalize())).toBeCloseTo(1, 6);
    I.dispose();
  });
});
