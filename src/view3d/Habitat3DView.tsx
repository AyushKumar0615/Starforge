import { coverageColor, type Coverage, type TwinMode } from "../components/mission-control/MissionControl";
import type { DrillOverlay } from "../components/EmergencyDrillPanel";
import { DRILL_LAYER_IDS, DRILL_LAYERS, drillGeometry, type DrillLayer } from "./drillOverlay";
import { buildOutpost } from "./outpost";
import { overlaps } from "../domain/geometry";
import { connectionGeometry, footprint, moduleGraph, modulesOf, moduleScenario } from "../domain/modules";
import type { Exit } from "../domain/types";
import { useEffect, useMemo, useRef, useState } from "react";
import * as THREE from "three";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import type { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { allZones, floorOfZone, floorScenario, floorsOf, servedFloors } from "../domain/building";
import type { BuildingEgress } from "../domain/buildingEgress";
import type { Finding, HabitatScenario, HabitatZone, Route } from "../domain/types";
import { ZONE_META } from "../zoneMeta";
import { applyOverlayVisibility, applySceneModel, applyStructure, makeMaterialSet, type Built, type BuiltStructure, type MaterialSet, type Pick } from "./applyScene";
import { cameraPreset, PRESET_LABELS, type PresetName } from "./cameraPresets";
import { cutawaySides, MODE_HELP, MODE_LABELS, modeSpec, OVERLAYS, sectionPlane, VIEW_MODES, visibleLayers, type LayerKey, type ViewMode } from "./modes";
import { toScene, VIEW3D, type Box } from "./coords";
import { AIR_METRIC_LABEL, AIR_METRICS, airColor, ALL_SIM_LAYERS, markerLayer, SIM_LAYER_LABEL, SIM_LAYERS, type AirMetric, type SimLayers } from "./atmosphereView";
import type { NodeValues } from "../sim/atmosphere";
import { doorColliders, doorTargetWith, leafKey, leafOffset, nearestDoor, stepDoor, type DoorMode } from "./doors";
import { groundShades, LIGHTING, LIGHTING_LABEL, milkyWay, starColours, starPositions, SURROUNDINGS, SURROUNDINGS_LABEL, type Lighting, type Surroundings } from "./environment";
import { CROUCH, exitDistanceAt, GAIT, headBob, linkInReach, navWorld, spawnAstronaut, stepAstronaut, transfer, type Astronaut, type Gravity, type NavWorld, type Transfer } from "./navigation";
import { atExit, drillResult, nearestLights, roomAt, SIM_LABEL, simState, sunAt, type SimMode } from "./simulation";
import type { LifeLimits, LsState, Reading, Status } from "../sim/lifeSupport";
import { makeAstronaut, swing } from "./astronaut";
import { craters, MOONS, ROCK_COUNT, rocks, SKY, terrainHeight } from "./terrain";
import { colourTexture, earthData, moonData, setDetail as setSurface, withDetail } from "./materials";
import { prng } from "../optimize/prng";
import { EQUIPMENT, equipmentOf, nearestEquipment, statusColor, zoneOfItem, type EquipmentAction } from "./equipment";
import { Immersive } from "./immersiveScene";
import { BOOM, boomCamera, boomLength, stepBoom } from "./crewNav";
import { airlocks, antennaSpot, equipmentUnits, extendWorld, unitCommand, unitStatus, type UnitKind } from "./immersive";
import type { ImmersiveInput } from "./immersiveInput";
import type { MissionAction } from "../mission/mission";
import { nodeStatus } from "../sim/atmosphere";
import { buildSceneModel, COLORS, type SceneModel } from "./sceneModel";
import { HullScene } from "./hullScene";
import { ZeroGScene } from "./zeroG";
import { hullTop } from "../domain/hull";
import { storeyOptions } from "./storeys";
import { buildStoreys, chainPoints, furnitureEverywhere, type Detail, type Storey } from "./storeys";
import { defaultWallSettings, itemBounds, LAYERS, partBounds, type Part, type Structure, type WallSettings } from "./structure";
import { look, routePose, WALK } from "./walker";
import { fitHabitatExterior, loadHabitatExterior, type HabitatExterior } from "./habitatExterior";
import { drillProgress as drillProgressOf, NO_HAZARDS, planDrill, type DrillConfig } from "../domain/evacSim";
import { EvacScene } from "./evacScene";
import { EngScene } from "./engScene";
import { RoomLabels } from "./roomLabels";
import { habitatOf } from "../sim/lifeSupport";
import { ENG_KINDS, ENG_LABEL, engOverlay, levelColor, SOURCE_LABEL, type EngKind } from "../sim/engOverlays";
import EvacuationPanel from "../components/EvacuationPanel";

// 3D VIEW (ORBITAL M8 advanced, M9 multi-storey). Generated from the 2D model, which stays the source of truth.
// One group per storey, placed at its elevation (plus the explode gap). A storey's architecture rebuilds only
// when that storey (or the wall settings) changed; overlays on selection, audit and preview changes; modes,
// layers, storey visibility and explode never rebuild. Renders on demand, with an animation loop only while
// walking, following a route or while doors are moving.
// M10: one material set shared by all storeys; overlays rebuilt only for storeys whose inputs changed;
// sliding doors; lighting (day / night / emergency) and surroundings (lunar / Mars / orbit); furniture detail
// for very large buildings; an astronaut who changes storey by stair, ladder or lift (E / Q) with a HUD.
// M11: simulation modes (power failure, fire drill with a timer), room light switches, a daily sun arc, a pool
// of real interior point lights near the camera, bloom on High, cached shadow maps (re-rendered only when
// something that casts or receives shadows changed), lower resolution while orbiting very large buildings,
// gait by gravity, crouching, locked doors drawn red and always shut.

type Props = {
  visible: boolean;
  twinMode?: TwinMode;
  coverage?: Coverage;
  cameraReset?: number;
  engineeringRequest?: number;
  cameraZoom?: { factor: number };
  drillOverlay?: DrillOverlay | null;
  project?: HabitatScenario;
  showRoutes?: boolean;
  moduleId?: string;
  scenario: HabitatScenario; // whole layout, frozen during a 2D drag (App's routeSource), so no rebuilds on pointer moves
  building: BuildingEgress; // evacuation for every storey (M9); a single-floor layout has one storey
  floorId: string; // the storey being edited in 2D
  onFloor: (id: string) => void;
  findings?: Finding[];
  selectedId: string | null;
  preview: { to: HabitatZone[]; routes: Route[]; valid: boolean } | null; // optimizer preview (active storey)
  onSelect: (id: string | null) => void;
  // Phase 5: entrances, module passages and other modules picked in 3D; the selected entrance is outlined.
  selectedExitId?: string | null;
  onPick?: (p: { kind: "exit" | "passage" | "module"; id: string }) => void;
  // M12: shared environment (with the life-support simulation) and the simulation's live state.
  env: { surroundings: Surroundings; hour: number };
  onEnv: (p: Partial<{ surroundings: Surroundings; hour: number }>) => void;
  life: { status: Status; readings: Reading[]; state: LsState };
  onEquipment: (a: EquipmentAction, zoneId?: string) => void;
  // M13: the open mission (null = none): status strip, event markers (fire, failed equipment, breach).
  mission?: { name: string; clock: string; phase: string; destination: string; health: number; markers: { kind: "fire" | "failure" | "breach" | "crew" | "leak"; floorId: string; x: number; y: number; label: string; health?: number }[]; fireZoneId: string | null; evacuated: boolean; failed: string[]; crew: number;
    // M15 (spatial missions): per-room conditions and ventilation links (door/hatch points, open or isolated).
    limits?: LifeLimits; // M21: the mission's own status limits (absent = defaults)
    rooms?: { zoneId: string | null; floorId: string; name: string; values: NodeValues; status: "nominal" | "caution" | "unsafe"; isolated: boolean; kind?: "room" | "hall" | "airlock"; exitId?: string }[];
    links?: { floorId: string; x: number; y: number; kind: "door" | "stair" | "shaft" | "airlock"; open: boolean; ducted: boolean }[] } | null;
  // M16: the immersive layer's live input (mission or sandbox) and the commands it can send (V at a unit,
  // I at a door, buttons on a selected unit) to the same simulation.
  immersive?: ImmersiveInput | null;
  onCommand?: (c: MissionAction) => void;
  // M26: real lunar terrain around the placed habitat (height in m relative to the levelled pad; scene x = grid
  // east, scene z = grid south). Used on the lunar surface only; null = the illustrative procedural terrain.
  siteTerrain?: { key: string; name: string; height: (x: number, z: number) => number } | null;
};
type Quality = "low" | "medium" | "high";
type Motion = { kind: "walk" } | { kind: "route"; zoneId: string } | null;
type FloorMode = "all" | "isolate" | "below";
type FloorObjects = { group: THREE.Group; exterior?: THREE.Group; src: Structure | null; structure: BuiltStructure | null; overlays: Built | null; model: SceneModel | null; leaves: THREE.InstancedMesh | null };
// What a click (or hover) on the 3D view lands on. "scene" is a room, furniture or vertical connection (as before).
type Target = { kind: "crew" | "unit" | "module" | "passage" | "exit"; id: string; label: string } | { kind: "scene"; hit: Pick; label: string };
const targetKey = (x: Target | null) => (!x ? "" : x.kind === "scene" ? `scene:${x.hit.zoneId ?? ""}:${x.hit.itemId ?? ""}:${x.hit.connId ?? ""}` : `${x.kind}:${x.id}`);
type Hud = { floor: string; x: number; y: number; heading: number; exit: number | null; hint: string; floorId?: string; zoneId?: string | null };

const lunarSun = { x: -0.66, y: 0.58, z: 0.46 };
const PRESETS: PresetName[] = ["plan", "iso", "front", "side", "fit"];
const LAYER_LABELS: Record<LayerKey, string> = { floor: "Floors", shell: "Hull", roof: "Roof", walls: "Room walls", doors: "Doors", windows: "Windows", ceilings: "Ceilings", lighting: "Lighting", structure: "Columns", furniture: "Furniture", vertical: "Stairs, lifts & ladders", utilities: "Utility conduits", routes: "Evacuation routes", safety: "Safety findings", analysis: "Corridors & bottlenecks" };
const coarse = () => typeof window !== "undefined" && window.matchMedia?.("(pointer: coarse)").matches;
const disposeObject = (o: THREE.Object3D) => o.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose?.(); });

