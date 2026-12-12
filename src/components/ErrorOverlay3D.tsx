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

export function ErrorOverlay3D({ errors, onFinding }: { errors: LiveErrors; onFinding: (f: Finding) => void }) {
  const [open, setOpen] = useState(false);
  const count = errors.problems.length + errors.findings.length;
  useEffect(() => { if (!count) setOpen(false); }, [count]);
  if (!count) return null;
  const label = errors.problems.length ? "Invalid layout" : count === 1 ? errors.findings[0].title : `${count} errors`;
  return (
    <div className="error-overlay-3d" data-testid="error-overlay-3d">
      <div className="error-overlay-anchor">
        <button className="error-overlay-label" aria-expanded={open} onClick={() => setOpen((o) => !o)} title="Show what is wrong">
          ⚠ {label}
        </button>
        {open && (
          <ul className="error-overlay-list" role="list">
            {errors.problems.slice(0, 6).map((p, i) => <li key={`p${i}`}>{p}</li>)}
            {errors.findings.slice(0, 6).map((f) => (
              <li key={f.id}><button className="linklike" onClick={() => { setOpen(false); onFinding(f); }}>{f.title}</button></li>
            ))}
            {count > Math.min(errors.problems.length, 6) + Math.min(errors.findings.length, 6) && <li className="muted">…and more in Audit</li>}
          </ul>
        )}
      </div>
    </div>
  );
}
