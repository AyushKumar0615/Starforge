import { useEffect, useRef } from "react";

// First-run "Start here" guide. It opens once on a first visit (remembered in localStorage) and from the
// header's Guide button. It only calls actions the app already has; it never changes the layout itself.
export const GUIDE_SEEN_KEY = "habiterra.guideSeen";

export function guideSeen(store: Pick<Storage, "getItem"> | undefined = globalThis.localStorage): boolean {
  try { return store?.getItem(GUIDE_SEEN_KEY) === "1"; } catch { return true; } // storage blocked: never nag
}
export function markGuideSeen(store: Pick<Storage, "setItem"> | undefined = globalThis.localStorage) {
  try { store?.setItem(GUIDE_SEEN_KEY, "1"); } catch { /* private mode: the guide simply shows again next time */ }
}

export type GuideAction = "explore" | "audit" | "drill" | "optimize" | "edit2d";

const STEPS: { action: GuideAction; title: string; body: string; button: string }[] = [
  { action: "explore", title: "Look around", body: "Drag to rotate, scroll to zoom, click a room.", button: "3D view" },
  { action: "audit", title: "Check safety", body: "Score out of 100 and a list of what to fix.", button: "Run audit" },
  { action: "drill", title: "Emergency drill", body: "Fire, leak or power cut: who gets out?", button: "Open drill" },
  { action: "optimize", title: "Fix problems", body: "Suggested moves. Apply one, then re-audit.", button: "Optimize" },
  { action: "edit2d", title: "Design your own", body: "Add rooms on the left, drag them into place.", button: "2D editor" },
];

const GLOSSARY: [string, string][] = [
  ["Exit route", "Path from a room to an exit. Green clear, amber narrow, none is an error."],
  ["Audit", "Automatic checks: overlaps, space per person, noise and exit routes."],
  ["Group estimate", "Time for the whole crew to get out."],
  ["Floors", "Levels of the habitat, joined by stairs, ladders or lifts."],
  ["SIMULATED · ESTIMATE · ILLUSTRATIVE", "How a number was made: a running simulation, a simple formula, or a picture only."],
];

export function GuideDialog({ open, onClose, onAction }: { open: boolean; onClose: () => void; onAction: (a: GuideAction) => void }) {
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className="guide-backdrop" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="guide" role="dialog" aria-modal="true" aria-labelledby="guide-title">
        <div className="guide-head">
          <div>
            <h2 id="guide-title" className="guide-title">Welcome to HABITERRA</h2>
            <p className="guide-lead">Design a space habitat and check the crew can live in it and get out safely.</p>
          </div>
          <button ref={closeRef} className="btn small" onClick={onClose} aria-label="Close guide">✕</button>
        </div>
        <h3 className="guide-sub">Start here</h3>
        <ol className="guide-steps">
          {STEPS.map((s, i) => (
            <li key={s.action}>
              <span className="guide-num" aria-hidden>{i + 1}</span>
              <div className="guide-text"><strong>{s.title}</strong><span>{s.body}</span></div>
              <button className={`btn small${i === 0 ? " primary" : ""}`} onClick={() => onAction(s.action)}>{s.button}</button>
            </li>
          ))}
        </ol>
        <details className="guide-glossary">
          <summary>Glossary</summary>
          <dl>{GLOSSARY.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
        </details>
        <div className="guide-foot">
          <span className="hint">Hover a button for a tip. Reopen with <strong>? Help</strong>.</span>
          <button className="btn primary" onClick={onClose}>Start</button>
        </div>
      </div>
    </div>
  );
}
