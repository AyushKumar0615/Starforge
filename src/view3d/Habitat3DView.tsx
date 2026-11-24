import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import type { EgressAnalysis } from "../domain/egress";
import type { Finding, HabitatScenario, HabitatZone, Route } from "../domain/types";
import { ZONE_META } from "../zoneMeta";
import { applyOverlayVisibility, applySceneModel, applyStructure, type Built, type BuiltStructure, type Pick } from "./applyScene";
import { cameraPreset, PRESET_LABELS, type PresetName } from "./cameraPresets";
import { cutawaySides, MODE_HELP, MODE_LABELS, modeSpec, OVERLAYS, sectionPlane, VIEW_MODES, visibleLayers, type LayerKey, type ViewMode } from "./modes";
import { buildSceneModel } from "./sceneModel";
import { buildStructure, defaultWallSettings, itemBounds, LAYERS, type WallSettings } from "./structure";
import { look, routePose, stepWalker, WALK, type Walker } from "./walker";

// 3D VIEW (ORBITAL M8, advanced). Generated from the 2D model, which stays the source of truth.
// Architecture (structure.ts) rebuilds only on layout or wall-setting changes; overlays (sceneModel.ts)
// on selection, audit and preview changes; modes and layers never rebuild. Renders on demand, with an
// animation loop only while walking or following a route.

type Props = {
  visible: boolean;
  scenario: HabitatScenario; // frozen during a 2D drag (App's routeSource), so no rebuilds on pointer moves
  egress: EgressAnalysis;
  findings?: Finding[];
  selectedId: string | null;
  preview: { to: HabitatZone[]; routes: Route[]; valid: boolean } | null;
  onSelect: (id: string | null) => void;
};
type Quality = "low" | "medium" | "high";
type Motion = { kind: "walk" } | { kind: "route"; zoneId: string } | null;

const PRESETS: PresetName[] = ["plan", "iso", "front", "side", "fit"];
const LAYER_LABELS: Record<LayerKey, string> = { floor: "Floors", shell: "Hull", roof: "Roof", walls: "Room walls", doors: "Doors", windows: "Windows", ceilings: "Ceilings", lighting: "Lighting", structure: "Columns", furniture: "Furniture", routes: "Evacuation routes", safety: "Safety findings", analysis: "Corridors & bottlenecks" };
const coarse = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;

