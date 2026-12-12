import { MissionControl, monitoringCoverage, TwinHeader, type TwinMode } from "./components/mission-control/MissionControl";
import { StatusPill, Term } from "./ui/primitives";
import { DESIGNER_TABS, TAB_LABEL, useWorkspaceState, WORKSPACE_TAB, WORKSPACES, type Tab, type Workspace } from "./shell/workspaces";
import { Sidebar } from "./shell/Sidebar";
import { WorkflowBar } from "./shell/WorkflowBar";
import { CommandPalette } from "./shell/CommandPalette";
import { Icon } from "./shell/icons";
import type { Stage } from "./shell/workflow";
import { useShellStatus } from "./shell/useShellStatus";
import { buildCommands } from "./shell/appCommands";
import { TWIN_MODES } from "./components/mission-control/MissionControl";
import { download } from "./ui/download";
import { exportFileName, exportJson } from "./transfer";
import { fmt } from "./components/mission-control/ControlTools";
import { generationKW, loadKW } from "./sim/lifeSupport";
import type { DrillOverlay } from "./components/EmergencyDrillPanel";
import { SafetyPanel, type SafetyComparison } from "./components/SafetyPanel";
import { EmergencyPanel } from "./components/EmergencyPanel";
import { ReportsPanel } from "./components/ReportsPanel";
import { ExitFacts, HabitatFacts, PassageFacts, RoomFacts, type Selection } from "./components/inspector/Inspector";
import { structuralSafety } from "./domain/structuralSafety";
import { pressureSafety } from "./sim/pressureSafety";
import { compareEmergency, EVENTS, type Emergency } from "./safety/resilience";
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
import { StressTestPanel } from "./components/StressTestPanel";
import type { StressSummary } from "./safety/stressTest";
import "./components/panels.css"; // shared panel styles (M19–M30)
import { RouteAnalysis } from "./components/RouteAnalysis";
import { ScenarioPanel, ZoneInspector } from "./components/ScenarioPanel";
import { FloorsDialog } from "./components/FloorsDialog";
import { GuideDialog, guideSeen, markGuideSeen, type GuideAction } from "./components/GuideDialog";
import { ThresholdsDialog } from "./components/ThresholdsDialog";
import { DEFAULT_THRESHOLDS, evacuationOf, loadThresholds, sameAsDefaults, saveThresholds, toAssumptions, toLifeLimits, toStressConfig, type Thresholds } from "./thresholds";
import { ASSUMPTIONS } from "./domain/assumptions";
import { connectionsOn, floorInfo, floorOfZone, floorScenario, floorsOf, GROUND_ID, withFloorScenario } from "./domain/building";
import { AuditClient } from "./audit/auditClient";
import { LifeSupportPanel } from "./components/LifeSupportPanel";
import { useLifeSupport } from "./sim/useLifeSupport";
import { MissionPanel } from "./components/MissionPanel";
import { DESTINATION_LABEL, habitatFor, missionClock, PHASE_LABEL } from "./mission/mission";
import { useMission } from "./mission/useMission";
import { LIMITS_LS, solarHourOf, SYSTEM_LABEL } from "./sim/lifeSupport";
import type { Surroundings } from "./view3d/environment";
import { missionImmersive, sandboxImmersive } from "./view3d/immersiveInput";
import type { MissionAction } from "./mission/mission";
import { analyseBuildingEgress } from "./domain/buildingEgress";
import { auditInputKey } from "./domain/audit";
import { demoBuilding, demoScenario } from "./domain/sample";
import type { AuditResult, DailyTrip, Finding, HabitatScenario, Rect, ZoneType } from "./domain/types";
import { HULL_SOURCES } from "./domain/hull";
import { HULL_EXAMPLES } from "./domain/hullPresets";
import { addZone, blankScenario, newId } from "./scenarioOps";
import { LIMITS, withSuffix } from "./domain/validate";
import { commitLayouts, loadLayouts, STORAGE_KEY } from "./storage";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ReportPanel } from "./components/ReportPanel";
import { pruneAudits, rememberAudit } from "./audit/auditCache";
import { stressSectionsForReport, suggestionsFromRecommendations, thresholdsForReport, type ReportSuggestions } from "./report/habitatReport";
import { loadResults, saveResults, type SavedResults, type SavedStress } from "./results";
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
import { DesignPanel, type DesignPreview } from "./components/DesignPanel";
import type { Candidate } from "./design/generate";
import { scenarioProblems } from "./domain/validate";
import { ErrorOverlay3D, LiveErrorsPanel, useLiveErrors } from "./components/ErrorOverlay3D";
import { autoFix } from "./safety/autoFix";

const initialLibrary = loadLayouts();
const initialResults = loadResults();
// Three.js loads only when the 3D view is first opened (separate chunk); 2D users never download it.
const Habitat3DView = lazy(() => import("./view3d/Habitat3DView"));

// Undo entries remember the storey they were made on (M9); undoing switches to that storey.
type FloorUndo = { e: UndoEntry; floorId: string; moduleId: string };
const push = (st: FloorUndo[], x: FloorUndo) => [...st, x].slice(-UNDO_LIMIT);

// Workspaces, their groups and sub-tabs: src/shell/workspaces.ts (docs/EXPERIENCE_2_PLAN.md §2).
export { WORKSPACES, type Workspace };
const closeMenu = (e: { currentTarget: Element }) => e.currentTarget.closest("details")?.removeAttribute("open");

