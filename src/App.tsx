import { MissionControl, monitoringCoverage, TwinHeader, type TwinMode } from "./components/mission-control/MissionControl";
import { fmt } from "./components/mission-control/ControlTools";
import { generationKW, loadKW } from "./sim/lifeSupport";
import type { DrillOverlay } from "./components/EmergencyDrillPanel";
import { SafetyPanel, type SafetyComparison } from "./components/SafetyPanel";
import { compareEmergency, type Emergency } from "./domain/resilience";
import { optimizationFloor } from "./optimize/moduleContext";
import { ModulesPanel } from "./components/ModulesPanel";
import { VolumeBreakdown } from "./components/VolumeBreakdown";
import { analyseModuleEgress } from "./domain/moduleEgress";
import { CORE, moduleProblems, modulesOf, moduleScenario, passageOpenings, withModuleScenario } from "./domain/modules";
import { contains } from "./domain/envelope";
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HabitatCanvas } from "./components/HabitatCanvas";
import { LibraryDialog } from "./components/LibraryDialog";
import { OptimizePanel, type PreviewData } from "./components/OptimizePanel";
import { ResultsPanel } from "./components/ResultsPanel";
import { RouteAnalysis } from "./components/RouteAnalysis";
import { ScenarioPanel } from "./components/ScenarioPanel";
import { FloorsDialog } from "./components/FloorsDialog";
import { GuideDialog, guideSeen, markGuideSeen, type GuideAction } from "./components/GuideDialog";
import { allZones, connectionsOn, floorInfo, floorOfZone, floorScenario, floorsOf, GROUND_ID, withFloorScenario } from "./domain/building";
import { AuditClient } from "./audit/auditClient";
import { LifeSupportPanel } from "./components/LifeSupportPanel";
import { useThresholds } from "./components/useThresholds";
import { ThresholdsPanel } from "./components/ThresholdsPanel";
import { StressTestPanel } from "./components/StressTestPanel";
import { useLifeSupport } from "./sim/useLifeSupport";
import { MissionPanel } from "./components/MissionPanel";
import { DESTINATION_LABEL, habitatFor, missionClock, PHASE_LABEL } from "./mission/mission";
import { useMission } from "./mission/useMission";
import { solarHourOf, SYSTEM_LABEL } from "./sim/lifeSupport";
import type { Surroundings } from "./view3d/environment";
import { missionImmersive, sandboxImmersive } from "./view3d/immersiveInput";
import type { MissionAction } from "./mission/mission";
import { analyseBuildingEgress } from "./domain/buildingEgress";
import { demoBuilding, demoScenario } from "./domain/sample";
import type { AuditResult, DailyTrip, Finding, HabitatScenario, Rect, ZoneType } from "./domain/types";
import { addZone, blankScenario, newId } from "./scenarioOps";
import { LIMITS, withSuffix } from "./domain/validate";
import { commitLayouts, loadLayouts, STORAGE_KEY } from "./storage";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ReportPanel } from "./components/ReportPanel";
import { pruneAudits, rememberAudit } from "./audit/auditCache";
import { stressSectionsForReport, suggestionsFromRecommendations, thresholdsForReport, type ReportSuggestions } from "./report/auditReport";
import type { StressReport } from "./mission/stressTests";
import { applyUndo, redoFor, snapshot, undoLabel, UNDO_LIMIT, type UndoEntry } from "./undo";
import type { Recommendation } from "./optimize/explain";
import { asNewLayout } from "./optimize/alternatives";
import { EvidencePanel } from "./components/EvidencePanel";
import { SitePanel } from "./components/SitePanel";
import { IsruPanel } from "./components/IsruPanel";
import { DustPanel } from "./components/DustPanel";
import { DiagnosisPanel } from "./components/DiagnosisPanel";
import { ShieldingPanel } from "./components/ShieldingPanel";
import { WorkloadPanel } from "./components/WorkloadPanel";
import { MaintenancePanel } from "./components/MaintenancePanel";
import { CommsPanel } from "./components/CommsPanel";
import { ReliabilityPanel } from "./components/ReliabilityPanel";
import { projectFootprint, sceneHeightFn, useSite } from "./planet/useSite";
import { useEvidence } from "./science/useEvidence";
import { evidenceSectionsForReport } from "./science/report";
import { assumptionRegistry } from "./science/assumptionRegistry";

const initialLibrary = loadLayouts();
// Three.js loads only when the 3D view is first opened (separate chunk); 2D users never download it.
const Habitat3DView = lazy(() => import("./view3d/Habitat3DView"));

// Undo entries remember the storey they were made on (M9); undoing switches to that storey.
type FloorUndo = { e: UndoEntry; floorId: string; moduleId: string };
const push = (st: FloorUndo[], x: FloorUndo) => [...st, x].slice(-UNDO_LIMIT);