export default function Habitat3DView({ visible, scenario, egress, findings, selectedId, preview, onSelect }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const three = useRef<{
    renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; sun: THREE.DirectionalLight; grid: THREE.GridHelper;
    structure: BuiltStructure | null; overlays: Built | null; outline: THREE.LineSegments | null; composer: EffectComposer | null; clip: THREE.Plane[]; render: () => void;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [mode, setMode] = useState<ViewMode>("cutaway");
  const [overrides, setOverrides] = useState<Partial<Record<LayerKey, boolean>>>({});
  const [quality, setQuality] = useState<Quality>(() => (coarse() ? "low" : "medium"));
  const [section, setSection] = useState<{ axis: "x" | "z"; at: number }>({ axis: "x", at: 0.5 });
  const [walls, setWalls] = useState<WallSettings>(() => defaultWallSettings(scenario));
  const [speed, setSpeed] = useState(WALK.speed);
  const [motion, setMotion] = useState<Motion>(null);
  const [item, setItem] = useState<Pick | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // A new clear height resets the wall height to it (walls never exceed the habitat).
  useEffect(() => setWalls((w) => ({ ...w, wallHeight: scenario.habitat.clearHeight })), [scenario.habitat.clearHeight]);
  const structure = useMemo(() => buildStructure(scenario, walls), [scenario, walls]);
  const model = useMemo(() => buildSceneModel({ scenario, egress, findings, selectedId, preview, wallHeight: structure.wallHeight }), [scenario, egress, findings, selectedId, preview, structure.wallHeight]);
  const layers = useMemo(() => visibleLayers(mode, overrides), [mode, overrides]);

  // Everything render() needs that changes without a rebuild.
  const view = useRef({ mode, layers, section, walking: false, W: scenario.habitat.width, L: scenario.habitat.length });
  view.current = { mode, layers, section, walking: motion !== null, W: scenario.habitat.width, L: scenario.habitat.length };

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
    controls.maxPolarAngle = Math.PI / 2 - 0.02; // never below the floor
    controls.minDistance = 1;
    const t = { renderer, scene, camera, controls, sun, grid, structure: null as BuiltStructure | null, overlays: null as Built | null, outline: null as THREE.LineSegments | null, composer: null as EffectComposer | null, clip: [] as THREE.Plane[], render: () => {} };
    t.render = () => {
      const v = view.current, spec = modeSpec(v.mode);
      const lay = v.walking ? { ...v.layers, roof: true, ceilings: true } : v.layers;
      t.structure?.apply(lay, spec.cutaway && !v.walking ? cutawaySides(camera.position, v.W, v.L) : [], spec.shellOpacity, spec.wallOpacity);
      if (t.overlays) applyOverlayVisibility(t.overlays, lay);
      // Section: one shared plane array on the habitat's materials only (the ground grid is never cut).
      t.clip.length = 0;
      if (spec.section && !v.walking) {
        const p = sectionPlane(v.section.axis, v.section.at, v.W, v.L);
        t.clip.push(new THREE.Plane(new THREE.Vector3(...p.normal), p.constant));
      }
      for (const g of [t.structure?.group, t.overlays?.group]) g?.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && m.clippingPlanes !== t.clip) { m.clippingPlanes = t.clip; m.needsUpdate = true; } });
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
      t.structure?.dispose();
      t.overlays?.dispose();
      t.outline?.geometry.dispose(); (t.outline?.material as THREE.Material | undefined)?.dispose();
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

  const setPreset = (name: PresetName) => {
    const t = three.current;
    if (!t) return;
    const pose = cameraPreset(scenario.habitat, name, t.camera.aspect || 16 / 9, t.camera.fov);
    t.camera.position.set(pose.position.x, pose.position.y, pose.position.z);
    t.controls.target.set(pose.target.x, pose.target.y, pose.target.z);
    t.controls.maxDistance = 3 * Math.max(scenario.habitat.width, scenario.habitat.length) + 20;
    t.controls.update();
    t.render();
  };

  // Architecture: rebuilt when the layout or the wall settings change.
  const firstFrame = useRef(true);
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (t.structure) { t.scene.remove(t.structure.group); t.structure.dispose(); }
    t.structure = applyStructure(structure);
    t.scene.add(t.structure.group);
    if (firstFrame.current) { firstFrame.current = false; setPreset("iso"); } else t.render();
  }, [structure]); // eslint-disable-line react-hooks/exhaustive-deps

  // Overlays: rebuilt on selection, audit, preview or route changes.
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (t.overlays) { t.scene.remove(t.overlays.group); t.overlays.dispose(); }
    t.overlays = applySceneModel(model);
    t.scene.add(t.overlays.group);
    t.render();
  }, [model]);

  // Mode, layers and section changes only re-render.
  useEffect(() => { three.current?.render(); }, [layers, mode, section]);

  // A new habitat size: fit the sun's shadow camera, the ground grid and fog, and reframe.
  const { width: W, length: L, clearHeight: H } = scenario.habitat;
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const r = Math.hypot(W, L) / 2 + 2;
    t.sun.position.set(r * 0.6, r * 1.6 + H, r * 0.9);
    Object.assign(t.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.5, far: r * 4 + H });
    t.sun.shadow.camera.updateProjectionMatrix();
    t.grid.scale.setScalar(Math.ceil(r * 6));
    t.grid.position.y = -0.21;
    t.scene.fog = new THREE.Fog("#0b1220", r * 4, r * 9);
    t.camera.far = r * 10; // tight depth range: sharper shadows and ambient occlusion
    t.camera.updateProjectionMatrix();
    if (!firstFrame.current) setPreset("iso");
  }, [W, L, H]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (visible) three.current?.render(); else setMotion(null); }, [visible]);

  // Selected furniture: outline its bounds; dropped when the 2D selection moves to another room.
  useEffect(() => { if (item && item.zoneId !== selectedId) setItem(null); }, [selectedId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (t.outline) { t.scene.remove(t.outline); t.outline.geometry.dispose(); (t.outline.material as THREE.Material).dispose(); t.outline = null; }
    const b = item?.itemId ? itemBounds(structure, item.itemId) : null;
    if (b) {
      t.outline = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(b.size.x + 0.06, b.size.y + 0.06, b.size.z + 0.06)), new THREE.LineBasicMaterial({ color: "#fbbf24" }));
      t.outline.position.set(b.centre.x, b.centre.y, b.centre.z);
      t.scene.add(t.outline);
    }
    t.render();
  }, [item, structure]);

  // WALKTHROUGH and ROUTE FOLLOWING: an animation loop runs only while one of them is active.
  const walker = useRef<Walker>({ x: 0, z: 0, yaw: 0, pitch: 0 });
  const keys = useRef(new Set<string>());
  const saved = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const motionRef = useRef<Motion>(null);
  motionRef.current = motion;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const route = (zoneId: string | null) => egress.routes.find((r) => r.zoneId === zoneId) ?? null;
  const routePoints = (zoneId: string) => (route(zoneId)?.points ?? []).map((p) => ({ x: p.x - W / 2, y: 0, z: p.y - L / 2 }));

  useEffect(() => {
    const t = three.current;
    if (!t || !motion) return;
    saved.current = { pos: t.camera.position.clone(), target: t.controls.target.clone() };
    t.controls.enabled = false;
    const eye = Math.min(WALK.eye, structure.wallHeight - 0.25);
    if (motion.kind === "walk") walker.current = { ...structure.spawn, pitch: 0 };
    const pts = motion.kind === "route" ? routePoints(motion.zoneId) : [];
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
        if (p.done) { setMotion(null); setNotice("Reached the exit."); return; }
      }
      const w = walker.current;
      t.camera.position.set(w.x, eye, w.z);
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
  }, [motion?.kind, motion?.kind === "route" ? motion.zoneId : null, structure]); // eslint-disable-line react-hooks/exhaustive-deps

  const canWalk = !coarse();
  const startWalk = async () => {
    setNotice(null);
    setMotion({ kind: "walk" });
    try { await canvas.current?.requestPointerLock(); } catch { /* mouse look unavailable: arrows turn instead (shown in the HUD) */ }
    canvas.current?.focus();
  };
  const selRoute = route(selectedId);

  // Click (not drag) picks a piece of furniture or a room; empty space clears the selection.
  const down = useRef<{ x: number; y: number } | null>(null);
  const onPointerUp = (e: React.PointerEvent) => {
    const t = three.current, d = down.current;
    down.current = null;
    if (!t?.structure || motion || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
    const rect = canvas.current!.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, t.camera);
    const objects = [...t.structure.group.children, ...(t.overlays?.group.children ?? [])].filter((o) => o.visible);
    const planes = t.clip;
    const hits = ray.intersectObjects(objects, false).filter((h) => planes.every((p) => p.distanceToPoint(h.point) >= 0));
    const hit = hits.map((h) => t.structure!.pick(h.object, h.instanceId) ?? t.overlays?.pick(h.object, h.instanceId) ?? null).find((p) => p !== null) ?? null;
    setItem(hit?.itemId ? hit : null);
    onSelect(hit?.zoneId ?? null);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (motion) return;
    const i = Number(e.key) - 1;
    if (i >= 0 && i < PRESETS.length) { e.preventDefault(); setPreset(PRESETS[i]); }
    if (e.key === "Escape") { setItem(null); onSelect(null); }
  };

  const sel = scenario.zones.find((z) => z.id === selectedId);
  const setMode2 = (m: ViewMode) => { setMode(m); setOverrides({}); };
  return (
    <div className="view3d" ref={wrap} hidden={!visible}>
      {error ? <p className="view3d-error" role="alert">{error}</p> : (
        <canvas ref={canvas} tabIndex={0} role="img" aria-label={model.summary} onKeyDown={onKeyDown}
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
        {sel && <div className="view3d-label" aria-live="polite">{item?.label ? <><b>{item.label}</b> · </> : null}<b>{sel.name}</b> · {ZONE_META[sel.type].label} · {sel.rect.width} × {sel.rect.length} m{sel.locked ? " · locked" : ""}</div>}
        {notice && <p className="view3d-notice" role="status">{notice} <button className="btn small" onClick={() => setNotice(null)}>Dismiss</button></p>}
      </div>}
      <div className="view3d-bottom">
        {!motion && <div className="view3d-tools">
          <button className="btn small" onClick={startWalk} disabled={!canWalk} title={canWalk ? "First-person walkthrough from the emergency exit (WASD to move, arrows to turn, mouse to look, Shift faster, Esc to leave)" : "Walkthrough needs a mouse and keyboard"}>Walk through</button>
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
              {mode === "section" && <fieldset><legend>Section plane</legend>
                <label>Cut across <select value={section.axis} onChange={(e) => setSection((s) => ({ ...s, axis: e.target.value as "x" | "z" }))}><option value="x">width (X)</option><option value="z">length (Y)</option></select></label>
                <label>Position <input type="range" min={0} max={1} step={0.01} value={section.at} onChange={(e) => setSection((s) => ({ ...s, at: Number(e.target.value) }))} /></label>
              </fieldset>}
              <fieldset><legend>Walls (display only)</legend>
                <label>Wall height {walls.wallHeight.toFixed(1)} m <input type="range" min={1.8} max={H} step={0.1} value={walls.wallHeight} onChange={(e) => setWalls((w) => ({ ...w, wallHeight: Number(e.target.value) }))} /></label>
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
          {motion.kind === "walk" ? <>Walkthrough · W/S or ↑/↓ move, A/D step sideways, ←/→ turn, click the view to look with the mouse, Shift faster · Esc to leave</> : <>Following the evacuation route of {scenario.zones.find((z) => z.id === motion.zoneId)?.name} · Shift faster · Esc to stop</>}
          <button className="btn small" onClick={() => setMotion(null)}>Leave</button>
        </div>
      )}
    </div>
  );
}
