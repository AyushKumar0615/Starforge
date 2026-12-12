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
import { useLifeSupport } from "./sim/useLifeSupport";
import { MissionPanel } from "./components/MissionPanel";
import { DESTINATION_LABEL, habitatFor, missionClock, PHASE_LABEL } from "./mission/mission";
import { useMission } from "./mission/useMission";
import { hourOf, SYSTEM_LABEL } from "./sim/lifeSupport";
import type { Surroundings } from "./view3d/environment";
import { missionImmersive, sandboxImmersive } from "./view3d/immersiveInput";
import type { MissionAction } from "./mission/mission";
import { analyseBuildingEgress } from "./domain/buildingEgress";
import { demoBuilding, demoScenario } from "./domain/sample";
import type { AuditResult, DailyTrip, Finding, HabitatScenario, Rect, ZoneType } from "./domain/types";
import { addZone, blankScenario, newId } from "./scenarioOps";
import { LIMITS, withSuffix } from "./domain/validate";
import { loadLayouts, saveLayouts } from "./storage";
import { applyUndo, redoFor, snapshot, undoLabel, UNDO_LIMIT, type UndoEntry } from "./undo";
import type { Recommendation } from "./optimize/explain";
import { asNewLayout } from "./optimize/alternatives";

const initialLibrary = loadLayouts();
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
  const [result, setResult] = useState<{ audit: AuditResult; json: string } | null>(null);
  const [showRoutes, setShowRoutes] = useState(true);
  const [snap, setSnap] = useState(true);
  const [libOpen, setLibOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<FloorUndo[]>([]);
  const [redoStack, setRedoStack] = useState<FloorUndo[]>([]);
  const [tab, setTab] = useState<"audit" | "optimize" | "life" | "mission">("audit");
  // M12: one environment (surroundings, local time) shared by the 3D view and the life-support simulation.
  const [env, setEnv] = useState<{ surroundings: Surroundings; hour: number }>({ surroundings: "lunar", hour: 12 });
  const [preview, setPreview] = useState<PreviewData | null>(null);
  // The interactive 3D habitat is the default view; the 2D plan is the editor, one click away.
  // Both views render the same layout data, so edits in 2D and room selection in 3D stay in sync.
  const [viewMode, setViewMode] = useState<"2d" | "3d">("3d");
  const [opened3d, setOpened3d] = useState(true);
  // JSON of the scenario as last loaded or saved; differs once the user edits.
  const [baseline, setBaseline] = useState(() => JSON.stringify(scenario));
  // First-run "Start here" guide: opened after mount (never in server rendering), once per browser.
  const [guideOpen, setGuideOpen] = useState(false);
  useEffect(() => { if (!guideSeen()) setGuideOpen(true); }, []);
  const closeGuide = useCallback(() => { markGuideSeen(); setGuideOpen(false); }, []);

  const json = JSON.stringify(scenario);
  const saved = library.find((l) => l.id === scenario.id);
  const dirty = !saved || JSON.stringify(saved) !== json;
  const stale = !!result && result.json !== json;
  // Routes are recomputed after each completed edit, not on every pointer move of a drag.
  const [dragging, setDragging] = useState(false);
  const routeSource = useRef(scenario);
  if (!dragging) routeSource.current = scenario;
  // A removed storey falls back to the ground floor.
  const activeFloor = floorsOf(scenario).some((f) => f.id === floorId) ? floorId : GROUND_ID;
  const view = useMemo(() => floorScenario(scenario, activeFloor), [scenario, activeFloor]);
  const multi = floorsOf(scenario).length > 1 || !!scenario.building?.connections.length;
  const building = useMemo(() => analyseBuildingEgress(routeSource.current), [routeSource.current]);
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
    return true;
  };
  const save = () => {
    const s = { ...scenario, updatedAt: new Date().toISOString() };
    if (persist(saved ? library.map((l) => (l.id === s.id ? s : l)) : [...library, s])) { setScenario(s); setBaseline(JSON.stringify(s)); }
  };
  const runAudit = () => {
    const at = json, s = scenario;
    auditClient.current ??= new AuditClient();
    setAuditing(true);
    setTab("audit");
    auditClient.current.run(s).then((o) => {
      if (o.kind === "superseded") return;
      setAuditing(false);
      setResult({ audit: o.result, json: at });
      // The score sits below the route table; bring it into view so the result of the click is visible.
      setTimeout(() => document.querySelector('[aria-labelledby="tab-audit"] .status-card')?.scrollIntoView({ behavior: "smooth", block: "start" }), 50);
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
  const ls = useLifeSupport(scenario, env.surroundings, env.hour);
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

  const onGuideAction = (a: GuideAction) => {
    closeGuide();
    if (a === "edit2d") { setViewMode("2d"); return; }
    setViewMode("3d"); setOpened3d(true);
    if (a === "audit") runAudit();
    else if (a === "optimize") { setTab("optimize"); setPreview(null); }
    else if (a === "drill") {
      // The drill lives in the 3D toolbar; press it once the (lazy) 3D view is ready.
      let tries = 0;
      const press = () => {
        const b = [...document.querySelectorAll<HTMLButtonElement>(".evac-btn")].find((x) => x.offsetParent !== null);
        if (b) { if (b.getAttribute("aria-pressed") !== "true") b.click(); } else if (++tries < 40) setTimeout(press, 150);
      };
      setTimeout(press, 50);
    }
  };
  const TAB_HELP = {
    audit: "Safety check: exit routes for every room, then a scored audit of the whole layout.",
    optimize: "Suggested layout changes with measured before/after values. Nothing changes until you press Apply.",
    life: "Air, water and power for the crew over time. Press Run to start the simulation.",
    mission: "Fly a full simulated mission with a copy of this layout, including an emergency you choose.",
  } as const;
  const tabBar = (
    <div className="tabs" role="tablist" aria-label="Right panel">
      {(["audit", "optimize", "life", "mission"] as const).map((t, i, all) => (
        <button key={t} role="tab" id={`tab-${t}`} aria-selected={tab === t} className={`tab${tab === t ? " active" : ""}`} onClick={() => { setTab(t); setPreview(null); }}
          onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const n = all[(i + (e.key === "ArrowRight" ? 1 : all.length - 1)) % all.length]; setTab(n); setPreview(null); document.getElementById(`tab-${n}`)?.focus(); } }}
          tabIndex={tab === t ? 0 : -1} title={TAB_HELP[t]}>{t === "audit" ? "Audit & routes" : t === "optimize" ? "Optimize" : t === "life" ? `Life support${ls.status !== "nominal" ? " !" : ""}` : `Mission${mission.active && (mission.view?.status !== "nominal" || mission.active.state.fire?.active) ? " !" : ""}`}</button>
      ))}
    </div>
  );
  const tabIntro = <p className="tab-intro">{TAB_HELP[tab]}</p>;

  return (
    <div className="app">
      <header className="topbar">
        <div className="brand"><span className="logo" aria-hidden>◎</span><div><div className="brand-name">HABITERRA</div><div className="brand-sub">Designing Humanity Beyond Earth</div></div></div>
        <div className="current">
          <span className="current-name">{scenario.name || "Untitled"}</span>
          <span className={`save-state ${dirty ? "dirty" : ""}`}>{!saved ? "Not saved" : dirty ? "Unsaved changes" : "Saved"}</span>
        </div>
        <div className="actions">
          <button className="btn ghost guide-btn" onClick={() => setGuideOpen(true)} title="Quick tour and plain-language glossary">? Guide</button>
          <button className="btn ghost" onClick={() => replaceScenario(blankScenario())}>New</button>
          <button className="btn ghost" onClick={() => replaceScenario(demoScenario())} title="Replace the canvas with the demo layout (contains intentional issues)">Load demo</button>
          <button className="btn" onClick={() => setLibOpen(true)}>Layouts ({library.length})</button>
          <button className="btn" onClick={save} disabled={!dirty}>Save</button>
          <button className="btn primary" onClick={runAudit} aria-busy={auditing}>{auditing ? "Auditing…" : "Run habitat audit"}</button>
        </div>
      </header>
      {notice && <div className="warn-box banner" role="alert">{notice} <button className="btn small" onClick={() => setNotice(undefined)}>Dismiss</button></div>}

      <main className="workspace">
        <ScenarioPanel scenario={view} onChange={(v) => updateView(() => v)} onAddZone={add} canAdd={canAdd} selectedId={selectedId} onRectChange={setRect} onDelete={deleteZone} storeyName={multi ? floorInfo(scenario, activeFloor).name : undefined} onLoadExample={(x) => { replaceScenario(x); }} />
        <section className="stage" aria-label="Habitat editor">
          <div className="stage-bar">
            <div className="view-toggle" role="group" aria-label="View">
              {(["2d", "3d"] as const).map((v) => (
                <button key={v} className={`btn small${viewMode === v ? " active" : ""}`} aria-pressed={viewMode === v} onClick={() => { setViewMode(v); if (v === "3d") setOpened3d(true); }}>{v === "2d" ? "2D plan editor" : "3D habitat"}</button>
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
            {viewMode === "2d" && <label className="toggle"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap to 0.5 m grid</label>}
            <label className="toggle"><input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} /> Show exit routes</label>
            {viewMode === "2d" && <span className="legend"><span className="lg-route" /> Clear route <span className="lg-route restricted" /> Narrow route <span className="lg-bottleneck" /> Bottleneck (&lt; 1 m) <span className="lg-door" /> Door <span className="lg-clear" /> Exit keep-clear</span>}
            <span className="legend right">{dragging ? "Routes update when you release" : `${egress.reachable.size}/${view.zones.length} rooms reach an exit${multi ? (activeFloor === GROUND_ID ? "" : " via stairs/ladders") : ""}`}</span>
          </div>
          <div className="canvas-wrap">
            {view.zones.length === 0 && <div className="canvas-empty">{multi ? `${floorInfo(scenario, activeFloor).name} is empty.` : "Empty habitat."} Add zones from the palette on the left.</div>}
            <div className="canvas-2d" hidden={viewMode !== "2d"}>
              <HabitatCanvas scenario={view} connections={connectionsOn(scenario, activeFloor)} selectedId={selectedId} highlightIds={highlight.ids} flaggedIds={flagged} egress={egress} showRoutes={showRoutes && !dragging} preview={dragging ? null : preview} snap={snap} onDragActive={setDragging} onSelect={select} onRectChange={setRect} onRecordRect={recordRect} onDelete={deleteZone} />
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
        {tabIntro}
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
          <OptimizePanel visible={tab === "optimize"} scenario={routeSource.current} dragging={dragging} previewId={preview?.recId ?? null} onPreview={setPreview} onApply={applyRecommendation} onTripsChange={setTrips}
            onOpenAlternative={(alt) => replaceScenario(asNewLayout(alt, newId(), new Date().toISOString()))} />
        )}
        <LifeSupportPanel hidden={tab !== "life"} ls={ls} env={env.surroundings} />
        <MissionPanel hidden={tab !== "mission"} mission={mission} layout={scenario} onOpenLayout={(s) => replaceScenario(s)} onLocate={(id) => { goToZone(id); setSelectedId(id); }} />
        <ResultsPanel hidden={tab !== "audit"} routes={<RouteAnalysis scenario={routeView} egress={egress} dragging={dragging} selectedId={selectedId} onSelect={stableSelect} />} result={result?.audit ?? null} stale={stale} onRun={runAudit} onFinding={showFinding} activeFindingId={highlight.findingId} layoutId={scenario.id} zoneName={(id) => allZones(scenario).find((z) => z.id === id)?.name ?? id} />
        </div>
      </main>

      <GuideDialog open={guideOpen} onClose={closeGuide} onAction={onGuideAction} />
      <FloorsDialog open={floorsOpen} onClose={() => setFloorsOpen(false)} scenario={scenario} egress={building} floorId={activeFloor}
        onChange={(s) => { setScenario(s); setPreview(null); }} onGoTo={(id) => { setFloorId(id); setSelectedId(null); }}
        onLoadDemo={() => { if (replaceScenario(demoBuilding())) setFloorsOpen(false); }} />
      <LibraryDialog open={libOpen} onClose={() => setLibOpen(false)} layouts={library} currentId={scenario.id} warning={notice}
        onOpen={(s) => { if (replaceScenario(s)) setLibOpen(false); }}
        onDuplicate={(s) => { const now = new Date().toISOString(); const copy = { ...s, id: newId(), name: withSuffix(s.name, " (copy)"), createdAt: now, updatedAt: now }; if (persist([...library, copy]) && replaceScenario(copy)) setLibOpen(false); }}
        onRename={(id, name) => { persist(library.map((l) => (l.id === id ? { ...l, name } : l))); if (id === scenario.id) { setScenario((s) => ({ ...s, name })); setBaseline((b) => JSON.stringify({ ...JSON.parse(b), name })); } }}
        onDelete={(id) => persist(library.filter((l) => l.id !== id))}
        onImport={(added) => persist([...library, ...added])} />
    </div>
  );
}
