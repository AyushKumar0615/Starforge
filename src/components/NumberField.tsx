import { useEffect, useId, useState } from "react";

type Props = { label: string; value: number; onCommit: (n: number) => void; unit?: string; min?: number; max?: number; integer?: boolean; step?: number };

// Keeps the raw text locally so invalid input is shown with an error instead of being applied.
export function NumberField({ label, value, onCommit, unit, min, max, integer, step }: Props) {
  const id = useId();
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  const n = Number(text);
  const error =
    text.trim() === "" || !Number.isFinite(n) ? "Enter a number"
    : integer && !Number.isInteger(n) ? "Whole numbers only"
    : min !== undefined && n < min ? `Minimum ${min}`
    : max !== undefined && n > max ? `Maximum ${max}`
    : "";
  return (
    <label className="field" htmlFor={id}>
      <span className="field-label">{label}{unit && <span className="unit"> ({unit})</span>}</span>
      <input id={id} type="number" inputMode="decimal" step={step ?? (integer ? 1 : 0.5)} value={text} aria-invalid={!!error}
        onChange={(e) => { setText(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() !== "" && Number.isFinite(v) && (!integer || Number.isInteger(v)) && (min === undefined || v >= min) && (max === undefined || v <= max)) onCommit(v); }} />
      {error && <span className="field-error" role="alert">{error}</span>}
    </label>
  );
}
