import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { EgressAnalysis } from "../domain/egress";
import type { Finding, HabitatScenario, HabitatZone, Route } from "../domain/types";
import { ZONE_META } from "../zoneMeta";
import { applySceneModel, type Built } from "./applyScene";
import { cameraPreset, PRESET_LABELS, type PresetName } from "./cameraPresets";
import { buildSceneModel } from "./sceneModel";

// 3D VIEW (ORBITAL M8). Read-only view generated from the 2D model; the 2D editor stays the source of truth.
// Renders only on demand (camera move, data change, resize): no animation loop, no GPU use when idle.

type Props = {
  visible: boolean;
  scenario: HabitatScenario; // frozen during a 2D drag (App's routeSource), so no rebuilds on pointer moves
  egress: EgressAnalysis;
  findings?: Finding[];
  selectedId: string | null;
  preview: { to: HabitatZone[]; routes: Route[]; valid: boolean } | null;
  onSelect: (id: string | null) => void;
};

const PRESETS: PresetName[] = ["plan", "iso", "front", "side", "fit"];

export default function Habitat3DView({ visible, scenario, egress, findings, selectedId, preview, onSelect }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const three = useRef<{ renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; built: Built | null; render: () => void } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const model = useMemo(() => buildSceneModel({ scenario, egress, findings, selectedId, preview }), [scenario, egress, findings, selectedId, preview]);

  // One-time setup: renderer, camera, lights, controls. Everything is disposed on unmount.
  useEffect(() => {
    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({ canvas: canvas.current!, antialias: true });
    } catch {
      setError("The 3D view needs WebGL, which is not available in this browser. The 2D plan has all the same information.");
      return;
    }
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.setClearColor("#0b1220");
    const scene = new THREE.Scene();
    scene.add(new THREE.HemisphereLight("#dfe8ff", "#1a2235", 1.6));
    const sun = new THREE.DirectionalLight("#ffffff", 1.4);
    sun.position.set(20, 40, 30);
    scene.add(sun);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.maxPolarAngle = Math.PI / 2 - 0.02; // never below the floor
    controls.minDistance = 1;
    const render = () => renderer.render(scene, camera);
    controls.addEventListener("change", render);
    three.current = { renderer, scene, camera, controls, built: null, render };
    const ro = new ResizeObserver(() => {
      const el = wrap.current;
      if (!el || !el.clientWidth || !el.clientHeight) return;
      renderer.setSize(el.clientWidth, el.clientHeight, false);
      camera.aspect = el.clientWidth / el.clientHeight;
      camera.updateProjectionMatrix();
      render();
    });
    ro.observe(wrap.current!);
    return () => {
      ro.disconnect();
      controls.dispose();
      three.current?.built?.dispose();
      renderer.dispose();
      three.current = null;
    };
  }, []);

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

  // Rebuild the scene when the model changes (after a completed edit, a selection, a preview, an audit).
  const firstFrame = useRef(true);
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    t.built?.dispose();
    if (t.built) t.scene.remove(t.built.group);
    t.built = applySceneModel(model);
    t.scene.add(t.built.group);
    if (firstFrame.current) { firstFrame.current = false; setPreset("iso"); } else t.render();
  }, [model]); // eslint-disable-line react-hooks/exhaustive-deps

  // A new habitat size gets a fresh framing.
  const dims = `${scenario.habitat.width}x${scenario.habitat.length}x${scenario.habitat.clearHeight}`;
  useEffect(() => { if (!firstFrame.current) setPreset("iso"); }, [dims]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (visible) three.current?.render(); }, [visible]);

  // Click (not drag) on a room selects it; empty space clears the selection.
  const down = useRef<{ x: number; y: number } | null>(null);
  const onPointerUp = (e: React.PointerEvent) => {
    const t = three.current, d = down.current;
    down.current = null;
    if (!t?.built || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
    const rect = canvas.current!.getBoundingClientRect();
    const ndc = new THREE.Vector2(((e.clientX - rect.left) / rect.width) * 2 - 1, -((e.clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, t.camera);
    const hit = ray.intersectObjects(t.built.group.children, false).map((h) => t.built!.pick(h.object, h.instanceId)).find((id) => id !== null);
    onSelect(hit ?? null);
  };
  const onKeyDown = (e: React.KeyboardEvent) => {
    const i = Number(e.key) - 1;
    if (i >= 0 && i < PRESETS.length) { e.preventDefault(); setPreset(PRESETS[i]); }
    if (e.key === "Escape") onSelect(null);
  };

  const sel = scenario.zones.find((z) => z.id === selectedId);
  return (
    <div className="view3d" ref={wrap} hidden={!visible}>
      {error ? <p className="view3d-error" role="alert">{error}</p> : (
        <canvas ref={canvas} tabIndex={0} role="img" aria-label={model.summary} onKeyDown={onKeyDown}
          onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })} onPointerUp={onPointerUp} />
      )}
      <div className="view3d-bar" role="toolbar" aria-label="Camera presets">
        {PRESETS.map((p, i) => <button key={p} className="btn small" onClick={() => setPreset(p)} aria-keyshortcuts={String(i + 1)} title={`${PRESET_LABELS[p]} (key ${i + 1})`}>{PRESET_LABELS[p]}</button>)}
      </div>
      {sel && <div className="view3d-label" aria-live="polite"><b>{sel.name}</b> · {ZONE_META[sel.type].label} · {sel.rect.width} × {sel.rect.length} m{sel.locked ? " · locked" : ""}</div>}
      <p className="view3d-note">Schematic 3D: walls, heights and doors are illustrative. All measurements come from the 2D plan. Drag to orbit, right-drag or two fingers to pan, scroll or pinch to zoom.</p>
    </div>
  );
}