export default function Habitat3DView({ visible, project, drillOverlay, twinMode, coverage, cameraReset, engineeringRequest, cameraZoom, showRoutes = true, moduleId = "core", scenario, building, floorId, onFloor, findings, selectedId, selectedExitId = null, onPick, preview, onSelect, env, onEnv, life, onEquipment, mission = null, immersive = null, onCommand, siteTerrain = null }: Props) {
  const wrap = useRef<HTMLDivElement>(null);
  const cameraMove = useRef(0);
  const canvas = useRef<HTMLCanvasElement>(null);
  const three = useRef<{
    renderer: THREE.WebGLRenderer; scene: THREE.Scene; camera: THREE.PerspectiveCamera; controls: OrbitControls; sun: THREE.DirectionalLight; hemi: THREE.HemisphereLight; lamp: THREE.PointLight; grid: THREE.GridHelper;
    ground: THREE.Mesh; rockField: THREE.InstancedMesh; dust: THREE.Points; moon: THREE.Mesh; stars: THREE.Points; sky: THREE.Mesh; sunDisc: THREE.Mesh; earth: THREE.Mesh; pmrem: THREE.PMREMGenerator; envTex: THREE.Texture | null; materials: MaterialSet; leafMat: THREE.MeshStandardMaterial; pool: THREE.PointLight[]; shadowDirty: boolean;
    panels: { x: number; y: number; z: number; floorId: string; zoneId: string }[];
    floors: Map<string, FloorObjects>; chain: THREE.Line | null; outline: THREE.LineSegments | null; composer: EffectComposer | null; clip: THREE.Plane[]; render: () => void;
  } | null>(null);
  const [presentationChoice, setPresentationChoice] = useState<boolean | null>(null);
  const [asset, setAsset] = useState<HabitatExterior | null>(null);
  const hullRef = useRef<HullScene | null>(null); // curved hull (cylinder, modules, inflatable, dome)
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
  // Hover (fine pointers only): what a click would select, outlined and named before the click.
  const [hover, setHover] = useState<Target | null>(null);
  const connected = useRef<THREE.Group | null>(null);
  const focusAfterPick = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [floorMode, setFloorMode] = useState<FloorMode>("all");
  const [hidden, setHidden] = useState<string[]>([]);
  const [explode, setExplode] = useState(0);
  const [lighting, setLighting] = useState<Lighting>("day");
  const surroundings = env.surroundings, setSurroundings = (v: Surroundings) => onEnv({ surroundings: v });
  const [detail, setDetail] = useState<Detail>("auto");
  const [doorMode, setDoorMode] = useState<DoorMode>("auto");
  const [lampOn, setLampOn] = useState(true);
  const [sim, setSim] = useState<SimMode>("normal");
  const [drillLayers, setDrillLayers] = useState<DrillLayer[]>(DRILL_LAYER_IDS.slice());
  const [airMetric, setAirMetric] = useState<AirMetric | "off">("status"); // M15 room atmosphere overlay
  const [simLayers, setSimLayers] = useState<SimLayers>(ALL_SIM_LAYERS); // M18 layer controls
  const hour = env.hour, setHour = (v: number) => onEnv({ hour: v });
  const [helmet, setHelmet] = useState(true);
  // M16 immersive layer: animation (off with "reduce motion"), selected crew member (Follow) or equipment unit.
  const [animOn, setAnimOn] = useState(() => !(typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches));
  const [crewSel, setCrewSel] = useState<string | null>(null);
  const [follow, setFollow] = useState(false);
  const [unitSel, setUnitSel] = useState<string | null>(null);
  const imm = useRef<Immersive | null>(null);
  const immersiveOn = !!immersive;
  const immInputRef = useRef(immersive);
  immInputRef.current = immersive;
  const onCommandRef = useRef(onCommand);
  onCommandRef.current = onCommand;
  // The command at a unit for the live state (V in the walkthrough, or the button on a selected unit).
  const commandAt = (kind: UnitKind) => unitCommand(kind, lifeRef.current.state, immInputRef.current?.repairs ?? []);
  const [thirdPerson, setThirdPerson] = useState(false);
  const [roomsOff, setRoomsOff] = useState<string[]>([]);
  const roomsHere = floorScenario(scenario, floorId).zones; // M17: room light controls for the edited storey
  const floorName = fs.find((f) => f.id === floorId)?.name ?? "";
  const [hud, setHud] = useState<Hud | null>(null);
  const multi = fs.length > 1;
  // Simulation mode overrides lighting, doors and lifts while active.
  // A power failure in the life-support simulation acts like the scripted power-failure mode; an unsafe
  // life-support status switches the habitat to alarm (emergency) lighting.
  const simNow = simState(sim === "normal" && life.state.events.powerFailure ? "power-failure" : sim);
  // P0 evacuation drill: emergency lighting (optional) and doors held open while the drill panel is active.
  const [evacOn, setEvacOn] = useState(false);
  const [drill, setDrill] = useState<DrillConfig>(NO_HAZARDS);
  const [evacPlaying, setEvacPlaying] = useState(false);
  const [evacRate, setEvacRate] = useState(4);
  const [evacT, setEvacT] = useState(0);
  const [evacLights, setEvacLights] = useState(false);
  const evacTRef = useRef(0);
  const evacScene = useRef<EvacScene | null>(null);
  const effLighting = evacOn && evacLights ? "emergency" : simNow.lighting ?? (life.status === "unsafe" ? "emergency" : lighting);
  const effDoorMode = evacOn ? "open" : simNow.doorMode ?? doorMode;
  const gravity: Gravity = surroundings === "lunar" ? "moon" : surroundings === "mars" ? "mars" : "earth";

  // A new tallest clear height resets the wall height to it (walls never exceed their storey).
  useEffect(() => setWalls((w) => ({ ...w, wallHeight: tallest })), [tallest]);
  const complex = useMemo(() => {
    if (!project?.modules?.length) return null;
    const modules = modulesOf(project), open = new Set(moduleGraph(project).edges);
    const current = modules.find((m) => m.id === moduleId)!;
    const passages = (project.moduleConnections ?? []).flatMap((connection) => {
      const geometry = connectionGeometry(modules, connection);
      return geometry ? [{ connection, geometry, open: open.has(connection) }] : [];
    });
    const entrances = (id: string): Exit[] => {
      const module = modules.find((m) => m.id === id)!;
      return passages.flatMap(({ connection: c, geometry: g, open }) => {
        const port = c.from === id ? g.from : c.to === id ? g.to : null;
        return port ? [{ id: c.id, position: { x: port.point.x - module.position.x, y: port.point.y - module.position.y },
          width: c.width, height: c.height, emergency: false, state: open ? "open" : "closed", kind: c.kind === "airlock" ? "airlock" : "entrance" }] : [];
      });
    };
    return { modules, current, passages, entrances };
  }, [project, moduleId]);
  const storeys = useMemo(() => buildStoreys(complex ? { ...scenario, exits: [...scenario.exits, ...complex.entrances(moduleId)] } : scenario, walls), [scenario, walls, complex, moduleId]);
  const frame = scenario.habitat;
  // Overlays per storey (routes, findings, selection; the optimizer preview only on the edited storey). M10: a
  // storey's model is reused when none of its own inputs changed (its rooms, its evacuation analysis, which is
  // cached per storey, the findings, and whether the selection or preview is on it), so a selection change
  // rebuilds only the storeys it leaves and enters.
  const modelCache = useRef(new Map<string, { deps: unknown[]; model: SceneModel }>());
  const models = useMemo(() => new Map(storeys.map((st) => {
    const id = st.floor.id, v = floorScenario(scenario, id), eg = building.floors.get(id)!;
    const sel = selectedId && v.zones.some((z) => z.id === selectedId) ? selectedId : null, pv = id === floorId ? preview : null;
    const deps = [v.zones, v.habitat.width, v.habitat.length, v.habitat.clearHeight, v.exits, eg, findings, sel, pv, st.structure.wallHeight, frame];
    const hit = modelCache.current.get(id);
    if (hit && hit.deps.every((d, i) => d === deps[i])) return [id, hit.model] as const;
    const model = buildSceneModel({ scenario: v, egress: eg, findings, selectedId: sel, preview: pv, wallHeight: st.structure.wallHeight, frame });
    modelCache.current.set(id, { deps, model });
    return [id, model] as const;
  })), [storeys, building, findings, selectedId, preview, floorId]); // eslint-disable-line react-hooks/exhaustive-deps
  const everywhere = furnitureEverywhere(storeys, detail);
  const presentation = !motion && (presentationChoice ?? (twinMode === "Overview" && !drillOverlay && !coverage && !selectedId));
  const renderMode = presentation ? "exterior" : drillOverlay && mode === "exterior" ? "cutaway" : mode;
  const layers = useMemo(() => visibleLayers(renderMode, presentation ? {} : overrides), [renderMode, presentation, overrides]);
  // World height of each storey's floor surface: elevation plus the exploded-view gap.
  // (No exploded gap while walking: the astronaut moves through the real building.)
  const gap = motion ? 0 : explode;
  const yOf = (id: string) => { const st = storeys.find((x) => x.floor.id === id); return st ? st.floor.elevation + st.rank * gap : 0; };
  const shown = (id: string) => {
    if (hidden.includes(id)) return false;
    const me = fs.find((f) => f.id === id), act = fs.find((f) => f.id === floorId);
    if (!me || !act) return true;
    return floorMode === "all" || (floorMode === "isolate" ? id === floorId : me.elevation <= act.elevation);
  };

  // Presentation uses the exterior skin. Engineering keeps the plan-derived architecture and overlays.
  const view = useRef({ mode: renderMode, layers, section, presentation, walking: false, W: frame.width, L: frame.length, dims: new Map<string, [number, number]>(), lighting: effLighting, everywhere, floorId, lampOn, roomsOff: [] as string[] });
  view.current = { mode: renderMode, layers, section, presentation, walking: motion !== null, W: frame.width, L: frame.length, dims: new Map(fs.map((f) => [f.id, [f.width, f.length]])), lighting: effLighting, everywhere, floorId, lampOn, roomsOff };

  const heavy = useRef(false);
  heavy.current = storeys.reduce((n, st) => n + st.structure.parts.length, 0) > 20_000;
  const qualityRef = useRef(quality);
  qualityRef.current = quality;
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
    renderer.shadowMap.type = THREE.PCFShadowMap;
    // M11: shadow maps are re-rendered only when something changed (t.shadowDirty), not on every camera move.
    renderer.shadowMap.autoUpdate = false;
    const scene = new THREE.Scene();
    scene.background = new THREE.Color("#0b1220"); // (not the clear colour, so post-processing keeps it)
    const pmrem = new THREE.PMREMGenerator(renderer);
    // (The reflection map is generated from the current sky, sun and interior lights: see makeEnvironment.)
    scene.environmentIntensity = 0.45;
    const hemi = new THREE.HemisphereLight("#dfe8ff", "#1a2235", 0.9);
    scene.add(hemi);
    // Helmet lamp: follows the camera; used while walking at night or in an emergency (toggle with L).
    const lamp = new THREE.PointLight("#fff8ea", 0, 14, 1.6);
    // Interior light pool: a fixed number of point lights (constant count, so shaders never recompile),
    // moved to the ceiling panels nearest the camera.
    const pool = Array.from({ length: 6 }, () => { const l = new THREE.PointLight("#fff4e6", 0, 7, 2); scene.add(l); return l; });
    lamp.position.set(0.15, -0.1, 0);
    const sun = new THREE.DirectionalLight("#fff4e0", 2.2);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.02;
    scene.add(sun, sun.target);
    const grid = new THREE.GridHelper(1, 1, "#22324f", "#16233b");
    scene.add(grid);
    // Planetary terrain (geometry rebuilt for the place and building size: see the environment effect).
    const groundGeo = new THREE.BufferGeometry();
    // M17: procedural surface detail (regolith / sand / grass, switched per place) and a boulder field.
    const ground = new THREE.Mesh(groundGeo, withDetail(new THREE.MeshStandardMaterial({ color: "#8a8d93", roughness: 1, metalness: 0, vertexColors: true }), "regolith"));
    const rockGeo = new THREE.IcosahedronGeometry(1, 1);
    // A position-derived fracture keeps coincident triangle vertices joined.
    const rp = rockGeo.attributes.position;
    for (let i = 0; i < rp.count; i++) {
      const x = rp.getX(i), y = rp.getY(i), z = rp.getZ(i);
      const scale = 0.88 + 0.16 * Math.sin(17 * x + 11 * y) * Math.cos(12 * z - 7 * x);
      rp.setXYZ(i, x * scale + y * 0.18, y * scale, z * scale);
    }
    rockGeo.computeVertexNormals();
    const rockField = new THREE.InstancedMesh(rockGeo, withDetail(new THREE.MeshStandardMaterial({ color: "#8a8d93", roughness: 0.98, metalness: 0 }), "regolith", 0.5), ROCK_COUNT.mars);
    rockField.name = "rocks"; rockField.castShadow = true; rockField.receiveShadow = true; rockField.count = 0;
    scene.add(rockField);
    // Drifting dust outside on Mars (an environmental animation; hidden elsewhere).
    const dustGeo = new THREE.BufferGeometry(); dustGeo.setAttribute("position", new THREE.Float32BufferAttribute(new Float32Array(500 * 3), 3));
    const dust = new THREE.Points(dustGeo, new THREE.PointsMaterial({ color: "#d9a57a", size: 0.05, transparent: true, opacity: 0.45, depthWrite: false }));
    dust.name = "dust"; dust.visible = false; dust.frustumCulled = false; scene.add(dust);
    ground.receiveShadow = true;
    ground.name = "ground";
    scene.add(ground);
    // M17: coloured stars of varied brightness, a Milky Way band of faint stars, and a few bright ones (larger).
    const starGeo = new THREE.BufferGeometry(), band = milkyWay(3000, 1);
    starGeo.setAttribute("position", new THREE.Float32BufferAttribute([...starPositions(1500, 1), ...band], 3));
    starGeo.setAttribute("color", new THREE.Float32BufferAttribute([...starColours(1500), ...Array.from(starColours(3000, 19), (v) => v * 0.6)], 3));
    const stars = new THREE.Points(starGeo, new THREE.PointsMaterial({ size: 1.2, sizeAttenuation: false, fog: false, vertexColors: true }));
    stars.name = "stars";
    const brightGeo = new THREE.BufferGeometry();
    brightGeo.setAttribute("position", new THREE.Float32BufferAttribute(starPositions(90, 1, 23), 3));
    brightGeo.setAttribute("color", new THREE.Float32BufferAttribute(Array.from(starColours(90, 29), (v) => Math.min(1, v * 2.5)), 3));
    stars.add(new THREE.Points(brightGeo, new THREE.PointsMaterial({ size: 2.4, sizeAttenuation: false, fog: false, vertexColors: true })));
    scene.add(stars);
    // Sky dome (vertex-coloured gradient), sun disc and Earth (from the Moon, or below in orbit).
    const sky = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, fog: false, depthWrite: false }));
    sky.name = "sky";
    sky.renderOrder = -1;
    scene.add(sky);
    const sunDisc = new THREE.Mesh(new THREE.SphereGeometry(1, 16, 8), new THREE.MeshBasicMaterial({ color: "#fff6d8", fog: false, toneMapped: false }));
    sunDisc.name = "sun-disc";
    scene.add(sunDisc);
    // M17: Earth with a generated surface texture (oceans, continents, ice, clouds) and an atmosphere rim; the
    // Moon (from the Earth site) or Phobos (from Mars) with a generated surface.
    const earthTex = colourTexture(earthData(512, 256), 512, 256), moonTex = colourTexture(moonData(), 128, 64);
    const earth = new THREE.Mesh(new THREE.SphereGeometry(1, 64, 32), new THREE.MeshStandardMaterial({ map: earthTex, roughness: 0.75, metalness: 0, fog: false }));
    earth.name = "earth";
    earth.add(new THREE.Mesh(new THREE.SphereGeometry(1.035, 48, 24), new THREE.MeshBasicMaterial({ color: "#6fb3ff", transparent: true, opacity: 0.28, side: THREE.BackSide, blending: THREE.AdditiveBlending, depthWrite: false, fog: false })));
    scene.add(earth);
    const moon = new THREE.Mesh(new THREE.SphereGeometry(1, 32, 16), new THREE.MeshStandardMaterial({ map: moonTex, roughness: 1, metalness: 0, fog: false }));
    moon.name = "moon"; moon.visible = false;
    scene.add(moon);
    const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 500);
    camera.add(lamp);
    scene.add(camera);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.minDistance = 1;
    const materials = makeMaterialSet();
    const leafMat = new THREE.MeshStandardMaterial({ color: "#ffffff", roughness: 0.35, metalness: 0.6 });
    const t = { renderer, scene, camera, controls, sun, hemi, lamp, pool, grid, ground, rockField, dust, moon, stars, sky, sunDisc, earth, pmrem, envTex: null as THREE.Texture | null, materials, leafMat, shadowDirty: true, panels: [] as { x: number; y: number; z: number; floorId: string; zoneId: string }[], floors: new Map<string, FloorObjects>(), chain: null as THREE.Line | null, outline: null as THREE.LineSegments | null, composer: null as EffectComposer | null, clip: [] as THREE.Plane[], render: () => {} };
    t.render = () => {
      const v = view.current, spec = modeSpec(v.mode);
      const lay = v.walking ? { ...v.layers, roof: true, ceilings: true } : v.layers;
      for (const [id, fo] of t.floors) {
        const [w, l] = v.dims.get(id) ?? [v.W, v.L];
        // Cut-away sides per storey (each storey has its own size; all share the ground floor's origin).
        const cam = { x: camera.position.x + v.W / 2 - w / 2, z: camera.position.z + v.L / 2 - l / 2 };
        // Furniture detail: on every storey, or only on the edited one for very large buildings.
        const here = v.everywhere || id === v.floorId ? lay : { ...lay, furniture: false };
        if (fo.exterior && fo.exterior.visible !== v.presentation) {
          fo.exterior.visible = v.presentation;
          t.shadowDirty = true;
        }
        fo.structure?.apply(here, spec.cutaway && !v.walking ? cutawaySides(cam, w, l) : [], spec.shellOpacity, spec.wallOpacity, fo.exterior?.visible);
        if (fo.overlays) {
          fo.overlays.group.visible = !v.presentation;
          applyOverlayVisibility(fo.overlays, lay);
        }
        if (fo.leaves) fo.leaves.visible = lay.doors && !fo.exterior?.visible;
        // Emergency lighting recolours the evacuation routes.
        fo.overlays?.group.children.forEach((o) => { if (o.name === "routes") ((o as THREE.LineSegments).material as THREE.LineBasicMaterial).color.set(LIGHTING[v.lighting].route); });
      }
      lamp.intensity = v.walking && v.lampOn ? LIGHTING[v.lighting].lamp : 0;
      // Interior light pool: nearest lit panels on visible storeys.
      const lit = v.presentation ? [] : t.panels.filter((q) => t.floors.get(q.floorId)?.group.visible && !v.roomsOff.includes(q.zoneId));
      const pick = nearestLights(lit, camera.position, pool.length);
      const strength = v.lighting === "day" ? 1.2 : 2.4;
      pool.forEach((l, i) => {
        const q = pick[i];
        l.intensity = q ? strength : 0;
        if (q) { l.position.set(q.x, q.y + (t.floors.get(q.floorId)?.group.position.y ?? 0) - 0.25, q.z); l.color.set(v.lighting === "emergency" ? "#ff5a5a" : "#fff4e6"); }
      });
      if (t.shadowDirty) { renderer.shadowMap.needsUpdate = true; t.shadowDirty = false; }
      if (t.chain) t.chain.visible = lay.routes && !v.presentation;
      // Section: one shared plane array on the habitat's materials only (the ground grid is never cut).
      t.clip.length = 0;
      if (spec.section && !v.walking) {
        const p = sectionPlane(v.section.axis, v.section.at, v.W, v.L);
        t.clip.push(new THREE.Plane(new THREE.Vector3(...p.normal), p.constant));
      }
      for (const fo of t.floors.values()) for (const child of fo.group.children) {
        if (child === fo.exterior) continue;
        child.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && m.clippingPlanes !== t.clip) { m.clippingPlanes = t.clip; m.needsUpdate = true; } });
      }
      // M16: the sky dome stays centred under the camera (horizontally), so the far plane never cuts it.
      sky.position.x = camera.position.x; sky.position.z = camera.position.z;
      const hs = hullRef.current;
      if (hs) hs.update(camera.position, { floor: lay.floor, shell: lay.shell, roof: lay.roof, structure: lay.structure, cutaway: spec.cutaway && !v.walking, opacity: spec.shellOpacity, clip: t.clip, cutY: !v.walking && (spec.cutaway || !lay.roof) ? hs.cutHeight : null });
      if (t.composer) t.composer.render(); else renderer.render(scene, camera);
    };
    controls.addEventListener("change", () => t.render());
    // Very large buildings: render at 1× pixels while the camera is being dragged, full resolution at rest.
    controls.addEventListener("start", () => { cancelAnimationFrame(cameraMove.current); if (heavy.current) renderer.setPixelRatio(1); });
    controls.addEventListener("end", () => { if (heavy.current) { renderer.setPixelRatio(qualityRef.current === "low" ? 1 : Math.min(window.devicePixelRatio, 2)); const el = wrap.current; if (el?.clientWidth) renderer.setSize(el.clientWidth, el.clientHeight, false); t.render(); } });
    three.current = t;
    imm.current = new Immersive(() => t.floors);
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
      cancelAnimationFrame(cameraMove.current);
      for (const fo of t.floors.values()) { fo.structure?.dispose(); fo.overlays?.dispose(); fo.leaves?.geometry.dispose(); }
      imm.current?.dispose(); imm.current = null;
      materials.dispose(); leafMat.dispose();
      ground.geometry.dispose(); (ground.material as THREE.Material).dispose(); starGeo.dispose(); (stars.material as THREE.Material).dispose(); brightGeo.dispose();
      rockGeo.dispose(); (rockField.material as THREE.Material).dispose(); dustGeo.dispose(); (dust.material as THREE.Material).dispose(); earthTex.dispose(); moonTex.dispose();
      [moon, ...earth.children].forEach((m) => { (m as THREE.Mesh).geometry.dispose(); ((m as THREE.Mesh).material as THREE.Material).dispose(); });
      if (t.chain) disposeObject(t.chain);
      if (t.outline) disposeObject(t.outline);
      t.composer?.dispose();
      grid.geometry.dispose(); (grid.material as THREE.Material).dispose();
      t.envTex?.dispose(); pmrem.dispose();
      [sky, sunDisc, earth].forEach((m) => { m.geometry.dispose(); (m.material as THREE.Material).dispose(); });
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
    t.shadowDirty = true;
    t.scene.traverse((o) => { const m = (o as THREE.Mesh).material as THREE.Material | undefined; if (m && !Array.isArray(m)) m.needsUpdate = true; });
    t.composer?.dispose();
    t.composer = null;
    if (quality === "high") {
      // Loaded only when High is chosen, so the default 3D chunk stays smaller.
      Promise.all([import("three/examples/jsm/postprocessing/EffectComposer.js"), import("three/examples/jsm/postprocessing/RenderPass.js"), import("three/examples/jsm/postprocessing/GTAOPass.js"), import("three/examples/jsm/postprocessing/OutputPass.js"), import("three/examples/jsm/postprocessing/UnrealBloomPass.js")])
        .then(([{ EffectComposer }, { RenderPass }, { GTAOPass }, { OutputPass }, { UnrealBloomPass }]) => {
          if (cancelled || !three.current) return;
          const el = wrap.current!, c = new EffectComposer(t.renderer);
          c.addPass(new RenderPass(t.scene, t.camera));
          c.addPass(new GTAOPass(t.scene, t.camera, el.clientWidth, el.clientHeight));
          // M11: a subtle bloom so light panels and exit signs glow (only very bright pixels).
          c.addPass(new UnrealBloomPass(new THREE.Vector2(el.clientWidth, el.clientHeight), 0.35, 0.4, 0.92));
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
  const moduleFootprints = complex?.modules.map(footprint);
  const left = moduleFootprints ? Math.min(...moduleFootprints.map((m) => m.x)) : 0;
  const front = moduleFootprints ? Math.min(...moduleFootprints.map((m) => m.y)) : 0;
  const width = moduleFootprints ? Math.max(...moduleFootprints.map((m) => m.x + m.width)) - left : Math.max(...fs.map((f) => f.width));
  const length = moduleFootprints ? Math.max(...moduleFootprints.map((m) => m.y + m.length)) - front : Math.max(...fs.map((f) => f.length));
  const envelope = { shape: "rectangle" as const, width, length, clearHeight: Math.max(top - bottom, scenario.hull ? hullTop(scenario.hull, frame.length) : 0) };
  const frameX = complex ? left + width / 2 - complex.current.position.x - frame.width / 2 : 0;
  const frameZ = complex ? front + length / 2 - complex.current.position.y - frame.length / 2 : 0;
  const moduleRects = useMemo(() => complex ? complex.modules.map((m) => {
    const r = footprint(m);
    return { ...r, x: r.x - complex.current.position.x - frame.width / 2, y: r.y - complex.current.position.y - frame.length / 2 };
  }) : [{ x: -frame.width / 2, y: -frame.length / 2, width: frame.width, length: frame.length }], [complex, frame]);
  const exteriorEquipment = useMemo(() => {
    const spot = antennaSpot(scenario);
    const pads = [...equipmentUnits(scenario).filter((u) => u.exterior).map((u) => ({ id: u.id, rect: u.kind === "radiator" ? { ...u.rect, y: u.rect.y - 0.45, length: 1 } : u.rect })),
      { id: "antenna", rect: { x: spot.x - 0.8, y: spot.y - 0.8, width: 1.6, length: 1.6 } }];
    const hatches = airlocks(scenario).map(({ exitId, rect }) => ({ id: `airlock:${exitId}`, rect }));
    return [...pads, ...hatches].map(({ id, rect }) => ({ id, rect: { ...rect, x: rect.x - frame.width / 2, y: rect.y - frame.length / 2 } }));
  }, [scenario, frame]);
  const sitePassages = useMemo(() => (complex?.passages ?? []).map(({ geometry, connection, open }) => ({
    rect: { ...geometry.rect, x: geometry.rect.x - complex!.current.position.x - frame.width / 2, y: geometry.rect.y - complex!.current.position.y - frame.length / 2 },
    height: connection.height,
    alongX: Math.abs(geometry.from.point.y - geometry.to.point.y) < 1e-6,
    open,
  })), [complex, frame]);
  const obstructedEquipment = useMemo(() => new Set(exteriorEquipment.filter(({ rect }) => moduleRects.some((m) => overlaps(rect, m))
    || sitePassages.some((p) => overlaps(rect, p.rect))).map(({ id }) => id)), [exteriorEquipment, moduleRects, sitePassages]);
  const siteRects = [...moduleRects, ...exteriorEquipment.filter(({ id }) => !obstructedEquipment.has(id)).map(({ rect }) => rect)];
  const siteLeft = Math.min(...siteRects.map((r) => r.x)), siteRight = Math.max(...siteRects.map((r) => r.x + r.width));
  const siteFront = Math.min(...siteRects.map((r) => r.y)), siteBack = Math.max(...siteRects.map((r) => r.y + r.length));
  const outpostBounds = { ...envelope, width: siteRight - siteLeft + 0.8, length: siteBack - siteFront + 0.8,
    clearHeight: Math.max(3.5, envelope.clearHeight), x: (siteLeft + siteRight) / 2, z: (siteFront + siteBack) / 2 };
  const setPreset = (name: PresetName) => {
    const t = three.current;
    if (!t) return;
    const bounds = name === "cinematic" ? outpostBounds : name === "inspect" ? frame : envelope;
    const x = name === "cinematic" ? outpostBounds.x : name === "inspect" ? 0 : frameX;
    const z = name === "cinematic" ? outpostBounds.z : name === "inspect" ? 0 : frameZ;
    const corners = name === "cinematic" ? siteRects.flatMap((r) =>
      [r.x - x, r.x + r.width - x].flatMap((px) =>
        [-0.48, outpostBounds.clearHeight - 0.3].flatMap((y) =>
          [r.y - z, r.y + r.length - z].map((pz) => ({ x: px, y, z: pz }))))) : undefined;
    const viewport = wrap.current;
    const aspect = viewport?.clientHeight ? viewport.clientWidth / viewport.clientHeight : t.camera.aspect;
    const pose = cameraPreset(bounds, name, aspect || 16 / 9, t.camera.fov, corners);
    t.controls.maxDistance = 3 * Math.max(envelope.width, envelope.length, envelope.clearHeight) + 20;
    setFollow(false);
    // M16: a short eased camera move (instant with animations off or "reduce motion").
    const p0 = t.camera.position.clone(), q0 = t.controls.target.clone();
    const p1 = new THREE.Vector3(pose.position.x + x, pose.position.y + bottom, pose.position.z + z), q1 = new THREE.Vector3(pose.target.x + x, pose.target.y + bottom, pose.target.z + z);
    cancelAnimationFrame(cameraMove.current);
    const t0 = performance.now(), dur = animOn ? 600 : 0;
    const go = (now: number) => {
      const k = dur ? Math.min(1, (now - t0) / dur) : 1, e = k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
      t.camera.position.lerpVectors(p0, p1, e); t.controls.target.lerpVectors(q0, q1, e);
      t.controls.update(); t.render();
      if (k < 1) cameraMove.current = requestAnimationFrame(go);
    };
    go(t0);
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

  useEffect(() => {
    setPresentationChoice(null);
    if (!twinMode) return;
    setMode(twinMode === "Structural" ? "structural" : twinMode === "Emergency" ? "transparent" : twinMode === "Power" ? "exterior" : twinMode === "Thermal" ? "section" : "cutaway");
    setOverrides(twinMode === "Emergency" ? { routes: true, safety: true, analysis: true } : {});
    setAirMetric(twinMode === "Thermal" ? "temp" : twinMode === "Life support" ? "o2" : twinMode === "Environment" ? "tox" : "off");
    setSimLayers(twinMode === "Power" ? { ...ALL_SIM_LAYERS, vents: false, airflow: false, haze: false } : ALL_SIM_LAYERS);
  }, [twinMode]);

  useEffect(() => {
    if (engineeringRequest) setPresentationChoice(false);
  }, [engineeringRequest]);

  useEffect(() => {
    const t = three.current;
    if (!t || !cameraZoom || !t.controls.enabled) return;
    cancelAnimationFrame(cameraMove.current);
    const offset = t.camera.position.clone().sub(t.controls.target);
    t.camera.position.copy(t.controls.target).addScaledVector(offset, cameraZoom.factor);
    t.controls.update();
    t.render();
  }, [cameraZoom]);

  useEffect(() => {
    if (cameraReset) setPreset(presentation ? "cinematic" : "iso");
  }, [cameraReset]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = three.current;
    if (!visible || !t || !coverage || !project || presentation) return;
    const modules = modulesOf(project), activeModule = modules.find((m) => m.id === moduleId) ?? modules[0];
    const group = new THREE.Group();
    group.name = "Monitoring coverage";
    for (const m of modules) {
      const { width, length, shape } = m.habitat;
      const path = shape === "cylinder" ? Array.from({ length: 65 }, (_, i) => ({ x: (1 + Math.cos(i * Math.PI / 32)) * width / 2, y: (1 + Math.sin(i * Math.PI / 32)) * length / 2 }))
        : [{ x: 0, y: 0 }, { x: width, y: 0 }, { x: width, y: length }, { x: 0, y: length }, { x: 0, y: 0 }];
      const positions = path.map((p) => {
        const at = toScene(scenario.habitat, { x: p.x + m.position.x - activeModule.position.x, y: p.y + m.position.y - activeModule.position.y }, 0.12);
        return new THREE.Vector3(at.x, at.y, at.z);
      });
      const color = coverageColor(coverage[m.id]);
      const halo = new THREE.Line(new THREE.BufferGeometry().setFromPoints(positions), new THREE.LineBasicMaterial({ color, depthTest: false }));
      halo.renderOrder = 12;
      group.add(halo);
    }
    t.scene.add(group);
    t.render();
    return () => { t.scene.remove(group); disposeObject(group); t.render(); };
  }, [visible, coverage, project, moduleId, scenario.habitat, presentation]);

  // Architecture: per storey; a storey is rebuilt only when its own structure changed (storeys.ts caches them).
  const firstFrame = useRef(true);
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const ids = new Set(storeys.map((st) => st.floor.id));
    for (const [id, fo] of t.floors) if (!ids.has(id)) { t.scene.remove(fo.group); fo.structure?.dispose(); fo.overlays?.dispose(); fo.leaves?.geometry.dispose(); t.floors.delete(id); }
    for (const st of storeys) {
      let fo = t.floors.get(st.floor.id);
      if (!fo) { fo = { group: new THREE.Group(), src: null, structure: null, overlays: null, model: null, leaves: null }; fo.group.name = `storey:${st.floor.id}`; t.floors.set(st.floor.id, fo); t.scene.add(fo.group); }
      if (fo.src !== st.structure) {
        if (fo.structure) { fo.group.remove(fo.structure.group); fo.structure.dispose(); }
        fo.structure = applyStructure(st.structure, t.materials);
        fo.src = st.structure;
        fo.group.add(fo.structure.group);
        // Door leaves: one instanced mesh per storey; their matrices are updated as doors slide.
        if (fo.leaves) { fo.group.remove(fo.leaves); fo.leaves.geometry.dispose(); fo.leaves = null; }
        if (st.structure.doors.length) {
          fo.leaves = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), t.leafMat, st.structure.doors.length);
          fo.leaves.name = "door-leaves";
          fo.leaves.castShadow = true;
          fo.group.add(fo.leaves);
        }
        placeLeaves(st, fo);
      }
    }
    // Ceiling light panels (storey-local positions) for the interior light pool.
    t.panels = storeys.flatMap((st) => st.structure.parts.filter((q) => q.mat === "light" && q.layer === "ceilings" && q.zoneId).map((q) => ({ x: q.box.centre.x, y: q.box.centre.y, z: q.box.centre.z, floorId: st.floor.id, zoneId: q.zoneId! })));
    t.shadowDirty = true;
    if (firstFrame.current) { firstFrame.current = false; setPreset(presentation ? "cinematic" : "iso"); } else t.render();
  }, [storeys]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const renderer = three.current?.renderer;
    if (!visible || !renderer) return;
    let current = true;
    void loadHabitatExterior(renderer).then((loaded) => { if (current && loaded) setAsset(loaded); });
    return () => { current = false; };
  }, [visible]);

  useEffect(() => {
    const t = three.current, floor = t?.floors.get(fs[0].id);
    // A layout with a curved pressure shell shows its own hull (hullScene.ts) instead of the generic module model.
    if (!t || !floor || !asset || multi || scenario.hull) return;
    const exterior = fitHabitatExterior(asset, frame, moduleId);
    floor.exterior = exterior;
    floor.group.add(exterior);
    t.render();
    return () => {
      // The cached GLTF owns geometry and materials. Only detach this clone.
      exterior.removeFromParent();
      floor.exterior = undefined;
      t.shadowDirty = true;
    };
  }, [asset, frame, fs, moduleId, multi, scenario.hull]);

  useEffect(() => {
    const t = three.current;
    if (!t || !complex || !project) return;
    const group = new THREE.Group();
    group.name = "connected modules";
    const otherStructures: BuiltStructure[] = [];
    const offset = complex.current.position;
    for (const m of complex.modules.filter((other) => other.id !== moduleId)) {
      const layout = moduleScenario(project, m);
      const moduleStoreys = buildStoreys({ ...layout, exits: [...layout.exits, ...complex.entrances(m.id)] }, defaultWallSettings(layout));
      for (const storey of moduleStoreys) {
        const built = applyStructure(storey.structure, t.materials);
        built.group.userData.moduleId = m.id;
        built.group.position.set(m.position.x - offset.x + (m.habitat.width - frame.width) / 2, storey.floor.elevation, m.position.y - offset.y + (m.habitat.length - frame.length) / 2);
        const exterior = asset && moduleStoreys.length === 1 ? fitHabitatExterior(asset, m.habitat, m.id) : undefined;
        if (exterior) {
          exterior.position.copy(built.group.position);
          exterior.visible = presentation;
          exterior.userData.moduleId = m.id;
          group.add(exterior);
        }
        built.apply(layers, [], null, null, exterior?.visible);
        otherStructures.push(built);
        group.add(built.group);
      }
    }
    const passageParts: THREE.Mesh[] = [];
    for (const { geometry, connection, open } of presentation ? [] : complex.passages) {
      const { rect: r } = geometry;
      const x = r.x - offset.x - frame.width / 2, z = r.y - offset.y - frame.length / 2;
      const add = (cx: number, cy: number, cz: number, w: number, h: number, l: number) => {
        const mesh = new THREE.Mesh(new THREE.BoxGeometry(Math.max(w, 0.04), h, Math.max(l, 0.04)),
          new THREE.MeshStandardMaterial({ color: open ? connection.kind === "airlock" ? "#8969b1" : "#5296a5" : "#a85a62", roughness: 0.7 }));
        mesh.position.set(cx, cy, cz);
        mesh.userData.passageId = connection.id;
        group.add(mesh);
        passageParts.push(mesh);
      };
      add(x + r.width / 2, -0.08, z + r.length / 2, r.width, 0.16, r.length);
      if (geometry.length > 0.05) {
        const horizontal = Math.abs(geometry.from.point.y - geometry.to.point.y) < 1e-6;
        const h = connection.height;
        for (const side of [0, 1]) add(x + (horizontal ? r.width / 2 : side * r.width), h / 2, z + (horizontal ? side * r.length : r.length / 2),
          horizontal ? r.width : 0.08, h, horizontal ? 0.08 : r.length);
      }
    }
    group.visible = motion?.kind !== "walk";
    t.scene.add(group);
    connected.current = group;
    t.shadowDirty = true;
    t.render();
    return () => {
      t.scene.remove(group);
      if (connected.current === group) connected.current = null;
      for (const built of otherStructures) built.dispose();
      t.shadowDirty = true;
      for (const mesh of passageParts) { mesh.geometry.dispose(); (mesh.material as THREE.Material).dispose(); }
    };
  }, [complex, project, moduleId, frame, layers, motion?.kind, asset, presentation]);

  useEffect(() => {
    const t = three.current;
    if (!visible || !t || !drillOverlay || !drillLayers.length || presentation) return;
    const geometry = drillGeometry(drillOverlay.drill, drillOverlay.frame, scenario, moduleId, selectedId, yOf);
    const group = new THREE.Group();
    group.name = "Timed emergency simulation";
    for (const layer of drillLayers) {
      const color = new THREE.Color(DRILL_LAYERS[layer][1]);
      const patches = geometry.patches.filter((p) => p.layer === layer);
      if (patches.length) {
        const plane = new THREE.PlaneGeometry(1, 1);
        plane.rotateX(-Math.PI / 2);
        const mesh = new THREE.InstancedMesh(plane, new THREE.MeshBasicMaterial({ transparent: true, opacity: 0.68, depthWrite: false, toneMapped: false }), patches.length);
        const instance = new THREE.Object3D();
        patches.forEach((patch, index) => {
          instance.position.set(patch.centre.x, patch.centre.y, patch.centre.z);
          instance.scale.set(patch.width * 0.92, 1, patch.length * 0.92);
          instance.updateMatrix();
          mesh.setMatrixAt(index, instance.matrix);
          mesh.setColorAt(index, color.clone().multiplyScalar(patch.selected ? 1 : patch.intensity));
        });
        mesh.renderOrder = 8;
        group.add(mesh);
      }
      const segments: number[] = [], seen = new Set<string>();
      for (const line of geometry.lines.filter((l) => l.layer === layer)) for (let i = 1; i < line.points.length; i++) {
        const a = line.points[i - 1], b = line.points[i];
        const id = `${a.x},${a.y},${a.z}:${b.x},${b.y},${b.z}`;
        if (seen.has(id)) continue;
        seen.add(id);
        segments.push(a.x, a.y, a.z, b.x, b.y, b.z);
      }
      if (segments.length) {
        const points = new THREE.BufferGeometry();
        points.setAttribute("position", new THREE.Float32BufferAttribute(segments, 3));
        const line = new THREE.LineSegments(points, new THREE.LineBasicMaterial({ color, depthTest: false, toneMapped: false }));
        line.renderOrder = 9;
        group.add(line);
      }
    }
    t.scene.add(group);
    t.render();
    return () => { t.scene.remove(group); disposeObject(group); t.render(); };
  }, [visible, drillOverlay, drillLayers, scenario, moduleId, selectedId, storeys, gap, presentation]); // eslint-disable-line react-hooks/exhaustive-deps

  // Overlays: rebuilt on selection, audit, preview or route changes (cheap).
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    for (const [id, model] of models) {
      const fo = t.floors.get(id);
      if (!fo || fo.model === model) continue; // unchanged storey: keep its overlay objects
      if (fo.overlays) { fo.group.remove(fo.overlays.group); fo.overlays.dispose(); }
      fo.overlays = applySceneModel(model);
      fo.model = model;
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
    if (showRoutes && !motion && chain && chain.length > 1) {
      t.chain = new THREE.Line(new THREE.BufferGeometry().setFromPoints(chainPoints(scenario, chain, yOf, project, moduleId).map((p) => new THREE.Vector3(p.x, p.y, p.z))), new THREE.LineBasicMaterial({ color: COLORS.selected }));
      t.chain.name = "cross-storey-route";
      t.scene.add(t.chain);
    }
    const r = Math.hypot(envelope.width, envelope.length) / 2 + 8;
    t.grid.position.y = bottom - 0.47; // below the floor beams
    t.ground.position.y = bottom - 0.48;
    Object.assign(t.sun.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 0.5, far: r * 4 + (top - bottom) * 2 });
    t.sun.shadow.camera.updateProjectionMatrix();
    placeSun();
    t.shadowDirty = true;
    t.render();
  }, [storeys, gap, floorMode, hidden, floorId, chain, project, moduleId, showRoutes, motion?.kind]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = three.current;
    if (!t || !presentation) return;
    const supported = !asset || scenario.hull ? [] : complex
      ? moduleRects.filter((_, i) => !complex.modules[i].building?.floors.length)
      : multi ? [] : moduleRects;
    const outpost = buildOutpost(supported, exteriorEquipment.filter(({ id }) => !obstructedEquipment.has(id)),
      sitePassages, surroundings !== "orbit", moduleRects);
    outpost.group.position.y = fs[0].elevation;
    t.scene.add(outpost.group);
    t.shadowDirty = true;
    t.render();
    return () => {
      outpost.group.removeFromParent();
      outpost.dispose();
      t.shadowDirty = true;
      t.render();
    };
  }, [presentation, asset, complex, moduleRects, exteriorEquipment, obstructedEquipment, sitePassages, surroundings, fs, multi, scenario.hull]);

  // Curved hull: built from the layout's hull; hidden while the decks are pulled apart (exploded view).
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (!scenario.hull) { hullRef.current?.dispose(); hullRef.current = null; t.render(); return; }
    if (!hullRef.current) hullRef.current = new HullScene(t.scene);
    const hs = hullRef.current;
    hs.set(scenario, fs.map((f) => f.elevation));
    hs.cutHeight = Math.max(...fs.filter((f) => f.elevation <= 0.01).map((f) => f.clearHeight), 2) + 0.15;
    hs.group.position.y = yOf("ground");
    hs.group.visible = gap === 0;
    hs.setDecks(scenario, storeys.map((st, i) => ({ id: st.floor.id, y: yOf(st.floor.id), width: st.floor.width, length: st.floor.length, holes: storeyOptions(scenario, i, fs).slabHoles ?? [], visible: shown(st.floor.id) })));
    t.shadowDirty = true;
    t.render();
  }, [scenario, storeys, gap, floorMode, hidden, floorId]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { hullRef.current?.dispose(); hullRef.current = null; }, []);

  // MICROGRAVITY (rocket stage, capsule): wall-mounted stowage and floating items that drift gently.
  const zeroG = useRef<ZeroGScene | null>(null);
  const [floatOn, setFloatOn] = useState(true);
  const zeroGOn = !!scenario.hull?.microgravity;
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (!zeroGOn) { zeroG.current?.dispose(); zeroG.current = null; t.render(); return; }
    if (!zeroG.current) zeroG.current = new ZeroGScene(t.scene);
    const z = zeroG.current;
    z.set(scenario, fs.map((f) => ({ id: f.id, elevation: f.elevation, clearHeight: f.clearHeight, zones: floorScenario(scenario, f.id).zones.map((q) => q.rect), holes: (scenario.building?.connections ?? []).filter((c) => c.floorIds.includes(f.id)).map((c) => c.rect) })));
    z.group.position.y = yOf("ground");
    z.group.visible = gap === 0 && !presentation && layers.furniture && !motion; // hidden while walking (no bag in the face)
    z.showDecks(shown);
    t.shadowDirty = true;
    t.render();
  }, [scenario, zeroGOn, storeys, gap, presentation, layers, floorMode, hidden, floorId, motion]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { zeroG.current?.dispose(); zeroG.current = null; }, []);
  useEffect(() => {
    if (!zeroGOn || !floatOn) return;
    let raf = 0, last = performance.now(), lastDraw = 0, wait = 40;
    const tick = (now: number) => {
      raf = requestAnimationFrame(tick);
      // About 25 frames a second is plenty for a slow drift. On a slow machine (a frame costs more than
      // 10 ms) wait 4× the frame cost, so the drift never uses more than about a fifth of the time.
      if (now - lastDraw < wait || document.hidden) return;
      const z = zeroG.current, t = three.current;
      if (!z || !t || !z.group.visible || !z.active) { last = now; return; }
      z.animate(now / 1000, Math.min(0.1, (now - last) / 1000));
      last = now;
      const t0 = performance.now();
      t.render();
      lastDraw = performance.now();
      wait = Math.max(40, (lastDraw - t0) * 4);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [zeroGOn, floatOn]);

  // P0 EVACUATION DRILL: the plan comes from the evacuation engine (re-run on a drill copy of the layout with the
  // chosen hazards); the 3D layer only animates it. Rebuilt when the layout, hazards or storey placement change.
  const drillPlan = useMemo(() => (evacOn ? planDrill(scenario, drill, building) : null), [evacOn, scenario, drill, building]);
  const drillEnd = drillPlan ? Math.max(drillPlan.agents.reduce((m, a) => Math.max(m, Number.isFinite(a.outS) ? a.outS : a.startS), 0) + 2, 5) : 0;
  const firstMove = drillPlan?.agents.reduce((m, a) => Math.min(m, a.startS), Infinity) ?? 0;
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (!drillPlan) { evacScene.current?.dispose(); evacScene.current = null; t.render(); return; }
    if (!evacScene.current) evacScene.current = new EvacScene(t.scene);
    evacScene.current.setPlan(scenario, drillPlan, yOf, building.chains);
    evacScene.current.update(drillPlan, evacTRef.current, performance.now() / 1000);
    t.render();
  }, [drillPlan, storeys, gap]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { evacScene.current?.dispose(); evacScene.current = null; }, []);
  const seekDrill = (v: number) => {
    evacTRef.current = v; setEvacT(v);
    if (drillPlan && evacScene.current) { evacScene.current.update(drillPlan, v, performance.now() / 1000); three.current?.render(); }
  };
  useEffect(() => {
    if (!evacPlaying || !drillPlan) return;
    let raf = 0, last = performance.now(), lastUi = 0;
    const tick = (now: number) => {
      const dt = Math.max(0, Math.min(0.1, (now - last) / 1000)); last = now;
      // The alarm-response wait (an assumption, nothing moves) plays at ≥ 15× so the demo is not idle.
      const rate = evacTRef.current < firstMove ? Math.max(evacRate, 15) : evacRate;
      evacTRef.current = Math.min(drillEnd, evacTRef.current + dt * rate);
      evacScene.current?.update(drillPlan, evacTRef.current, now / 1000);
      three.current?.render();
      if (now - lastUi > 120 || evacTRef.current >= drillEnd) { lastUi = now; setEvacT(evacTRef.current); }
      if (evacTRef.current >= drillEnd) { setEvacPlaying(false); return; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [evacPlaying, drillPlan, evacRate]); // eslint-disable-line react-hooks/exhaustive-deps
  const startEvac = () => {
    setEvacOn(true); seekDrill(0); setEvacPlaying(true); setMotion(null);
    if (multi && explode === 0) setExplode(3); // upper decks lifted apart so every crew member is visible
  };
  const stopEvac = () => { setEvacPlaying(false); setEvacOn(false); evacTRef.current = 0; setEvacT(0); };

  // P1 ENGINEERING OVERLAYS: one per-room value (simulated, estimated or illustrative: see sim/engOverlays.ts).
  const [engKind, setEngKind] = useState<EngKind | "off">("off");
  const engScene = useRef<EngScene | null>(null);
  const engData = useMemo(() => (engKind === "off" ? null : engOverlay(engKind, { scenario, life: life.state, env: surroundings, rooms: mission?.rooms ?? null })),
    // life.state changes every simulation step; the overlay only needs the cabin values, so key on those.
    [engKind, scenario, surroundings, mission?.rooms, Math.round(life.state.tempC * 10), Math.round(life.state.n.o2), Math.round(life.state.n.n2)]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (!engData) { engScene.current?.dispose(); engScene.current = null; t.render(); return; }
    if (!engScene.current) engScene.current = new EngScene(t.scene);
    engScene.current.set(scenario, engData, yOf);
    t.render();
  }, [engData, storeys, gap]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { engScene.current?.dispose(); engScene.current = null; }, []);

  // P3: room name tags (all rooms on demand, the selected room always) and the live statistics card.
  const [labelsOn, setLabelsOn] = useState(false);
  const [statsOn, setStatsOn] = useState(true);
  const labels = useRef<RoomLabels | null>(null);
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    if (!labels.current) labels.current = new RoomLabels(t.scene);
    labels.current.set(scenario, yOf, walls.wallHeight, motion ? null : selectedId, labelsOn && !motion, shown);
    t.render();
  }, [scenario, selectedId, labelsOn, storeys, gap, floorMode, hidden, floorId, motion?.kind]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { labels.current?.dispose(); labels.current = null; }, []);

  // Lighting and surroundings: change lights, sky, ground and the light/exit-sign colours in place.
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const L = LIGHTING[effLighting], S = SURROUNDINGS[surroundings];
    const studioSun = presentation && surroundings === "lunar" && effLighting === "day";
    const day = effLighting === "day" ? sunAt(hour).daylight : 1;
    t.sun.intensity = studioSun ? 3.25 : L.sun * day; t.sun.color.set(L.sunColor); t.sun.castShadow = t.sun.intensity > 0;
    t.hemi.intensity = (studioSun ? 0.48 : L.hemi) * (studioSun ? 1 : effLighting === "day" ? 0.35 + 0.65 * day : 1); t.hemi.color.set(L.sky); t.hemi.groundColor.set(L.ground);
    t.scene.environmentIntensity = studioSun ? 0.64 : L.env;
    t.renderer.toneMappingExposure = L.exposure;
    (t.materials.materials.light as THREE.MeshBasicMaterial).color.set(L.panel);
    (t.materials.materials.exit as THREE.MeshBasicMaterial).color.set(L.exit);
    (t.scene.background as THREE.Color).set(S.background);
    if (t.scene.fog) (t.scene.fog as THREE.Fog).color.set(S.fog).multiplyScalar(surroundings === "earth" ? 0.06 + 0.94 * sunAt(hour).daylight : 1); // M16: Earth's haze follows its sky
    t.ground.visible = !!S.ground;
    if (S.ground) (t.ground.material as THREE.MeshStandardMaterial).color.set(S.ground);
    const kind = surroundings === "mars" ? "sand" : surroundings === "earth" ? "grass" : "regolith";
    setSurface(t.ground.material as THREE.Material, kind);
    setSurface(t.rockField.material as THREE.Material, surroundings === "earth" ? "regolith" : kind, 1.5);
    (t.rockField.material as THREE.MeshStandardMaterial).color.set(surroundings === "mars" ? "#7a4a32" : surroundings === "earth" ? "#8b8478" : "#77797e");
    t.rockField.visible = !!S.ground;
    t.dust.visible = surroundings === "mars";
    t.grid.visible = S.grid;
    t.stars.visible = S.stars;
    placeSun();
    paintSky();
    makeEnvironment();
    t.shadowDirty = true;
    t.render();
  }, [effLighting, surroundings, hour, presentation]); // eslint-disable-line react-hooks/exhaustive-deps
  // Sky dome colours and Earth for the current place (and darker skies at night on Mars).
  function paintSky() {
    const t = three.current;
    if (!t) return;
    const K = SKY[surroundings], day = sunAt(hour).daylight;
    const zen = new THREE.Color(K.zenith), hor = new THREE.Color(K.horizon), grd = new THREE.Color(SURROUNDINGS[surroundings].ground ?? "#000000").multiplyScalar(0.3);
    if (surroundings === "mars" || surroundings === "earth") { const k = surroundings === "earth" ? 0.06 : 0.15; zen.multiplyScalar(k + (1 - k) * day); hor.multiplyScalar(k + (1 - k) * day); } // M16: Earth's sky also darkens at night
    const pos = t.sky.geometry.attributes.position, col: number[] = [], c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const y = pos.getY(i);
      if (y >= 0) c.copy(hor).lerp(zen, Math.sqrt(y)); else c.copy(grd);
      col.push(c.r, c.g, c.b);
    }
    t.sky.geometry.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    t.earth.visible = !!K.earth;
    t.moon.visible = !!MOONS[surroundings];
  }
  // Reflection map from the current sky, sun and two soft overhead "interior light" panels (replaces the
  // generic room environment), so glass and metal reflect the actual surroundings. Regenerated on change.
  function makeEnvironment() {
    const t = three.current;
    if (!t) return;
    const e = new THREE.Scene();
    const sky = new THREE.Mesh(t.sky.geometry, new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide }));
    sky.scale.setScalar(50);
    e.add(sky);
    const d = sunAt(hour), L = LIGHTING[effLighting];
    const mats: THREE.Material[] = [sky.material as THREE.Material];
    if (d.daylight > 0 && L.sun > 0) {
      const m = new THREE.MeshBasicMaterial({ color: new THREE.Color(30, 28, 24) }); mats.push(m);
      const s = new THREE.Mesh(new THREE.SphereGeometry(2, 12, 8), m); s.position.set(d.dir.x * 45, d.dir.y * 45, d.dir.z * 45); e.add(s);
    }
    const pm = new THREE.MeshBasicMaterial({ color: new THREE.Color(L.panel).multiplyScalar(effLighting === "day" ? 3 : 2) }); mats.push(pm);
    for (const x of [-6, 6]) { const b = new THREE.Mesh(new THREE.BoxGeometry(6, 0.2, 6), pm); b.position.set(x, 12, 0); e.add(b); }
    const tex = t.pmrem.fromScene(e, 0.02).texture;
    e.traverse((o) => { const m = o as THREE.Mesh; if (m.geometry && m.geometry !== t.sky.geometry) m.geometry.dispose(); });
    mats.forEach((m) => m.dispose());
    t.envTex?.dispose();
    t.envTex = tex;
    t.scene.environment = tex;
  }
  // Sun on its daily arc around the building (illustrative).
  function placeSun() {
    const t = three.current;
    if (!t) return;
    const r = Math.hypot(envelope.width, envelope.length) / 2 + 2, d = sunAt(hour).dir, dist = r * 2 + (top - bottom);
    t.sun.position.set(frameX + d.x * dist, bottom + Math.max(d.y, 0.05) * dist, frameZ + d.z * dist);
    t.sun.target.position.set(frameX, bottom, frameZ);
    t.sun.target.updateMatrixWorld();
    // Visible sun disc far away along the same direction (hidden below the horizon).
    const far = r * 8.5;
    t.sunDisc.position.set(d.x * far, bottom + d.y * far, d.z * far);
    t.sunDisc.scale.setScalar(far * 0.02);
    t.sunDisc.visible = d.y > -0.02;
    const K = SKY[surroundings].earth;
    if (K) { const ed = far * (surroundings === "orbit" ? 1.1 : 0.95); t.earth.position.set(K.dir[0] * ed, bottom + K.dir[1] * ed, K.dir[2] * ed); t.earth.scale.setScalar(ed * K.size); }
    const Mn = MOONS[surroundings];
    if (Mn) { const md = far * 0.95; t.moon.position.set(Mn.dir[0] * md, bottom + Mn.dir[1] * md, Mn.dir[2] * md); t.moon.scale.set(md * Mn.size, md * Mn.size * Mn.squash, md * Mn.size); (t.moon.material as THREE.MeshStandardMaterial).color.set(Mn.color); }
  }
  // MISSION MARKERS (M13): fire (orange beacon with a flickering light), failed equipment (red beacon over the
  // room that holds it), hull breach (red beacon on the hull). Rebuilt only when the marker list changes.
  const fireZoneRef = useRef<string | null>(null);
  fireZoneRef.current = mission?.fireZoneId ?? null;
  const markerKey = JSON.stringify((mission?.markers ?? []).filter((m) => { const l = markerLayer(m.kind); return !l || simLayers[l]; }));
  const markerObjs = useRef<THREE.Object3D[]>([]);
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    for (const o of markerObjs.current) { o.parent?.remove(o); o.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose?.(); }); }
    markerObjs.current = [];
    for (const mk of presentation ? [] : mission?.markers ?? []) {
      const ml = markerLayer(mk.kind);
      if (ml && !simLayers[ml]) continue; // M18: hidden layer
      if (immersiveOn && (mk.kind === "crew" || mk.kind === "fire")) continue; // M16: drawn as figures and flames
      const fo = t.floors.get(mk.floorId);
      if (!fo) continue;
      const p = toScene(scenario.habitat, { x: mk.x, y: mk.y });
      const g = new THREE.Group();
      g.name = `mission-${mk.kind}`;
      if (mk.kind === "crew") {
        // M14: a crew member (capsule), coloured by simulated health.
        const h = mk.health ?? 100, body = new THREE.Mesh(new THREE.CapsuleGeometry(0.18, 0.9, 4, 8), new THREE.MeshStandardMaterial({ color: h >= 70 ? "#3fb68b" : h >= 30 ? "#e0a030" : "#e04040", roughness: 0.6 }));
        body.position.set(p.x, 0.65, p.z);
        body.name = mk.label;
        g.add(body); fo.group.add(g); markerObjs.current.push(g);
        continue;
      }
      const color = mk.kind === "fire" ? "#ff7a1a" : mk.kind === "leak" ? "#b04ae0" : "#ff3030";
      const beacon = new THREE.Mesh(mk.kind === "fire" ? new THREE.ConeGeometry(0.45, 1.1, 12) : new THREE.OctahedronGeometry(0.3), new THREE.MeshBasicMaterial({ color, toneMapped: false }));
      beacon.position.set(p.x, mk.kind === "fire" ? 0.55 : 2.5, p.z);
      g.add(beacon);
      if (mk.kind === "fire") { const l = new THREE.PointLight("#ff7a1a", 6, 9, 2); l.position.set(p.x, 1.2, p.z); g.add(l); }
      fo.group.add(g);
      markerObjs.current.push(g);
    }
    t.render();
  }, [markerKey, storeys, immersiveOn, presentation]); // eslint-disable-line react-hooks/exhaustive-deps

  // M16 IMMERSIVE LAYER: equipment, airlocks, crew figures and effects follow the live input; one animation loop
  // (≈ 30 frames/s) while the view is shown, animations are on and no walkthrough runs (it animates itself).
  const sunNow = presentation && surroundings === "lunar" && effLighting === "day" ? lunarSun : sunAt(hour).dir;
  // M16/M17: the walk world (airlocks walkable, units solid); also routes crew figures around obstacles.
  const walkWorld = useMemo(() => extendWorld(navWorld(scenario, storeys), scenario, equipmentUnits(scenario)), [scenario, storeys]);
  const storeysKey = storeys.map((x) => x.floor.id).join(",");
  useEffect(() => {
    const t = three.current, I = imm.current;
    if (!t || !I) return;
    const input = immersive ?? { spatial: false, inMission: false, generationKW: 0, batteryFrac: 0, repairs: [], rooms: null, flows: [], crew: [], fire: null, breach: null, smokeFallback: null };
    I.selected = crewSel;
    I.setNav(walkWorld);
    // M18 layers: hidden visuals get empty input (the simulation itself is untouched).
    I.setData({ ...input, flows: simLayers.airflow && !presentation ? input.flows : [], breach: simLayers.hazards && !presentation ? input.breach : null,
      fire: presentation ? null : input.fire, smokeFallback: presentation ? null : input.smokeFallback,
      fx: simLayers.haze && !presentation, presentation, hiddenExterior: presentation ? obstructedEquipment : undefined, scenario, ls: immersive ? life.state : null, wallHeight: walls.wallHeight, sunDir: { x: sunNow.x, y: sunNow.y }, surroundings, overall: life.status }, storeysKey);
    t.render();
  }, [immersive, life.state, life.status, storeys, hour, walls.wallHeight, crewSel, surroundings, walkWorld, simLayers, presentation, obstructedEquipment]); // eslint-disable-line react-hooks/exhaustive-deps
  const followRef = useRef<string | null>(null);
  followRef.current = follow ? crewSel : null;
  const followStep = () => {
    const t = three.current, id = followRef.current, p = id ? imm.current?.crewWorld(id) : null;
    if (!t || !p) return;
    const d = new THREE.Vector3(p.x, p.y + 1.2, p.z).sub(t.controls.target).multiplyScalar(0.12);
    t.controls.target.add(d); t.camera.position.add(d); t.controls.update();
  };
  useEffect(() => {
    if (!visible || !animOn || motion || !immersiveOn) return;
    let raf = 0, last = performance.now(), acc = 0;
    const tick = (now: number) => {
      acc += Math.min((now - last) / 1000, 0.1); last = now;
      if (acc >= 1 / 30) { imm.current?.animate(acc); stepAmbient(acc); followStep(); three.current?.render(); acc = 0; }
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [visible, animOn, motion, immersiveOn]); // eslint-disable-line react-hooks/exhaustive-deps
  // M15/M16: an isolated room's door is shut in 3D (its door and dampers are closed in the simulation).
  const isolatedRef = useRef(new Set<string>());
  const isolatedKey = (mission?.rooms ?? []).filter((r) => r.isolated && r.zoneId).map((r) => r.zoneId).join(",");
  isolatedRef.current = new Set(isolatedKey ? isolatedKey.split(",") : []);
  useEffect(() => { settleDoors(); }, [isolatedKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // ROOM ATMOSPHERE AND VENTILATION (M15): a translucent floor tint per room coloured by the chosen metric, and
  // a small post at every door/hatch link (green: ducted and open, blue: open without fans, red: isolated).
  // Rebuilt only when a colour or link state changes (colours are quantised), so a running mission redraws rarely.
  const roomZones = useMemo(() => new Map(allZones(scenario).map((z) => [z.id, z.rect])), [scenario]);
  const airKey = !mission?.rooms || (airMetric === "off" && !simLayers.vents) ? "" : JSON.stringify([airMetric, simLayers.vents, mission.rooms.map((r) => airMetric !== "off" && (r.zoneId || r.exitId) ? airColor(airMetric, r.values, r.status, mission.limits) + (r.isolated ? "i" : "") : ""), simLayers.vents && mission.links?.map((l) => `${l.open ? 1 : 0}${l.ducted ? 1 : 0}`)]);
  const airlockRects = useMemo(() => new Map(airlocks(scenario).map((a) => [a.exitId, a.rect])), [scenario]);
  const airObjs = useRef<THREE.Object3D[]>([]);
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    for (const o of airObjs.current) { o.parent?.remove(o); o.traverse((x) => { const m = x as THREE.Mesh; m.geometry?.dispose(); (m.material as THREE.Material | undefined)?.dispose?.(); }); }
    airObjs.current = [];
    if (!airKey || presentation) { t.render(); return; }
    const byFloor = new Map<string, THREE.Group>();
    const groupOn = (fid: string) => { let g = byFloor.get(fid); const fo = t.floors.get(fid); if (!g && fo) { g = new THREE.Group(); g.name = "mission-air"; fo.group.add(g); byFloor.set(fid, g); airObjs.current.push(g); } return g; };
    for (const r of airMetric === "off" ? [] : mission!.rooms!) {
      const rect = r.zoneId ? roomZones.get(r.zoneId) : r.exitId ? airlockRects.get(r.exitId) : null, g = groupOn(r.floorId); // M18: airlocks too
      if (!rect || !g) continue;
      const c = toScene(scenario.habitat, { x: rect.x + rect.width / 2, y: rect.y + rect.length / 2 }, VIEW3D.cellLift * 4);
      const tint = new THREE.Mesh(new THREE.PlaneGeometry(rect.width * 0.96, rect.length * 0.96), new THREE.MeshBasicMaterial({ color: airColor(airMetric as AirMetric, r.values, r.status, mission!.limits), transparent: true, opacity: r.isolated ? 0.25 : 0.4, depthWrite: false, toneMapped: false }));
      tint.rotation.x = -Math.PI / 2; tint.position.set(c.x, c.y, c.z); tint.name = `air:${r.name}`;
      g.add(tint);
    }
    for (const l of simLayers.vents ? mission!.links ?? [] : []) {
      const g = groupOn(l.floorId);
      if (!g) continue;
      const p = toScene(scenario.habitat, { x: l.x, y: l.y });
      const post = new THREE.Mesh(l.kind === "door" || l.kind === "airlock" ? new THREE.BoxGeometry(0.12, 0.5, 0.12) : new THREE.TorusGeometry(0.35, 0.05, 6, 16), new THREE.MeshBasicMaterial({ color: !l.open ? "#e04040" : l.ducted ? "#3fb68b" : "#4a90d9", toneMapped: false }));
      if (l.kind === "door" || l.kind === "airlock") post.position.set(p.x, 2.25, p.z); else { post.rotation.x = -Math.PI / 2; post.position.set(p.x, 0.08, p.z); }
      post.name = `vent:${l.kind}:${l.open ? "open" : "closed"}`;
      g.add(post);
    }
    t.render();
  }, [airKey, presentation, storeys]); // eslint-disable-line react-hooks/exhaustive-deps

  // Equipment status lights follow the life-support simulation (recoloured only when a colour changes).
  const equipKey = storeys.length + ":" + ["Life-support unit", "Technical rack", "Emergency kit"].map((l) => statusColor(l, life.state, life.status)).join(",");
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const c = new THREE.Color();
    for (const fo of t.floors.values()) for (const o of fo.structure?.group.children ?? []) {
      if (o.name !== "furniture:light") continue;
      const m = o as THREE.InstancedMesh, ids = m.userData.ids as ({ label?: string } | null)[];
      let changed = false;
      ids.forEach((id, i) => { const col = id?.label && EQUIPMENT[id.label] ? statusColor(id.label, life.state, life.status) : null; if (col) { m.setColorAt(i, c.set(col)); changed = true; } });
      if (changed && m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    t.render();
  }, [equipKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // Room lights switched off (G while walking): their panels go dark and leave the light pool.
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const c = new THREE.Color();
    for (const fo of t.floors.values()) for (const o of fo.structure?.group.children ?? []) {
      if (o.name !== "ceilings:light") continue;
      const m = o as THREE.InstancedMesh, ids = m.userData.ids as ({ zoneId?: string } | null)[];
      ids.forEach((id, i) => m.setColorAt(i, c.set(id?.zoneId && roomsOff.includes(id.zoneId) ? "#151515" : "#fff6e6")));
      if (m.instanceColor) m.instanceColor.needsUpdate = true;
    }
    t.render();
  }, [roomsOff, storeys]);
  useEffect(() => { three.current?.render(); }, [everywhere, lampOn]);

  // Mode, layers and section changes only re-render.
  useEffect(() => { three.current?.render(); }, [layers, renderMode, section, presentation]);

  // A new building size: ground grid, fog, depth range, and a fresh framing.
  const sizeKey = `${envelope.width}x${envelope.length}x${top - bottom}:${frameX},${frameZ}:${moduleId}`;
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const r = Math.hypot(envelope.width, envelope.length, top - bottom) / 2 + 2;
    t.grid.scale.setScalar(Math.ceil(r * 6));
    buildTerrain(r);
    t.sky.scale.setScalar(r * 9.6);
    t.stars.scale.setScalar(r * 9.5); // inside the far plane
    t.scene.fog = new THREE.Fog(SURROUNDINGS[surroundings].fog, r * 4, r * 9);
    t.camera.far = r * 10; // tight depth range: sharper shadows and ambient occlusion
    t.camera.updateProjectionMatrix();
    if (!firstFrame.current) setPreset(presentation ? "cinematic" : "iso");
  }, [sizeKey]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { const t = three.current; if (t) { buildTerrain(Math.hypot(envelope.width, envelope.length, top - bottom) / 2 + 2); t.shadowDirty = true; t.render(); } }, [surroundings, siteTerrain?.key]); // eslint-disable-line react-hooks/exhaustive-deps
  // Terrain around the building: flat pad under it, relief and craters (Moon) or dunes (Mars) beyond.
  function buildTerrain(r: number) {
    const t = three.current;
    if (!t) return;
    const real = surroundings === "lunar" && siteTerrain ? siteTerrain.height : null; // M26: real LOLA terrain reaches the fog line
    const R2 = r * (real ? 9 : 4.5), n = 160, pad = Math.hypot(envelope.width, envelope.length) / 2 + 7;
    const g = new THREE.PlaneGeometry(2 * R2, 2 * R2, n, n);
    g.rotateX(-Math.PI / 2);
    const list = surroundings === "lunar" && !real ? craters(7, R2, pad) : [];
    const heightOf = (x: number, z: number) => real ? real(x, z) : terrainHeight(surroundings, x, z, pad, list);
    const pos = g.attributes.position;
    const shade = groundShades(pos.count, SURROUNDINGS[surroundings].groundVariation || 0.15);
    const col: number[] = [];
    for (let i = 0; i < pos.count; i++) {
      const hgt = heightOf(pos.getX(i), pos.getZ(i));
      pos.setY(i, hgt);
      const x = pos.getX(i), z = pos.getZ(i);
      const veins = surroundings === "lunar" ? 0.055 * Math.sin(x * 0.46 + z * 0.19) * Math.cos(z * 0.27 - x * 0.13) : 0;
      const v = shade[i] * (1 + veins + Math.max(-0.25, Math.min(0.15, hgt * 0.08)));
      col.push(v, v, v);
    }
    g.setAttribute("color", new THREE.Float32BufferAttribute(col, 3));
    g.computeVertexNormals();
    t.ground.geometry.dispose();
    t.ground.geometry = g;
    t.ground.position.setX(frameX).setZ(frameZ);
    // Boulders sit on the terrain (half buried), deterministic per place and building size.
    const field = rocks(surroundings, 31, R2 * 0.9, pad, list), m = new THREE.Matrix4(), q = new THREE.Quaternion(), rotation = new THREE.Euler(), tint = new THREE.Color();
    field.forEach((rk, i) => {
      const y = heightOf(rk.x, rk.z);
      m.compose(new THREE.Vector3(rk.x, y + rk.s * rk.flat * 0.35, rk.z), q.setFromEuler(rotation.set(rk.tilt, rk.ry, rk.tilt * 0.42)), new THREE.Vector3(rk.s, rk.s * rk.flat, rk.s * rk.stretch));
      t.rockField.setMatrixAt(i, m);
      t.rockField.setColorAt(i, tint.setScalar(rk.tone));
    });
    t.rockField.count = field.length; t.rockField.instanceMatrix.needsUpdate = true; t.rockField.computeBoundingSphere();
    t.rockField.position.copy(t.ground.position);
    if (t.rockField.instanceColor) t.rockField.instanceColor.needsUpdate = true;
    // Dust volume around the habitat (Mars).
    const dp = t.dust.geometry.attributes.position as THREE.BufferAttribute, rnd = prng(41);
    for (let i = 0; i < dp.count; i++) dp.setXYZ(i, (rnd() - 0.5) * r * 3, rnd() * 4, (rnd() - 0.5) * r * 3);
    dp.needsUpdate = true; t.dust.userData.r = r * 1.5;
  }
  useEffect(() => { if (visible) three.current?.render(); else setMotion(null); }, [visible]);
  // Subtle environmental animation (M17): Earth turns slowly; Martian dust drifts on the wind and wraps around.
  function stepAmbient(dt: number) {
    const t = three.current;
    if (!t) return;
    t.earth.rotation.y += dt * 0.01;
    if (!t.dust.visible) return;
    const a = t.dust.geometry.attributes.position as THREE.BufferAttribute, R = (t.dust.userData.r as number) ?? 20;
    for (let i = 0; i < a.count; i++) {
      let x = a.getX(i) + dt * (0.9 + (i % 7) * 0.08), y = a.getY(i) + Math.sin(i + x * 0.7) * dt * 0.15;
      if (x > R) x -= 2 * R;
      if (y < 0 || y > 4) y = (i % 40) / 10;
      a.setXY(i, x, y);
    }
    a.needsUpdate = true;
    t.dust.position.y = t.ground.position.y;
  }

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

  // Hover (accent) and selected-entrance (amber) outlines. Entrances and passage ends are outlined from this
  // module's parts; other modules and passages from their recorded footprint (the same data that placed them).
  useEffect(() => {
    const t = three.current;
    if (!t) return;
    const made: THREE.Object3D[] = [];
    const outline = (b: Box, color: string, parent: THREE.Object3D) => {
      // Drawn over the geometry (no depth test) so the outline stays visible through hull and walls.
      const line = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(b.size.x + 0.08, b.size.y + 0.08, b.size.z + 0.08)), new THREE.LineBasicMaterial({ color, depthTest: false, transparent: true }));
      line.renderOrder = 10;
      line.position.set(b.centre.x, b.centre.y, b.centre.z);
      parent.add(line);
      made.push(line);
      // WebGL lines are always 1 px wide: a faint fill makes the highlight readable at any size.
      const fill = new THREE.Mesh(new THREE.BoxGeometry(b.size.x + 0.08, b.size.y + 0.08, b.size.z + 0.08), new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.18, depthWrite: false }));
      fill.renderOrder = 9;
      fill.position.copy(line.position);
      parent.add(fill);
      made.push(fill);
    };
    const inStoreys = (match: (p: Part) => boolean, color: string) => {
      for (const st of storeys) {
        const b = partBounds(st.structure, match), g = t.floors.get(st.floor.id)?.group;
        if (b && g?.visible) outline(b, color, g);
      }
    };
    const offset = complex?.current.position;
    const draw = (x: Target, color: string) => {
      if (x.kind === "exit" || x.kind === "passage") inStoreys((p) => p.exitId === x.id, color);
      if (x.kind === "passage" && complex && offset) {
        const g = complex.passages.find((p) => p.connection.id === x.id);
        if (g) { const r = g.geometry.rect; outline({ centre: { x: r.x - offset.x - frame.width / 2 + r.width / 2, y: g.connection.height / 2, z: r.y - offset.y - frame.length / 2 + r.length / 2 }, size: { x: r.width, y: g.connection.height, z: r.length } }, color, t.scene); }
      }
      if (x.kind === "module" && complex && offset && project) {
        const m = complex.modules.find((mm) => mm.id === x.id);
        if (m) {
          const top = Math.max(...floorsOf(moduleScenario(project, m)).map((f) => f.elevation + f.clearHeight));
          outline({ centre: { x: m.position.x - offset.x + m.habitat.width / 2 - frame.width / 2, y: top / 2, z: m.position.y - offset.y + m.habitat.length / 2 - frame.length / 2 }, size: { x: m.habitat.width, y: top, z: m.habitat.length } }, color, t.scene);
        }
      }
      if (x.kind === "scene") {
        const { itemId, connId, zoneId } = x.hit;
        if (itemId) inStoreys((p) => p.itemId === itemId, color);
        else if (connId) inStoreys((p) => p.connId === connId, color);
        else if (zoneId) inStoreys((p) => p.zoneId === zoneId && p.layer !== "furniture", color);
      }
    };
    const selectedKind = selectedExitId && complex?.passages.some((p) => p.connection.id === selectedExitId) ? "passage" : "exit";
    if (selectedExitId) draw({ kind: selectedKind, id: selectedExitId, label: "" }, "#fbbf24");
    if (hover && hover.kind !== "crew" && hover.kind !== "unit" && targetKey(hover) !== `${selectedKind}:${selectedExitId}`) draw(hover, "#46c6ff");
    t.render();
    return () => { for (const m of made) { m.parent?.remove(m); disposeObject(m); } t.render(); };
  }, [hover, selectedExitId, storeys, complex, frame, project]);

  // DOORS: openness per leaf (0 closed … 1 open), animated by a short loop while any leaf moves.
  const openness = useRef(new Map<string, number>());
  const doorOverride = useRef(new Map<string, "open" | "closed">());
  const doorModeRef = useRef(doorMode);
  doorModeRef.current = effDoorMode;
  const storeysRef = useRef(storeys);
  storeysRef.current = storeys;
  function placeLeaves(st: Storey, fo: FloorObjects) {
    if (!fo.leaves) return;
    const m = new THREE.Matrix4(), q = new THREE.Quaternion();
    st.structure.doors.forEach((d, i) => {
      const o = leafOffset(d, openness.current.get(leafKey(st.floor.id, d)) ?? 1);
      m.compose(new THREE.Vector3(d.box.centre.x + o.x, d.box.centre.y, d.box.centre.z + o.z), q, new THREE.Vector3(d.box.size.x, d.box.size.y, d.box.size.z));
      fo.leaves!.setMatrixAt(i, m);
      fo.leaves!.setColorAt(i, new THREE.Color(d.locked ? "#d94848" : "#b8c3d3")); // locked doors are red (M11)
    });
    fo.leaves.instanceMatrix.needsUpdate = true;
    if (fo.leaves.instanceColor) fo.leaves.instanceColor.needsUpdate = true;
    if (three.current) three.current.shadowDirty = true;
    fo.leaves.computeBoundingSphere();
  }
  // Moves every leaf towards its target; returns true while any is still moving.
  const astro = useRef<Astronaut | null>(null);
  const stepDoors = (dt: number) => {
    const t = three.current;
    if (!t) return false;
    let moving = false;
    for (const st of storeysRef.current) {
      const fo = t.floors.get(st.floor.id);
      let changed = false;
      for (const d of st.structure.doors) {
        const k = leafKey(st.floor.id, d), cur = openness.current.get(k) ?? 1;
        const a = astro.current, here = a && a.floorId === st.floor.id ? a : null;
        const ov = isolatedRef.current.has(d.zoneId) ? "closed" : doorOverride.current.get(k);
        // M17: in automatic mode a door also opens for a crew figure walking through it.
        const target = doorTargetWith(d, here, here ? imm.current?.crewOn(st.floor.id) ?? [] : [], doorModeRef.current, ov);
        const next = stepDoor(cur, target, dt);
        if (next !== cur) { openness.current.set(k, next); changed = true; moving = true; }
      }
      if (changed && fo) placeLeaves(st, fo);
    }
    return moving;
  };
  const settling = useRef(0);
  const settleDoors = () => {
    if (settling.current || motionRef.current) return; // the walking loop animates doors itself
    let last = performance.now();
    const tick = (now: number) => {
      const moving = stepDoors(Math.min((now - last) / 1000, 0.1));
      last = now;
      three.current?.render();
      settling.current = moving ? requestAnimationFrame(tick) : 0;
    };
    settling.current = requestAnimationFrame(tick);
  };
  useEffect(() => { settleDoors(); }, [effDoorMode]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => cancelAnimationFrame(settling.current), []);

  // WALKTHROUGH and ROUTE FOLLOWING: an animation loop runs only while one of them is active.
  const keys = useRef(new Set<string>());
  const saved = useRef<{ pos: THREE.Vector3; target: THREE.Vector3 } | null>(null);
  const motionRef = useRef<Motion>(null);
  motionRef.current = motion;
  const speedRef = useRef(speed);
  speedRef.current = speed;
  const simRef = useRef(sim);
  simRef.current = sim === "normal" && life.state.events.powerFailure ? "power-failure" : sim;
  const lifeRef = useRef(life);
  lifeRef.current = life;
  const onEquipmentRef = useRef(onEquipment);
  onEquipmentRef.current = onEquipment;
  const viewModeRef = useRef({ thirdPerson, helmet });
  viewModeRef.current = { thirdPerson, helmet };
  const gravityRef = useRef(gravity);
  gravityRef.current = gravity;
  const onFloorRef = useRef(onFloor);
  onFloorRef.current = onFloor;
  const active = storeys.find((x) => x.floor.id === floorId) ?? storeys[0];
  const routeOf = (zoneId: string | null) => (zoneId ? building.chains.get(zoneId) ?? null : null);
  const buildingRef = useRef(building);
  buildingRef.current = building;

  useEffect(() => {
    const t = three.current;
    if (!t || !motion) return;
    cancelAnimationFrame(settling.current); settling.current = 0;
    saved.current = { pos: t.camera.position.clone(), target: t.controls.target.clone() };
    t.controls.enabled = false;
    // Walking starts on the edited storey (beside the exit or a stair landing) and can change storey by
    // stair, ladder or lift; route following runs along the whole cross-storey route.
    const sts = storeysRef.current, start = sts.find((x) => x.floor.id === floorId) ?? sts[0];
    const world: NavWorld = walkWorld; // M16: airlocks walkable, units solid
    const unitNear = (p: { floorId: string; x: number; z: number }) => { let best: { id: string; kind: UnitKind; label: string } | null = null, bd = 1.7; for (const u of imm.current?.unitsOn(p.floorId) ?? []) { const dd = Math.hypot(u.x - p.x, u.z - p.z); if (dd < bd) { bd = dd; best = u; } } return best; };
    const eyeOf = (id: string) => Math.min(WALK.eye, (sts.find((x) => x.floor.id === id)?.structure.wallHeight ?? 2.4) - 0.25);
    const leavesOf = (id: string) => sts.find((x) => x.floor.id === id)?.structure.doors ?? [];
    let a = spawnAstronaut(world, start.floor.id, start.structure.spawn);
    const simAtStart = simState(simRef.current), gait = GAIT[gravityRef.current];
    let crouch = false;
    const equipOf = new Map(sts.map((x) => [x.floor.id, equipmentOf(x.structure)]));
    const avatar = makeAstronaut();
    avatar.group.visible = false;
    t.scene.add(avatar.group);
    // Fire drill: timed from the first frame; the model's estimate is for the starting spot.
    const drillStart = performance.now();
    const drillModelM = simAtStart.drill ? exitDistanceAt(scenario, buildingRef.current.floors.get(a.floorId)!, a.floorId, a.x, a.z) : null;
    astro.current = motion.kind === "walk" ? a : null;
    let ride: { tr: Transfer; d: number; length: number } | null = null;
    const pts = motion.kind === "route" ? chainPoints(scenario, routeOf(motion.zoneId) ?? [], (id) => sts.find((x) => x.floor.id === id)?.floor.elevation ?? 0, project, moduleId).map((p) => ({ ...p, y: p.y - VIEW3D.routeLift })) : [];
    let d = 0, last = performance.now(), raf = 0, hudAt = 0, boom: number = BOOM.length, thirdWas = false;
    const pathLen = (p: { x: number; y: number; z: number }[]) => p.slice(1).reduce((m, q, i) => m + Math.hypot(q.x - p[i].x, q.y - p[i].y, q.z - p[i].z), 0);
    const startRide = (dir: 1 | -1) => {
      const tr = transfer(world, a, dir, simAtStart.liftsWork);
      if (tr) ride = { tr, d: 0, length: pathLen(tr.path) };
    };
    const toggleDoor = () => {
      const dl = nearestDoor(leavesOf(a.floorId), a);
      if (!dl) return;
      const k = leafKey(a.floorId, dl), open = (openness.current.get(k) ?? 1) > 0.5;
      doorOverride.current.set(k, open ? "closed" : "open");
    };
    const frame = (now: number) => {
      const dt = Math.min((now - last) / 1000, 0.1);
      last = now;
      const k = keys.current, fast = k.has("shift") ? 2 : 1;
      let camY: number, pitch = a.pitch;
      if (motionRef.current?.kind === "walk") {
        if (ride) {
          // Riding a stair, ladder or lift: follow its path at the duration the transfer gives.
          ride.d += (ride.length / Math.max(ride.tr.seconds, 0.1)) * dt * fast;
          const p = routePose(ride.tr.path, ride.d);
          a = { ...a, x: p.x, z: p.z, y: p.y, yaw: ride.tr.link.kind === "stair" ? p.yaw : a.yaw };
          camY = p.y + eyeOf(ride.tr.to.floorId);
          if (p.done) { a = { ...ride.tr.to, pitch: a.pitch, walked: a.walked }; ride = null; onFloorRef.current(a.floorId); }
        } else {
          const input = { forward: (k.has("w") || k.has("arrowup") ? 1 : 0) - (k.has("s") || k.has("arrowdown") ? 1 : 0), right: (k.has("d") ? 1 : 0) - (k.has("a") ? 1 : 0) };
          const turn = (k.has("arrowleft") ? 1 : 0) - (k.has("arrowright") ? 1 : 0);
          const doorsHere = leavesOf(a.floorId);
          const shut = doorColliders(doorsHere, (dl) => openness.current.get(leafKey(a.floorId, dl)) ?? 1);
          a = stepAstronaut({ ...a, yaw: a.yaw + turn * 1.8 * dt }, input, dt, speedRef.current * fast * gait.speed * (crouch ? CROUCH.speed : 1), world, shut);
          camY = a.y + (crouch ? Math.min(CROUCH.eye, eyeOf(a.floorId)) : eyeOf(a.floorId)) + headBob(a.walked, gravityRef.current);
          if (simAtStart.drill && atExit(scenario, a.floorId, a)) {
            const r = drillResult((performance.now() - drillStart) / 1000, drillModelM);
            setMotion(null);
            setNotice(`Drill complete: out in ${r.elapsedS} s.${r.modelS !== null ? ` The evacuation model estimates ${r.modelS} s of walking from where you started (${r.ratio}× the model).` : ""} Walk time only; it is not a certified evacuation test.`);
            return;
          }
        }
        astro.current = a;
        stepDoors(dt);
        if (now - hudAt > 200) {
          hudAt = now;
          const eg = buildingRef.current.floors.get(a.floorId);
          const up = linkInReach(world, a, 1, simAtStart.liftsWork), down = linkInReach(world, a, -1, simAtStart.liftsWork), door = nearestDoor(leavesOf(a.floorId), a);
          const deadLift = !simAtStart.liftsWork && (linkInReach(world, a, 1)?.kind === "elevator" || linkInReach(world, a, -1)?.kind === "elevator");
          const room = roomAt(scenario, a.floorId, a);
          const eq = nearestEquipment(equipOf.get(a.floorId) ?? [], a), un = unitNear(a);
          const isoDoor = door && immInputRef.current?.spatial ? door : null;
          const hint = ride ? `${ride.tr.link.kind === "stair" ? "Climbing" : ride.tr.link.kind === "ladder" ? "On the ladder" : "In the lift"} · ${ride.tr.link.name}` : [simAtStart.drill && `Drill ${Math.round((now - drillStart) / 1000)} s`, up && `E: ${up.name} up`, down && `Q: ${down.name} down`, deadLift && "Lift out of service", door && (door.locked ? "Door locked" : `F: ${(openness.current.get(leafKey(a.floorId, door)) ?? 1) > 0.5 ? "close" : "open"} door`), isoDoor && `I: ${isolatedRef.current.has(isoDoor.zoneId) ? "reopen" : "isolate"} room`, un && `V: ${commandAt(un.kind).verb} (${un.label})`, !un && eq && `V: ${EQUIPMENT[eq.label].verb(lifeRef.current.state, { fireHere: !!fireZoneRef.current && zoneOfItem(eq.itemId) === fireZoneRef.current })} (${eq.label})`, room && "G: room lights", crouch && "crouching (C)"].filter(Boolean).join(" · ");
          const plan = { x: a.x + scenario.habitat.width / 2, y: a.z + scenario.habitat.length / 2 };
          setHud({ floorId: a.floorId, zoneId: room, floor: world.floors.get(a.floorId)?.name ?? "", x: Math.round(plan.x * 10) / 10, y: Math.round(plan.y * 10) / 10, heading: Math.round((((-a.yaw * 180) / Math.PI) % 360 + 360) % 360), exit: eg ? exitDistanceAt(scenario, eg, a.floorId, a.x, a.z) : null, hint });
        }
      } else {
        d += speedRef.current * fast * dt;
        const p = routePose(pts, d);
        a = { ...a, x: p.x, z: p.z, yaw: p.yaw };
        pitch = -0.08;
        camY = p.y + WALK.eye;
        if (p.done) { setMotion(null); setNotice("Reached the emergency exit."); return; }
      }
      // Third person (T): camera behind and above the suited astronaut, looking at the helmet.
      const third = viewModeRef.current.thirdPerson && motionRef.current?.kind === "walk";
      avatar.group.visible = third;
      if (third) {
        const feet = camY - eyeOf(a.floorId) - headBob(a.walked, gravityRef.current);
        avatar.pose(a.x, feet, a.z, a.yaw, swing(a.walked, gait.stride, Math.hypot(a.vx, a.vz) > 0.1), crouch ? "crouch" : "stand", now / 1000);
        const fwd = { x: -Math.sin(a.yaw), z: -Math.cos(a.yaw) };
        // M17: the boom shortens at once when a wall is behind the astronaut and eases back out; the camera
        // follows with damping (no clipping into walls in small rooms).
        const fl = world.floors.get(a.floorId), back = { x: -fwd.x, z: -fwd.z };
        const shutHere = doorColliders(leavesOf(a.floorId), (dl) => openness.current.get(leafKey(a.floorId, dl)) ?? 1); // closed doors block the camera too
        const want = fl ? boomLength(fl.index, a, back, BOOM.length, shutHere) : BOOM.length;
        boom = stepBoom(boom, want, dt);
        const c = boomCamera(a, back, feet, eyeOf(a.floorId), boom), goal = new THREE.Vector3(c.x, c.y, c.z);
        if (!thirdWas) t.camera.position.copy(goal); else t.camera.position.lerp(goal, Math.min(1, dt * 12));
        thirdWas = true;
        t.camera.lookAt(a.x, feet + 1.4, a.z);
      } else {
        thirdWas = false;
        t.camera.position.set(a.x, camY, a.z);
        t.camera.rotation.set(pitch, a.yaw, 0, "YXZ");
      }
      imm.current?.animate(dt);
      stepAmbient(dt);
      t.render();
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") { setMotion(null); return; }
      const key = e.key.toLowerCase();
      if (e.type === "keydown" && motionRef.current?.kind === "walk" && !ride) {
        if (key === "e") { e.preventDefault(); startRide(1); return; }
        if (key === "q") { e.preventDefault(); startRide(-1); return; }
        if (key === "f") { e.preventDefault(); toggleDoor(); return; }
        if (key === "l") { e.preventDefault(); setLampOn((v) => !v); return; }
        if (key === "c") { e.preventDefault(); crouch = !crouch; return; }
        if (key === "v") {
          e.preventDefault();
          const un = unitNear(a); // M16: a system's own unit first, else the M12 furniture
          if (un) { const c = commandAt(un.kind).cmd; if (c) onCommandRef.current?.(c); return; }
          const eq = nearestEquipment(equipOf.get(a.floorId) ?? [], a); if (eq) onEquipmentRef.current(EQUIPMENT[eq.label].action, zoneOfItem(eq.itemId)); return;
        }
        if (key === "i" && immInputRef.current?.spatial) { e.preventDefault(); const dl = nearestDoor(leavesOf(a.floorId), a); if (dl) onCommandRef.current?.({ type: "isolate", ref: dl.zoneId }); return; }
        if (key === "t") { e.preventDefault(); setThirdPerson((v) => !v); return; }
        if (key === "h") { e.preventDefault(); setHelmet((v) => !v); return; }
        if (key === "g") { e.preventDefault(); const room = roomAt(scenario, a.floorId, a); if (room) setRoomsOff((r) => (r.includes(room) ? r.filter((x) => x !== room) : [...r, room])); return; }
      }
      if (["w", "a", "s", "d", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift"].includes(key)) { e.preventDefault(); if (e.type === "keydown") keys.current.add(key); else keys.current.delete(key); }
    };
    const onMouse = (e: MouseEvent) => { if (document.pointerLockElement === canvas.current) { const l = look({ x: a.x, z: a.z, yaw: a.yaw, pitch: a.pitch }, e.movementX, e.movementY); a = { ...a, yaw: l.yaw, pitch: l.pitch }; } };
    const onLock = () => { if (motionRef.current?.kind === "walk" && document.pointerLockElement !== canvas.current) setMotion(null); };
    window.addEventListener("keydown", onKey);
    window.addEventListener("keyup", onKey);
    document.addEventListener("mousemove", onMouse);
    document.addEventListener("pointerlockchange", onLock);
    return () => {
      cancelAnimationFrame(raf);
      t.scene.remove(avatar.group);
      avatar.dispose();
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("keyup", onKey);
      document.removeEventListener("mousemove", onMouse);
      document.removeEventListener("pointerlockchange", onLock);
      keys.current.clear();
      astro.current = null;
      setHud(null);
      if (document.pointerLockElement === canvas.current) document.exitPointerLock();
      const s = saved.current;
      if (three.current && s) { t.camera.position.copy(s.pos); t.controls.target.copy(s.target); t.controls.enabled = true; t.controls.update(); t.render(); }
      settleDoors(); // doors return to the overview state (open in "auto")
    };
  }, [motion?.kind, motion?.kind === "route" ? motion.zoneId : null]); // eslint-disable-line react-hooks/exhaustive-deps

  const canWalk = !coarse();
  const startWalk = async () => {
    setNotice(null);
    setMotion({ kind: "walk" });
    try { await canvas.current?.requestPointerLock(); } catch { /* mouse look unavailable: arrows turn instead (shown in the HUD) */ }
    canvas.current?.focus();
  };
  const selRoute = routeOf(selectedId);
  const routeModules = [...new Set(selRoute?.map((leg) => leg.moduleId))].flatMap((id) => complex?.modules.filter((m) => m.id === id) ?? []);
  useEffect(() => {
    if (motionRef.current?.kind === "route") setMotion(null);
  }, [building, moduleId]);

  // What lies under a screen point: crew and equipment units in front, then the nearest of this module's
  // architecture (rooms, furniture, vertical connections, entrances) and the connected modules and passages.
  const pickAt = (clientX: number, clientY: number): Target | null => {
    const t = three.current;
    if (!t || !canvas.current) return null;
    const rect = canvas.current.getBoundingClientRect();
    const ndc = new THREE.Vector2(((clientX - rect.left) / rect.width) * 2 - 1, -((clientY - rect.top) / rect.height) * 2 + 1);
    const ray = new THREE.Raycaster();
    ray.setFromCamera(ndc, t.camera);
    // Visible storeys only (the raycaster ignores visibility itself); pickers per storey.
    const shownFloors = [...t.floors.values()].filter((fo) => fo.group.visible);
    const objects = shownFloors.flatMap((fo) => [
      ...(fo.structure?.group.children ?? []).filter((o) => o.visible || (fo.exterior?.visible && o.userData.layer === "walls")),
      ...(presentation ? [] : fo.overlays?.group.children ?? []).filter((o) => o.visible),
    ]);
    const planes = t.clip;
    const unclipped = (h: THREE.Intersection) => planes.every((p) => p.distanceToPoint(h.point) >= 0);
    const hits = ray.intersectObjects(objects, false).filter(unclipped);
    const pickers = shownFloors.flatMap((fo) => [fo.structure, fo.overlays]).filter(Boolean) as Built[];
    const tag = (o: THREE.Object3D | null, k: string): string | null => { for (let x = o; x; x = x.parent) if (x.userData[k]) return x.userData[k]; return null; };
    // M16: crew figures and equipment units in front of the architecture.
    const ih = imm.current ? ray.intersectObjects(imm.current.pickables(), true).find((h) => unclipped(h) && (!hits[0] || h.distance <= hits[0].distance + 0.05)) : undefined;
    const cid = ih ? tag(ih.object, "crewId") : null, uid = ih && !cid ? tag(ih.object, "unitId") : null;
    if (cid) return { kind: "crew", id: cid, label: "Crew member" };
    if (uid) return { kind: "unit", id: uid, label: "Equipment unit" };
    const first = hits.map((h) => ({ h, p: pickers.map((b) => b.pick(h.object, h.instanceId)).find((p) => p) ?? null })).find((x) => x.p !== null);
    const shown = (o: THREE.Object3D) => { for (let x: THREE.Object3D | null = o; x; x = x.parent) if (!x.visible) return false; return true; };
    const other = connected.current?.visible ? ray.intersectObject(connected.current, true).find((h) => shown(h.object) && unclipped(h)) : undefined;
    const moduleName = (id: string) => complex?.modules.find((m) => m.id === id)?.name || id;
    const passageLabel = (id: string) => { const c = complex?.passages.find((x) => x.connection.id === id)?.connection; return c ? `${moduleName(c.from)} – ${moduleName(c.to)} ${c.kind}` : "Passage"; };
    if (other && (!first || other.distance < first.h.distance)) {
      const pid = tag(other.object, "passageId"), mid = pid ? null : tag(other.object, "moduleId");
      if (pid) return { kind: "passage", id: pid, label: passageLabel(pid) };
      if (mid) return { kind: "module", id: mid, label: moduleName(mid) };
    }
    if (!first?.p) return null;
    const p = first.p;
    if (p.exitId) {
      if (complex?.passages.some((x) => x.connection.id === p.exitId)) return { kind: "passage", id: p.exitId, label: passageLabel(p.exitId) };
      const n = scenario.exits.findIndex((e) => e.id === p.exitId);
      return { kind: "exit", id: p.exitId, label: `Entrance ${n + 1}` };
    }
    const zone = p.zoneId ? allZones(scenario).find((z) => z.id === p.zoneId)?.name : undefined;
    return { kind: "scene", hit: p, label: [p.label, zone].filter(Boolean).join(" · ") || "Room" };
  };

  // Click (not drag) selects what pickAt finds; empty space clears the selection.
  const down = useRef<{ x: number; y: number } | null>(null);
  const onPointerUp = (e: React.PointerEvent) => {
    const d = down.current;
    down.current = null;
    if (!three.current || motion || !d || Math.hypot(e.clientX - d.x, e.clientY - d.y) > 5) return;
    const target = pickAt(e.clientX, e.clientY);
    if (target?.kind === "crew" || target?.kind === "unit") {
      setCrewSel(target.kind === "crew" ? target.id : null); setUnitSel(target.kind === "unit" ? target.id : null); setItem(null);
      if (target.kind !== "crew") setFollow(false);
      return;
    }
    setCrewSel(null); setUnitSel(null); setFollow(false);
    if (onPick && (target?.kind === "exit" || target?.kind === "passage" || target?.kind === "module")) {
      setItem(null);
      // Picking another module makes it the edited module; the camera then frames it (see the effect below).
      if (target.kind === "module") focusAfterPick.current = true;
      onPick({ kind: target.kind, id: target.id });
      return;
    }
    const hit = target?.kind === "scene" ? target.hit : null;
    // Furniture and connections show a label; rooms (also on other storeys) become the selection everywhere.
    setItem(hit?.itemId || hit?.connId ? hit : null);
    onSelect(hit?.zoneId ?? null);
  };
  // Hover: at most one raycast every 50 ms, fine pointers only, never while dragging or walking.
  const hoverAt = useRef(0);
  const onPointerMove = (e: React.PointerEvent) => {
    if (motion || e.buttons || e.pointerType === "touch") { if (hover) setHover(null); return; }
    const now = e.timeStamp;
    if (now - hoverAt.current < 50) return;
    hoverAt.current = now;
    const next = pickAt(e.clientX, e.clientY);
    setHover((prev) => (targetKey(prev) === targetKey(next) ? prev : next));
  };
  // After a module is picked in 3D, frame it once the view has moved to it.
  useEffect(() => { setHover(null); if (focusAfterPick.current) { focusAfterPick.current = false; setPreset("inspect"); } }, [moduleId]); // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (motion) return;
    const i = Number(e.key) - 1;
    if (i >= 0 && i < PRESETS.length) { e.preventDefault(); setPreset(PRESETS[i]); }
    if (e.key === "Escape") { setItem(null); onSelect(null); }
  };

  const sel = allZones(scenario).find((z) => z.id === selectedId);
  // M16: in a room-level mission the helmet reads the room (or storey circulation) the astronaut stands in.
  const hereRoom = hud && mission?.rooms ? (mission.rooms.find((r) => hud.zoneId && r.zoneId === hud.zoneId) ?? mission.rooms.find((r) => !r.zoneId && r.floorId === hud.floorId)) : null;
  const hereAir = hereRoom ? { name: hereRoom.name, v: hereRoom.values, st: nodeStatus(hereRoom.values, mission?.limits) } : null;
  const selFloor = selectedId ? fs.find((f) => f.id === floorOfZone(scenario, selectedId)) : undefined;
  const totalRooms = fs.reduce((n, f) => n + floorScenario(scenario, f.id).zones.length, 0);
  const summary = !multi ? models.get(fs[0].id)?.summary ?? "" : `3D view of a ${fs.length}-storey habitat (${fs.map((f) => `${f.name} at ${f.elevation} m`).join(", ")}) with ${totalRooms} rooms and ${scenario.building?.connections.length ?? 0} vertical connections. ${[...building.floors.values()].reduce((n, e) => n + e.routes.length, 0)} evacuation routes, ${building.unreachable.length} rooms without a route${building.disconnectedFloors.length ? `, ${building.disconnectedFloors.length} storeys without a stair or ladder to the exit` : ""}${findings ? `, ${findings.filter((f) => f.severity === "error").length} rule errors from the last audit` : ""}.`;
  const setMode2 = (m: ViewMode) => { setPresentationChoice(false); setMode(m); setOverrides({}); };
  const changePresentation = (on: boolean) => {
    setPresentationChoice(on);
    setPreset(on ? "cinematic" : "iso");
  };
  return (
    <div className="view3d" data-presentation={presentation} ref={wrap} hidden={!visible}>
      {error ? <p className="view3d-error" role="alert">{error}</p> : (
        <canvas ref={canvas} tabIndex={0} role="img" aria-label={summary} onKeyDown={onKeyDown}
          onPointerDown={(e) => (down.current = { x: e.clientX, y: e.clientY })} onPointerUp={onPointerUp} onPointerMove={onPointerMove} onPointerLeave={() => setHover(null)}
          style={hover && (onPick || hover.kind === "scene" || hover.kind === "crew" || hover.kind === "unit") ? { cursor: "pointer" } : undefined}
          onClick={() => { if (motion?.kind === "walk" && document.pointerLockElement !== canvas.current) canvas.current?.requestPointerLock()?.catch?.(() => {}); }} />
      )}
      {!motion && <div className="view3d-top">
        <div className="view3d-bar view3d-presentation" role="group" aria-label="Scene presentation">
          <button className="btn small" aria-pressed={presentation} onClick={() => changePresentation(true)}>Presentation</button>
          <button className="btn small" aria-pressed={!presentation} onClick={() => changePresentation(false)}>Engineering</button>
        </div>
        {!presentation && <div className="view3d-bar" role="toolbar" aria-label="View mode">
          {VIEW_MODES.map((m) => <button key={m} className={`btn small${m === renderMode ? " active" : ""}`} aria-pressed={m === renderMode} title={MODE_HELP[m]} onClick={() => setMode2(m)}>{MODE_LABELS[m]}</button>)}
        </div>}
        <div className="view3d-bar view3d-camera" role="toolbar" aria-label="Camera presets">
          {(["cinematic", "inspect"] as const).map((p) => <button key={p} className="btn small" onClick={() => setPreset(p)}
            title={p === "inspect" && complex ? `Frame the module being edited (${complex.current.name || complex.current.id})` : undefined}>{p === "inspect" && complex ? "Focus module" : PRESET_LABELS[p]}</button>)}
          {(twinMode || presentation ? PRESETS.slice(0, 1) : PRESETS).map((p, i) => <button key={p} className="btn small" onClick={() => setPreset(p)} aria-keyshortcuts={String(i + 1)} title={`${PRESET_LABELS[p]} (key ${i + 1})`}>{PRESET_LABELS[p]}</button>)}
        </div>
        <div className="view3d-bar" role="toolbar" aria-label="Presentation">
          <button className={`btn small${labelsOn ? " active" : ""}`} aria-pressed={labelsOn} onClick={() => setLabelsOn((v) => !v)} title="Show every room's name in 3D">Room labels</button>
          <button className={`btn small${statsOn ? " active" : ""}`} aria-pressed={statsOn} onClick={() => setStatsOn((v) => !v)} title="Live mission statistics (hidden while the emergency drill panel is open)">Stats</button>
          {zeroGOn && <button className={`btn small${floatOn ? " active" : ""}`} aria-pressed={floatOn} onClick={() => setFloatOn((v) => !v)} title="Microgravity: loose items float and drift (illustrative)">0 g float</button>}
          {multi && <button className={`btn small${explode > 0 ? " active" : ""}`} aria-pressed={explode > 0} onClick={() => setExplode((e) => (e > 0 ? 0 : 3))} title="Exploded structural view: lift the storeys apart (Layers & settings has a slider)">Exploded</button>}
        </div>
        {statsOn && !evacOn && <MissionStats scenario={scenario} building={building} life={life} mission={mission} drill={null} />}
        {multi && (
        <div className="view3d-levels" role="group" aria-label="Storeys: elevation and navigation">
          {[...fs].reverse().map((f) => (
            <button key={f.id} className={`btn small${f.id === floorId ? " active" : ""}`} aria-pressed={f.id === floorId} onClick={() => goToLevel(f.id)} title={`Edit ${f.name} and move the camera to it`}>
              <span className="lvl-name">{f.name}</span> <span className="mono">{f.elevation >= 0 ? "+" : ""}{f.elevation} m</span>
            </button>
          ))}
        </div>
        )}
        {mission && (
          <div className="view3d-label mission-strip" role="status">
            <b>{mission.name}</b> · {mission.phase} · <span className="mono">{mission.clock}</span> · crew health {mission.health.toFixed(0)} % (simulated){mission.evacuated ? " · crew evacuated" : ""}
            {mission.markers.some((m) => m.kind !== "crew") && <> · <b className="ls-unsafe">{mission.markers.filter((m) => m.kind !== "crew").map((m) => m.label).join(" · ")}</b></>}
            {mission.rooms && <label className="air-metric"> · Rooms <select value={airMetric} onChange={(e) => setAirMetric(e.target.value as AirMetric | "off")} aria-label="Room atmosphere overlay">{AIR_METRICS.map((k) => <option key={k} value={k}>{AIR_METRIC_LABEL[k]}</option>)}<option value="off">Off</option></select></label>}
            {mission.rooms && <details className="air-layers"><summary>Layers</summary><fieldset aria-label="Simulation layers">{SIM_LAYERS.map((k) => <label key={k} className="toggle"><input type="checkbox" checked={simLayers[k]} onChange={(e) => setSimLayers((x) => ({ ...x, [k]: e.target.checked }))} /> {SIM_LAYER_LABEL[k]}</label>)}</fieldset></details>}
          </div>
        )}
        {crewSel && (() => { const c = imm.current?.crewInfo(crewSel); return c ? <div className="view3d-label" aria-live="polite"><b>{c.name}</b> · {c.activity}{c.room ? ` · ${c.room}` : c.outside ? " · airlock" : ""} · health {c.health} % · fatigue {c.fatigue} (simulated) <button className={`btn small${follow ? " active" : ""}`} aria-pressed={follow} onClick={() => setFollow((f) => !f)}>{follow ? "Following" : "Follow"}</button></div> : null; })()}
        {unitSel && (() => { const u = imm.current?.unitInfo(unitSel); if (!u) return null; const c = commandAt(u.unit.kind); return <div className="view3d-label" aria-live="polite"><b>{u.unit.label}</b>{u.unit.zoneId ? ` · ${allZones(scenario).find((z) => z.id === u.unit.zoneId)?.name ?? ""}` : u.unit.exterior ? " · exterior" : " · circulation"} · {unitStatus(u.unit.kind, life.state, { repairs: immersive?.repairs, roomTempC: mission?.rooms?.find((r) => r.zoneId === u.unit.zoneId)?.values.temp ?? null, generationKW: (immersive?.generationKW ?? 0) / 2, batteryFrac: immersive?.batteryFrac }).note}{c.cmd && <> <button className="btn small" onClick={() => onCommand?.(c.cmd!)}>{c.verb[0].toUpperCase() + c.verb.slice(1)}</button></>}</div>; })()}
        {sel && <div className="view3d-label" aria-live="polite">{item?.label ? <><b>{item.label}</b> · </> : null}<b>{sel.name}</b> · {ZONE_META[sel.type].label} · {sel.rect.width} × {sel.rect.length} m{multi && selFloor ? ` · ${selFloor.name}` : ""}{sel.locked ? " · locked" : ""}</div>}
        {!sel && item?.connId && <div className="view3d-label" aria-live="polite"><b>{item.label}</b> · {(() => { const c = scenario.building?.connections.find((x) => x.id === item.connId); const sf = c ? servedFloors(scenario, c) : []; return sf.length ? `${sf[0].name} → ${sf[sf.length - 1].name}` : ""; })()}</div>}
        {!motion && !presentation && showRoutes && routeModules.length > 1 && <p className="view3d-label">Evacuation route · {routeModules.map((m) => m.name).join(" → ")} → emergency exit</p>}
        {notice && <p className="view3d-notice" role="status">{notice} <button className="btn small" onClick={() => setNotice(null)}>Dismiss</button></p>}
      </div>}
      {drillOverlay && !motion && !presentation && <details className="view3d-panel drill-legend">
        <summary className="btn small">Simulation layers · {drillOverlay.frame.seconds} s</summary>
        <div className="view3d-panel-body">
          <fieldset><legend>Safety overlay legend</legend>{DRILL_LAYER_IDS.map((layer) => <label key={layer}>
            <input type="checkbox" checked={drillLayers.includes(layer)}
              onChange={(e) => setDrillLayers((layers) => e.target.checked ? [...layers, layer] : layers.filter((current) => current !== layer))} />
            <i aria-hidden style={{ background: DRILL_LAYERS[layer][1] }} />{DRILL_LAYERS[layer][0]}
          </label>)}</fieldset>
          <p className="hint">Brighter room overlays indicate a higher reading or the selected room. Temperature and pressure are measured against the baseline run.</p>
        </div>
      </details>}
      <div className="view3d-bottom">
        {!motion && <div className="view3d-tools">
          <button className={`btn small evac-btn${evacOn ? " active" : ""}`} aria-pressed={evacOn} onClick={evacOn ? stopEvac : startEvac} title="Crew walk the evacuation routes to the exits in 3D; block an exit or stair, or add a what-if exit. Fire, pressure and power drills are in the Safety tab.">{evacOn ? "End walk-through" : "⚠ Evacuation walk-through"}</button>
          <button className="btn small" onClick={startWalk} disabled={!canWalk} title={canWalk ? "First-person walkthrough from the edited storey (WASD to move, arrows to turn, mouse to look, E/Q stairs, ladders and lifts up/down, F doors, L helmet lamp, Shift faster, Esc to leave)" : "Walkthrough needs a mouse and keyboard"}>Walk through</button>
          <button className="btn small" disabled={!selRoute} onClick={() => { setNotice(null); setMotion({ kind: "route", zoneId: selectedId! }); }}
            title={selRoute ? "Follow the selected room's evacuation route to the exit" : "Select a room with an evacuation route first"}>Walk exit route</button>
          <label className="eng-pick">Engineering overlay <select value={engKind} onChange={(e) => setEngKind(e.target.value as EngKind | "off")} aria-label="Engineering overlay">
            <option value="off">Off</option>{ENG_KINDS.map((k) => <option key={k} value={k}>{ENG_LABEL[k]}</option>)}
          </select></label>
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
              <fieldset><legend>Environment</legend>
                <label>Lighting <select value={lighting} disabled={!!simNow.lighting} onChange={(e) => setLighting(e.target.value as Lighting)}>{(Object.keys(LIGHTING_LABEL) as Lighting[]).map((k) => <option key={k} value={k}>{LIGHTING_LABEL[k]}</option>)}</select></label>
                <label>Surroundings <select value={surroundings} onChange={(e) => setSurroundings(e.target.value as Surroundings)}>{(Object.keys(SURROUNDINGS_LABEL) as Surroundings[]).map((k) => <option key={k} value={k}>{SURROUNDINGS_LABEL[k]}</option>)}</select></label>
                <label>Simulation <select value={sim} onChange={(e) => setSim(e.target.value as SimMode)}>{(Object.keys(SIM_LABEL) as SimMode[]).map((k) => <option key={k} value={k}>{SIM_LABEL[k]}</option>)}</select></label>
                {simNow.message && <p className="hint">{simNow.message}</p>}
                <label>Local time {String(Math.floor(hour)).padStart(2, "0")}:{hour % 1 ? "30" : "00"} (sun) <input type="range" min={0} max={23.5} step={0.5} value={hour} onChange={(e) => setHour(Number(e.target.value))} disabled={effLighting !== "day"} /></label>
                <label>Doors <select value={doorMode} disabled={!!simNow.doorMode} onChange={(e) => { doorOverride.current.clear(); setDoorMode(e.target.value as DoorMode); }}><option value="auto">Automatic (open on approach)</option><option value="open">All open</option><option value="closed">All closed</option></select></label>
              </fieldset>
              <fieldset><legend>Room lights ({floorName})</legend>
                <div className="view3d-roomlights">
                  {roomsHere.map((z) => <label key={z.id}><input type="checkbox" checked={!roomsOff.includes(z.id)} onChange={() => setRoomsOff((r) => (r.includes(z.id) ? r.filter((x) => x !== z.id) : [...r, z.id]))} /> {z.name}</label>)}
                </div>
                <div className="view3d-row"><button type="button" onClick={() => setRoomsOff((r) => r.filter((x) => !roomsHere.some((z) => z.id === x)))}>All on</button><button type="button" onClick={() => setRoomsOff((r) => [...new Set([...r, ...roomsHere.map((z) => z.id)])])}>All off</button></div>
                <p className="hint">Display only (G toggles the room you stand in). Emergency lighting overrides colours.</p>
              </fieldset>
              <fieldset><legend>Rendering</legend>
                <label>Quality <select value={quality} onChange={(e) => setQuality(e.target.value as Quality)}><option value="low">Low (no shadows)</option><option value="medium">Medium (shadows)</option><option value="high">High (shadows + ambient occlusion)</option></select></label>
                <label>Furniture <select value={detail} onChange={(e) => setDetail(e.target.value as Detail)}><option value="auto">Automatic ({everywhere ? "all storeys" : "edited storey only: very large building"})</option><option value="all">All storeys</option><option value="edited">Edited storey only</option></select></label>
                <label><input type="checkbox" checked={animOn} onChange={(e) => setAnimOn(e.target.checked)} /> Animated crew, equipment and effects</label>
                <label>Walking speed {speed.toFixed(1)} m/s <input type="range" min={0.5} max={4} step={0.1} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} /></label>
              </fieldset>
            </div>
          </details>
        </div>}
        {!presentation && <p className="view3d-note" title={`Wall heights, windows and furniture are illustrative and do not affect any check. ${MODE_HELP[renderMode]}`}>Schematic 3D · measurements come from the 2D plan</p>}
      </div>
      {engData && !motion && (
        <aside className={`eng-legend src-${engData.source}`} aria-label="Engineering overlay legend">
          <header><b>{ENG_LABEL[engData.kind]}</b> <span className="eng-src">{SOURCE_LABEL[engData.source]}</span></header>
          <div className="eng-scale"><span style={{ background: `linear-gradient(90deg, ${levelColor(0)}, ${levelColor(1)}, ${levelColor(2)})` }} /><small>{engData.scale[0]}</small><small>{engData.scale[1]}</small><small>{engData.scale[2]}</small></div>
          <p className="eng-worst">Worst: {[...engData.rooms].sort((a, b) => b.level - a.level).slice(0, 3).map((r) => `${r.name} ${r.text}`).join(" · ")}</p>
          <details><summary>How this is computed</summary><p className="hint">{engData.method}</p></details>
          <p className="hint">Not a validated engineering calculation.</p>
        </aside>
      )}
      {evacOn && drillPlan && !motion && <EvacuationPanel scenario={scenario} plan={drillPlan} t={evacT} end={drillEnd} firstMove={firstMove} playing={evacPlaying} rate={evacRate} lights={evacLights} config={drill}
        onConfig={(c) => { setDrill(c); seekDrill(0); setEvacPlaying(true); }} onPlay={setEvacPlaying} onSeek={seekDrill} onRate={setEvacRate} onLights={setEvacLights} onClose={stopEvac} />}
      {motion?.kind === "walk" && helmet && !thirdPerson && <div className="helmet-visor" aria-hidden />}
      {motion?.kind === "walk" && mission && <div className="helmet-mission" role="status">{mission.phase} · {mission.clock} · crew {mission.health.toFixed(0)} % (sim){mission.markers.some((m) => m.kind !== "crew") ? ` · ${mission.markers.filter((m) => m.kind !== "crew").map((m) => m.label).join(" · ")}` : ""}</div>}
      {motion?.kind === "walk" && hereAir && (
        <div className={`helmet-readout ls-${hereAir.st.status}`} role="status" aria-label="Readings of the room you are in">
          <span className="hint">{hereAir.name}</span>
          {([["o2", "O₂", hereAir.v.o2.toFixed(1), "kPa"], ["co2", "CO₂", hereAir.v.co2.toFixed(2), "kPa"], ["pressure", "P", hereAir.v.total.toFixed(0), "kPa"], ["temp", "T", hereAir.v.temp.toFixed(1), "°C"], ["tox", "Air", hereAir.v.tox.toFixed(1), "mg/m³"]] as const).map(([k, l, v, u]) => <span key={k} className={`ls-${hereAir.st[k]}`}>{l} {v} {u}</span>)}
          {hereAir.st.status !== "nominal" && <b className={`ls-${hereAir.st.status}`}>{hereAir.st.status === "unsafe" ? "ALARM" : "CAUTION"}</b>}
        </div>
      )}
      {motion?.kind === "walk" && !hereAir && (
        <div className={`helmet-readout ls-${life.status}`} role="status" aria-label="Suit and habitat readings">
          {life.readings.filter((r) => ["o2", "co2", "pressure", "temp", "power"].includes(r.key)).map((r) => (
            <span key={r.key} className={`ls-${r.status}`}>{r.key === "o2" ? "O₂" : r.key === "co2" ? "CO₂" : r.key === "pressure" ? "P" : r.key === "temp" ? "T" : "Batt"} {r.value}{r.unit === "%" ? "%" : ` ${r.unit}`}</span>
          ))}
          {life.status !== "nominal" && <b className={`ls-${life.status}`}>{life.status === "unsafe" ? "ALARM" : "CAUTION"}</b>}
        </div>
      )}
      {motion && (
        <div className="view3d-hud" role="status">
          {motion.kind === "walk" ? <span className="hud-text">
            <b>{hud?.floor ?? active.floor.name}</b>{hud ? <> · x {hud.x} m, y {hud.y} m · heading {hud.heading}° · {hud.exit === null ? "no route to the exit from here" : `exit ${hud.exit} m along the evacuation route`}</> : null}
            <br />{hud?.hint ? <><b>{hud.hint}</b> · </> : null}W/S move, A/D step, ←/→ turn, click to look, Shift faster, C crouch, L lamp, V use, T third person, H visor · {GAIT[gravity].label} gait · Esc to leave
          </span> : <>Following the evacuation route of {allZones(scenario).find((z) => z.id === motion.zoneId)?.name}{routeModules.length > 1 ? ` · ${routeModules.map((m) => m.name).join(" → ")}` : multi ? " (stairs and ladders included)" : ""} · Shift faster · Esc to stop</>}
          <button className="btn small" onClick={() => setMotion(null)}>Leave</button>
        </div>
      )}
    </div>
  );
}

