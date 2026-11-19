import { useEffect, useMemo, useRef, useState } from "react";
import { HabitatCanvas } from "./components/HabitatCanvas";
import { LibraryDialog } from "./components/LibraryDialog";
import { ResultsPanel } from "./components/ResultsPanel";
import { RouteAnalysis } from "./components/RouteAnalysis";
import { ScenarioPanel } from "./components/ScenarioPanel";
import { audit } from "./domain/audit";
import { analyseEgress } from "./domain/egress";
import { demoScenario } from "./domain/sample";
import type { AuditResult, Finding, HabitatScenario, Rect, ZoneType } from "./domain/types";
import { addZone, blankScenario, newId } from "./scenarioOps";
import { LIMITS, withSuffix } from "./domain/validate";
import { loadLayouts, saveLayouts } from "./storage";
import { applyUndo, pushUndo, undoLabel, type UndoEntry } from "./undo";

const initialLibrary = loadLayouts();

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
  const record = (e: UndoEntry) => setUndoStack((st) => pushUndo(st, e));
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
    setScenario(r.scenario);
    setUndoStack((st) => st.slice(0, -1));
    if (r.select !== undefined) { setSelectedId(r.select); setHighlight({ ids: [], findingId: null }); }
  };
  // Cmd+Z / Ctrl+Z. Text fields keep their native undo; nothing fires while a dialog is open.
  const undoRef = useRef(undo);
  undoRef.current = undo;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.shiftKey || e.altKey || e.key.toLowerCase() !== "z") return;
      const t = e.target as HTMLElement | null;
      if (t?.closest("input, textarea, select, [contenteditable='true']") || document.querySelector("dialog[open]")) return;
      e.preventDefault();
      undoRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);
  const select = (id: string | null) => { setSelectedId(id); if (!id || !highlight.ids.includes(id)) setHighlight({ ids: [], findingId: null }); };
  const showFinding = (f: Finding) => { setHighlight({ ids: f.affectedZoneIds, findingId: f.id }); setSelectedId(f.affectedZoneIds[0] ?? null); };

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
            <button className="btn small" onClick={undo} disabled={!undoStack.length} aria-keyshortcuts="Meta+Z Control+Z"
              title={undoStack.length ? `${undoLabel(undoStack.at(-1)!)} (⌘Z / Ctrl+Z)` : "Nothing to undo"}>↶ Undo</button>
            <label className="toggle"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap to 0.5 m grid</label>
            <label className="toggle"><input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} /> Show egress routes</label>
            <span className="legend"><span className="lg-route" /> Clear route <span className="lg-route restricted" /> Narrow route <span className="lg-bottleneck" /> Bottleneck (&lt; 1 m) <span className="lg-door" /> Door <span className="lg-clear" /> Exit keep-clear</span>
            <span className="legend right">{dragging ? "Routes update when you release" : `${egress.reachable.size}/${scenario.zones.length} zones reach an exit`}</span>
          </div>
          <div className="canvas-wrap">
            {scenario.zones.length === 0 && <div className="canvas-empty">Empty habitat. Add zones from the palette on the left.</div>}
            <HabitatCanvas scenario={scenario} selectedId={selectedId} highlightIds={highlight.ids} flaggedIds={flagged} egress={egress} showRoutes={showRoutes && !dragging} snap={snap} onDragActive={setDragging} onSelect={select} onRectChange={setRect} onRecordRect={recordRect} onDelete={deleteZone} />
          </div>
        </section>
        <ResultsPanel routes={<RouteAnalysis scenario={scenario} egress={egress} dragging={dragging} selectedId={selectedId} onSelect={select} />} result={result?.audit ?? null} stale={stale} onRun={runAudit} onFinding={showFinding} activeFindingId={highlight.findingId} />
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