export function App() {
  const [twinMode, setTwinMode] = useState<TwinMode>("Overview");
  const [coverageOverlay, setCoverageOverlay] = useState(false);
  const [twinSafety, setTwinSafety] = useState(true);
  const [cameraZoom, setCameraZoom] = useState<{ factor: number }>();
  const [cameraReset, setCameraReset] = useState(0);
  const [project, setProject] = useState<HabitatScenario>(() => demoScenario());
  // Design Intelligence: a candidate shown read-only in the 2D plan and 3D view. It never replaces `project`
  // until the user applies it (with confirmation); `designOriginal` keeps the design it replaced for Restore.
  const [designPreview, setDesignPreview] = useState<DesignPreview | null>(null);
  const [designOriginal, setDesignOriginal] = useState<HabitatScenario | null>(null);
  const shown = designPreview?.scenario ?? project;
  // Workspace state (src/shell/workspaces.ts). Leaving Design Intelligence ends a candidate preview: other
  // panels always work on the real design. Digital Twin = the console with the 3D view at full width.
  const { consoleView, setConsoleView, setTwinFocus, tab, setTab, lastDesignerTab, workspace } = useWorkspaceState((t) => { if (t !== "design") setDesignPreview(null); });
  const [navOpen, setNavOpen] = useState(false);
  // Emergency Simulation mounts on its first visit and then stays mounted (see the panel below).
  const emergencySeen = useRef(false);
  const [paletteOpen, setPaletteOpen] = useState(false);
  // Workflow indicator inputs reported by panels (never estimated here).
  const [designStatus, setDesignStatus] = useState({ generated: false, stale: false });
  const [compared, setCompared] = useState(false);
  const [readinessSeen, setReadinessSeen] = useState<{ status: string; json: string } | null>(null);
  const [moduleId, setModuleId] = useState(CORE);
  const scenario = useMemo(() => {
    const modules = modulesOf(shown);
    return moduleScenario(shown, modules.find((m) => m.id === moduleId) ?? modules[0]);
  }, [shown, moduleId]);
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
  // Inspector selection of a non-room object (an entrance or a passage). A selected room (`selectedId`,
  // shared with the 3D view and every table) always takes precedence; selecting anything clears the other.
  const [inspected, setInspected] = useState<Exclude<Selection, { kind: "room" } | null> | null>(null);
  const [highlight, setHighlight] = useState<{ ids: string[]; findingId: string | null }>({ ids: [], findingId: null });
  const [result, setResult] = useState<{ audit: AuditResult; json: string; key: string; assumptions?: unknown; thresholds?: Thresholds } | null>(null);
  // M22: the last stress test, as its panel reports it (for the audit report).
  const [stressSummary, setStressSummary] = useState<StressSummary | null>(null);
  // M23: stress-test results saved with layouts (src/results.ts). `restored` is the entry for the open layout
  // (changed only when another layout is opened, so a run in progress is never interrupted); `latestStress`
  // is what the panel last reported, written to storage when the layout is saved.
  const [results, setResults] = useState<SavedResults>(initialResults.results);
  const [restored, setRestored] = useState<SavedStress | null>(() => initialResults.results[scenario.id] ?? null);
  const latestStress = useRef<SavedStress | null>(null);
  // M21: editable safety thresholds (per browser). The engines receive derived objects; at defaults these are the
  // original constants, so every result is unchanged until a threshold is edited.
  const [thr, setThr] = useState(() => loadThresholds());
  const thresholds = thr.thresholds;
  const [thrOpen, setThrOpen] = useState(false);
  const assumptions = useMemo(() => toAssumptions(thresholds), [thresholds]);
  const lifeLimits = useMemo(() => toLifeLimits(thresholds), [thresholds]);
  const stressConfig = useMemo(() => toStressConfig(thresholds), [thresholds]);
  const missionSnapshot = useMemo(() => ({ ...(lifeLimits !== LIMITS_LS ? { limits: lifeLimits } : {}), ...(assumptions !== ASSUMPTIONS ? { evacuation: evacuationOf(thresholds) } : {}) }), [lifeLimits, assumptions, thresholds]);
  // M23: both warnings are kept when the layouts and the thresholds were unreadable at start-up.
  useEffect(() => {
    for (const w of [thr.warning, initialResults.warning]) if (w) setNotice((n) => (!n ? w : n.includes(w) ? n : `${n} ${w}`));
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const saveThr = (t: Thresholds) => { const err = saveThresholds(t); if (!err) setThr({ thresholds: t }); return err; };
  const [showRoutes, setShowRoutes] = useState(true);
  const [snap, setSnap] = useState(true);
  const [libOpen, setLibOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<FloorUndo[]>([]);
  const [redoStack, setRedoStack] = useState<FloorUndo[]>([]);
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
  const [emergencyResult, setEmergencyResult] = useState<{ json: string; event: Emergency; comparison: SafetyComparison } | null>(null);
  const [findingLocation, setFindingLocation] = useState<Finding["location"]>();
  const [optSuggestions, setOptSuggestions] = useState<ReportSuggestions | null>(null);
  // M23: serialised once per change (large buildings: about 1 ms per 2,000 rooms), not on every render.
  const json = useMemo(() => JSON.stringify(project), [project]);
  // The emergency comparison is drawn on the plan and 3D view only in the Emergency Simulation workspace.
  const comparison = tab === "emergency" && emergencyResult?.json === json ? emergencyResult.comparison : null;
  const runEmergency = (event: Emergency) => setEmergencyResult({ json, event, comparison: compareEmergency(project, event, undefined, result && !stale ? result.audit : undefined, env.surroundings) });
  const saved = library.find((l) => l.id === project.id);
  const savedJson = useMemo(() => (saved ? JSON.stringify(saved) : null), [saved]);
  const dirty = savedJson !== json;
  // M23: stale by content: what the audit depends on (not name or timestamps), and the layout thresholds' values.
  // M24 merge: origin/main compared the whole JSON, which marks an audit stale when only a name or timestamp
  // changed. auditInputKey is the narrower key, and it also covers the editable thresholds (M21).
  const auditKey = useMemo(() => auditInputKey(project), [project]);
  const stale = !!result && (result.key !== auditKey || JSON.stringify((result.thresholds ?? DEFAULT_THRESHOLDS).layout) !== JSON.stringify(thresholds.layout));
  // Routes are recomputed after each completed edit, not on every pointer move of a drag.
  const [dragging, setDragging] = useState(false);
  const routeSource = useRef(scenario);
  const projectSource = useRef(project);
  if (!dragging) { routeSource.current = scenario; projectSource.current = shown; }
  // A removed storey falls back to the ground floor.
  const activeFloor = floorsOf(scenario).some((f) => f.id === floorId) ? floorId : GROUND_ID;
  const view = useMemo(() => floorScenario(scenario, activeFloor), [scenario, activeFloor]);
  const multi = floorsOf(scenario).length > 1 || !!scenario.building?.connections.length;
  const moduleRoutes = useMemo(() => projectSource.current.modules?.length ? analyseModuleEgress(projectSource.current, assumptions) : null, [projectSource.current, assumptions]); // eslint-disable-line react-hooks/exhaustive-deps
  const building = useMemo(() => moduleRoutes?.get(moduleId) ?? analyseBuildingEgress(routeSource.current, assumptions), [moduleRoutes, moduleId, routeSource.current, assumptions]); // eslint-disable-line react-hooks/exhaustive-deps
  const egress = building.floors.get(activeFloor) ?? building.floors.get(GROUND_ID)!;
  const routeView = useMemo(() => floorScenario(routeSource.current, activeFloor), [routeSource.current, activeFloor]); // eslint-disable-line react-hooks/exhaustive-deps
  const setFloorId = (id: string) => { if (id !== activeFloor) { setFloorIdState(id); setPreview(null); } };
  // Edits from per-floor tools: applied to the active storey's view and written back.
  const updateProject = (next: HabitatScenario) => {
    if (designPreview) { setNotice(`${designPreview.label} is a read-only preview. Exit the preview (or apply the candidate) to edit.`); return false; }
    const problems = moduleProblems(next);
    if (problems.length) { setNotice(problems[0]); return false; }
    setProject(next);
    setPreview(null);
    return true;
  };
  const setScenario = (next: HabitatScenario) => updateProject(withModuleScenario(project, moduleId, next));
  const updateView = (fn: (v: HabitatScenario) => HabitatScenario) => setScenario(withFloorScenario(scenario, activeFloor, fn(view)));
  const chooseModule = (id: string) => {
    setInspected(null);
    setModuleId(id);
    setFloorIdState(GROUND_ID);
    setSelectedId(null);
    setPreview(null);
  };
  const liveErrors = useLiveErrors(project, assumptions !== ASSUMPTIONS ? assumptions : undefined, dragging, designPreview?.findings);
  const flagged = useMemo(() => new Set(designPreview ? designPreview.findings.filter((f) => f.severity === "error").flatMap((f) => f.affectedZoneIds) : result && !stale ? result.audit.findings.filter((f) => f.severity === "error").flatMap((f) => f.affectedZoneIds) : []), [result, stale, designPreview]);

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
    if (designPreview) setDesignPreview(null);
    if (json !== baseline && !confirm(`Discard unsaved changes to “${project.name}”?`)) return false;
    setProject(s);
    setModuleId(CORE);
    setFloorIdState(GROUND_ID);
    setBaseline(JSON.stringify(s));
    setUndoStack([]);
    setRedoStack([]);
    setPreview(null);
    setSelectedId(null);
    setInspected(null);
    setHighlight({ ids: [], findingId: null });
    setResult(null);
    setEmergencyResult(null);
    setFindingLocation(undefined);
    setCompared(false);
    setRestored(results[s.id] ?? null);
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
    // M23 (main): the current stress-test result is saved with the layout (its own key; layouts are untouched).
    const stress: SavedResults = { ...results };
    if (latestStress.current) stress[mine.id] = latestStress.current; else delete stress[mine.id];
    setResults(stress);
    const err = saveResults(stress, [...r.scenarios.map((l) => l.id), mine.id]);
    if (err) setNotice(err);
  };
  // ---- Design Intelligence: apply / save as new / restore (each only on an explicit, confirmed action) ----
  const resetEditorState = () => {
    setInspected(null);
    setModuleId(CORE); setFloorIdState(GROUND_ID); setUndoStack([]); setRedoStack([]); setPreview(null); setDesignPreview(null);
    setSelectedId(null); setHighlight({ ids: [], findingId: null }); setResult(null); setEmergencyResult(null); setFindingLocation(undefined);
  };
  const applyDesign = (c: Candidate) => {
    const next: HabitatScenario = { ...c.scenario, id: project.id, name: project.name, createdAt: project.createdAt, updatedAt: project.updatedAt };
    const problems = scenarioProblems(next);
    if (problems.length) { setNotice(`Candidate ${c.id} is not a valid layout: ${problems[0]}`); return false; }
    const changes = [
      next.habitat.width !== project.habitat.width || next.habitat.length !== project.habitat.length ? `hull ${project.habitat.width} × ${project.habitat.length} m → ${next.habitat.width} × ${next.habitat.length} m` : null,
      next.exits.length !== project.exits.length ? `exits ${project.exits.length} → ${next.exits.length}` : null,
      next.crewSize !== project.crewSize ? `crew ${project.crewSize} → ${next.crewSize}` : null,
      next.missionDurationDays !== project.missionDurationDays ? `mission ${project.missionDurationDays} → ${next.missionDurationDays} days` : null,
      "room positions, orientation and doors",
    ].filter(Boolean).join("; ");
    if (!confirm(`Apply Candidate ${c.id} (${c.name}) to “${project.name}”?\n\nThis changes: ${changes}.${c.evaluation.feasible ? "" : "\n\nWARNING: this candidate fails hard constraints."}\n\nUndo history is cleared. You can restore the original design from the Design panel. Nothing is saved until you press Save.`)) return false;
    setDesignOriginal(designOriginal ?? project);
    setProject(next);
    resetEditorState();
    setCompared(true);
    return true;
  };
  const restoreDesign = () => {
    if (!designOriginal || !confirm(`Restore “${designOriginal.name}” as it was before the candidate was applied? Changes made since then are discarded.`)) return false;
    setProject(designOriginal);
    setDesignOriginal(null);
    resetEditorState();
    return true;
  };
  const saveDesignAsNew = (c: Candidate) => {
    const now = new Date().toISOString();
    const copy: HabitatScenario = { ...c.scenario, id: newId(), name: withSuffix(project.name, ` (Design ${c.id} · ${c.name})`), createdAt: now, updatedAt: now };
    const problems = scenarioProblems(copy);
    if (problems.length) { setNotice(`Candidate ${c.id} is not a valid layout: ${problems[0]}`); return; }
    if (persist([...library, copy])) setNotice(`Saved “${copy.name}” to Layouts. The current design is unchanged.`);
  };
  const openDesign = () => { setConsoleView(false); setTab("design"); setViewMode("3d"); setOpened3d(true); };
  const runAudit = () => {
    const at = json, k = auditKey, s = project;
    auditClient.current ??= new AuditClient();
    setAuditing(true);
    setTab("audit");
    const a = assumptions;
    auditClient.current.run(s, new Date(), a !== ASSUMPTIONS ? a : undefined).then((o) => {
      if (o.kind === "superseded") return;
      setAuditing(false);
      setResult({ audit: o.result, json: at, key: k, assumptions: a, thresholds });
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
  const record = (e: UndoEntry) => {
    if (designPreview) return; setUndoStack((st) => push(st, { e, floorId: activeFloor, moduleId })); setRedoStack([]); setPreview(null); };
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
    if (tab === "audit") setTab("inspect"); // a new room opens its properties
  };
  const recordRect = (id: string, before: Rect) => record({ kind: "rect", zoneId: id, name: view.zones.find((z) => z.id === id)?.name ?? "zone", rect: before });
  // Undo/redo apply on the storey the step was made on (and switch to it); steps of a removed storey are skipped.
  const step = (from: FloorUndo[], setFrom: typeof setUndoStack, setTo: typeof setUndoStack) => {
    if (designPreview) { setNotice("Undo and redo are paused while a candidate design is previewed."); return; }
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
  // Cmd+K / Ctrl+K opens the command palette, also from a text field (but not over another dialog).
  const keys = useRef({ undo, redo, closePreview: () => setPreview(null), palette: () => {} });
  keys.current = { undo, redo, closePreview: () => { setPreview(null); setDesignPreview(null); }, palette: () => setPaletteOpen(true) };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target instanceof Element ? e.target : null; // key events can target window/document
      if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === "k" && !document.querySelector("dialog[open]")) { e.preventDefault(); keys.current.palette(); return; }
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
  const select = (id: string | null) => { setInspected(null); goToZone(id); setSelectedId(id); if (!id || !highlight.ids.includes(id)) setHighlight({ ids: [], findingId: null }); };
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
  // Red-layer errors: open them in the right sidebar; Fix applies a verified automatic change (undoable).
  const openLiveErrors = () => { setTab("audit"); setTimeout(() => document.getElementById("live-errors")?.scrollIntoView({ behavior: "smooth", block: "start" }), 50); };
  const fixFinding = (f: Finding) => {
    const fixed = autoFix(project, f, assumptions);
    if (!fixed) return false;
    // One undo step on the storey of the changed rooms (exit-width fixes are not zone edits: no undo step).
    const where = f.affectedZoneIds.length ? modulesOf(project).flatMap((m) => { const fid = floorOfZone(moduleScenario(project, m), f.affectedZoneIds[0]); return fid ? [{ m, fid }] : []; })[0] : undefined;
    if (!updateProject(fixed)) return false;
    if (where) { setUndoStack((st) => push(st, { e: snapshot(floorScenario(moduleScenario(project, where.m), where.fid), f.affectedZoneIds, `fix: ${f.title}`), floorId: where.fid, moduleId: where.m.id })); setRedoStack([]); }
    setNotice(`Fixed: ${f.title}.${where ? " Undo to revert." : ""}`);
    return true;
  };
  const floors = floorsOf(scenario);
  // M24: standards traceability + assumption registry for the layout on screen (Audit tab only, frozen while dragging).
  // M26: lunar build site on real terrain (own storage key; the 3D view uses it on the lunar surface).
  const site = useSite();
  const siteFp = projectFootprint(projectSource.current);
  const sitePadR = Math.hypot(siteFp.w, siteFp.l) / 2 + 7;
  const siteTerrain = useMemo(() => site.placed ? { key: `${site.placed.placement.siteId}:${site.placed.placement.cx}:${site.placed.placement.cy}:${sitePadR.toFixed(1)}`, name: site.placed.terrain.meta.name, height: sceneHeightFn(site.placed.terrain, site.placed.placement, sitePadR) } : null, [site.placed, sitePadR]);
  const evidenceJson = useRef(json);
  if (!dragging) evidenceJson.current = json;
  const evidence = useEvidence(tab === "audit", evidenceJson.current, projectSource.current, !stale ? result?.audit ?? null : null, thresholds, env.surroundings);
  const evidenceSections = useMemo(() => evidence ? evidenceSectionsForReport(evidence.rows, assumptionRegistry(), evidence.runNote) : undefined, [evidence]);
  // M21: life-support limits from the Safety thresholds dialog (defaults or the NASA-STD-3001 preset).
  const ls = useLifeSupport(project, env.surroundings, env.hour, lifeLimits !== LIMITS_LS ? lifeLimits : undefined);
  // M13: an open mission drives the 3D view (its destination, clock, life support, events); otherwise the
  // M12 sandbox does. While the sandbox runs, its clock drives the time of day; paused, the slider moves it.
  const mission = useMission(lifeLimits !== LIMITS_LS ? lifeLimits : undefined);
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
    ...(mission.active.limits ? { limits: mission.active.limits } : {}),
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
  const navigate = (target: Tab) => { setConsoleView(false); setTab(target); };
  const openConsole = () => { setDesignPreview(null); setConsoleView(true); setOpened3d(true); setViewMode("3d"); if (!result || stale) runAudit(); };
  const goWorkspace = (ws: Workspace, sub?: Tab) => {
    setNavOpen(false);
    if (ws === "overview" || ws === "twin") { setTwinFocus(ws === "twin"); openConsole(); return; }
    if (ws === "intelligence") { openDesign(); return; }
    setConsoleView(false);
    setPreview(null);
    if (ws === "designer") { setViewMode("2d"); setTab(sub ?? lastDesignerTab.current); }
    else setTab(WORKSPACE_TAB[ws]!);
  };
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
    else if (a === "drill") goWorkspace("emergency"); // the emergency drill lives in Emergency Simulation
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
  const TAB_HELP: Partial<Record<Tab, string>> = {
    inspect: "Edit the selected room",
    audit: "Score the layout and see exit routes",
    optimize: "Suggested fixes (nothing changes until Apply)",
    site: "Choose a build site on real lunar terrain",
  };
  // ---- Workflow indicator and navigation markers, read from the state above (src/shell/useShellStatus.ts) ----
  const { stages, alerts: navAlerts, rooms, criticalErrors: freshErrors } = useShellStatus({
    project, audit: result?.audit ?? null, auditStale: stale, design: designStatus, compared,
    emergency: emergencyResult?.json === json ? emergencyResult.comparison : null,
    drillStranded: currentDrill ? currentDrill.frame.evacuation.stranded : null,
    layoutMission: consoleMission ? { failed: consoleMission.state.outcome === "failed" } : null,
    readiness: readinessSeen && { status: readinessSeen.status, current: readinessSeen.json === json },
    saved: { everSaved: !!saved, dirty }, lifeStatus: ls.status,
    openMission: mission.active ? { fire: !!mission.active.state.fire?.active, status: mission.view?.status } : null,
  });
  const tabs: readonly Tab[] = workspace === "designer" ? DESIGNER_TABS : [];
  const tabAlert = (t: Tab) => t === "audit" && freshErrors > 0;
  const tabBar = tabs.length > 0 && (
    <div className="tabs" role="tablist" aria-label="Designer panels">
      {tabs.map((t, i, all) => (
        <button key={t} role="tab" id={`tab-${t}`} aria-selected={tab === t} className={`tab${tab === t ? " active" : ""}`} onClick={() => { setTab(t); setPreview(null); }}
          onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const n = all[(i + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length]; setTab(n); setPreview(null); document.getElementById(`tab-${n}`)?.focus(); } }}
          tabIndex={tab === t ? 0 : -1} title={TAB_HELP[t]}>{TAB_LABEL[t]}{tabAlert(t) && <span className="tab-alert" role="img" aria-label="needs attention" />}</button>
      ))}
    </div>
  );
  // Structural and pressure screening, computed once for the Safety panel and the inspector (only while one is shown).
  const needsEngineering = tab === "inspect" || tab === "safety";
  const engineering = useMemo(() => (needsEngineering ? { structure: structuralSafety(projectSource.current), pressure: pressureSafety(projectSource.current) } : null),
    [needsEngineering, projectSource.current]); // eslint-disable-line react-hooks/exhaustive-deps
  const inspectAudit = result ? { findings: result.audit.findings, stale } : null;
  const inspectCommon = engineering && { project, view, moduleId, floorId: activeFloor, egress, engineering, audit: inspectAudit, onFinding: showFinding };
  const inspectExit = (id: string) => { setSelectedId(null); setHighlight({ ids: [], findingId: null }); setInspected({ kind: "exit", id }); if (workspace === "designer") setTab("inspect"); };
  // Passage openings on this module's ground-floor wall (the same geometry the 3D view and audit use).
  const modulePassages = useMemo(() => {
    const names = new Map(modulesOf(project).map((m) => [m.id, m.name || m.id]));
    return passageOpenings(project, moduleId).map((o) => {
      const c = project.moduleConnections?.find((x) => x.id === o.id)!;
      return { id: o.id, width: o.width, position: o.position, name: names.get(c.from === moduleId ? c.to : c.from) ?? "" };
    });
  }, [project, moduleId]);
  // 3D picks: another module becomes the edited module; an entrance or passage opens in the inspector.
  const inspectPicked = (p: { kind: "exit" | "passage" | "module"; id: string }) => {
    if (p.kind === "module") { chooseModule(p.id); return; }
    if (p.kind === "exit") { inspectExit(p.id); return; }
    setSelectedId(null); setHighlight({ ids: [], findingId: null }); setInspected({ kind: "passage", id: p.id });
    if (workspace === "designer") setTab("inspect");
  };
  const pickRef = useRef(inspectPicked);
  pickRef.current = inspectPicked;
  const stablePick = useCallback((p: { kind: "exit" | "passage" | "module"; id: string }) => pickRef.current(p), []);
  const goStage = (st: Stage) => {
    if (st.target === "layouts") { setLibOpen(true); return; }
    goWorkspace(st.target.workspace, st.target.tab);
  };
  // Real-world examples; a 0 g one (rocket section) moves the view to orbit and opens it in 3D.
  const loadExample = (x: HabitatScenario) => {
    replaceScenario(x);
    if (x.hull?.microgravity) { setEnv((e) => ({ ...e, surroundings: "orbit" })); setViewMode("3d"); setOpened3d(true); }
  };
  // ---- Command palette: existing handlers only (src/shell/appCommands.ts) ----
  const commands = paletteOpen ? buildCommands({
    workspace,
    go: (w) => goWorkspace(w),
    file: { newLayout: () => replaceScenario(blankScenario()), loadDemo: () => replaceScenario(demoScenario()), layouts: () => setLibOpen(true), floors: () => { goWorkspace("designer"); setFloorsOpen(true); },
      save, canSave: dirty, exportCurrent: () => { download(exportFileName([project]), exportJson([project])); setNotice(`Exported “${project.name}” as ${exportFileName([project])}.`); } },
    edit: { undo, redo, undoLabel: undoStack.length ? undoLabel(undoStack.at(-1)!.e) : null, redoLabel: redoStack.length ? undoLabel(redoStack.at(-1)!.e) : null,
      addRoom: (t) => { if (workspace !== "designer") goWorkspace("designer", "inspect"); add(t); }, canAdd, previewing: !!designPreview },
    view: { mode: viewMode, setMode: (m) => { if (consoleView && m === "2d") goWorkspace("designer"); setViewMode(m); if (m === "3d") setOpened3d(true); },
      routes: showRoutes, toggleRoutes: () => setShowRoutes((v) => !v), twinModes: TWIN_MODES, setTwinMode: (m) => { goWorkspace("twin"); setTwinMode(m as TwinMode); }, resetCamera: () => setCameraReset((v) => v + 1) },
    analysis: { runAudit, auditing },
    sim: { lifeRunning: ls.running, toggleLife: () => ls.setRunning(!ls.running), mission: mission.active ? { name: mission.active.name, running: mission.running } : null, toggleMission: () => mission.setRunning(!mission.running) },
    search: {
      rooms, selectRoom: (r) => { goWorkspace("designer", "inspect"); goToZone(r.id); setSelectedId(r.id); setHighlight({ ids: [], findingId: null }); },
      findings: result?.audit.findings ?? [], findingsStale: stale, showFinding: (f) => { goWorkspace("designer", "audit"); showFinding(f); },
      modules: modulesOf(project).length > 1 ? modulesOf(project).map((m) => ({ id: m.id, name: m.name })) : [], selectModule: (id) => { goWorkspace("designer"); chooseModule(id); },
    },
  }) : [];
  // Clicking a room on the plan opens its properties (unless the user is working in Optimize).
  const selectOnCanvas = (id: string | null) => { select(id); if (id && workspace === "designer" && tab === "audit") setTab("inspect"); };

  return (
    <div className={`app${consoleView ? " mission-console" : ""}${workspace === "twin" ? " twin-focus" : ""}`} data-workspace={workspace}>
      <header className="topbar">
        <button className="btn ghost icon nav-toggle" aria-label={navOpen ? "Close navigation" : "Open navigation"} aria-expanded={navOpen} aria-controls="sidebar" onClick={() => setNavOpen((o) => !o)}><Icon name="menu" /></button>
        <div className="brand"><span className="logo" aria-hidden>◎</span><div><div className="brand-name">HABITERRA</div></div></div>
        <div className="current">
          <span className="current-name" title={project.name || "Untitled"}>{project.name || "Untitled"}</span>
          <StatusPill tone={!saved || dirty ? "warn" : "ok"}>{!saved ? "Not saved" : dirty ? "Unsaved changes" : "Saved"}</StatusPill>
        </div>
        <button className="palette-btn-open" onClick={() => setPaletteOpen(true)} aria-keyshortcuts="Meta+K Control+K" title="Search rooms, findings and commands (⌘K / Ctrl+K)">
          <Icon name="search" size={15} /><span className="palette-btn-text">Search or run a command…</span><kbd className="kbd">⌘K</kbd>
        </button>
        <div className="actions">
          <button className="btn ghost guide-btn" onClick={() => setGuideOpen(true)} title="Quick tour and plain-language glossary">? Help</button>
          <details className="menu">
            <summary className="btn ghost" aria-label="File menu">File</summary>
            <div className="menu-list">
              <button onClick={(e) => { closeMenu(e); replaceScenario(blankScenario()); }}>New layout<small>Start from an empty habitat</small></button>
              <button onClick={(e) => { closeMenu(e); replaceScenario(demoScenario()); }} title="Replace the canvas with the demo layout (contains intentional issues)">Load demo<small>Lunar outpost with intentional issues</small></button>
              <hr />
              <button onClick={(e) => { closeMenu(e); setLibOpen(true); }}>Layouts…<small>Open, compare, import and export</small></button>
            </div>
          </details>
          <details className="menu">
            <summary className="btn ghost" aria-label="Rocket section" title="Real spacecraft interiors, several decks, 0 g">🚀 Rocket</summary>
            <div className="menu-list">
              {HULL_EXAMPLES.filter((x) => x.kind === "rocket" || x.kind === "capsule").map((x) => (
                <button key={x.kind} onClick={(e) => { closeMenu(e); loadExample(x.make()); }} title={HULL_SOURCES[x.kind]}>{x.label.replace("Rocket section: ", "")}<small>{x.summary}</small></button>
              ))}
            </div>
          </details>
          <button className="btn ghost lib-btn" onClick={() => setLibOpen(true)}>Layouts ({library.length})</button>
          <button className={`btn${sameAsDefaults(thresholds) ? "" : " active"}`} onClick={() => setThrOpen(true)} title="View and edit the safety thresholds (prototype assumptions)">Thresholds{sameAsDefaults(thresholds) ? "" : " · custom"}</button>
          <button className="btn" onClick={save} disabled={!dirty}>Save</button>
          <button className="btn primary" onClick={runAudit} aria-busy={auditing} title="Check the layout and score it out of 100">{auditing ? "Auditing…" : "Run audit"}</button>
        </div>
      </header>
      <div className="shell-body">
      <Sidebar active={workspace} open={navOpen} alerts={navAlerts} onGo={(w) => goWorkspace(w)} onPalette={() => { setNavOpen(false); setPaletteOpen(true); }} onClose={() => setNavOpen(false)} />
      {navOpen && <div className="nav-scrim" aria-hidden onClick={() => setNavOpen(false)} />}
      <div className="shell-main">
      <WorkflowBar stages={stages} onStage={goStage} />
      {notice && <div className="warn-box banner" role="alert">{notice} <button className="btn small" onClick={() => setNotice(undefined)}>Dismiss</button></div>}

      <main className={`workspace${consoleView ? " mc-workspace" : workspace === "intelligence" ? " di-workspace" : workspace === "safety" || workspace === "emergency" || workspace === "life" || workspace === "missionsim" || workspace === "reports" ? " safety-workspace" : ""}${workspace === "twin" ? " twin-focus" : ""}`}>
        <div className="mc-editor-slot" hidden={consoleView}>
        <ScenarioPanel reservedOpenings={passageOpenings(project, moduleId)} moduleSelected={moduleId !== CORE} moduleControls={<ModulesPanel affectedModules={comparison?.affectedModules} scenario={project} selected={moduleId} route={showRoutes && !dragging && selectedId ? building.chains.get(selectedId) : undefined} onSelect={chooseModule} onChange={updateProject} />} upperStorey={activeFloor !== GROUND_ID} scenario={view} onChange={(v) => updateView(() => v)} onAddZone={add} canAdd={canAdd} storeyName={multi ? floorInfo(scenario, activeFloor).name : undefined} onLoadExample={loadExample} />
        </div>
        <section className="stage" aria-label={consoleView ? "Digital twin" : "Habitat editor"}>
          {consoleView && <TwinHeader project={project} mode={twinMode} onMode={setTwinMode} coverage={coverageOverlay} onCoverage={(on) => { setCoverageOverlay(on); if (on) requestEngineering((n) => n + 1); }}
            selected={moduleId} onSelect={chooseModule} onInspect={() => navigate("safety")} onReset={() => setCameraReset((value) => value + 1)} onZoom={(factor) => setCameraZoom({ factor })}
            safety={twinSafety} onSafety={setTwinSafety} />}
          {designPreview && <div className="di-banner" role="status">
            <strong>Previewing {designPreview.label}</strong>
            <span>Read-only — the current design is unchanged until you apply a candidate. {designPreview.scenario.habitat.width} × {designPreview.scenario.habitat.length} m · {designPreview.scenario.exits.length} exit(s) · {designPreview.findings.filter((f) => f.severity === "error").length} error(s), {designPreview.findings.filter((f) => f.severity === "warning").length} warning(s)</span>
            <button className="btn small" onClick={() => setDesignPreview(null)}>Exit preview (Esc)</button>
          </div>}
          <div className="stage-bar">
            {!consoleView && <div className="view-toggle" role="group" aria-label="View">
              {(["2d", "3d"] as const).map((v) => (
                <button key={v} className={`btn small${viewMode === v ? " active" : ""}`} aria-pressed={viewMode === v} onClick={() => { setViewMode(v); if (v === "3d") setOpened3d(true); }}>{v === "2d" ? "2D plan" : "3D"}</button>
              ))}
            </div>}
            {!consoleView && <span className="sep" aria-hidden />}
            <button className="btn small" onClick={undo} disabled={!undoStack.length} aria-keyshortcuts="Meta+Z Control+Z"
              title={undoStack.length ? `${undoLabel(undoStack.at(-1)!.e)} (⌘Z / Ctrl+Z)` : "Nothing to undo"}>↶ Undo</button>
            <button className="btn small" onClick={redo} disabled={!redoStack.length} aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z Control+Y"
              title={redoStack.length ? `Redo ${undoLabel(redoStack.at(-1)!.e).replace(/^Undo /, "")} (⌘⇧Z / Ctrl+Y)` : "Nothing to redo"}>↷ Redo</button>
            <span className="sep" aria-hidden />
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
            <span className="sep" aria-hidden />
            {viewMode === "2d" && <label className="toggle" title="Snap to a 0.5 m grid"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap</label>}
            <label className="toggle"><input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} /> Exit routes</label>
          </div>
          <div className="canvas-wrap">
            {viewMode === "2d" && view.zones.length === 0 && <div className="canvas-empty">{multi ? `${floorInfo(scenario, activeFloor).name} is empty.` : "Empty habitat."} Add zones from the palette on the left.</div>}
            <div className="canvas-2d" hidden={viewMode !== "2d"}>
              <HabitatCanvas assumptions={assumptions} scenario={view} showSupports={tab === "safety"}
                concernPoint={tab === "safety" && !stale && findingLocation?.moduleId === moduleId && findingLocation?.floorId === activeFloor ? findingLocation.point : undefined}
                safetyRoutes={comparison?.routes.filter((route) => comparison.alternatives.includes(route.zoneId) && view.zones.some((zone) => zone.id === route.zoneId))}
                lostRouteIds={comparison?.lostRoutes} pressureZoneIds={comparison?.pressure?.current.flatMap((room) => room.roomId && room.lossKPa >= comparison.pressure!.exposureKPa ? [room.roomId] : [])} connections={connectionsOn(scenario, activeFloor)} selectedId={selectedId} selectedExitId={inspected ? inspected.id : null} onSelectExit={designPreview ? undefined : inspectExit} passages={activeFloor === GROUND_ID ? modulePassages : []} onSelectPassage={designPreview ? undefined : (id) => stablePick({ kind: "passage", id })} highlightIds={highlight.ids} flaggedIds={flagged} egress={egress} showRoutes={showRoutes && !dragging} preview={dragging ? null : preview} snap={snap} onDragActive={setDragging} onSelect={selectOnCanvas} onRectChange={setRect} onRecordRect={recordRect} onDelete={deleteZone} />
            </div>
            {opened3d && (
              <ErrorBoundary label="The 3D view" hidden={viewMode !== "3d"} className="view3d-error">
              <Suspense fallback={<p className="view3d-loading" role="status">Loading 3D view…</p>}>
                <Habitat3DView siteTerrain={siteTerrain} twinMode={consoleView ? twinMode : undefined} coverage={consoleView && coverageOverlay ? coverage : undefined} cameraReset={cameraReset} cameraZoom={cameraZoom} engineeringRequest={engineeringRequest}
                  drillOverlay={consoleView && !twinSafety ? null : currentDrill} showRoutes={showRoutes && (!consoleView || twinSafety)} project={projectSource.current} moduleId={moduleId} visible={viewMode === "3d"} scenario={routeSource.current} building={building} floorId={activeFloor} onFloor={setFloorId} findings={designPreview ? designPreview.findings : result && !stale && (!consoleView || twinSafety) ? result.audit.findings : undefined}
                  selectedId={selectedId} selectedExitId={inspected ? inspected.id : null} onPick={designPreview ? undefined : stablePick} preview={preview} onSelect={stableSelect} env={consoleView && !consoleMission ? env : envNow} onEnv={changeEnv} life={consoleView && !consoleMission ? { status: ls.status, readings: ls.readings, state: ls.state } : life}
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
            {viewMode === "3d" && !consoleView && <ErrorOverlay3D errors={liveErrors} onOpen={openLiveErrors} />}
            {consoleView && viewMode === "3d" && <div className="mc-callouts" aria-label={sourceName}>
              {twinLabels.map((label) => <div key={label.title} className={`mc-callout ${label.status ?? ""}`}><strong>{label.title}</strong><small>{label.text}</small></div>)}
            </div>}
          </div>
          {!consoleView && <div className="status-bar" aria-label="Plan legend and status">
            <span className="legend"><span className="lg-route" /> Clear route <span className="lg-route restricted" /> Narrow route <span className="lg-bottleneck" /> Bottleneck (&lt; 1 m) <span className="lg-door" /> Door <span className="lg-clear" /> <Term term="keepClear" /></span>
            <span className="legend right" role="status">{dragging ? "Routes update when you release" : `${egress.reachable.size}/${view.zones.length} zones reach an exit${multi ? (activeFloor === GROUND_ID ? "" : " via stairs/ladders") : ""}`}</span>
          </div>}
        </section>
        <div className={`right-col tab-${tab}`} hidden={consoleView}>
        {tabBar}
        <aside className="panel right" role="tabpanel" aria-labelledby="tab-inspect" hidden={tab !== "inspect"}>
          {inspected?.kind === "exit" && inspectCommon ? <ExitFacts {...inspectCommon} id={inspected.id} onBack={() => setInspected(null)} />
            : inspected?.kind === "passage" && inspectCommon ? <PassageFacts {...inspectCommon} id={inspected.id} onBack={() => setInspected(null)} />
            : <>
              <ZoneInspector scenario={view} selectedId={selectedId} onChange={(v) => updateView(() => v)} onRectChange={setRect} onDelete={deleteZone} />
              {inspectCommon && (selectedId ? <RoomFacts {...inspectCommon} id={selectedId} />
                : <HabitatFacts {...inspectCommon} onSelect={(sel) => { if (sel?.kind === "exit") inspectExit(sel.id); else if (sel?.kind === "passage") { setSelectedId(null); setInspected(sel); } }} />)}
            </>}
        </aside>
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
          <OptimizePanel assumptions={assumptions} onSuggestions={(x) => setOptSuggestions(x && suggestionsFromRecommendations(x.recs, x))} visible={tab === "optimize"} scenario={project.modules?.length ? optimizationFloor(projectSource.current, moduleId, activeFloor) : routeSource.current} dragging={dragging} previewId={preview?.recId ?? null} onPreview={setPreview} onApply={applyRecommendation} onTripsChange={setTrips}
            onOpenAlternative={(alt) => replaceScenario(asNewLayout(alt, newId(), new Date().toISOString()))} />
          </ErrorBoundary>
        )}
        {tab === "safety" && engineering && <ErrorBoundary label="Safety analysis" resetKey={json}><SafetyPanel engineering={engineering} project={projectSource.current} view={view} moduleId={moduleId} floorId={activeFloor}
          result={result?.audit ?? null} stale={stale} running={auditing} onRun={runAudit} onFinding={showFinding} onEmergency={() => goWorkspace("emergency")}
          onSupports={(supports) => updateView((current) => ({ ...current, habitat: { ...current.habitat, supports } }))}
          extra={<><ShieldingPanel project={projectSource.current} environment={env.surroundings} onLocate={stableSelect} /></>} /></ErrorBoundary>}
        {/* Mounted on the first visit, then kept (hidden), so a running drill survives switching workspaces. */}
        {(emergencySeen.current ||= tab === "emergency") && <EmergencyPanel hidden={tab !== "emergency"} project={projectSource.current} moduleId={moduleId} selectedId={selectedId} comparison={comparison}
          onCompare={runEmergency} onClearComparison={() => setEmergencyResult(null)} onFinding={showFinding}
          onDrillOverlay={setDrillOverlay} onLocateRoom={stableSelect} onShow3D={() => { requestEngineering((n) => n + 1); setViewMode("3d"); setOpened3d(true); }} onWalkthrough={openWalkthrough} environment={env.surroundings} />}
        <ErrorBoundary label="Design Intelligence" hidden={tab !== "design"}>
        <DesignPanel hidden={tab !== "design"} project={project} destination={env.surroundings} onStatus={setDesignStatus}
          previewId={designPreview?.id ?? null} onPreview={(p) => { if (p) setCompared(true); setDesignPreview(p); setPreview(null); setSelectedId(null); setHighlight({ ids: [], findingId: null }); }}
          onApply={applyDesign} onSaveAsNew={saveDesignAsNew} canRestore={!!designOriginal} onRestore={restoreDesign} />
        </ErrorBoundary>
        <ErrorBoundary label="Life support simulation" hidden={tab !== "life"}><LifeSupportPanel hidden={tab !== "life"} ls={ls} env={env.surroundings} /></ErrorBoundary>
        {tab === "life" && <ErrorBoundary label="Fault diagnosis" resetKey={json}><DiagnosisPanel project={projectSource.current} environment={env.surroundings} /></ErrorBoundary>}
        {tab === "life" && <ErrorBoundary label="Lunar dust" resetKey={json}><DustPanel project={projectSource.current} environment={env.surroundings} /></ErrorBoundary>}
        {tab === "life" && <ErrorBoundary label="Local resources" resetKey={json}><IsruPanel project={projectSource.current} environment={env.surroundings} /></ErrorBoundary>}
        <ReportsPanel hidden={tab !== "reports"} missions={mission.missions} onGo={(w) => goWorkspace(w)} input={{
          project, environment: DESTINATION_LABEL[env.surroundings], audit: result ? { result: result.audit, stale } : null,
          emergency: emergencyResult?.json === json ? { label: EVENTS[emergencyResult.event.kind], comparison: emergencyResult.comparison } : null,
          drill: currentDrill ? { seconds: currentDrill.frame.seconds, evacuation: currentDrill.frame.evacuation } : null,
          lifeSupport: { source: `life-support sandbox, ${ls.running ? "running" : "paused"} at export`, status: ls.status, readings: ls.readings },
        }} />
        <ErrorBoundary label="Missions" hidden={tab !== "mission"}><MissionPanel snapshot={missionSnapshot} hidden={tab !== "mission"} mission={mission} layout={project} onOpenLayout={(s) => replaceScenario(s)} onLocate={(id) => { goToZone(id); setSelectedId(id); }} /></ErrorBoundary>
        {tab === "mission" && <ErrorBoundary label="Mission reliability" resetKey={json}><ReliabilityPanel project={projectSource.current} destination={env.surroundings} /></ErrorBoundary>}
        {tab === "mission" && <ErrorBoundary label="Communication delay" resetKey={json}><CommsPanel project={projectSource.current} environment={env.surroundings} /></ErrorBoundary>}
        {tab === "mission" && <ErrorBoundary label="Maintenance strategy" resetKey={json}><MaintenancePanel project={projectSource.current} /></ErrorBoundary>}
        {tab === "mission" && <ErrorBoundary label="Crew workload" resetKey={json}><WorkloadPanel project={projectSource.current} environment={env.surroundings} /></ErrorBoundary>}
        {tab === "audit" && <LiveErrorsPanel errors={liveErrors} onShow={showFinding} onFix={fixFinding} />}
        <ErrorBoundary label="The audit panel" hidden={tab !== "audit"} resetKey={result}><ResultsPanel project={project} layoutId={project.id} hidden={tab !== "audit"} volume={tab === "audit" && <VolumeBreakdown scenario={project} moduleId={moduleId} />} routes={<RouteAnalysis assumptions={assumptions} scenario={routeView} egress={egress} dragging={dragging} selectedId={selectedId} onSelect={stableSelect} />} stress={<StressTestPanel saved={restored} onResult={(s, k) => { setStressSummary(s); latestStress.current = s && k ? { key: k, result: s.result } : null; }} config={stressConfig} limits={lifeLimits !== LIMITS_LS ? lifeLimits : undefined} assumptions={assumptions !== ASSUMPTIONS ? assumptions : undefined} layout={routeSource.current} destination={env.surroundings} onHighlight={(ids) => setHighlight({ ids, findingId: null })} onSelect={stableSelect} />} assumptions={(result?.assumptions as typeof assumptions | undefined) ?? assumptions} onEditThresholds={() => setThrOpen(true)} onReport={() => goWorkspace("reports")} result={result?.audit ?? null} stale={stale} onRun={runAudit} onFinding={showFinding} activeFindingId={highlight.findingId} /></ErrorBoundary>
        {tab === "site" && <ErrorBoundary label="Lunar site" resetKey={json}><SitePanel site={site} project={projectSource.current} onPlace={(p) => { site.setPlacement(p); changeEnv({ surroundings: "lunar" }); setViewMode("3d"); setOpened3d(true); }} /></ErrorBoundary>}
        {tab === "audit" && evidence && <ErrorBoundary label="Evidence panel" resetKey={json}><EvidencePanel rows={evidence.rows} runNote={evidence.runNote} /></ErrorBoundary>}
        {tab === "reports" && <ReportPanel extraSections={evidenceSections} result={result} currentJson={json} layoutName={project.name} saved={library} auditing={auditing} onRun={runAudit} suggestions={optSuggestions}
          thresholds={thresholdsForReport((result?.thresholds as Thresholds | undefined) ?? thresholds)} stressTests={stressSummary ? stressSectionsForReport(stressSummary) : null} />}
        </div>
        {consoleView && <ErrorBoundary label="Mission Control" className="mc-error"><MissionControl project={projectSource.current} audit={!stale ? result?.audit : null} auditing={auditing} readings={consoleReadings}
          mission={consoleMission} rooms={missionRooms} sandbox={ls} outlook={consoleMission ? mission.outlook : null} outlookAt={mission.outlookInfo?.at} env={controlEnv} running={consoleMission ? mission.running : ls.running}
          drill={currentDrill} coverage={coverage} selectedId={selectedId} onRun={runAudit}
          onPlay={() => consoleMission ? mission.setRunning(!mission.running) : ls.setRunning(!ls.running)}
          onNavigate={navigate} onSelectModule={chooseModule} onFinding={(finding) => { navigate("safety"); showFinding(finding); }}
          workflows={WORKSPACES.filter((w) => w.id !== "overview")} onWorkspace={(id) => goWorkspace(id as Workspace)} onReadiness={(status) => setReadinessSeen({ status, json })}
          recent={[...library].sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)).slice(0, 4)} currentId={project.id} onOpenLayout={(l) => replaceScenario(l)} onLibrary={() => setLibOpen(true)} /></ErrorBoundary>}
      </main>
      </div>
      </div>

      <GuideDialog open={guideOpen} onClose={closeGuide} onAction={onGuideAction} />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} commands={commands} />
      <FloorsDialog open={floorsOpen} onClose={() => setFloorsOpen(false)} scenario={scenario} egress={building} floorId={activeFloor}
        onChange={(s) => { setScenario(s); setPreview(null); }} onGoTo={(id) => { setFloorId(id); setSelectedId(null); }}
        onLoadDemo={() => { if (replaceScenario(demoBuilding())) setFloorsOpen(false); }} />
      <ThresholdsDialog open={thrOpen} thresholds={thresholds} onClose={() => setThrOpen(false)} onSave={saveThr} />
      <LibraryDialog open={libOpen} onClose={() => setLibOpen(false)} layouts={library} currentId={project.id} warning={notice}
        onOpen={(s) => { if (replaceScenario(s)) setLibOpen(false); }}
        onDuplicate={(s) => { const now = new Date().toISOString(); const copy = { ...s, id: newId(), name: withSuffix(s.name, " (copy)"), createdAt: now, updatedAt: now }; if (persist([...library, copy]) && replaceScenario(copy)) setLibOpen(false); }}
        onRename={(id, name) => { persist(library.map((l) => (l.id === id ? { ...l, name } : l))); if (id === project.id) { setProject((s) => ({ ...s, name })); setBaseline((b) => JSON.stringify({ ...JSON.parse(b), name })); } }}
        onDelete={(id) => persist(library.filter((l) => l.id !== id))}
        onImport={(added) => !!persist([...library, ...added])} />
    </div>
  );
}
