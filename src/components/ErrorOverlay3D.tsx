// Red layer over the 3D viewport while the current layout has errors: invalid layout data, or
// error-severity findings from a live background audit of what is on screen. It clears by itself once
// the layout is fixed. The tint ignores the pointer (the model stays usable); only the label is clickable.
import { useEffect, useRef, useState } from "react";
import { AuditClient } from "../audit/auditClient";
import type { Assumptions } from "../domain/assumptions";
import type { Finding, HabitatScenario } from "../domain/types";
import { scenarioProblems } from "../domain/validate";
import "./errorOverlay.css";

export type LiveErrors = { problems: string[]; findings: Finding[] };
const NONE: LiveErrors = { problems: [], findings: [] };
export const LIVE_CHECK_DELAY_MS = 400;

/** Errors of the layout, re-checked shortly after each edit (paused while dragging). */
export function useLiveErrors(project: HabitatScenario, assumptions: Assumptions | undefined, paused: boolean, override?: Finding[] | null): LiveErrors {
  const [live, setLive] = useState<LiveErrors>(NONE);
  const client = useRef<AuditClient | null>(null);
  useEffect(() => () => client.current?.dispose(), []);
  useEffect(() => {
    if (paused || override) return;
    let cancelled = false;
    const t = setTimeout(() => {
      const problems = scenarioProblems(project);
      if (problems.length) { setLive({ problems, findings: [] }); return; }
      client.current ??= new AuditClient();
      client.current.run(project, new Date(), assumptions).then((o) => {
        if (cancelled || o.kind !== "done") return;
        setLive({ problems: [], findings: o.result.findings.filter((f) => f.severity === "error") });
      }).catch(() => { if (!cancelled) setLive(NONE); });
    }, LIVE_CHECK_DELAY_MS);
    return () => { cancelled = true; clearTimeout(t); };
  }, [project, assumptions, paused, override]);
  return override ? { problems: [], findings: override.filter((f) => f.severity === "error") } : live;
}

export function ErrorOverlay3D({ errors, onOpen }: { errors: LiveErrors; onOpen: () => void }) {
  const count = errors.problems.length + errors.findings.length;
  if (!count) return null;
  const label = errors.problems.length ? "Invalid layout" : count === 1 ? errors.findings[0].title : `${count} errors`;
  return (
    <div className="error-overlay-3d" data-testid="error-overlay-3d">
      <div className="error-overlay-anchor">
        <button className="error-overlay-label" onClick={onOpen} title="Show the errors and fixes in the right panel">⚠ {label}</button>
      </div>
    </div>
  );
}

/** The live errors in the right sidebar, each with Fix (a verified automatic change) or Show (jump + tip). */
export function LiveErrorsPanel({ errors, onFix, onShow }: { errors: LiveErrors; onFix: (f: Finding) => boolean; onShow: (f: Finding) => void }) {
  const [manual, setManual] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState<string | null>(null);
  const count = errors.problems.length + errors.findings.length;
  if (!count) return null;
  const fix = (f: Finding) => {
    setBusy(f.id);
    // Let the button show "Fixing…" before the (synchronous) search for a fix runs.
    setTimeout(() => {
      const ok = onFix(f);
      setBusy(null);
      if (!ok) { setManual((m) => new Set(m).add(f.id)); onShow(f); }
    }, 0);
  };
  return (
    <section className="live-errors" id="live-errors" aria-label="Errors to fix">
      <h3>⚠ {count} error{count === 1 ? "" : "s"} to fix</h3>
      <ul>
        {errors.problems.map((p, i) => <li key={`p${i}`} className="live-error"><span className="live-error-title">{p}</span></li>)}
        {errors.findings.map((f) => (
          <li key={f.id} className="live-error">
            <button className="linklike live-error-title" onClick={() => onShow(f)} title="Show it in the layout">{f.title}</button>
            <span className="live-error-tip" title={f.recommendation}>{manual.has(f.id) ? "Fix by hand: " : ""}{f.recommendation}</span>
            <span className="live-error-actions">
              {!manual.has(f.id) && <button className="btn small primary" disabled={busy !== null} onClick={() => fix(f)}>{busy === f.id ? "Fixing…" : "Fix"}</button>}
              <button className="btn small" onClick={() => onShow(f)}>Show</button>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}
