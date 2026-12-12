import { useEffect, useId, useState } from "react";

// `onValidity` is optional and most callers ignore it. It exists because invalid text is shown but never
// committed: without it a panel cannot tell that the number on screen is not the number it is working from,
// and an action like "Generate" would quietly run on the last accepted value (M24 browser walkthrough).
type Props = { label: string; value: number; onCommit: (n: number) => void; onValidity?: (ok: boolean) => void; unit?: string; min?: number; max?: number; integer?: boolean; step?: number };

// What counts as a value the app refuses to use. Exported so the rule can be tested without a DOM.
export function fieldError(text: string, { min, max, integer }: { min?: number; max?: number; integer?: boolean }): string {
  const n = Number(text);
  return text.trim() === "" || !Number.isFinite(n) ? "Enter a number"
    : integer && !Number.isInteger(n) ? "Whole numbers only"
    : min !== undefined && n < min ? `Minimum ${min}`
    : max !== undefined && n > max ? `Maximum ${max}`
    : "";
}

// Keeps the raw text locally so invalid input is shown with an error instead of being applied.
export function NumberField({ label, value, onCommit, onValidity, unit, min, max, integer, step }: Props) {
  const id = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const error = fieldError(text, { min, max, integer });
  useEffect(() => { onValidity?.(!error); return () => onValidity?.(true); }, [error]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <label className="field" htmlFor={id}>
      <span className="field-label">{label}{unit && <span className="unit"> ({unit})</span>}</span>
      <input id={id} type="number" inputMode="decimal" step={step ?? (integer ? 1 : 0.5)} value={text} aria-invalid={!!error}
        onChange={(e) => { setText(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() !== "" && Number.isFinite(v) && (!integer || Number.isInteger(v)) && (min === undefined || v >= min) && (max === undefined || v <= max)) onCommit(v); }} />
      {error && <span className="field-error" role="alert">{error}</span>}
    </label>
  );
}
