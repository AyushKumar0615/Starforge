import { useEffect, useId, useState } from "react";

type Props = { label: string; value: string; onCommit: (v: string) => void; maxLength?: number; required?: boolean };

// Like NumberField: keeps the raw text locally while typing. Leaving the field commits the trimmed text.
// With `required`, a blank or whitespace-only value is shown with an error and never applied, so the layout
// keeps its last non-blank value (validation rejects blank zone names).
export function TextField({ label, value, onCommit, maxLength, required }: Props) {
  const id = useId();
  const [text, setText] = useState(value);
  useEffect(() => setText(value), [value]);
  const error = required && text.trim() === "" ? "Enter a name" : "";
  return (
    <label className="field" htmlFor={id}>
      <span className="field-label">{label}</span>
      <input id={id} value={text} maxLength={maxLength} aria-invalid={!!error} aria-required={required}
        onChange={(e) => { setText(e.target.value); if (!required || e.target.value.trim() !== "") onCommit(e.target.value); }}
        onBlur={() => {
          if (error) { setText(value); return; }
          const t = text.trim();
          if (t !== text) { setText(t); onCommit(t); }
        }} />
      {error && <span className="field-error" role="alert">{error}</span>}
    </label>
  );
}