// P3 LIVE MISSION STATISTICS: every value is read from the app's state (layout, evacuation engine, life-support
// simulation, mission, drill). Simulated values say so.
function MissionStats({ scenario, building, life, mission, drill }: { scenario: HabitatScenario; building: BuildingEgress; life: Props["life"]; mission: Props["mission"]; drill: ReturnType<typeof drillProgressOf> | null }) {
  const h = habitatOf(scenario), fs = floorsOf(scenario), zones = allZones(scenario);
  const r = (k: string) => life.readings.find((x) => x.key === k);
  const ls = ["o2", "co2", "pressure", "temp", "power", "water"].map(r).filter(Boolean) as Reading[];
  const est = building.evacuation.groupEstimateS;
  const short: Record<string, string> = { o2: "O₂", co2: "CO₂", pressure: "Pressure", temp: "Temp", power: "Battery", water: "Water" };
  return (
    <div className="view3d-label stats-card" role="status" aria-label="Live mission statistics">
      <div className="stats-row">
        {mission ? <><b>{mission.name}</b><span>{mission.phase}</span><span className="mono">{mission.clock}</span><span>crew health {mission.health.toFixed(0)} % <small>(sim)</small></span></> : <><b>{scenario.name}</b><span>{scenario.missionDurationDays}-day mission plan</span></>}
      </div>
      <div className="stats-grid">
        <span><small>Crew</small>{scenario.crewSize}</span>
        <span><small>Rooms · storeys</small>{zones.length} · {fs.length}</span>
        <span><small>Volume / crew</small>{scenario.crewSize ? (h.volumeM3 / scenario.crewSize).toFixed(1) : "–"} m³</span>
        <span><small>Rooms with exit route</small>{zones.length - building.unreachable.length}/{zones.length}</span>
        <span><small>Evacuation estimate</small>{est === null ? <b className="ls-unsafe">no route</b> : `${est.toFixed(0)} s`}</span>
        {drill && <span><small>Drill</small>{drill.out}/{drill.total} out{drill.stranded ? <b className="ls-unsafe"> · {drill.stranded} trapped</b> : null}</span>}
      </div>
      <div className="stats-ls">
        <small>Life support (simulated)</small>
        {ls.map((x) => <span key={x.key} className={`ls-${x.status}`} title={x.note}>{short[x.key]} {x.value}{x.unit === "%" ? "%" : ` ${x.unit}`}</span>)}
      </div>
    </div>
  );
}
