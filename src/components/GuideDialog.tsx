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
  { action: "explore", title: "Look around the habitat", body: "Drag to rotate, scroll to zoom, click a room to select it. The demo lunar outpost has a few problems on purpose.", button: "Show the 3D view" },
  { action: "audit", title: "Run the safety audit", body: "Scores the layout out of 100 and lists what to fix. Click any finding to highlight the rooms involved.", button: "Run the audit" },
  { action: "drill", title: "Try the emergency drill", body: "In Safety, pick a fire, pressure leak or power failure and run it: air, smoke and who gets out. From there, watch the crew walk out in 3D and block an exit or stair.", button: "Open the drill" },
  { action: "optimize", title: "Fix the problems", body: "Optimize suggests specific moves. Apply one, then re-run the audit to see the before and after.", button: "Open Optimize" },
  { action: "edit2d", title: "Design your own", body: "In the 2D plan editor, add rooms from the left panel and drag them into place. The 3D view follows your plan.", button: "Open the 2D editor" },
];

const GLOSSARY: [string, string][] = [
  ["Exit route (egress)", "The path from a room to an emergency exit. Green is clear, amber is narrow, and a room with no route is a safety error."],
  ["Audit", "Automatic checks for overlaps, space per crew member, noisy or messy rooms next to quiet or clean ones, and exit routes. Thresholds are the team's assumptions, not official standards."],
  ["Group estimate", "How long the whole crew would take to get out: 30 s to react, the longest walk, and 1 s per person at the exit."],
  ["Storey / Floors", "A level of the habitat. Stairs, ladders and lifts connect storeys; use Floors… to add them."],
  ["Exterior · Interior · Cutaway · Section", "Ways to look at the 3D model: from outside, from inside, with the roof and near walls removed, or sliced through."],
  ["SIMULATED · ESTIMATE · ILLUSTRATIVE", "Labels on overlay numbers. SIMULATED comes from a running mission, ESTIMATE from a simple formula, ILLUSTRATIVE is a relative picture only."],
  ["Life support", "Oxygen, carbon dioxide, pressure, temperature, water and power for the crew, simulated over time."],
  ["Mission", "A full simulated mission using a copy of this layout, with an emergency you choose (for example a hull breach or a fire)."],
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
            <p className="guide-lead">Design a space habitat, then check that its crew could live in it and get out safely. Everything runs in your browser, and nothing is sent anywhere.</p>
          </div>
          <button ref={closeRef} className="btn small" onClick={onClose} aria-label="Close guide">✕</button>
        </div>
        <h3 className="guide-sub">Start here: a 2-minute tour</h3>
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
          <summary>What do these words mean?</summary>
          <dl>{GLOSSARY.map(([t, d]) => <div key={t}><dt>{t}</dt><dd>{d}</dd></div>)}</dl>
        </details>
        <div className="guide-foot">
          <span className="hint">Hover over any button for a short explanation. Reopen this guide any time with <strong>? Guide</strong> at the top.</span>
          <button className="btn primary" onClick={onClose}>Got it, let me explore</button>
        </div>
      </div>
    </div>
  );
}
