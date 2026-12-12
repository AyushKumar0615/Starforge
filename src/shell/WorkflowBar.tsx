import { nextStage, type Stage } from "./workflow";

const STATUS_TEXT = { done: "complete", attention: "needs attention", todo: "not started" } as const;

/** Nine-stage workflow indicator. Each stage is a link to where its work is done; none is ever locked. */
export function WorkflowBar({ stages, onStage }: { stages: Stage[]; onStage: (s: Stage) => void }) {
  const next = nextStage(stages);
  const done = stages.filter((s) => s.status === "done").length;
  return (
    <nav className="workflow" aria-label="Design workflow">
      <span className="workflow-summary" aria-live="polite">
        <strong>{done}/{stages.length}</strong> <span className="workflow-summary-text">{next ? <>Next: {next.label}</> : "All stages complete"}</span>
      </span>
      <ol>
        {stages.map((s) => (
          <li key={s.id} className={`wf-${s.status}${s === next ? " wf-next" : ""}`}>
            <button onClick={() => onStage(s)} aria-current={s === next ? "step" : undefined}
              aria-label={`Stage ${s.n}, ${s.label}: ${STATUS_TEXT[s.status]}. ${s.detail}`} title={`${s.label} — ${s.detail}`}>
              <span className="wf-dot" aria-hidden>{s.status === "done" ? "✓" : s.status === "attention" ? "!" : s.n}</span>
              <span className="wf-label">{s.label}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}
