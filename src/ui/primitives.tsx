import { useId, type ReactNode } from "react";
import { GLOSSARY, type GlossaryTerm } from "./glossary";

/** Semantic status: colour always carries meaning (docs/DESIGN_SYSTEM.md). */
export type Tone = "ok" | "warn" | "critical" | "info" | "neutral";

/** Small status label. The text states the status; colour only reinforces it. */
export function StatusPill({ tone, children, title }: { tone: Tone; children: ReactNode; title?: string }) {
  return <span className={`pill ${tone}`} title={title}>{children}</span>;
}

/** Keyboard key hint, e.g. <Kbd>⌘</Kbd><Kbd>K</Kbd>. */
export const Kbd = ({ children }: { children: ReactNode }) => <kbd className="kbd">{children}</kbd>;

/** Empty state: what is missing, why, and the next action. */
export function EmptyState({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty-block"><p className="empty-title">{title}</p>{children && <div className="hint">{children}</div>}{action && <div className="empty-action">{action}</div>}</div>;
}

/** Header of a modal dialog: title (used as the dialog's accessible name) and a close button. */
export function DialogHeader({ id, title, onClose, children }: { id: string; title: ReactNode; onClose: () => void; children?: ReactNode }) {
  return <div className="dialog-head">
    <h2 id={id}>{title}</h2>
    {children}
    <button className="btn ghost icon" onClick={onClose} aria-label="Close">✕</button>
  </div>;
}

/** Horizontally scrollable table container: tables never widen the page. */
export const TableWrap = ({ children, label }: { children: ReactNode; label?: string }) =>
  <div className="table-wrap" role={label ? "region" : undefined} aria-label={label} tabIndex={label ? 0 : undefined}>{children}</div>;

/**
 * A technical term with its definition from the glossary, shown on hover and keyboard focus.
 * The definition is also exposed to assistive technology through aria-describedby.
 */
export function Term({ term, children }: { term: GlossaryTerm; children?: ReactNode }) {
  const id = useId();
  return <span className="term" tabIndex={0} aria-describedby={id}>
    {children ?? GLOSSARY[term].label}
    <span className="tooltip" role="tooltip" id={id}>{GLOSSARY[term].text}</span>
  </span>;
}
