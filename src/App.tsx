import { useMemo, useState } from "react";
import { HabitatCanvas } from "./components/HabitatCanvas";
import { LibraryDialog } from "./components/LibraryDialog";
import { ResultsPanel } from "./components/ResultsPanel";
import { ScenarioPanel } from "./components/ScenarioPanel";
import { audit } from "./domain/audit";
import { analyseEgress } from "./domain/egress";
import { demoScenario } from "./domain/sample";
import type { AuditResult, Finding, HabitatScenario, Rect, ZoneType } from "./domain/types";
import { addZone, blankScenario, newId } from "./scenarioOps";
import { loadLayouts, saveLayouts } from "./storage";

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
  // JSON of the scenario as last loaded or saved; differs once the user edits.
  const [baseline, setBaseline] = useState(() => JSON.stringify(scenario));

  const json = JSON.stringify(scenario);
  const saved = library.find((l) => l.id === scenario.id);
  const dirty = !saved || JSON.stringify(saved) !== json;
  const stale = !!result && result.json !== json;
  const egress = useMemo(() => analyseEgress(scenario), [scenario]);
  const flagged = useMemo(() => new Set(result && !stale ? result.audit.findings.filter((f) => f.severity === "error").flatMap((f) => f.affectedZoneIds) : []), [result, stale]);

  const persist = (next: HabitatScenario[]) => {
    const err = saveLayouts(next);
    if (err) { setNotice(err); return false; }
    setLibrary(next);
    setNotice(undefined);
    return true;
  };
  const replaceScenario = (s: HabitatScenario) => {
    if (json !== baseline && !confirm(`Discard unsaved changes to “${scenario.name}”?`)) return false;
    setScenario(s);
    setBaseline(JSON.stringify(s));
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
  const deleteZone = (id: string) => { setScenario((s) => ({ ...s, zones: s.zones.filter((z) => z.id !== id) })); setSelectedId(null); };
  const add = (t: ZoneType) => { const r = addZone(scenario, t); setScenario(r.scenario); setSelectedId(r.id); };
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
        <ScenarioPanel scenario={scenario} onChange={setScenario} onAddZone={add} selectedId={selectedId} onRectChange={setRect} onDelete={deleteZone} />
        <section className="stage" aria-label="Habitat editor">
          <div className="stage-bar">
            <label className="toggle"><input type="checkbox" checked={snap} onChange={(e) => setSnap(e.target.checked)} /> Snap to 0.5 m grid</label>
            <label className="toggle"><input type="checkbox" checked={showRoutes} onChange={(e) => setShowRoutes(e.target.checked)} /> Show egress routes</label>
            <span className="legend"><span className="lg-route" /> Route to exit (simplified 1 m-wide grid model) <span className="lg-clear" /> Exit keep-clear</span>
            <span className="legend right">{egress.reachable.size}/{scenario.zones.length} zones reach an exit</span>
          </div>
          <div className="canvas-wrap">
            {scenario.zones.length === 0 && <div className="canvas-empty">Empty habitat. Add zones from the palette on the left.</div>}
            <HabitatCanvas scenario={scenario} selectedId={selectedId} highlightIds={highlight.ids} flaggedIds={flagged} egress={egress} showRoutes={showRoutes} snap={snap} onSelect={select} onRectChange={setRect} onDelete={deleteZone} />
          </div>
        </section>
        <ResultsPanel result={result?.audit ?? null} stale={stale} onRun={runAudit} onFinding={showFinding} activeFindingId={highlight.findingId} />
      </main>

      <LibraryDialog open={libOpen} onClose={() => setLibOpen(false)} layouts={library} currentId={scenario.id} warning={notice}
        onOpen={(s) => { if (replaceScenario(s)) setLibOpen(false); }}
        onDuplicate={(s) => { const now = new Date().toISOString(); const copy = { ...s, id: newId(), name: `${s.name} (copy)`, createdAt: now, updatedAt: now }; if (persist([...library, copy]) && replaceScenario(copy)) setLibOpen(false); }}
        onRename={(id, name) => { persist(library.map((l) => (l.id === id ? { ...l, name } : l))); if (id === scenario.id) { setScenario((s) => ({ ...s, name })); setBaseline((b) => JSON.stringify({ ...JSON.parse(b), name })); } }}
        onDelete={(id) => persist(library.filter((l) => l.id !== id))} />
    </div>
  );
}
