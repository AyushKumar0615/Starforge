import { useEffect, useMemo, useRef, useState } from "react";
import { DEFAULT_THRESHOLDS, display, FIELDS, getPath, sameAsDefaults, setPath, store, validateThresholds, type Field, type Group, type Thresholds } from "../thresholds";

// SAFETY THRESHOLDS PANEL (M21). Edits a draft of every configurable threshold; nothing changes until Save.
// Each value shows its unit, default, allowed range and what it affects. Every value is a team-chosen prototype
// assumption: the panel says so, and none is presented as a verified standard.

type Props = { open: boolean; thresholds: Thresholds; onClose: () => void; onSave: (t: Thresholds) => string | undefined };
const GROUPS: { id: Group; title: string; hint: string }[] = [
  { id: "layout", title: "Layout rules", hint: "Audit rules, evacuation routes and the optimizer." },
  { id: "life", title: "Life-support limits", hint: "Caution and unsafe levels in the life-support tab, missions and the stress test. Unsafe levels also start simulated crew harm." },
  { id: "stress", title: "Stress test", hint: "How the habitat stress test simulates and scores." },
];
const textOf = (t: Thresholds) => Object.fromEntries(FIELDS.map((f) => [f.path, String(display(f, getPath(t, f.path)))]));

export function ThresholdsDialog({ open, thresholds, onClose, onSave }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [text, setText] = useState<Record<string, string>>(() => textOf(thresholds));
  const [group, setGroup] = useState<Group>("layout");
  const [msg, setMsg] = useState<string | null>(null);
  useEffect(() => { const d = ref.current; if (!d) return; if (open && !d.open) d.showModal?.(); if (!open && d.open) d.close(); }, [open]);
  useEffect(() => { if (open) { setText(textOf(thresholds)); setMsg(null); } }, [open, thresholds]);

  // The draft: typed text parsed into numbers (anything unparsable becomes NaN and is reported by validation).
  const draft = useMemo(() => FIELDS.reduce((t, f) => { const v = Number(text[f.path]?.trim() === "" ? NaN : text[f.path]); return setPath(t, f.path, Number.isFinite(v) ? store(f, v) : NaN); }, DEFAULT_THRESHOLDS), [text]);
  const { errors, warnings } = useMemo(() => validateThresholds(draft), [draft]);
  const errOf = (p: string) => errors.filter((e) => e.path === p), warnOf = (p: string) => warnings.filter((w) => w.path === p);
  const unchanged = JSON.stringify(draft) === JSON.stringify(thresholds);
  const counts = (g: Group) => ({ errors: errors.filter((e) => FIELDS.find((f) => f.path === e.path)?.group === g).length, changed: FIELDS.filter((f) => f.group === g && getPath(draft, f.path) !== getPath(DEFAULT_THRESHOLDS, f.path)).length });
  const save = () => { const err = onSave(draft); if (err) setMsg(err); else onClose(); };
  const resetAll = () => { setText(textOf(DEFAULT_THRESHOLDS)); setMsg("All values reset to their defaults in the draft. Save to apply."); };
  const fields = FIELDS.filter((f) => f.group === group), sections = [...new Set(fields.map((f) => f.section))];

  const row = (f: Field) => {
    const def = display(f, getPath(DEFAULT_THRESHOLDS, f.path)), id = `thr-${f.path.replace(/\./g, "-")}`, es = errOf(f.path), ws = warnOf(f.path);
    const changed = Number(text[f.path]) !== def;
    return (
      <div key={f.path} className={`thr-row${es.length ? " has-error" : ""}${changed ? " is-changed" : ""}`}>
        <div className="thr-label">
          <label htmlFor={id}>{f.label}</label> <span className="thr-badge" title="Team-chosen prototype value, not a verified standard">Assumption</span>{changed && <span className="thr-badge changed">Changed</span>}
          <p className="hint">{f.help} <span className="thr-uses">Used by: {f.uses}.</span></p>
        </div>
        <div className="thr-input">
          <span className="thr-field">
            <input id={id} type="number" inputMode="decimal" step={f.step} min={f.min} max={f.max} value={text[f.path] ?? ""} aria-invalid={es.length > 0} aria-describedby={`${id}-meta`}
              onChange={(e) => setText((t) => ({ ...t, [f.path]: e.target.value }))} />
            <span className="thr-unit">{f.unit}</span>
          </span>
          <span id={`${id}-meta`} className="hint thr-meta">Default {def} · allowed {f.min}–{f.max}</span>
          {changed && <button className="btn small link" onClick={() => setText((t) => ({ ...t, [f.path]: String(def) }))}>Reset</button>}
        </div>
        {es.map((e, i) => <p key={`e${i}`} className="thr-msg error" role="alert">{e.message}</p>)}
        {ws.map((w, i) => <p key={`w${i}`} className="thr-msg warning">{w.message}</p>)}
      </div>
    );
  };

  return (
    <dialog ref={ref} className="library thresholds" onClose={onClose} aria-labelledby="thr-title">
      <div className="dialog-head">
        <h2 id="thr-title">Safety thresholds</h2>
        <button className="btn ghost" onClick={onClose} aria-label="Close">✕</button>
      </div>
      <p className="warn-box thr-disclaimer"><b>Every value here is a team-chosen prototype assumption.</b> None has been verified against NASA, ESA or any other standard, and changing one does not make a layout certified or safe. Defaults are the values ORBITAL ships with.</p>
      <div className="thr-tabs" role="tablist" aria-label="Threshold groups">
        {GROUPS.map((g) => { const c = counts(g.id); return (
          <button key={g.id} role="tab" aria-selected={group === g.id} className={`tab${group === g.id ? " active" : ""}`} onClick={() => setGroup(g.id)}>
            {g.title}{c.changed ? ` · ${c.changed} changed` : ""}{c.errors ? ` · ${c.errors} to fix` : ""}
          </button>
        ); })}
      </div>
      <p className="hint">{GROUPS.find((g) => g.id === group)!.hint}</p>
      <div className="thr-body" role="tabpanel">
        {sections.map((sec) => <section key={sec}><h3>{sec}</h3>{fields.filter((f) => f.section === sec).map(row)}</section>)}
        {errors.filter((e) => e.path === null).map((e, i) => <p key={i} className="thr-msg error" role="alert">{e.message}</p>)}
      </div>
      <div className="thr-foot">
        <span role="status" aria-live="polite" className="hint">{msg ?? (errors.length ? `${errors.length} value(s) to fix before saving.` : unchanged ? "No changes." : `${warnings.length ? `${warnings.length} warning(s). ` : ""}Saving re-checks the audit, routes, optimizer, life support, new missions and the stress test with these values.`)}</span>
        <span className="thr-actions">
          <button className="btn small" onClick={resetAll} disabled={sameAsDefaults(draft)}>Reset all to defaults</button>
          <button className="btn small" onClick={onClose}>Cancel</button>
          <button className="btn small primary" onClick={save} disabled={errors.length > 0 || unchanged}>Save and apply</button>
        </span>
      </div>
    </dialog>
  );
}
