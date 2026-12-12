import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HabitatCanvas } from "./components/HabitatCanvas";
import { LibraryDialog } from "./components/LibraryDialog";
import { OptimizePanel, type PreviewData } from "./components/OptimizePanel";
import { ResultsPanel } from "./components/ResultsPanel";
import { StressTestPanel } from "./components/StressTestPanel";
import { RouteAnalysis } from "./components/RouteAnalysis";
import { ScenarioPanel } from "./components/ScenarioPanel";
import { FloorsDialog } from "./components/FloorsDialog";
import { ThresholdsDialog } from "./components/ThresholdsDialog";
import { buildAuditReport, type OptimizerSummary, type StressSummary } from "./report/auditReport";
import { reportMarkdown } from "./report/markdown";
import { reportPdf } from "./report/pdf";
import { downloadFile, reportFileName } from "./report/download";
import { DEFAULT_THRESHOLDS, evacuationOf, loadThresholds, sameAsDefaults, saveThresholds, toAssumptions, toLifeLimits, toStressConfig, type Thresholds } from "./thresholds";
import { ASSUMPTIONS } from "./domain/assumptions";
import { connectionsOn, floorInfo, floorOfZone, floorScenario, floorsOf, GROUND_ID, withFloorScenario } from "./domain/building";
import { AuditClient } from "./audit/auditClient";
import { LifeSupportPanel } from "./components/LifeSupportPanel";
import { useLifeSupport } from "./sim/useLifeSupport";
import { MissionPanel } from "./components/MissionPanel";
import { DESTINATION_LABEL, habitatFor, missionClock, PHASE_LABEL } from "./mission/mission";
import { useMission } from "./mission/useMission";
import { hourOf, LIMITS_LS, SYSTEM_LABEL } from "./sim/lifeSupport";
import type { Surroundings } from "./view3d/environment";
import { missionImmersive, sandboxImmersive } from "./view3d/immersiveInput";
import type { MissionAction } from "./mission/mission";
import { analyseBuildingEgress } from "./domain/buildingEgress";
import { auditInputKey } from "./domain/audit";
import { demoBuilding, demoScenario } from "./domain/sample";
import type { AuditResult, DailyTrip, Finding, HabitatScenario, Rect, ZoneType } from "./domain/types";
import { addZone, blankScenario, newId } from "./scenarioOps";
import { LIMITS, withSuffix } from "./domain/validate";
import { loadLayouts, saveLayouts } from "./storage";
import { loadResults, saveResults, type SavedResults, type SavedStress } from "./results";
import { applyUndo, redoFor, snapshot, undoLabel, UNDO_LIMIT, type UndoEntry } from "./undo";
import type { Recommendation } from "./optimize/explain";
import { asNewLayout } from "./optimize/alternatives";

const initialLibrary = loadLayouts();
const initialResults = loadResults();
// Three.js loads only when the 3D view is first opened (separate chunk); 2D users never download it.
const Habitat3DView = lazy(() => import("./view3d/Habitat3DView"));

// Undo entries remember the storey they were made on (M9); undoing switches to that storey.
type FloorUndo = { e: UndoEntry; floorId: string };
const push = (st: FloorUndo[], x: FloorUndo) => [...st, x].slice(-UNDO_LIMIT);

