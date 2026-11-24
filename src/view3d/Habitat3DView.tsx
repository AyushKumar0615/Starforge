import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { allZones, floorOfZone, floorScenario, floorsOf, servedFloors } from "../domain/building";
import type { BuildingEgress } from "../domain/buildingEgress";
import type { Finding, HabitatScenario, HabitatZone, Route } from "../domain/types";
import { ZONE_META } from "../zoneMeta";
import { applyOverlayVisibility, applySceneModel, applyStructure, type Built, type BuiltStructure, type Pick } from "./applyScene";
import { cameraPreset, PRESET_LABELS, type PresetName } from "./cameraPresets";
import { cutawaySides, MODE_HELP, MODE_LABELS, modeSpec, OVERLAYS, sectionPlane, VIEW_MODES, visibleLayers, type LayerKey, type ViewMode } from "./modes";
import { VIEW3D } from "./coords";
import { buildSceneModel, COLORS } from "./sceneModel";
import { buildStoreys, chainPoints } from "./storeys";
import { defaultWallSettings, itemBounds, LAYERS, type Structure, type WallSettings } from "./structure";
import { look, routePose, stepWalker, WALK, type Walker } from "./walker";

// 3D VIEW (ORBITAL M8 advanced, M9 multi-storey). Generated from the 2D model, which stays the source of truth.
// One group per storey, placed at its elevation (plus the explode gap). A storey's architecture rebuilds only
// when that storey (or the wall settings) changed; overlays on selection, audit and preview changes; modes,
// layers, storey visibility and explode never rebuild. Renders on demand, with an animation loop only while
// walking or following a route.

type Props = {
  visible: boolean;
  scenario: HabitatScenario; // whole layout, frozen during a 2D drag (App's routeSource), so no rebuilds on pointer moves
  building: BuildingEgress; // evacuation for every storey (M9); a single-floor layout has one storey
  floorId: string; // the storey being edited in 2D
  onFloor: (id: string) => void;
  findings?: Finding[];
  selectedId: string | null;
  preview: { to: HabitatZone[]; routes: Route[]; valid: boolean } | null; // optimizer preview (active storey)
  onSelect: (id: string | null) => void;
};
type Quality = "low" | "medium" | "high";
type Motion = { kind: "walk" } | { kind: "route"; zoneId: string } | null;
type FloorMode = "all" | "isolate" | "below";
type FloorObjects = { group: THREE.Group; src: Structure | null; structure: BuiltStructure | null; overlays: Built | null };

const PRESETS: PresetName[] = ["plan", "iso", "front", "side", "fit"];
const LAYER_LABELS: Record<LayerKey, string> = { floor: "Floors", shell: "Hull", roof: "Roof", walls: "Room walls", doors: "Doors", windows: "Windows", ceilings: "Ceilings", lighting: "Lighting", structure: "Columns", furniture: "Furniture", vertical: "Stairs, lifts & ladders", utilities: "Utility conduits", routes: "Evacuation routes", safety: "Safety findings", analysis: "Corridors & bottlenecks" };
const coarse = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
const disposeObject = (o: THREE.Object3D) => o.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose?.(); });

