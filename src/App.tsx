import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from "react";
import { HabitatCanvas } from "./components/HabitatCanvas";
import { LibraryDialog } from "./components/LibraryDialog";
import { OptimizePanel, type PreviewData } from "./components/OptimizePanel";
import { ResultsPanel } from "./components/ResultsPanel";
import { RouteAnalysis } from "./components/RouteAnalysis";
import { ScenarioPanel } from "./components/ScenarioPanel";
import { audit } from "./domain/audit";
import { analyseEgress } from "./domain/egress";
import { demoScenario } from "./domain/sample";
import type { AuditResult, DailyTrip, Finding, HabitatScenario, Rect, ZoneType } from "./domain/types";
import { addZone, blankScenario, newId } from "./scenarioOps";
import { LIMITS, withSuffix } from "./domain/validate";
import { loadLayouts, saveLayouts } from "./storage";
import { applyUndo, pushUndo, redoFor, snapshot, undoLabel, type UndoEntry } from "./undo";
import type { Recommendation } from "./optimize/explain";
import { asNewLayout } from "./optimize/alternatives";

const initialLibrary = loadLayouts();
// Three.js loads only when the 3D view is first opened (separate chunk); 2D users never download it.
const Habitat3DView = lazy(() => import("./view3d/Habitat3DView"));