export function App() {
  const [scenario, setScenario] = useState<HabitatScenario>(() => demoScenario());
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
  const [result, setResult] = useState<{ audit: AuditResult; json: string; key: string; assumptions?: unknown; thresholds?: Thresholds } | null>(null);
  // M22: the last optimizer run and stress test, as their panels report them (for the audit report).
  const [optSummary, setOptSummary] = useState<OptimizerSummary | null>(null);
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
  // M22: the audit report is built from the audit result, the exact layout it ran on (its JSON snapshot) and the
  // thresholds it used, plus the optimizer and stress-test results the panels report (each marked if stale).
  const exportReport = (kind: "pdf" | "md") => {
    if (!result) return;
    const audited = JSON.parse(result.json) as HabitatScenario;
    const layout = audited.id === scenario.id ? { ...audited, name: scenario.name } : audited; // a rename alone does not change the audit
    const report = buildAuditReport({ layout, audit: result.audit, assumptions: (result.assumptions as typeof assumptions | undefined) ?? ASSUMPTIONS, thresholds: result.thresholds ?? thresholds,
      auditStale: stale, optimizer: optSummary, stress: stressSummary, site: DESTINATION_LABEL[env.surroundings], generatedAt: new Date().toISOString() });
    if (kind === "md") downloadFile(reportFileName(layout.name, "md"), reportMarkdown(report), "text/markdown");
    else downloadFile(reportFileName(layout.name, "pdf"), reportPdf(report), "application/pdf");
  };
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
  const [tab, setTab] = useState<"audit" | "optimize" | "life" | "mission">("audit");
  // M12: one environment (surroundings, local time) shared by the 3D view and the life-support simulation.
  const [env, setEnv] = useState<{ surroundings: Surroundings; hour: number }>({ surroundings: "orbit", hour: 12 });
  const [preview, setPreview] = useState<PreviewData | null>(null);
  // 2D is the editor and the default; the 3D view is read-only and mounted the first time it is opened.
  const [viewMode, setViewMode] = useState<"2d" | "3d">("2d");
  const [opened3d, setOpened3d] = useState(false);
  // JSON of the scenario as last loaded or saved; differs once the user edits.
  const [baseline, setBaseline] = useState(() => JSON.stringify(scenario));

  // M23: serialised once per change (large buildings: about 1 ms per 2,000 rooms), not on every render.
  const json = useMemo(() => JSON.stringify(scenario), [scenario]);
  const saved = library.find((l) => l.id === scenario.id);
  const savedJson = useMemo(() => (saved ? JSON.stringify(saved) : null), [saved]);
  const dirty = savedJson !== json;
  // M23: stale by content: what the audit depends on (not name or timestamps), and the layout thresholds' values.
  const auditKey = useMemo(() => auditInputKey(scenario), [scenario]);
  const stale = !!result && (result.key !== auditKey || JSON.stringify((result.thresholds ?? DEFAULT_THRESHOLDS).layout) !== JSON.stringify(thresholds.layout));
  // Routes are recomputed after each completed edit, not on every pointer move of a drag.
  const [dragging, setDragging] = useState(false);
  const routeSource = useRef(scenario);
  if (!dragging) routeSource.current = scenario;
  // A removed storey falls back to the ground floor.
  const activeFloor = floorsOf(scenario).some((f) => f.id === floorId) ? floorId : GROUND_ID;
  const view = useMemo(() => floorScenario(scenario, activeFloor), [scenario, activeFloor]);
  const multi = floorsOf(scenario).length > 1 || !!scenario.building?.connections.length;
  const building = useMemo(() => analyseBuildingEgress(routeSource.current, assumptions), [routeSource.current, assumptions]); // eslint-disable-line react-hooks/exhaustive-deps
  const egress = building.floors.get(activeFloor) ?? building.floors.get(GROUND_ID)!;
  const routeView = useMemo(() => floorScenario(routeSource.current, activeFloor), [routeSource.current, activeFloor]); // eslint-disable-line react-hooks/exhaustive-deps
  const setFloorId = (id: string) => { if (id !== activeFloor) { setFloorIdState(id); setPreview(null); } };
  // Edits from per-floor tools: applied to the active storey's view and written back.
  const updateView = (fn: (v: HabitatScenario) => HabitatScenario) => setScenario((s) => withFloorScenario(s, activeFloor, fn(floorScenario(s, activeFloor))));
  const flagged = useMemo(() => new Set(result && !stale ? result.audit.findings.filter((f) => f.severity === "error").flatMap((f) => f.affectedZoneIds) : []), [result, stale]);

  const persist = (next: HabitatScenario[]) => {
    const err = saveLayouts(next, localStorage, initialLibrary.kept);
    if (err) { setNotice(err); return false; }
    setLibrary(next);
    setNotice(undefined);
    return true;
  };
  const replaceScenario = (s: HabitatScenario) => {
    if (json !== baseline && !confirm(`Discard unsaved changes to “${scenario.name}”?`)) return false;
    setScenario(s);
    setFloorIdState(GROUND_ID);
    setBaseline(JSON.stringify(s));
    setUndoStack([]);
    setRedoStack([]);
    setPreview(null);
    setSelectedId(null);
    setHighlight({ ids: [], findingId: null });
    setResult(null);
    setRestored(results[s.id] ?? null);
    return true;
  };
  const save = () => {
    const s = { ...scenario, updatedAt: new Date().toISOString() };
    const next = library.map((l) => (l.id === s.id ? s : l));
    if (!persist(saved ? next : [...library, s])) return;
    setScenario(s); setBaseline(JSON.stringify(s));
    // M23: the current stress-test result is saved with the layout (its own key; layouts are untouched).
    const stress: SavedResults = { ...results };
    if (latestStress.current) stress[s.id] = latestStress.current; else delete stress[s.id];
    setResults(stress);
    const err = saveResults(stress, [...library.map((l) => l.id), s.id]);
    if (err) setNotice(err);
  };
  const runAudit = () => {
    const at = json, k = auditKey, s = scenario;
    auditClient.current ??= new AuditClient();
    setAuditing(true);
    const a = assumptions;
    auditClient.current.run(s, new Date(), a !== ASSUMPTIONS ? a : undefined).then((o) => {
      if (o.kind === "superseded") return;
      setAuditing(false);
      setResult({ audit: o.result, json: at, key: k, assumptions: a, thresholds });
      if (o.fallbackReason) setNotice(`Audit ran on the main thread (${o.fallbackReason}).`);
    });
  };
  const setRect = (id: string, rect: Rect) => updateView((s) => ({ ...s, zones: s.zones.map((z) => (z.id === id ? { ...z, rect } : z)) }));
  // Every new edit clears redo, and any open preview (it was computed for the previous layout).
  const record = (e: UndoEntry) => { setUndoStack((st) => push(st, { e, floorId: activeFloor })); setRedoStack([]); setPreview(null); };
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
    if (!floorsOf(scenario).some((f) => f.id === top.floorId)) return;
    const v = floorScenario(scenario, top.floorId);
    const r = applyUndo(v, top.e);
    setTo((st) => push(st, { e: redoFor(v, top.e), floorId: top.floorId }));
    setScenario(withFloorScenario(scenario, top.floorId, r.scenario));
    setFloorIdState(top.floorId);
    setPreview(null);
    if (r.select !== undefined) { setSelectedId(r.select); setHighlight({ ids: [], findingId: null }); }
  };
  const undo = () => step(undoStack, setUndoStack, setRedoStack);
  const redo = () => step(redoStack, setRedoStack, setUndoStack);
  // Applying a suggestion: one undo step for all zones it changes; only ever on an explicit Apply.
  const applyRecommendation = (rec: Recommendation, next: HabitatScenario) => {
    record(snapshot(view, rec.zoneIds, `apply: ${rec.what}`));
    updateView(() => next);
    setSelectedId(rec.zoneIds[0] ?? null);
  };
  const setTrips = (trips: DailyTrip[] | undefined) => setScenario((s) => { const { dailyTrips: _old, ...rest } = s; return trips ? { ...rest, dailyTrips: trips } : rest; });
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
  const goToZone = (id: string | null) => { const f = id ? floorOfZone(scenario, id) : null; if (f) setFloorId(f); };
  const select = (id: string | null) => { goToZone(id); setSelectedId(id); if (!id || !highlight.ids.includes(id)) setHighlight({ ids: [], findingId: null }); };
  // Same function identity on every render, so the memoized route table is not re-rendered needlessly.
  const selectRef = useRef(select);
  selectRef.current = select;
  const stableSelect = useCallback((id: string | null) => selectRef.current(id), []);
  const showFinding = (f: Finding) => { goToZone(f.affectedZoneIds[0] ?? null); setHighlight({ ids: f.affectedZoneIds, findingId: f.id }); setSelectedId(f.affectedZoneIds[0] ?? null); };
  const floors = floorsOf(scenario);
  const ls = useLifeSupport(scenario, env.surroundings, env.hour, lifeLimits !== LIMITS_LS ? lifeLimits : undefined);
  // M13: an open mission drives the 3D view (its destination, clock, life support, events); otherwise the
  // M12 sandbox does. While the sandbox runs, its clock drives the time of day; paused, the slider moves it.
  const mission = useMission();
  const mLs = mission.active?.state.ls ?? null;
  const envNow = mission.active ? { surroundings: mission.active.destination, hour: mLs ? hourOf(mLs) : env.hour } : { surroundings: env.surroundings, hour: ls.running ? ls.hour : env.hour };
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

  const tabBar = (
    <div className="tabs" role="tablist" aria-label="Right panel">
      {(["audit", "optimize", "life", "mission"] as const).map((t, i, all) => (
        <button key={t} role="tab" id={`tab-${t}`} aria-selected={tab === t} className={`tab${tab === t ? " active" : ""}`} onClick={() => { setTab(t); setPreview(null); }}
          onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const n = all[(i + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length]; setTab(n); setPreview(null); document.getElementById(`tab-${n}`)?.focus(); } }}
          tabIndex={tab === t ? 0 : -1}>{t === "audit" ? "Audit & routes" : t === "optimize" ? "Optimize" : t === "life" ? `Life support${ls.status !== "nominal" ? " !" : ""}` : `Mission${mission.active && (mission.view?.status !== "nominal" || mission.active.state.fire?.active) ? " !" : ""}`}</button>
      ))}
    </div>
  );

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="logo" aria-hidden>◎</span><div><div className="brand-name">ORBITAL</div><div className="brand-sub">Habitat Layout Creator</div></div></div>
        <div className="current">
          <span className="current-name">{scenario.name || "Untitled"}</span>
          <span className={`save-state ${dirty ? "dirty" : ""}`}>{!saved ? "Not saved" : dirty ? "Unsaved changes" : "Saved"}</span>
        </div>
        <div className="actions">
          <button className="btn ghost" onClick={() => replaceScenario(blankScenario())}>New</button>
          <button className="btn ghost" onClick={() => replaceScenario(demoScenario())} title="Replace the canvas with the demo layout (contains intentional issues)">Load demo</button>
          <button className="btn" onClick={() => setLibOpen(true)}>Layouts ({library.length})</button>
          <button className={`btn${sameAsDefaults(thresholds) ? "" : " active"}`} onClick={() => setThrOpen(true)} title="View and edit the safety thresholds (prototype assumptions)">Thresholds{sameAsDefaults(thresholds) ? "" : " · custom"}</button>
          <button className="btn" onClick={save} disabled={!dirty}>Save</button>
          <button className="btn primary" onClick={runAudit} aria-busy={auditing}>{auditing ? "Auditing…" : "Run habitat audit"}</button>
        </div>
      </header>
      {notice && <div className="warn-box banner" role="alert">{notice} <button className="btn small" onClick={() => setNotice(undefined)}>Dismiss</button></div>}

      <main className="workspace">
        <ScenarioPanel scenario={view} onChange={(v) => updateView(() => v)} onAddZone={add} canAdd={canAdd} selectedId={selectedId} onRectChange={setRect} onDelete={deleteZone} storeyName={multi ? floorInfo(scenario, activeFloor).name : undefined} />
        <section className="stage" aria-label="Habitat editor">
          <div className="stage-bar">
            <div className="view-toggle" role="group" aria-label="View">
              {(["2d", "3d"] as const).map((v) => (
                <button key={v} className={`btn small${viewMode === v ? " active" : ""}`} aria-pressed={viewMode === v} onClick={() => { setViewMode(v); if (v === "3d") setOpened3d(true); }}>{v === "2d" ? "2D plan" : "3D view"}</button>
              ))}
            </div>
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
              <button className="btn small" onClick={() => setFloorsOpen(true)} title="Add, rename and compare storeys; stairs, elevators, ladders and utility shafts">{multi ? `Floors (${floors.length})…` : "+ Floors…"}</button>
            </div>
            <label className="toggle"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap to 0.5 m grid</label>
            <label className="toggle"><input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} /> Show egress routes</label>
            <span className="legend"><span className="lg-route" /> Clear route <span className="lg-route restricted" /> Narrow route <span className="lg-bottleneck" /> Bottleneck (&lt; 1 m) <span className="lg-door" /> Door <span className="lg-clear" /> Exit keep-clear</span>
            <span className="legend right">{dragging ? "Routes update when you release" : `${egress.reachable.size}/${view.zones.length} zones reach an exit${multi ? (activeFloor === GROUND_ID ? "" : " via stairs/ladders") : ""}`}</span>
          </div>
          <div className="canvas-wrap">
            {view.zones.length === 0 && <div className="canvas-empty">{multi ? `${floorInfo(scenario, activeFloor).name} is empty.` : "Empty habitat."} Add zones from the palette on the left.</div>}
            <div className="canvas-2d" hidden={viewMode !== "2d"}>
              <HabitatCanvas assumptions={assumptions} scenario={view} connections={connectionsOn(scenario, activeFloor)} selectedId={selectedId} highlightIds={highlight.ids} flaggedIds={flagged} egress={egress} showRoutes={showRoutes && !dragging} preview={dragging ? null : preview} snap={snap} onDragActive={setDragging} onSelect={select} onRectChange={setRect} onRecordRect={recordRect} onDelete={deleteZone} />
            </div>
            {opened3d && (
              <Suspense fallback={<p className="view3d-loading" role="status">Loading 3D view…</p>}>
                <Habitat3DView visible={viewMode === "3d"} scenario={routeSource.current} building={building} floorId={activeFloor} onFloor={setFloorId} findings={result && !stale ? result.audit.findings : undefined}
                  selectedId={selectedId} preview={preview} onSelect={stableSelect} env={envNow} onEnv={changeEnv} life={life} onEquipment={onEquipment} mission={missionInfo} immersive={immersive} onCommand={onCommand} />
              </Suspense>
            )}
          </div>
        </section>
        <div className="right-col">
        {tabBar}
        {/* Both panels stay mounted (the inactive one is hidden), so switching tabs never cancels a running
            search or loses suggestions, progress or the apply history. */}
        {multi ? (
          // shortcut: the optimizer models one floor with its exterior exit; on multi-storey layouts it would ignore stairs,
          // shafts and other storeys, so it is not offered rather than giving wrong suggestions. Upgrade with portal-aware metrics.
          <section className="panel right" hidden={tab !== "optimize"} aria-label="Optimize">
            <h2>Optimize</h2>
            <p className="empty">The layout optimizer works on single-storey layouts in this version. This layout has {floors.length} storeys{scenario.building?.connections.length ? " and vertical connections" : ""}, which the optimizer does not model yet, so it is turned off here rather than giving suggestions that ignore stairs and other storeys.</p>
            <p className="hint">The audit, evacuation routes and 3D view cover every storey. To optimize one storey's room arrangement, duplicate the layout and remove the other storeys and connections in Floors….</p>
          </section>
        ) : (
          <OptimizePanel onSummary={setOptSummary} assumptions={assumptions} visible={tab === "optimize"} scenario={routeSource.current} dragging={dragging} previewId={preview?.recId ?? null} onPreview={setPreview} onApply={applyRecommendation} onTripsChange={setTrips}
            onOpenAlternative={(alt) => replaceScenario(asNewLayout(alt, newId(), new Date().toISOString()))} />
        )}
        <LifeSupportPanel hidden={tab !== "life"} ls={ls} env={env.surroundings} />
        <MissionPanel snapshot={missionSnapshot} hidden={tab !== "mission"} mission={mission} layout={scenario} onOpenLayout={(s) => replaceScenario(s)} onLocate={(id) => { goToZone(id); setSelectedId(id); }} />
        <ResultsPanel hidden={tab !== "audit"} routes={<RouteAnalysis assumptions={assumptions} scenario={routeView} egress={egress} dragging={dragging} selectedId={selectedId} onSelect={stableSelect} />} stress={<StressTestPanel saved={restored} onResult={(s, k) => { setStressSummary(s); latestStress.current = s && k ? { key: k, result: s.result } : null; }} config={stressConfig} limits={lifeLimits !== LIMITS_LS ? lifeLimits : undefined} assumptions={assumptions !== ASSUMPTIONS ? assumptions : undefined} layout={routeSource.current} destination={env.surroundings} onHighlight={(ids) => setHighlight({ ids, findingId: null })} onSelect={stableSelect} />} assumptions={(result?.assumptions as typeof assumptions | undefined) ?? assumptions} onEditThresholds={() => setThrOpen(true)} onExport={exportReport} result={result?.audit ?? null} stale={stale} onRun={runAudit} onFinding={showFinding} activeFindingId={highlight.findingId} />
        </div>
      </main>

      <FloorsDialog open={floorsOpen} onClose={() => setFloorsOpen(false)} scenario={scenario} egress={building} floorId={activeFloor}
        onChange={(s) => { setScenario(s); setPreview(null); }} onGoTo={(id) => { setFloorId(id); setSelectedId(null); }}
        onLoadDemo={() => { if (replaceScenario(demoBuilding())) setFloorsOpen(false); }} />
      <ThresholdsDialog open={thrOpen} thresholds={thresholds} onClose={() => setThrOpen(false)} onSave={saveThr} />
      <LibraryDialog open={libOpen} onClose={() => setLibOpen(false)} layouts={library} currentId={scenario.id} warning={notice}
        onOpen={(s) => { if (replaceScenario(s)) setLibOpen(false); }}
        onDuplicate={(s) => { const now = new Date().toISOString(); const copy = { ...s, id: newId(), name: withSuffix(s.name, " (copy)"), createdAt: now, updatedAt: now }; if (persist([...library, copy]) && replaceScenario(copy)) setLibOpen(false); }}
        onRename={(id, name) => { persist(library.map((l) => (l.id === id ? { ...l, name } : l))); if (id === scenario.id) { setScenario((s) => ({ ...s, name })); setBaseline((b) => JSON.stringify({ ...JSON.parse(b), name })); } }}
        onDelete={(id) => persist(library.filter((l) => l.id !== id))}
        onImport={(added) => persist([...library, ...added])} />
    </div>
  );
}