export default function Habitat3DView({ visible, scenario, building, floorId, onFloor, findings, selectedId, preview, onSelect }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const three = useRef<{
    renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; sun: THREE.DirectionalLight; grid: THREE.GridHelper;
    floors: Map<string, FloorObjects>; chain: THREE.Line | null; outline: THREE.LineSegments | null; composer: EffectComposer | null; clip: THREE.Plane[]; render: () => void;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<ViewMode>("cutaway");
  const [overrides, setOverrides] = useState<Partial<Record<LayerKey, boolean>>>({});
  const [quality, setQuality] = useState<Quality>(() => (coarse() ? "low" : "medium"));
  const [section, setSection] = useState<{ axis: "x" | "z"; at: number }>({ axis: "x", at: 0.5 });
  const fs = useMemo(() => floorsOf(scenario), [scenario]);
  const tallest = Math.max(...fs.map((f) => f.clearHeight));
  const [walls, setWalls] = useState<WallSettings>(() => ({ ...defaultWallSettings(scenario), wallHeight: tallest }));
  const [speed, setSpeed] = useState(WALK.speed);
  const [motion, setMotion] = useState<Motion>(null);
  const [item, setItem] = useState<Pick | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [floorMode, setFloorMode] = useState<FloorMode>("all");
  const [hidden, setHidden] = useState<string[]>([]);
  const [explode, setExplode] = useState(0);
  const multi = fs.length > 1;

  // A new tallest clear height resets the wall height to it (walls never exceed their storey).
  useEffect(() => setWalls((w) => ({ ...w, wallHeight: tallest })), [tallest]);
  const storeys = useMemo(() => buildStoreys(scenario, walls), [scenario, walls]);
  const frame = scenario.habitat;
  // Overlays per storey (routes, findings, selection; the optimizer preview only on the edited storey).
  const models = useMemo(() => new Map(storeys.map((st) => [st.floor.id, buildSceneModel({ scenario: floorScenario(scenario, st.floor.id), egress: building.floors.get(st.floor.id)!, findings, selectedId, preview: st.floor.id === floorId ? preview : null, wallHeight: st.structure.wallHeight, frame })])), [storeys, building, findings, selectedId, preview, floorId]); // eslint-disable-line react-hooks/exhaustive-deps
  const layers = useMemo(() => visibleLayers(mode, overrides), [mode, overrides]);
  // World height of each storey's floor surface: elevation plus the exploded-view gap.
  const yOf = (id: string) => { const st = storeys.find((x) => x.floor.id === id); return st ? st.floor.elevation + st.rank * explode : 0; };
  const shown = (id: string) => {
    if (hidden.includes(id)) return false;
    const me = fs.find((f) => f.id === id), act = fs.find((f) => f.id === floorId);
    if (!me || !act) return true;
    return floorMode === "all" || (floorMode === "isolate" ? id === floorId : me.elevation <= act.elevation);
  };

  // Everything render() needs that changes without a rebuild.
  const view = useRef({ mode, layers, section, walking: false, W: frame.width, L: frame.length, dims: new Map<string, [number, number]>() });
  view.current = { mode, layers, section, walking: motion !== null, W: frame.width, L: frame.length, dims: new Map(fs.map((f) => [f.id, [f.width, f.length]])) };

  // One-time setup: renderer, environment, lights, camera, controls. Everything is disposed on unmount.
  useEffect(() => {
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas.current!, antialias: true });
    } catch {
      setError("The 3D view needs WebGL, which is not available in this browser. The 2D plan has all the same information.");
      return;
    }
    renderer.localClippingEnabled = true;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.0;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#0b1220"); // (not the clear colour, so post-processing keeps it)
    const pmrem = new THREE.PMREMGenerator(renderer);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    scene.environmentIntensity = 0.45;
    scene.add(new THREE.HemisphereLight("#dfe8ff", "#1a2235", 0.9));
    const sun = new THREE.DirectionalLight("#fff4e0", 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);
    const grid = new THREE.GridHelper(1, 1, "#22324f", "#16233b");
    scene.add(grid);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.minDistance = 1;
    const t = { renderer, scene, camera, controls, sun, grid, floors: new Map<string, FloorObjects>(), chain: null as THREE.Line | null, outline: null as THREE.LineSegments | null, composer: null as EffectComposer | null, clip: [] as THREE.Plane[], render: () => {} };
    t.render = () => {
      const v = view.current, spec = modeSpec(v.mode);
      const lay = v.walking ? { ...v.layers, roof: true, ceilings: true } : v.layers;
      for (const [id, fo] of t.floors) {
        const [w, l] = v.dims.get(id) ?? [v.W, v.L];
        // Cut-away sides per storey (each storey has its own size; all share the ground floor's origin).
        const cam = { x: camera.position.x + v.W / 2 - w / 2, z: camera.position.z + v.L / 2 - l / 2 };
        fo.structure?.apply(lay, spec.cutaway && !v.walking ? cutawaySides(cam, w, l) : [], spec.shellOpacity, spec.wallOpacity);
        if (fo.overlays) applyOverlayVisibility(fo.overlays, lay);
      }
      if (t.chain) t.chain.visible = lay.routes;
      // Section: one shared plane array on the habitat's materials only (the ground grid is never cut).
      t.clip.length = 0;
      if (spec.section && !v.walking) {
        const p = sectionPlane(v.section.axis, v.section.at, v.W, v.L);
        t.clip.push(new THREE.Plane(new THREE.Vector3(...p.normal), p.constant));
      }
      for (const fo of t.floors.values()) fo.group.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && m.clippingPlanes !== t.clip) { m.clippingPlanes = t.clip; m.needsUpdate = true; } });
      if (t.composer) t.composer.render(); else renderer.render(scene, camera);
    };
    controls.addEventListener("change", () => t.render());
    three.current = t;
    const ro = new ResizeObserver(() => {
      const el = wrap.current;
      if (!el || !el.clientWidth || !el.clientHeight) return;
      renderer.setSize(el.clientWidth, el.clientHeight, false);
      t.composer?.setSize(el.clientWidth, el.clientHeight);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      t.render();
    });
    ro.observe(wrap.current!);
    return () => {
      ro.disconnect();
      controls.dispose();
      for (const fo of t.floors.values()) { fo.structure?.dispose(); fo.overlays?.dispose(); }
      if (t.chain) disposeObject(t.chain);
      if (t.outline) disposeObject(t.outline);
      t.composer?.dispose();
      grid.geometry.dispose(); (grid.material as THREE.Material).dispose();
      env.dispose(); pmrem.dispose();
      renderer.dispose();
      three.current = null;
    };
  }, []);

  // Quality: Low = no shadows, 1× pixels; Medium = soft shadows; High = shadows + ambient occlusion (GTAO).
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    let cancelled = false;
    t.renderer.setPixelRatio(quality === "low" ? 1 : Math.min(window.devicePixelRatio, 2));
    t.renderer.shadowMap.enabled = quality !== "low";
    t.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && !Array.isArray(m)) m.needsUpdate = true; });
    t.composer?.dispose();
    t.composer = null;
    if (quality === "high") {
      // Loaded only when High is chosen, so the default 3D chunk stays smaller.
      Promise.all([import("three/examples/jsm/postprocessing/EffectComposer.js"), import("three/examples/jsm/postprocessing/RenderPass.js"), import("three/examples/jsm/postprocessing/GTAOPass.js"), import("three/examples/jsm/postprocessing/OutputPass.js")])
        .then(([{ EffectComposer }, { RenderPass }, { GTAOPass }, { OutputPass }]) => {
          if (cancelled || !three.current) return;
          const el = wrap.current!, c = new EffectComposer(t.renderer);
          c.addPass(new RenderPass(t.scene, t.camera));
          c.addPass(new GTAOPass(t.scene, t.camera, el.clientWidth, el.clientHeight));
          c.addPass(new OutputPass());
          c.setSize(el.clientWidth, el.clientHeight);
          t.composer = c;
          t.render();
        })
        .catch(() => { setNotice("Ambient occlusion could not be loaded; showing Medium quality."); setQuality("medium"); });
    }
    const el = wrap.current;
    if (el?.clientWidth) t.renderer.setSize(el.clientWidth, el.clientHeight, false);
    t.render();
    return () => { cancelled = true; };
  }, [quality]);

  // Camera presets frame the whole building (all storeys, exploded or not).
  const lo = fs[0], hi = fs[fs.length - 1];
  const bottom = yOf(lo.id), top = yOf(hi.id) + hi.clearHeight;
  const envelope = { shape: "rectangle" as const, width: Math.max(...fs.map((f) => f.width)), length: Math.max(...fs.map((f) => f.length)), clearHeight: top - bottom };
  const setPreset = (name: PresetName) => {
    const t = three.current;
    if (!t) return;
    const pose = cameraPreset(envelope, name, t.camera.aspect || 16 / 9, t.camera.fov);
    t.camera.position.set(pose.position.x, pose.position.y + bottom, pose.position.z);
    t.controls.target.set(pose.target.x, pose.target.y + bottom, pose.target.z);
    t.controls.maxDistance = 3 * Math.max(envelope.width, envelope.length, envelope.clearHeight) + 20;
    t.controls.update();
    t.render();
  };
  // Go to a storey: make it the edited storey and move the camera's focus to its height (same viewing angle).
  const goToLevel = (id: string) => {
    onFloor(id);
    const t = three.current, f = fs.find((x) => x.id === id);
    if (!t || !f) return;
    const dy = yOf(id) + f.clearHeight / 2 - t.controls.target.y;
    t.camera.position.y += dy; t.controls.target.y += dy;
    t.controls.update();
    t.render();
  };

  // Architecture: per storey; a storey is rebuilt only when its own structure changed (storeys.ts caches them).
  const firstFrame = useRef(true);
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const ids = new Set(storeys.map((st) => st.floor.id));
    for (const [id, fo] of t.floors) if (!ids.has(id)) { t.scene.remove(fo.group); fo.structure?.dispose(); fo.overlays?.dispose(); t.floors.delete(id); }
    for (const st of storeys) {
      let fo = t.floors.get(st.floor.id);
      if (!fo) { fo = { group: new THREE.Group(), src: null, structure: null, overlays: null }; fo.group.name = `storey:${st.floor.id}`; t.floors.set(st.floor.id, fo); t.scene.add(fo.group); }
      if (fo.src !== st.structure) {
        if (fo.structure) { fo.group.remove(fo.structure.group); fo.structure.dispose(); }
        fo.structure = applyStructure(st.structure);
        fo.src = st.structure;
        fo.group.add(fo.structure.group);
      }
    }
    if (firstFrame.current) { firstFrame.current = false; setPreset("iso"); } else t.render();
  }, [storeys]); // eslint-disable-line react-hooks/exhaustive-deps

  // Overlays: rebuilt on selection, audit, preview or route changes (cheap).
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    for (const [id, model] of models) {
      const fo = t.floors.get(id);
      if (!fo) continue;
      if (fo.overlays) { fo.group.remove(fo.overlays.group); fo.overlays.dispose(); }
      fo.overlays = applySceneModel(model);
      fo.group.add(fo.overlays.group);
    }
    t.render();
  }, [models]);

  // Storey placement (elevation + explode) and visibility (all / isolate / up to the edited storey / hidden):
  // moves and hides existing groups, never rebuilds. The selected room's route across storeys is redrawn here.
  const chain = selectedId ? building.chains.get(selectedId) : undefined;
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    for (const st of storeys) {
      const fo = t.floors.get(st.floor.id);
      if (!fo) continue;
      fo.group.position.y = yOf(st.floor.id);
      fo.group.visible = shown(st.floor.id);
    }
    if (t.chain) { t.scene.remove(t.chain); disposeObject(t.chain); t.chain = null; }
    if (chain && chain.length > 1) {
      t.chain = new THREE.Line(new THREE.BufferGeometry().setFromPoints(chainPoints(scenario, chain, yOf).map((p) => new THREE.Vector3(p.x, p.y, p.z))), new THREE.LineBasicMaterial({ color: COLORS.selected }));
      t.chain.name = "cross-storey-route";
      t.scene.add(t.chain);
    }
    const r = Math.hypot(envelope.width, envelope.length) / 2 + 2;
    t.grid.position.y = bottom - 0.21;
    t.sun.position.set(r * 0.6, top + r * 1.6, r * 0.9);
    t.sun.target.position.set(0, bottom, 0);
    t.sun.target.updateMatrixWorld();
    Object.assign(t.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.5, far: r * 4 + (top - bottom) * 2 });
    t.sun.shadow.camera.updateProjectionMatrix();
    t.render();
  }, [storeys, explode, floorMode, hidden, floorId, chain]); // eslint-disable-line react-hooks/exhaustive-deps

  // Mode, layers and section changes only re-render.
  useEffect(() => { three.current?.render(); }, [layers, mode, section]);

  // A new building size: ground grid, fog, depth range, and a fresh framing.
  const sizeKey = `${envelope.width}x${envelope.length}x${top - bottom}`;
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const r = Math.hypot(envelope.width, envelope.length, top - bottom) / 2 + 2;
    t.grid.scale.setScalar(Math.ceil(r * 6));
    t.scene.fog = new THREE.Fog("#0b1220", r * 4, r * 9);
    t.camera.far = r * 10; // tight depth range: sharper shadows and ambient occlusion
    t.camera.updateProjectionMatrix();
    if (!firstFrame.current) setPreset("iso");
  }, [sizeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (visible) three.current?.render(); else setMotion(null); }, [visible]);

  // Selected furniture: outline its bounds (in its storey's group); dropped when the selection moves elsewhere.
  useEffect(() => { if (item?.zoneId && item.zoneId !== selectedId) setItem(null); }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (t.outline) { t.outline.parent?.remove(t.outline); disposeObject(t.outline); t.outline = null; }
    const st = item?.itemId ? storeys.find((x) => x.structure.parts.some((p) => p.itemId === item.itemId)) : undefined;
    const b = st && item?.itemId ? itemBounds(st.structure, item.itemId) : null;
    if (st && b) {
      t.outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(b.size.x + 0.06, b.size.y + 0.06, b.size.z + 0.06)), new THREE.LineBasicMaterial({ color: "#fbbf24" }));
      t.outline.position.set(b.centre.x, b.centre.y, b.centre.z);
      t.floors.get(st.floor.id)?.group.add(t.outline);
    }
    t.render();
  }, [item, storeys]);

  // WALKTHROUGH and ROUTE FOLLOWING: an animation loop runs only while one of them is active.
  const walker = useRef<Walker>({ x: 0, z: 0, yaw: 0, pitch: 0 });
  const keys = useRef(new Set<string>());
  const saved = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const motionRef = useRef<Motion>(null);
  motionRef.current = motion;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const active = storeys.find((x) => x.floor.id === floorId) ?? storeys[0];
  const routeOf = (zoneId: string | null) => (zoneId ? building.chains.get(zoneId) ?? null : null);

  useEffect(() => {
    const t = three.current;
    if (!t || !motion) return;
    saved.current = { pos: t.camera.position.clone(), target: t.controls.target.clone() };
    t.controls.enabled = false;
    // Walking happens on the edited storey; route following runs along the whole cross-storey route.
    const structure = active.structure, base = yOf(active.floor.id);
    const eye = Math.min(WALK.eye, structure.wallHeight - 0.25);
    let y = base;
    if (motion.kind === "walk") walker.current = { ...structure.spawn, pitch: 0 };
    const pts = motion.kind === "route" ? chainPoints(scenario, routeOf(motion.zoneId) ?? [], yOf).map((p) => ({ ...p, y: p.y - VIEW3D.routeLift })) : [];
    let d = 0, last = performance.now(), raf = 0;
    const frame = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const k = keys.current, fast = k.has("shift") ? 2 : 1;
      if (motionRef.current?.kind === "walk") {
        const input = { forward: (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0), right: (k.has("d") ? 1 : 0) - (k.has("a") ? 1 : 0) };
        // Arrow keys turn, so the walkthrough also works without a mouse (or without pointer lock).
        const turn = (k.has("arrowleft") ? 1 : 0) - (k.has("arrowright") ? 1 : 0);
        walker.current = stepWalker({ ...walker.current, yaw: walker.current.yaw + turn * 1.8 * dt }, input, dt, speedRef.current * fast, structure.colliders, structure.bounds);
      } else {
        d += speedRef.current * fast * dt;
        const p = routePose(pts, d);
        walker.current = { x: p.x, z: p.z, yaw: p.yaw, pitch: -0.08 };
        y = p.y;
        if (p.done) { setMotion(null); setNotice("Reached the exit."); return; }
      }
      const w = walker.current;
      t.camera.position.set(w.x, y + eye, w.z);
      t.camera.rotation.set(w.pitch, w.yaw, 0, "YXZ");
      t.render();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setMotion(null); return; }
      const key = e.key.toLowerCase();
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift"].includes(key)) { e.preventDefault(); if (e.type === "keydown") keys.current.add(key); else keys.current.delete(key); }
    };
    const onMouse = (e: MouseEvent) => { if (document.pointerLockElement === canvas.current) walker.current = look(walker.current, e.movementX, e.movementY); };
    const onLock = () => { if (motionRef.current?.kind === "walk" && document.pointerLockElement !== canvas.current) setMotion(null); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    document.addEventListener("mousemove", onMouse);
    document.addEventListener("pointerlockchange", onLock);
    return () => {
      cancelAnimationFrame(raf);
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      document.removeEventListener("mousemove", onMouse);
      document.removeEventListener("pointerlockchange", onLock);
      keys.current.clear();
      if (document.pointerLockElement === canvas.current) document.exitPointerLock();
      const s = saved.current;
      if (three.current && s) { t.camera.position.copy(s.pos); t.controls.target.copy(s.target); t.controls.enabled = true; t.controls.update(); t.render(); }
    };
  }, [motion?.kind, motion?.kind === "route" ? motion.zoneId : null, active.structure]); // eslint-disable-line react-hooks/exhaustive-deps

  const canWalk = !coarse();
  const startWalk = async () => {
    setNotice(null);
    setMotion({ kind: "walk" });
    try { await canvas.current?.requestPointerLock(); } catch { /* mouse look unavailable: arrows turn instead (shown in the HUD) */ }
    canvas.current?.focus();
  };
  const selRoute = routeOf(selectedId);

  // Click (not drag) picks a piece of furniture or a room; empty space clears the selection.
  const down = useRef<{ x: number; y: number } | null>(null);
  const onPointerUp = (e: React.PointerEvent) => {
    const t = three.current, d = down.current;
    down.current = null;
    if (!t || motion || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
    const rect = canvas.current!.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, t.camera);
    // Visible storeys only (the raycaster ignores visibility itself); pickers per storey.
    const shownFloors = [...t.floors.values()].filter((fo) => fo.group.visible);
    const objects = shownFloors.flatMap((fo) => [...(fo.structure?.group.children ?? []), ...(fo.overlays?.group.children ?? [])]).filter((o) => o.visible);
    const planes = t.clip;
    const hits = ray.intersectObjects(objects, false).filter((h) => planes.every((p) => p.distanceToPoint(h.point) >= 0));
    const pickers = shownFloors.flatMap((fo) => [fo.structure, fo.overlays]).filter(Boolean) as Built[];
    const hit = hits.map((h) => pickers.map((b) => b.pick(h.object, h.instanceId)).find((p) => p) ?? null).find((p) => p !== null) ?? null;
    // Furniture and connections show a label; rooms (also on other storeys) become the selection everywhere.
    setItem(hit?.itemId || hit?.connId ? hit : null);
    onSelect(hit?.zoneId ?? null);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (motion) return;
    const i = Number(e.key) - 1;
    if (i >= 0 && i < PRESETS.length) { e.preventDefault(); setPreset(PRESETS[i]); }
    if (e.key === "Escape") { setItem(null); onSelect(null); }
  };

  const sel = allZones(scenario).find((z) => z.id === selectedId);
  const selFloor = selectedId ? fs.find((f) => f.id === floorOfZone(scenario, selectedId)) : undefined;
  const totalRooms = fs.reduce((n, f) => n + floorScenario(scenario, f.id).zones.length, 0);
  const summary = !multi ? models.get(fs[0].id)?.summary ?? "" : `3D view of a ${fs.length}-storey habitat (${fs.map((f) => `${f.name} at ${f.elevation} m`).join(", ")}) with ${totalRooms} rooms and ${scenario.building?.connections.length ?? 0} vertical connections. ${[...building.floors.values()].reduce((n, e) => n + e.routes.length, 0)} evacuation routes, ${building.unreachable.length} rooms without a route${building.disconnectedFloors.length ? `, ${building.disconnectedFloors.length} storeys without a stair or ladder to the exit` : ""}${findings ? `, ${findings.filter((f) => f.severity === "error").length} rule errors from the last audit` : ""}.`;
  const setMode2 = (m: ViewMode) => { setMode(m); setOverrides({}); };
  return (
    <div className="view3d" ref={wrap} hidden={!visible}>
      {error ? <p className="view3d-error" role="alert">{error}</p> : (
        <canvas ref={canvas} tabIndex={0} role="img" aria-label={summary} onKeyDown={onKeyDown}
          onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })} onPointerUp={onPointerUp}
          onClick={() => { if (motion?.kind === "walk" && document.pointerLockElement !== canvas.current) canvas.current?.requestPointerLock()?.catch?.(() => {}); }} />
      )}
      {!motion && <div className="view3d-top">
        <div className="view3d-bar" role="toolbar" aria-label="View mode">
          {VIEW_MODES.map((m) => <button key={m} className={`btn small${m === mode ? " active" : ""}`} aria-pressed={m === mode} title={MODE_HELP[m]} onClick={() => setMode2(m)}>{MODE_LABELS[m]}</button>)}
        </div>
        <div className="view3d-bar" role="toolbar" aria-label="Camera presets">
          {PRESETS.map((p, i) => <button key={p} className="btn small" onClick={() => setPreset(p)} aria-keyshortcuts={String(i + 1)} title={`${PRESET_LABELS[p]} (key ${i + 1})`}>{PRESET_LABELS[p]}</button>)}
        </div>
        {multi && (
        <div className="view3d-levels" role="group" aria-label="Storeys: elevation and navigation">
          {[...fs].reverse().map((f) => (
            <button key={f.id} className={`btn small${f.id === floorId ? " active" : ""}`} aria-pressed={f.id === floorId} onClick={() => goToLevel(f.id)} title={`Edit ${f.name} and move the camera to it`}>
              <span className="lvl-name">{f.name}</span> <span className="mono">{f.elevation >= 0 ? "+" : ""}{f.elevation} m</span>
            </button>
          ))}
        </div>
        )}
        {sel && <div className="view3d-label" aria-live="polite">{item?.label ? <><b>{item.label}</b> · </> : null}<b>{sel.name}</b> · {ZONE_META[sel.type].label} · {sel.rect.width} × {sel.rect.length} m{multi && selFloor ? ` · ${selFloor.name}` : ""}{sel.locked ? " · locked" : ""}</div>}
        {!sel && item?.connId && <div className="view3d-label" aria-live="polite"><b>{item.label}</b> · {(() => { const c = scenario.building?.connections.find((x) => x.id === item.connId); const sf = c ? servedFloors(scenario, c) : []; return sf.length ? `${sf[0].name} → ${sf[sf.length - 1].name}` : ""; })()}</div>}
        {notice && <p className="view3d-notice" role="status">{notice} <button className="btn small" onClick={() => setNotice(null)}>Dismiss</button></p>}
      </div>}
      <div className="view3d-bottom">
        {!motion && <div className="view3d-tools">
          <button className="btn small" onClick={startWalk} disabled={!canWalk} title={canWalk ? "First-person walkthrough of the edited storey, from the exit or a stair landing (WASD to move, arrows to turn, mouse to look, Shift faster, Esc to leave)" : "Walkthrough needs a mouse and keyboard"}>Walk through</button>
          <button className="btn small" disabled={!selRoute} onClick={() => { setNotice(null); setMotion({ kind: "route", zoneId: selectedId! }); }}
            title={selRoute ? "Follow the selected room's evacuation route to the exit" : "Select a room with an evacuation route first"}>Walk exit route</button>
          <details className="view3d-panel">
            <summary className="btn small">Layers &amp; settings</summary>
            <div className="view3d-panel-body">
              <fieldset><legend>Layers</legend>
                {[...LAYERS, ...OVERLAYS].map((k) => (
                  <label key={k}><input type="checkbox" checked={layers[k]} onChange={(e) => setOverrides((o) => ({ ...o, [k]: e.target.checked }))} /> {LAYER_LABELS[k]}</label>
                ))}
              </fieldset>
              {multi && <fieldset><legend>Storeys</legend>
                {([["all", "All storeys"], ["isolate", "Only the edited storey"], ["below", "Up to the edited storey"]] as const).map(([v, label]) => (
                  <label key={v}><input type="radio" name="floor-mode" checked={floorMode === v} onChange={() => setFloorMode(v)} /> {label}</label>
                ))}
                {[...fs].reverse().map((f) => <label key={f.id}><input type="checkbox" checked={!hidden.includes(f.id)} onChange={(e) => setHidden((h) => (e.target.checked ? h.filter((x) => x !== f.id) : [...h, f.id]))} /> Show {f.name}</label>)}
                <label>Exploded view {explode.toFixed(1)} m <input type="range" min={0} max={8} step={0.5} value={explode} onChange={(e) => setExplode(Number(e.target.value))} /></label>
              </fieldset>}
              {mode === "section" && <fieldset><legend>Section plane</legend>
                <label>Cut across <select value={section.axis} onChange={(e) => setSection((s) => ({ ...s, axis: e.target.value as "x" | "z" }))}><option value="x">width (X)</option><option value="z">length (Y)</option></select></label>
                <label>Position <input type="range" min={0} max={1} step={0.01} value={section.at} onChange={(e) => setSection((s) => ({ ...s, at: Number(e.target.value) }))} /></label>
              </fieldset>}
              <fieldset><legend>Walls (display only)</legend>
                <label>Wall height {walls.wallHeight.toFixed(1)} m <input type="range" min={1.8} max={tallest} step={0.1} value={walls.wallHeight} onChange={(e) => setWalls((w) => ({ ...w, wallHeight: Number(e.target.value) }))} /></label>
                <label>Wall thickness {Math.round(walls.wallThickness * 100)} cm <input type="range" min={0.06} max={0.3} step={0.02} value={walls.wallThickness} onChange={(e) => setWalls((w) => ({ ...w, wallThickness: Number(e.target.value) }))} /></label>
                <label><input type="checkbox" checked={walls.windows} onChange={(e) => setWalls((w) => ({ ...w, windows: e.target.checked }))} /> Hull windows</label>
              </fieldset>
              <fieldset><legend>Rendering</legend>
                <label>Quality <select value={quality} onChange={(e) => setQuality(e.target.value as Quality)}><option value="low">Low (no shadows)</option><option value="medium">Medium (shadows)</option><option value="high">High (shadows + ambient occlusion)</option></select></label>
                <label>Walking speed {speed.toFixed(1)} m/s <input type="range" min={0.5} max={4} step={0.1} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} /></label>
              </fieldset>
            </div>
          </details>
        </div>}
        <p className="view3d-note">Schematic 3D: wall heights, windows and furniture are illustrative and do not affect any check. All measurements come from the 2D plan. {MODE_HELP[mode]}</p>
      </div>
      {motion && (
        <div className="view3d-hud" role="status">
          {motion.kind === "walk" ? <>Walkthrough{multi ? ` on ${active.floor.name}` : ""} · W/S or ↑/↓ move, A/D step sideways, ←/→ turn, click the view to look with the mouse, Shift faster · Esc to leave</> : <>Following the evacuation route of {allZones(scenario).find((z) => z.id === motion.zoneId)?.name}{multi ? " (stairs and ladders included)" : ""} · Shift faster · Esc to stop</>}
          <button className="btn small" onClick={() => setMotion(null)}>Leave</button>
        </div>
      )}
    </div>
  );
}