export function App() {
  const [scenario, setScenario] = useState<HabitatScenario>(() => demoScenario());
  const [library, setLibrary] = useState(initialLibrary.scenarios);
  const [notice, setNotice] = useState<string | undefined>(initialLibrary.warning);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [highlight, setHighlight] = useState<{ ids: string[]; findingId: string | null }>({ ids: [], findingId: null });
  const [result, setResult] = useState<{ audit: AuditResult; json: string } | null>(null);
  const [showRoutes, setShowRoutes] = useState(true);
  const [snap, setSnap] = useState(true);
  const [libOpen, setLibOpen] = useState(false);
  const [undoStack, setUndoStack] = useState<UndoEntry[]>([]);
  const [redoStack, setRedoStack] = useState<UndoEntry[]>([]);
  const [tab, setTab] = useState<"audit" | "optimize">("audit");
  const [preview, setPreview] = useState<PreviewData | null>(null);
  // 2D is the editor and the default; the 3D view is read-only and mounted the first time it is opened.
  const [viewMode, setViewMode] = useState<"2d" | "3d">("2d");
  const [opened3d, setOpened3d] = useState(false);
  // JSON of the scenario as last loaded or saved; differs once the user edits.
  const [baseline, setBaseline] = useState(() => JSON.stringify(scenario));

  const json = JSON.stringify(scenario);
  const saved = library.find((l) => l.id === scenario.id);
  const dirty = !saved || JSON.stringify(saved) !== json;
  const stale = !!result && result.json !== json;
  // Routes are recomputed after each completed edit, not on every pointer move of a drag.
  const [dragging, setDragging] = useState(false);
  const routeSource = useRef(scenario);
  if (!dragging) routeSource.current = scenario;
  const egress = useMemo(() => analyseEgress(routeSource.current), [routeSource.current]);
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
  const runAudit = () => setResult({ audit: audit(scenario), json });
  const setRect = (id: string, rect: Rect) => setScenario((s) => ({ ...s, zones: s.zones.map((z) => (z.id === id ? { ...z, rect } : z)) }));
  // Every new edit clears redo, and any open preview (it was computed for the previous layout).
  const record = (e: UndoEntry) => { setUndoStack((st) => pushUndo(st, e)); setRedoStack([]); setPreview(null); };
  const deleteZone = (id: string) => {
    const index = scenario.zones.findIndex((z) => z.id === id);
    if (index === -1) return;
    record({ kind: "delete", zone: scenario.zones[index], index });
    setScenario((s) => ({ ...s, zones: s.zones.filter((z) => z.id !== id) }));
    setSelectedId(null);
  };
  const canAdd = scenario.zones.length < LIMITS.zones;
  const add = (t: ZoneType) => {
    if (!canAdd) return;
    const r = addZone(scenario, t);
    record({ kind: "add", zoneId: r.id, name: r.scenario.zones.at(-1)!.name });
    setScenario(r.scenario);
    setSelectedId(r.id);
  };
  const recordRect = (id: string, before: Rect) => record({ kind: "rect", zoneId: id, name: scenario.zones.find((z) => z.id === id)?.name ?? "zone", rect: before });
  const undo = () => {
    const e = undoStack.at(-1);
    if (!e) return;
    const r = applyUndo(scenario, e);
    setRedoStack((st) => pushUndo(st, redoFor(scenario, e)));
    setScenario(r.scenario);
    setUndoStack((st) => st.slice(0, -1));
    setPreview(null);
    if (r.select !== undefined) { setSelectedId(r.select); setHighlight({ ids: [], findingId: null }); }
  };
  const redo = () => {
    const e = redoStack.at(-1);
    if (!e) return;
    const r = applyUndo(scenario, e);
    setUndoStack((st) => pushUndo(st, redoFor(scenario, e)));
    setScenario(r.scenario);
    setRedoStack((st) => st.slice(0, -1));
    setPreview(null);
    if (r.select !== undefined) { setSelectedId(r.select); setHighlight({ ids: [], findingId: null }); }
  };
  // Applying a suggestion: one undo step for all zones it changes; only ever on an explicit Apply.
  const applyRecommendation = (rec: Recommendation, next: HabitatScenario) => {
    record(snapshot(scenario, rec.zoneIds, `apply: ${rec.what}`));
    setScenario(next);
    setSelectedId(rec.zoneIds[0] ?? null);
  };
  const setTrips = (trips: DailyTrip[] | undefined) => setScenario((s) => { const { dailyTrips: _old, ...rest } = s; return trips ? { ...rest, dailyTrips: trips } : rest; });
  // Cmd+Z / Ctrl+Z undo; Cmd+Shift+Z / Ctrl+Shift+Z / Ctrl+Y redo; Escape closes a preview.
  // Text fields keep their native undo; nothing fires while a dialog is open.
  const keys = useRef({ undo, redo, closePreview: () => setPreview(null) });
  keys.current = { undo, redo, closePreview: () => setPreview(null) };
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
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
  const select = (id: string | null) => { setSelectedId(id); if (!id || !highlight.ids.includes(id)) setHighlight({ ids: [], findingId: null }); };
  // Same function identity on every render, so the memoized route table is not re-rendered needlessly.
  const selectRef = useRef(select);
  selectRef.current = select;
  const stableSelect = useCallback((id: string | null) => selectRef.current(id), []);
  const showFinding = (f: Finding) => { setHighlight({ ids: f.affectedZoneIds, findingId: f.id }); setSelectedId(f.affectedZoneIds[0] ?? null); };

  const tabBar = (
    <div className="tabs" role="tablist" aria-label="Right panel">
      {(["audit", "optimize"] as const).map((t) => (
        <button key={t} role="tab" id={`tab-${t}`} aria-selected={tab === t} className={`tab${tab === t ? " active" : ""}`} onClick={() => { setTab(t); setPreview(null); }}
          onKeyDown={(e) => { if (e.key === "ArrowRight" || e.key === "ArrowLeft") { const n = t === "audit" ? "optimize" : "audit"; setTab(n); setPreview(null); document.getElementById(`tab-${n}`)?.focus(); } }}
          tabIndex={tab === t ? 0 : -1}>{t === "audit" ? "Audit & routes" : "Optimize"}</button>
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
          <button className="btn" onClick={save} disabled={!dirty}>Save</button>
          <button className="btn primary" onClick={runAudit}>Run habitat audit</button>
        </div>
      </header>
      {notice && <div className="warn-box banner" role="alert">{notice} <button className="btn small" onClick={() => setNotice(undefined)}>Dismiss</button></div>}

      <main className="workspace">
        <ScenarioPanel scenario={scenario} onChange={setScenario} onAddZone={add} canAdd={canAdd} selectedId={selectedId} onRectChange={setRect} onDelete={deleteZone} />
        <section className="stage" aria-label="Habitat editor">
          <div className="stage-bar">
            <div className="view-toggle" role="group" aria-label="View">
              {(["2d", "3d"] as const).map((v) => (
                <button key={v} className={`btn small${viewMode === v ? " active" : ""}`} aria-pressed={viewMode === v} onClick={() => { setViewMode(v); if (v === "3d") setOpened3d(true); }}>{v === "2d" ? "2D plan" : "3D view"}</button>
              ))}
            </div>
            <button className="btn small" onClick={undo} disabled={!undoStack.length} aria-keyshortcuts="Meta+Z Control+Z"
              title={undoStack.length ? `${undoLabel(undoStack.at(-1)!)} (⌘Z / Ctrl+Z)` : "Nothing to undo"}>↶ Undo</button>
            <button className="btn small" onClick={redo} disabled={!redoStack.length} aria-keyshortcuts="Meta+Shift+Z Control+Shift+Z Control+Y"
              title={redoStack.length ? `Redo ${undoLabel(redoStack.at(-1)!).replace(/^Undo /, "")} (⌘⇧Z / Ctrl+Y)` : "Nothing to redo"}>↷ Redo</button>
            <label className="toggle"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap to 0.5 m grid</label>
            <label className="toggle"><input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} /> Show egress routes</label>
            <span className="legend"><span className="lg-route" /> Clear route <span className="lg-route restricted" /> Narrow route <span className="lg-bottleneck" /> Bottleneck (&lt; 1 m) <span className="lg-door" /> Door <span className="lg-clear" /> Exit keep-clear</span>
            <span className="legend right">{dragging ? "Routes update when you release" : `${egress.reachable.size}/${scenario.zones.length} zones reach an exit`}</span>
          </div>
          <div className="canvas-wrap">
            {scenario.zones.length === 0 && <div className="canvas-empty">Empty habitat. Add zones from the palette on the left.</div>}
            <div className="canvas-2d" hidden={viewMode !== "2d"}>
              <HabitatCanvas scenario={scenario} selectedId={selectedId} highlightIds={highlight.ids} flaggedIds={flagged} egress={egress} showRoutes={showRoutes && !dragging} preview={dragging ? null : preview} snap={snap} onDragActive={setDragging} onSelect={select} onRectChange={setRect} onRecordRect={recordRect} onDelete={deleteZone} />
            </div>
            {opened3d && (
              <Suspense fallback={<p className="view3d-loading" role="status">Loading 3D view…</p>}>
                <Habitat3DView visible={viewMode === "3d"} scenario={routeSource.current} egress={egress} findings={result && !stale ? result.audit.findings : undefined}
                  selectedId={selectedId} preview={preview} onSelect={stableSelect} />
              </Suspense>
            )}
          </div>
        </section>
        <div className="right-col">
        {tabBar}
        {/* Both panels stay mounted (the inactive one is hidden), so switching tabs never cancels a running
            search or loses suggestions, progress or the apply history. */}
        <OptimizePanel visible={tab === "optimize"} scenario={routeSource.current} dragging={dragging} previewId={preview?.recId ?? null} onPreview={setPreview} onApply={applyRecommendation} onTripsChange={setTrips}
          onOpenAlternative={(alt) => replaceScenario(asNewLayout(alt, newId(), new Date().toISOString()))} />
        <ResultsPanel hidden={tab !== "audit"} routes={<RouteAnalysis scenario={routeSource.current} egress={egress} dragging={dragging} selectedId={selectedId} onSelect={stableSelect} />} result={result?.audit ?? null} stale={stale} onRun={runAudit} onFinding={showFinding} activeFindingId={highlight.findingId} />
        </div>
      </main>

      <LibraryDialog open={libOpen} onClose={() => setLibOpen(false)} layouts={library} currentId={scenario.id} warning={notice}
        onOpen={(s) => { if (replaceScenario(s)) setLibOpen(false); }}
        onDuplicate={(s) => { const now = new Date().toISOString(); const copy = { ...s, id: newId(), name: withSuffix(s.name, " (copy)"), createdAt: now, updatedAt: now }; if (persist([...library, copy]) && replaceScenario(copy)) setLibOpen(false); }}
        onRename={(id, name) => { persist(library.map((l) => (l.id === id ? { ...l, name } : l))); if (id === scenario.id) { setScenario((s) => ({ ...s, name })); setBaseline((b) => JSON.stringify({ ...JSON.parse(b), name })); } }}
        onDelete={(id) => persist(library.filter((l) => l.id !== id))}
        onImport={(added) => persist([...library, ...added])} />
    </div>
  );
}