export function App() {
  const [consoleView, setConsoleView] = useState(false);
  const [twinMode, setTwinMode] = useState<TwinMode>("Overview");
  const [coverageOverlay, setCoverageOverlay] = useState(false);
  const [twinSafety, setTwinSafety] = useState(true);
  const [cameraZoom, setCameraZoom] = useState<{ factor: number }>();
  const [cameraReset, setCameraReset] = useState(0);
  const [project, setProject] = useState<HabitatScenario>(() => demoScenario());
  const [moduleId, setModuleId] = useState(CORE);
  const scenario = useMemo(() => {
    const modules = modulesOf(project);
    return moduleScenario(project, modules.find((m) => m.id === moduleId) ?? modules[0]);
  }, [project, moduleId]);
  // M9: the storey being edited. All per-floor tools work on its floor view (the scenario itself on the ground).
  const [floorId, setFloorIdState] = useState(GROUND_ID);
  const [floorsOpen, setFloorsOpen] = useState(false);
  // M11: large buildings are audited in a background worker; `auditing` shows progress, the button stays usable.
  const auditClient = useRef<AuditClient | null>(null);
  const [auditing, setAuditing] = useState(false);
  useEffect(() => () => auditClient.current?.dispose(), []);
  const [library, setLibrary] = useState(initialLibrary.scenarios);
  const [notice, setNotice] = useState<string | undefined>(initialLibrary.warning);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ ids: string[]; findingId: string | null }>({ ids: [], findingId: null });
  const [result, setResult] = useState<{ audit: AuditResult; json: string } | null>(null);
  const [showRoutes, setShowRoutes] = useState(true);
  const [snap, setSnap] = useState(true);
  const [libOpen, setLibOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<FloorUndo[]>([]);
  const [redoStack, setRedoStack] = useState<FloorUndo[]>([]);
  const [tab, setTab] = useState<"audit" | "safety" | "optimize" | "life" | "mission" | "site">("audit");
  // M12: one environment (surroundings, local time) shared by the 3D view and the life-support simulation.
  const [env, setEnv] = useState<{ surroundings: Surroundings; hour: number }>({ surroundings: "lunar", hour: 12 });
  const [preview, setPreview] = useState<PreviewData | null>(null);
  // The interactive 3D habitat is the default view; the 2D plan is the editor, one click away.
  // Both views render the same layout data, so edits in 2D and room selection in 3D stay in sync.
  const [viewMode, setViewMode] = useState<"2d" | "3d">("3d");
  const [opened3d, setOpened3d] = useState(true);
  // JSON of the scenario as last loaded or saved; differs once the user edits.
  const [baseline, setBaseline] = useState(() => JSON.stringify(project));
  // First-run "Start here" guide: opened after mount (never in server rendering), once per browser.
  const [guideOpen, setGuideOpen] = useState(false);
  useEffect(() => { if (!guideSeen()) setGuideOpen(true); }, []);
  const closeGuide = useCallback(() => { markGuideSeen(); setGuideOpen(false); }, []);

  const [engineeringRequest, requestEngineering] = useState(0);
  const [drillOverlay, setDrillOverlay] = useState<DrillOverlay | null>(null);
  const [emergencyResult, setEmergencyResult] = useState<{ json: string; comparison: SafetyComparison } | null>(null);
  const [findingLocation, setFindingLocation] = useState<Finding["location"]>();
  const [optSuggestions, setOptSuggestions] = useState<ReportSuggestions | null>(null);
  const [stressRun, setStressRun] = useState<{ report: StressReport; stale: boolean; json: string } | null>(null);
  const json = JSON.stringify(project);
  const comparison = tab === "safety" && emergencyResult?.json === json ? emergencyResult.comparison : null;
  const runEmergency = (event: Emergency) => setEmergencyResult({ json, comparison: compareEmergency(project, event, undefined, result && !stale ? result.audit : undefined, env.surroundings) });
  const saved = library.find((l) => l.id === project.id);
  const dirty = !saved || JSON.stringify(saved) !== json;
  const stale = !!result && result.json !== json;
  // Routes are recomputed after each completed edit, not on every pointer move of a drag.
  const [dragging, setDragging] = useState(false);
  const routeSource = useRef(scenario);
  const projectSource = useRef(project);
  if (!dragging) { routeSource.current = scenario; projectSource.current = project; }
  // A removed storey falls back to the ground floor.
  const activeFloor = floorsOf(scenario).some((f) => f.id === floorId) ? floorId : GROUND_ID;
  const view = useMemo(() => floorScenario(scenario, activeFloor), [scenario, activeFloor]);
  const multi = floorsOf(scenario).length > 1 || !!scenario.building?.connections.length;
  const moduleRoutes = useMemo(() => projectSource.current.modules?.length ? analyseModuleEgress(projectSource.current) : null, [projectSource.current]);
  const building = useMemo(() => moduleRoutes?.get(moduleId) ?? analyseBuildingEgress(routeSource.current), [moduleRoutes, moduleId, routeSource.current]);
  const egress = building.floors.get(activeFloor) ?? building.floors.get(GROUND_ID)!;
  const routeView = useMemo(() => floorScenario(routeSource.current, activeFloor), [routeSource.current, activeFloor]); // eslint-disable-line react-hooks/exhaustive-deps
  const setFloorId = (id: string) => { if (id !== activeFloor) { setFloorIdState(id); setPreview(null); } };
  // Edits from per-floor tools: applied to the active storey's view and written back.
  const updateProject = (next: HabitatScenario) => {
    const problems = moduleProblems(next);
    if (problems.length) { setNotice(problems[0]); return false; }
    setProject(next);
    setPreview(null);
    return true;
  };
  const setScenario = (next: HabitatScenario) => updateProject(withModuleScenario(project, moduleId, next));
  const updateView = (fn: (v: HabitatScenario) => HabitatScenario) => setScenario(withFloorScenario(scenario, activeFloor, fn(view)));
  const chooseModule = (id: string) => {
    setModuleId(id);
    setFloorIdState(GROUND_ID);
    setSelectedId(null);
    setPreview(null);
  };
  const flagged = useMemo(() => new Set(result && !stale ? result.audit.findings.filter((f) => f.severity === "error").flatMap((f) => f.affectedZoneIds) : []), [result, stale]);

  // M23: saving merges with what other tabs saved since this tab last read storage (storage.commitLayouts),
  // so two tabs no longer erase each other's layouts. Returns null if nothing could be saved.
  const persist = (next: HabitatScenario[]) => {
    const r = commitLayouts(library, next, localStorage, newId);
    if (!r.ok) { setNotice(r.error); return null; }
    setLibrary(r.scenarios);
    setNotice(r.message);
    return r;
  };
  // Another tab saved layouts: refresh the library, and say so if the open layout was changed or deleted there.
  const live = useRef({ project, library });
  live.current = { project, library };
  useEffect(() => {
    const onStorage = (e: StorageEvent) => {
      if (e.key !== STORAGE_KEY && e.key !== null) return;
      const next = loadLayouts();
      const { project: open, library: old } = live.current;
      const before = old.find((l) => l.id === open.id), after = next.scenarios.find((l) => l.id === open.id);
      setLibrary(next.scenarios);
      if (next.warning) setNotice(next.warning);
      else if (before && !after) setNotice(`“${before.name}” was deleted in another tab. It is still open here; Save stores it again.`);
      else if (before && after && JSON.stringify(before) !== JSON.stringify(after)) setNotice(`“${after.name}” was changed in another tab. The version open here is unchanged; saving it keeps both versions.`);
    };
    window.addEventListener("storage", onStorage);
    return () => window.removeEventListener("storage", onStorage);
  }, []);
  // M23: audit results of layouts that no longer exist (deleted here or in another tab) are dropped.
  useEffect(() => { pruneAudits([...library.map((l) => l.id), project.id]); }, [library, project.id]);
  const replaceScenario = (s: HabitatScenario) => {
    if (json !== baseline && !confirm(`Discard unsaved changes to “${project.name}”?`)) return false;
    setProject(s);
    setModuleId(CORE);
    setFloorIdState(GROUND_ID);
    setBaseline(JSON.stringify(s));
    setUndoStack([]);
    setRedoStack([]);
    setPreview(null);
    setSelectedId(null);
    setHighlight({ ids: [], findingId: null });
    setResult(null);
    setEmergencyResult(null);
    setFindingLocation(undefined);
    return true;
  };
  const save = () => {
    const now = new Date().toISOString();
    // Saved in another tab since this layout was opened here: keep both (this version as a copy).
    const elsewhere = !!saved && JSON.stringify(saved) !== baseline;
    const s = elsewhere ? { ...project, id: newId(), name: withSuffix(project.name, " (conflict copy)"), updatedAt: now } : { ...project, updatedAt: now };
    const r = persist(saved && !elsewhere ? library.map((l) => (l.id === s.id ? s : l)) : [...library, s]);
    if (!r) return;
    const c = r.notes.find((n) => n.kind === "conflict" && n.id === s.id);
    const mine = c && c.kind === "conflict" ? r.scenarios.find((x) => x.id === c.copyId) ?? s : s;
    const mineJson = JSON.stringify(mine);
    // Saving only stamps updatedAt: an audit of the content just saved stays current (not marked stale).
    if (!elsewhere && !c && result && result.json === json) setResult({ ...result, json: mineJson });
    if (elsewhere) setNotice(`“${project.name}” was changed in another tab after you opened it. Both versions are kept: yours is saved as “${mine.name}”.`);
    setProject(mine);
    setBaseline(mineJson);
  };
  const runAudit = () => {
    const at = json, s = project;
    auditClient.current ??= new AuditClient();
    setAuditing(true);
    setTab("audit");
    auditClient.current.run(s).then((o) => {
      if (o.kind === "superseded") return;
      setAuditing(false);
      setResult({ audit: o.result, json: at });
      // The score sits below the route table; bring it into view so the result of the click is visible.
      setTimeout(() => document.querySelector('[aria-labelledby="tab-audit"] .status-card')?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
      rememberAudit(s.id, at, o.result);
      if (o.fallbackReason) setNotice(`Audit ran on the main thread (${o.fallbackReason}).`);
    });
  };
  const setRect = (id: string, rect: Rect) => {
    if (view.habitat.shape === "cylinder" && !contains(view.habitat, rect)) {
      setNotice("All four corners of the zone must fit inside the cylindrical hull.");
      return;
    }
    updateView((s) => ({ ...s, zones: s.zones.map((z) => (z.id === id ? { ...z, rect } : z)) }));
  };
  // Every new edit clears redo, and any open preview (it was computed for the previous layout).
  const record = (e: UndoEntry) => { setUndoStack((st) => push(st, { e, floorId: activeFloor, moduleId })); setRedoStack([]); setPreview(null); };
  const deleteZone = (id: string) => {
    const index = view.zones.findIndex((z) => z.id === id);
    if (index === -1) return;
    record({ kind: "delete", zone: view.zones[index], index });
    updateView((s) => ({ ...s, zones: s.zones.filter((z) => z.id !== id) }));
    setSelectedId(null);
  };
  const canAdd = view.zones.length < LIMITS.zones;
  const add = (t: ZoneType) => {
    if (!canAdd) return;
    const r = addZone(view, t, connectionsOn(scenario, activeFloor).map((c) => c.rect));
    if (r.scenario === view) { setNotice("No clear footprint fits this zone inside the hull."); return; }
    record({ kind: "add", zoneId: r.id, name: r.scenario.zones.at(-1)!.name });
    updateView(() => r.scenario);
    setSelectedId(r.id);
  };
  const recordRect = (id: string, before: Rect) => record({ kind: "rect", zoneId: id, name: view.zones.find((z) => z.id === id)?.name ?? "zone", rect: before });
  // Undo/redo apply on the storey the step was made on (and switch to it); steps of a removed storey are skipped.
  const step = (from: FloorUndo[], setFrom: typeof setUndoStack, setTo: typeof setUndoStack) => {
    const top = from.at(-1);
    if (!top) return;
    setFrom((st) => st.slice(0, -1));
    const module = modulesOf(project).find((m) => m.id === top.moduleId);
    if (!module) return;
    const layout = moduleScenario(project, module);
    if (!floorsOf(layout).some((f) => f.id === top.floorId)) return;
    const v = floorScenario(layout, top.floorId);
    const r = applyUndo(v, top.e);
    if (v.habitat.shape === "cylinder" && r.scenario.zones.some((z) => !v.zones.includes(z) && !contains(v.habitat, z.rect))) {
      setNotice("That edit cannot be restored within the current cylinder.");
      return;
    }
    if (!updateProject(withModuleScenario(project, top.moduleId, withFloorScenario(layout, top.floorId, r.scenario)))) return;
    setTo((st) => push(st, { e: redoFor(v, top.e), floorId: top.floorId, moduleId: top.moduleId }));
    setModuleId(top.moduleId);
    setFloorIdState(top.floorId);
    setPreview(null);
    if (r.select !== undefined) { setSelectedId(r.select); setHighlight({ ids: [], findingId: null }); }
  };
  const undo = () => step(undoStack, setUndoStack, setRedoStack);
  const redo = () => step(redoStack, setRedoStack, setUndoStack);
  // Applying a suggestion: one undo step for all zones it changes; only ever on an explicit Apply.
  const applyRecommendation = (rec: Recommendation, next: HabitatScenario) => {
    record(snapshot(view, rec.zoneIds, `apply: ${rec.what}`));
    updateView((current) => ({ ...current, zones: next.zones }));
    setSelectedId(rec.zoneIds[0] ?? null);
  };
  const setTrips = (dailyTrips: DailyTrip[] | undefined) => setProject((s) => ({ ...s, dailyTrips }));
  // Cmd+Z / Ctrl+Z undo; Cmd+Shift+Z / Ctrl+Shift+Z / Ctrl+Y redo; Escape closes a preview.
  // Text fields keep their native undo; nothing fires while a dialog is open.
  const keys = useRef({ undo, redo, closePreview: () => setPreview(null) });
  keys.current = { undo, redo, closePreview: () => setPreview(null) };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof Element ? e.target : null; // key events can target window/document
      if (t?.closest("input, textarea, select, [contenteditable='true']") || document.querySelector("dialog[open]")) return;
      if (e.key === "Escape") { keys.current.closePreview(); return; }
      if (!(e.metaKey || e.ctrlKey) || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "z" && !e.shiftKey) { e.preventDefault(); keys.current.undo(); }
      else if ((k === "z" && e.shiftKey) || (k === "y" && e.ctrlKey && !e.metaKey)) { e.preventDefault(); keys.current.redo(); }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  // Selecting a room on another storey (3D view, findings, route table) switches to that storey.
  const goToZone = (id: string | null) => {
    if (!id) return;
    for (const m of modulesOf(project)) {
      const f = floorOfZone(moduleScenario(project, m), id);
      if (f) { setModuleId(m.id); setFloorIdState(f); return; }
    }
  };
  const select = (id: string | null) => { goToZone(id); setSelectedId(id); if (!id || !highlight.ids.includes(id)) setHighlight({ ids: [], findingId: null }); };
  // Same function identity on every render, so the memoized route table is not re-rendered needlessly.
  const selectRef = useRef(select);
  selectRef.current = select;
  const stableSelect = useCallback((id: string | null) => selectRef.current(id), []);
  const showFinding = (f: Finding) => {
    const zone = f.affectedZoneIds[0] ?? null;
    if (zone) goToZone(zone);
    else if (f.location) { setModuleId(f.location.moduleId); setFloorIdState(f.location.floorId ?? GROUND_ID); }
    setHighlight({ ids: f.affectedZoneIds, findingId: f.id });
    setSelectedId(zone);
    setFindingLocation(f.location);
  };
  const floors = floorsOf(scenario);
  const thresholds = useThresholds(); // M21: active threshold profile (classification only)
  // M24: standards traceability + assumption registry for the layout on screen (Audit tab only, frozen while dragging).
  // M26: lunar build site on real terrain (own storage key; the 3D view uses it on the lunar surface).
  const site = useSite();
  const siteFp = projectFootprint(projectSource.current);
  const sitePadR = Math.hypot(siteFp.w, siteFp.l) / 2 + 7;
  const siteTerrain = useMemo(() => site.placed ? { key: `${site.placed.placement.siteId}:${site.placed.placement.cx}:${site.placed.placement.cy}:${sitePadR.toFixed(1)}`, name: site.placed.terrain.meta.name, height: sceneHeightFn(site.placed.terrain, site.placed.placement, sitePadR) } : null, [site.placed, sitePadR]);
  const evidenceJson = useRef(json);
  if (!dragging) evidenceJson.current = json;
  const evidence = useEvidence(tab === "audit", evidenceJson.current, projectSource.current, !stale ? result?.audit ?? null : null, thresholds.profile, env.surroundings);
  const evidenceSections = useMemo(() => evidence ? evidenceSectionsForReport(evidence.rows, assumptionRegistry(), evidence.runNote) : undefined, [evidence]);
  const ls = useLifeSupport(project, env.surroundings, env.hour, thresholds.limits);
  // M13: an open mission drives the 3D view (its destination, clock, life support, events); otherwise the
  // M12 sandbox does. While the sandbox runs, its clock drives the time of day; paused, the slider moves it.
  const mission = useMission(thresholds.limits);
  const mLs = mission.active?.state.ls ?? null;
  const envNow = mission.active ? { surroundings: mission.active.destination, hour: mLs ? solarHourOf(mLs, mission.active.destination) : env.hour } : { surroundings: env.surroundings, hour: ls.running ? ls.solarHour : env.hour };
  const changeEnv = (p: Partial<typeof env>) => { setEnv((e) => ({ ...e, ...p })); if (p.hour !== undefined) ls.setHour(p.hour); };
  const life = mission.active && mLs && mission.view?.readings ? { status: mission.view.status, readings: mission.view.readings, state: mLs } : { status: ls.status, readings: ls.readings, state: ls.state };
  const onEquipment = (a: "life-support" | "fans" | "release-o2", zoneId?: string) => {
    if (mission.active && mLs) {
      const failed = mLs.failed ?? [], fire = mission.active.state.fire;
      if (a === "release-o2") mission.act(fire?.active && fire.zoneId === zoneId ? { type: "suppress-fire" } : { type: "release-o2" });
      else if (a === "fans") mission.act(failed.includes("fans") ? { type: "repair", target: "fans" } : { type: "toggle", system: "fans" });
      else {
        const broken = failed.find((k) => k === "o2Generator" || k === "scrubber");
        if (broken) mission.act({ type: "repair", target: broken });
        else { const on = !(mLs.systems.o2Generator && mLs.systems.scrubber); if (mLs.systems.o2Generator !== on) mission.act({ type: "toggle", system: "o2Generator" }); if (mLs.systems.scrubber !== on) mission.act({ type: "toggle", system: "scrubber" }); }
      }
      return;
    }
    if (a === "release-o2") ls.releaseO2();
    else if (a === "fans") ls.toggleSystem("fans");
    else { const on = !(ls.state.systems.o2Generator && ls.state.systems.scrubber); if (ls.state.systems.o2Generator !== on) ls.toggleSystem("o2Generator"); if (ls.state.systems.scrubber !== on) ls.toggleSystem("scrubber"); }
  };
  const missionInfo = mission.active && mission.view ? {
    name: mission.active.name, clock: missionClock(mission.active.state.t), phase: mission.active.state.outcome === "running" ? PHASE_LABEL[mission.view.phase] : mission.active.state.outcome === "complete" ? "Mission complete" : "Mission failed",
    destination: DESTINATION_LABEL[mission.active.destination], health: mission.active.state.health, markers: mission.view.markers,
    fireZoneId: mission.active.state.fire?.active ? mission.active.state.fire.zoneId : null, evacuated: mission.active.state.evacuated,
    failed: (mLs?.failed ?? []).map((k) => SYSTEM_LABEL[k]), crew: habitatFor(mission.active).crew,
    ...(mission.view.rooms?.length ? { rooms: mission.view.rooms, links: mission.view.links } : {}),
  } : null;
  // M16: the immersive 3D layer (equipment, crew figures, effects) shows the open mission, else the sandbox;
  // its commands (V at a unit, I at a door) act on the same simulation.
  const immersive = useMemo(() => (mission.active ? missionImmersive(mission.active) : sandboxImmersive(ls.state, ls.habitat, env.surroundings)), [mission.active, ls.state, ls.habitat, env.surroundings]);
  const onCommand = (c: MissionAction) => {
    if (mission.active && mLs) { mission.act(c); return; }
    if (c.type === "toggle") ls.toggleSystem(c.system);
    else if (c.type === "repair" && c.target === "power") ls.setEvent("powerFailure", false);
  };

  useEffect(() => {
    setViewMode("3d");
    setOpened3d(true);
    setEnv({ surroundings: "lunar", hour: 12 });
    runAudit();
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const sameMissionLayout = mission.active && mission.active.layout.id === project.id &&
    JSON.stringify([mission.active.layout.habitat, mission.active.layout.exits, mission.active.layout.zones, mission.active.layout.building, mission.active.layout.modules, mission.active.layout.moduleConnections, mission.active.layout.coreIsolated]) ===
    JSON.stringify([project.habitat, project.exits, project.zones, project.building, project.modules, project.moduleConnections, project.coreIsolated]);
  const consoleMission = sameMissionLayout ? mission.active : null;
  const consoleReadings = consoleMission ? mission.view?.readings ?? [] : ls.readings;
  const currentDrill = drillOverlay?.drill.project === projectSource.current ? drillOverlay : null;
  const missionRooms = consoleMission ? mission.view?.rooms ?? [] : [];
  const coverage = useMemo(() => monitoringCoverage(projectSource.current, currentDrill ? currentDrill.frame.rooms.map((r) => ({ zoneId: r.id })) : missionRooms),
    [projectSource.current, currentDrill, missionRooms]);
  const navigate = (target: typeof tab) => { setConsoleView(false); setTab(target); };
  const openConsole = () => { setConsoleView(true); setOpened3d(true); setViewMode("3d"); if (!result || stale) runAudit(); };
  const sourceName = consoleMission ? "Mission model" : "Sandbox model";
  const controlState = consoleMission ? mLs : ls.state;
  const controlHabitat = consoleMission ? habitatFor(consoleMission) : ls.habitat;
  const controlEnv = consoleMission?.destination ?? env.surroundings;
  const read = (key: string) => consoleReadings.find((item) => item.key === key);
  const twinLabels: { title: string; text: string; status?: string }[] = [
    { title: "Air systems", text: `O₂ ${fmt(read("o2")?.value, 2)} kPa · CO₂ ${fmt(read("co2")?.value, 3)} kPa`, status: read("o2")?.status },
    { title: "Power grid", text: controlState ? `${fmt(generationKW(controlState, controlHabitat, controlEnv))} kW gen · ${fmt(loadKW(controlState, controlHabitat))} kW draw` : "Operations pending", status: read("power")?.status },
    { title: "Thermal control", text: `${fmt(read("temp")?.value)} °C · cabin`, status: read("temp")?.status },
    { title: "Pressure envelope", text: `${fmt(read("pressure")?.value)} kPa · cabin`, status: read("pressure")?.status },
  ];

  const onGuideAction = (a: GuideAction) => {
    closeGuide();
    setConsoleView(false);
    if (a === "explore") { setViewMode("3d"); setOpened3d(true); return; }
    if (a === "edit2d") { setViewMode("2d"); return; }
    setViewMode("3d"); setOpened3d(true);
    if (a === "audit") runAudit();
    else if (a === "optimize") { setTab("optimize"); setPreview(null); }
    else if (a === "drill") setTab("safety"); // the one emergency drill lives in the Safety tab
  };
  // The 3D evacuation walk-through (crew agents, blocked exits/stairs, what-if exit) sits in the 3D toolbar;
  // the Safety drill opens it with this, pressing the toolbar button once the (lazy) 3D view is ready.
  const openWalkthrough = () => {
    setConsoleView(false); setViewMode("3d"); setOpened3d(true);
    let tries = 0;
    const press = () => {
      const b = [...document.querySelectorAll<HTMLButtonElement>(".evac-btn")].find((x) => x.offsetParent !== null);
      if (b) { if (b.getAttribute("aria-pressed") !== "true") b.click(); } else if (++tries < 40) setTimeout(press, 150);
    };
    setTimeout(press, 50);
  };
  const TAB_HELP = {
    audit: "Score the layout and see exit routes",
    safety: "Structure checks and the emergency drill",
    optimize: "Suggested fixes (nothing changes until Apply)",
    life: "Air, water and power over time",
    mission: "Fly a simulated mission",
    site: "Choose a build site on real lunar terrain",
  } as const;
  const tabBar = (
    <div className="tabs" role="tablist" aria-label="Right panel">
      {(["audit", "safety", "optimize", "life", "mission", "site"] as const).map((t, i, all) => (
        <button key={t} role="tab" id={`tab-${t}`} aria-selected={tab === t} className={`tab${tab === t ? " active" : ""}`} onClick={() => { setTab(t); setPreview(null); }}
          onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const n = all[(i + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length]; setTab(n); setPreview(null); document.getElementById(`tab-${n}`)?.focus(); } }}
          tabIndex={tab === t ? 0 : -1} title={TAB_HELP[t]}>{t === "site" ? "Site" : t === "audit" ? "Audit" : t === "safety" ? "Safety" : t === "optimize" ? "Optimize" : t === "life" ? `Life${ls.status !== "nominal" ? " !" : ""}` : `Mission${mission.active && (mission.view?.status !== "nominal" || mission.active.state.fire?.active) ? " !" : ""}`}</button>
      ))}
    </div>
  );

  return (
    <div className={`app${consoleView ? " mission-console" : ""}`}>
      <header className="topbar">
        <div className="brand"><span className="logo" aria-hidden>◎</span><div><div className="brand-name">HABITERRA</div></div></div>
        <div className="current">
          <span className="current-name">{project.name || "Untitled"}</span>
          <span className={`save-state ${dirty ? "dirty" : ""}`}>{!saved ? "Not saved" : dirty ? "Unsaved changes" : "Saved"}</span>
        </div>
        <nav className="mc-navigation" aria-label="Workspace">
          <button className={`btn${consoleView ? " active" : ""}`} aria-pressed={consoleView} onClick={openConsole}>Mission Control</button>
          <button className={`btn${!consoleView ? " active" : ""}`} aria-pressed={!consoleView} onClick={() => { setConsoleView(false); setViewMode("2d"); }}>Editor</button>
        </nav>
        <div className="actions">
          <button className="btn ghost guide-btn" onClick={() => setGuideOpen(true)} title="Quick tour and plain-language glossary">? Help</button>
          <button className="btn ghost" onClick={() => replaceScenario(blankScenario())}>New</button>
          <button className="btn ghost" onClick={() => replaceScenario(demoScenario())} title="Load the demo layout (has issues on purpose)">Demo</button>
          <button className="btn" onClick={() => setLibOpen(true)} title="Open, rename, import or export saved layouts">Layouts ({library.length})</button>
          <button className="btn" onClick={save} disabled={!dirty}>Save</button>
          <button className="btn primary" onClick={runAudit} aria-busy={auditing} title="Check the layout and score it out of 100">{auditing ? "Auditing…" : "Run audit"}</button>
        </div>
      </header>
      {notice && <div className="warn-box banner" role="alert">{notice} <button className="btn small" onClick={() => setNotice(undefined)}>Dismiss</button></div>}

      <main className={`workspace${consoleView ? " mc-workspace" : ""}`}>
        <div className="mc-editor-slot" hidden={consoleView}>
        <ScenarioPanel reservedOpenings={passageOpenings(project, moduleId)} moduleSelected={moduleId !== CORE} moduleControls={<ModulesPanel affectedModules={comparison?.affectedModules} scenario={project} selected={moduleId} route={showRoutes && !dragging && selectedId ? building.chains.get(selectedId) : undefined} onSelect={chooseModule} onChange={updateProject} />} upperStorey={activeFloor !== GROUND_ID} scenario={view} onChange={(v) => updateView(() => v)} onAddZone={add} canAdd={canAdd} selectedId={selectedId} onRectChange={setRect} onDelete={deleteZone} storeyName={multi ? floorInfo(scenario, activeFloor).name : undefined}  onLoadExample={(x) => { replaceScenario(x); }} />
        </div>
        <section className="stage" aria-label={consoleView ? "Digital twin" : "Habitat editor"}>
          {consoleView && <TwinHeader project={project} mode={twinMode} onMode={setTwinMode} coverage={coverageOverlay} onCoverage={(on) => { setCoverageOverlay(on); if (on) requestEngineering((n) => n + 1); }}
            selected={moduleId} onSelect={chooseModule} onInspect={() => navigate("safety")} onReset={() => setCameraReset((value) => value + 1)} onZoom={(factor) => setCameraZoom({ factor })}
            safety={twinSafety} onSafety={setTwinSafety} />}
          <div className="stage-bar">
            {!consoleView && <div className="view-toggle" role="group" aria-label="View">
              {(["2d", "3d"] as const).map((v) => (
                <button key={v} className={`btn small${viewMode === v ? " active" : ""}`} aria-pressed={viewMode === v} onClick={() => { setViewMode(v); if (v === "3d") setOpened3d(true); }}>{v === "2d" ? "2D plan" : "3D"}</button>
              ))}
            </div>}
            <button className="btn small" onClick={undo} disabled={!undoStack.length} aria-keyshortcuts="Meta+Z Control+Z"
              title={undoStack.length ? `${undoLabel(undoStack.at(-1)!.e)} (⌘Z / Ctrl+Z)` : "Nothing to undo"}>↶ Undo</button>
            <button className="btn small" onClick={redo} disabled={!redoStack.length} aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z Control+Y"
              title={redoStack.length ? `Redo ${undoLabel(redoStack.at(-1)!.e).replace(/^Undo /, "")} (⌘⇧Z / Ctrl+Y)` : "Nothing to redo"}>↷ Redo</button>
            <div className="floor-nav" role="group" aria-label="Storey">
              {multi && (
                <label className="floor-select"><span className="sr-only">Storey being edited</span>
                  <select value={activeFloor} onChange={(e) => { setFloorId(e.target.value); setSelectedId(null); }}>
                    {[...floors].reverse().map((f) => <option key={f.id} value={f.id}>{f.name} ({f.elevation >= 0 ? "+" : ""}{f.elevation} m)</option>)}
                  </select>
                </label>
              )}
              <button className="btn small" onClick={() => setFloorsOpen(true)} title="Add, rename and compare storeys; stairs, elevators, ladders and utility shafts">{multi ? `Floors (${floors.length})` : "+ Floor"}</button>
            </div>
            {viewMode === "2d" && <label className="toggle" title="Snap to a 0.5 m grid"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap</label>}
            <label className="toggle"><input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} /> Exit routes</label>
            {viewMode === "2d" && <span className="legend" title="Dashed blue: clear route · dotted amber: narrow route · hatched: bottleneck under 1 m · white bar: door · green hatch: keep exit clear"><span className="lg-route" /> Clear <span className="lg-route restricted" /> Narrow <span className="lg-bottleneck" /> Bottleneck</span>}
            <span className="legend right">{dragging ? "Routes update when you release" : `${egress.reachable.size}/${view.zones.length} rooms reach an exit`}</span>
          </div>
          <div className="canvas-wrap">
            {viewMode === "2d" && view.zones.length === 0 && <div className="canvas-empty">{multi ? `${floorInfo(scenario, activeFloor).name} is empty.` : "Empty habitat."} Add zones from the palette on the left.</div>}
            <div className="canvas-2d" hidden={viewMode !== "2d"}>
              <HabitatCanvas scenario={view} showSupports={tab === "safety"}
                concernPoint={tab === "safety" && !stale && findingLocation?.moduleId === moduleId && findingLocation?.floorId === activeFloor ? findingLocation.point : undefined}
                safetyRoutes={comparison?.routes.filter((route) => comparison.alternatives.includes(route.zoneId) && view.zones.some((zone) => zone.id === route.zoneId))}
                lostRouteIds={comparison?.lostRoutes} pressureZoneIds={comparison?.pressure?.current.flatMap((room) => room.roomId && room.lossKPa >= comparison.pressure!.exposureKPa ? [room.roomId] : [])} connections={connectionsOn(scenario, activeFloor)} selectedId={selectedId} highlightIds={highlight.ids} flaggedIds={flagged} egress={egress} showRoutes={showRoutes && !dragging} preview={dragging ? null : preview} snap={snap} onDragActive={setDragging} onSelect={select} onRectChange={setRect} onRecordRect={recordRect} onDelete={deleteZone} />
            </div>
            {opened3d && (
              <ErrorBoundary label="The 3D view" hidden={viewMode !== "3d"} className="view3d-error">
              <Suspense fallback={<p className="view3d-loading" role="status">Loading 3D view…</p>}>
                <Habitat3DView siteTerrain={siteTerrain} twinMode={consoleView ? twinMode : undefined} coverage={consoleView && coverageOverlay ? coverage : undefined} cameraReset={cameraReset} cameraZoom={cameraZoom} engineeringRequest={engineeringRequest}
                  drillOverlay={consoleView && !twinSafety ? null : currentDrill} showRoutes={showRoutes && (!consoleView || twinSafety)} project={projectSource.current} moduleId={moduleId} visible={viewMode === "3d"} scenario={routeSource.current} building={building} floorId={activeFloor} onFloor={setFloorId} findings={result && !stale && (!consoleView || twinSafety) ? result.audit.findings : undefined}
                  selectedId={selectedId} preview={preview} onSelect={stableSelect} env={consoleView && !consoleMission ? env : envNow} onEnv={changeEnv} life={consoleView && !consoleMission ? { status: ls.status, readings: ls.readings, state: ls.state } : life}
                  onEquipment={(action, zone) => {
                    if (!consoleView || confirm("Apply this equipment action to the current simulation?")) {
                      if (consoleView && !consoleMission && mission.active) {
                        if (action === "fans") ls.toggleSystem("fans");
                        else if (action === "release-o2") ls.releaseO2();
                        else { ls.toggleSystem("o2Generator"); ls.toggleSystem("scrubber"); }
                      } else onEquipment(action, zone);
                    }
                  }} mission={consoleView && !consoleMission ? null : missionInfo}
                  immersive={consoleView && !consoleMission ? sandboxImmersive(ls.state, ls.habitat, controlEnv) : immersive} onCommand={(command) => {
                    if (!consoleView || confirm("Apply this command to the current simulation?")) {
                      if (consoleView && !consoleMission && mission.active) {
                        if (command.type === "toggle") ls.toggleSystem(command.system);
                      } else onCommand(command);
                    }
                  }} />
              </Suspense>
              </ErrorBoundary>
            )}
            {consoleView && viewMode === "3d" && <div className="mc-callouts" aria-label={sourceName}>
              {twinLabels.map((label) => <div key={label.title} className={`mc-callout ${label.status ?? ""}`}><strong>{label.title}</strong><small>{label.text}</small></div>)}
            </div>}
          </div>
        </section>
        <div className={`right-col tab-${tab}`} hidden={consoleView}>
        {tabBar}
        {/* Both panels stay mounted (the inactive one is hidden), so switching tabs never cancels a running
            search or loses suggestions, progress or the apply history. */}
        {multi && !project.modules?.length ? (
          // shortcut: the optimizer models one floor with its exterior exit; on multi-storey layouts it would ignore stairs,
          // shafts and other storeys, so it is not offered rather than giving wrong suggestions. Upgrade with portal-aware metrics.
          <section className="panel right" hidden={tab !== "optimize"} aria-label="Optimize">
            <h2>Optimize</h2>
            <p className="empty">The layout optimizer works on single-storey layouts in this version. This layout has {floors.length} storeys{scenario.building?.connections.length ? " and vertical connections" : ""}, which the optimizer does not model yet, so it is turned off here rather than giving suggestions that ignore stairs and other storeys.</p>
            <p className="hint">The audit, evacuation routes and 3D view cover every storey. To optimize one storey's room arrangement, duplicate the layout and remove the other storeys and connections in Floors….</p>
          </section>
        ) : (
          <ErrorBoundary label="The optimizer" hidden={tab !== "optimize"}>
          <OptimizePanel onSuggestions={(x) => setOptSuggestions(x && suggestionsFromRecommendations(x.recs, x))} visible={tab === "optimize"} scenario={project.modules?.length ? optimizationFloor(projectSource.current, moduleId, activeFloor) : routeSource.current} dragging={dragging} previewId={preview?.recId ?? null} onPreview={setPreview} onApply={applyRecommendation} onTripsChange={setTrips}
            onOpenAlternative={(alt) => replaceScenario(asNewLayout(alt, newId(), new Date().toISOString()))} />
          </ErrorBoundary>
        )}
        {tab === "safety" && <ErrorBoundary label="Safety analysis" resetKey={json}><SafetyPanel project={projectSource.current} view={view} moduleId={moduleId} floorId={activeFloor} selectedId={selectedId}
          result={result?.audit ?? null} stale={stale} running={auditing} comparison={comparison} environment={env.surroundings} onRun={runAudit} onCompare={runEmergency}
          onDrillOverlay={setDrillOverlay} onLocateRoom={stableSelect} onShow3D={() => { requestEngineering((n) => n + 1); setViewMode("3d"); setOpened3d(true); }} onWalkthrough={openWalkthrough}
          onClearComparison={() => setEmergencyResult(null)} onFinding={showFinding}
          onSupports={(supports) => updateView((current) => ({ ...current, habitat: { ...current.habitat, supports } }))}
          extra={<><ThresholdsPanel thresholds={thresholds} /><StressTestPanel project={projectSource.current} profile={thresholds.profile} environment={env.surroundings} onReport={(report, stale) => setStressRun(report ? { report, stale, json } : null)} /><ShieldingPanel project={projectSource.current} environment={env.surroundings} onLocate={stableSelect} /></>} /></ErrorBoundary>}
        <ErrorBoundary label="Life support simulation" hidden={tab !== "life"}><LifeSupportPanel hidden={tab !== "life"} ls={ls} env={env.surroundings} /></ErrorBoundary>
        {tab === "life" && <ErrorBoundary label="Fault diagnosis" resetKey={json}><DiagnosisPanel project={projectSource.current} environment={env.surroundings} /></ErrorBoundary>}
        {tab === "life" && <ErrorBoundary label="Lunar dust" resetKey={json}><DustPanel project={projectSource.current} environment={env.surroundings} /></ErrorBoundary>}
        {tab === "life" && <ErrorBoundary label="Local resources" resetKey={json}><IsruPanel project={projectSource.current} environment={env.surroundings} /></ErrorBoundary>}
        <ErrorBoundary label="Missions" hidden={tab !== "mission"}><MissionPanel hidden={tab !== "mission"} mission={mission} layout={project} onOpenLayout={(s) => replaceScenario(s)} onLocate={(id) => { goToZone(id); setSelectedId(id); }} /></ErrorBoundary>
        {tab === "mission" && <ErrorBoundary label="Mission reliability" resetKey={json}><ReliabilityPanel project={projectSource.current} destination={env.surroundings} /></ErrorBoundary>}
        {tab === "mission" && <ErrorBoundary label="Communication delay" resetKey={json}><CommsPanel project={projectSource.current} environment={env.surroundings} /></ErrorBoundary>}
        {tab === "mission" && <ErrorBoundary label="Maintenance strategy" resetKey={json}><MaintenancePanel project={projectSource.current} /></ErrorBoundary>}
        {tab === "mission" && <ErrorBoundary label="Crew workload" resetKey={json}><WorkloadPanel project={projectSource.current} environment={env.surroundings} /></ErrorBoundary>}
        <ErrorBoundary label="The audit panel" hidden={tab !== "audit"} resetKey={result}><ResultsPanel hidden={tab !== "audit"} routes={<RouteAnalysis scenario={routeView} egress={egress} dragging={dragging} selectedId={selectedId} onSelect={stableSelect} />} result={result?.audit ?? null} stale={stale} onRun={runAudit} onFinding={showFinding} activeFindingId={highlight.findingId} layoutId={project.id} zoneName={(id) => allZones(scenario).find((z) => z.id === id)?.name ?? id} /></ErrorBoundary>
        {tab === "audit" && <div className="panel volume-panel"><VolumeBreakdown scenario={project} moduleId={moduleId} /></div>}
        {tab === "site" && <ErrorBoundary label="Lunar site" resetKey={json}><SitePanel site={site} project={projectSource.current} onPlace={(p) => { site.setPlacement(p); changeEnv({ surroundings: "lunar" }); setViewMode("3d"); setOpened3d(true); }} /></ErrorBoundary>}
        {tab === "audit" && evidence && <ErrorBoundary label="Evidence panel" resetKey={json}><EvidencePanel rows={evidence.rows} runNote={evidence.runNote} /></ErrorBoundary>}
        {tab === "audit" && <ReportPanel extraSections={evidenceSections} result={result} currentJson={json} layoutName={project.name} saved={library} auditing={auditing} onRun={runAudit} suggestions={optSuggestions}
          thresholds={thresholdsForReport(thresholds.profile, thresholds.fingerprint)} stressTests={stressRun ? stressSectionsForReport(stressRun.report, stressRun.stale || stressRun.json !== json) : null} />}
        </div>
        {consoleView && <ErrorBoundary label="Mission Control" className="mc-error"><MissionControl project={projectSource.current} audit={!stale ? result?.audit : null} auditing={auditing} readings={consoleReadings}
          mission={consoleMission} rooms={missionRooms} sandbox={ls} outlook={consoleMission ? mission.outlook : null} outlookAt={mission.outlookInfo?.at} env={controlEnv} running={consoleMission ? mission.running : ls.running}
          drill={currentDrill} coverage={coverage} selectedId={selectedId} onRun={runAudit}
          onPlay={() => consoleMission ? mission.setRunning(!mission.running) : ls.setRunning(!ls.running)}
          onNavigate={navigate} onSelectModule={chooseModule} onFinding={(finding) => { navigate("safety"); showFinding(finding); }} /></ErrorBoundary>}
      </main>

      <GuideDialog open={guideOpen} onClose={closeGuide} onAction={onGuideAction} />
      <FloorsDialog open={floorsOpen} onClose={() => setFloorsOpen(false)} scenario={scenario} egress={building} floorId={activeFloor}
        onChange={(s) => { setScenario(s); setPreview(null); }} onGoTo={(id) => { setFloorId(id); setSelectedId(null); }}
        onLoadDemo={() => { if (replaceScenario(demoBuilding())) setFloorsOpen(false); }} />
      <LibraryDialog open={libOpen} onClose={() => setLibOpen(false)} layouts={library} currentId={project.id} warning={notice}
        onOpen={(s) => { if (replaceScenario(s)) setLibOpen(false); }}
        onDuplicate={(s) => { const now = new Date().toISOString(); const copy = { ...s, id: newId(), name: withSuffix(s.name, " (copy)"), createdAt: now, updatedAt: now }; if (persist([...library, copy]) && replaceScenario(copy)) setLibOpen(false); }}
        onRename={(id, name) => { persist(library.map((l) => (l.id === id ? { ...l, name } : l))); if (id === project.id) { setProject((s) => ({ ...s, name })); setBaseline((b) => JSON.stringify({ ...JSON.parse(b), name })); } }}
        onDelete={(id) => persist(library.filter((l) => l.id !== id))}
        onImport={(added) => !!persist([...library, ...added])} />
    </div>
  );
}
