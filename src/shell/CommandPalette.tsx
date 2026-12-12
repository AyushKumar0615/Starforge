import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from "react";
import { useModalDialog } from "../ui/useModalDialog";
import { filterCommands, type Command } from "./commands";

/**
 * Command palette (⌘K / Ctrl+K): a combobox over the command registry. ↑/↓ move, Enter runs, Esc closes.
 * Disabled commands are listed with the reason and never run.
 */
export function CommandPalette({ open, onClose, commands }: { open: boolean; onClose: () => void; commands: Command[] }) {
  const ref = useModalDialog(open);
  const input = useRef<HTMLInputElement>(null);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const results = useMemo(() => (open ? filterCommands(commands, query) : []), [commands, query, open]);
  useEffect(() => { if (open) { setQuery(""); setActive(0); requestAnimationFrame(() => input.current?.focus()); } }, [open]);
  useEffect(() => setActive(0), [query]);
  useEffect(() => { document.getElementById(`cmd-${active}`)?.scrollIntoView({ block: "nearest" }); }, [active]);

  const run = (c: Command | undefined) => { if (!c || c.disabled) return; onClose(); c.run(); };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") { e.preventDefault(); setActive((a) => Math.min(a + 1, results.length - 1)); }
    else if (e.key === "ArrowUp") { e.preventDefault(); setActive((a) => Math.max(a - 1, 0)); }
    else if (e.key === "Home") { e.preventDefault(); setActive(0); }
    else if (e.key === "End") { e.preventDefault(); setActive(results.length - 1); }
    else if (e.key === "Enter") { e.preventDefault(); run(results[active]); }
  };
  let group = "";
  return (
    <dialog ref={ref} className="dialog palette" onClose={onClose} aria-label="Search and commands" onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="palette-input">
        <input ref={input} role="combobox" aria-expanded="true" aria-controls="cmd-list" aria-autocomplete="list" aria-activedescendant={results[active] ? `cmd-${active}` : undefined}
          placeholder="Search rooms, findings, modules or commands…" value={query} onChange={(e) => setQuery(e.target.value)} onKeyDown={onKey} aria-label="Search rooms, findings, modules or commands" />
        <kbd className="kbd">Esc</kbd>
      </div>
      <ul id="cmd-list" role="listbox" aria-label="Results" className="palette-list">
        {results.map((c, i) => {
          const head = c.group !== group ? (group = c.group) : null;
          return [
            head && <li key={`g-${head}`} role="presentation" className="palette-group">{head}</li>,
            <li key={c.id} id={`cmd-${i}`} role="option" aria-selected={i === active} aria-disabled={c.disabled ? true : undefined}
              className={`palette-item${i === active ? " active" : ""}${c.disabled ? " disabled" : ""}`} onMouseMove={() => setActive(i)} onClick={() => run(c)}>
              <span className="palette-title">{c.title}</span>
              {c.disabled ? <span className="palette-hint">{c.disabled}</span> : c.hint && <span className="palette-hint">{c.hint}</span>}
            </li>,
          ];
        })}
        {!results.length && <li role="presentation" className="palette-empty">No matching rooms, findings or commands.</li>}
      </ul>
      <p className="palette-foot hint"><kbd className="kbd">↑</kbd><kbd className="kbd">↓</kbd> move · <kbd className="kbd">Enter</kbd> run · type a room or finding name to find it</p>
    </dialog>
  );
}
