import { useEffect, useMemo, useRef, useState } from "react";
import { audit } from "../domain/audit";
import type { AuditResult, HabitatScenario } from "../domain/types";
import { STATUS_TEXT } from "./ResultsPanel";

type Props = {
  open: boolean;
  onClose: () => void;
  layouts: HabitatScenario[];
  currentId: string;
  warning?: string;
  onOpen: (s: HabitatScenario) => void;
  onDuplicate: (s: HabitatScenario) => void;
  onRename: (id: string, name: string) => void;
  onDelete: (id: string) => void;
};

const fmt = (iso: string) => new Date(iso).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });

export function LibraryDialog({ open, onClose, layouts, currentId, warning, onOpen, onDuplicate, onRename, onDelete }: Props) {
  const ref = useRef<HTMLDialogElement>(null);
  const [compare, setCompare] = useState<string[]>([]);
  useEffect(() => { const d = ref.current!; if (open && !d.open) d.showModal(); if (!open && d.open) d.close(); }, [open]);
  useEffect(() => setCompare((c) => c.filter((id) => layouts.some((l) => l.id === id))), [layouts]);

  const results = useMemo(() => new Map(layouts.map((l) => [l.id, audit(l)])), [layouts]);
  const toggle = (id: string) => setCompare((c) => (c.includes(id) ? c.filter((x) => x !== id) : [...c, id].slice(-2)));
  const pair = compare.map((id) => layouts.find((l) => l.id === id)!).filter(Boolean);

  return (
    <dialog ref={ref} className="library" onClose={onClose} aria-labelledby="lib-title">
      <div className="dialog-head">
        <h2 id="lib-title">Saved layouts</h2>
        <button className="btn ghost" onClick={onClose} aria-label="Close">✕</button>
      </div>
      {warning && <p className="warn-box" role="alert">{warning}</p>}
      {!layouts.length ? <p className="empty">No saved layouts yet. Use “Save” in the top bar to store the current layout in this browser.</p> : (
        <>
          <p className="hint">Tick two layouts to compare them. Layouts are stored only in this browser (localStorage).</p>
          <table className="lib-table">
            <thead><tr><th>Compare</th><th>Name</th><th>Score</th><th>Status</th><th>Updated</th><th><span className="sr-only">Actions</span></th></tr></thead>
            <tbody>
              {layouts.map((l) => {
                const r = results.get(l.id)!;
                return (
                  <tr key={l.id} className={l.id === currentId ? "is-open" : ""}>
                    <td><input type="checkbox" checked={compare.includes(l.id)} onChange={() => toggle(l.id)} aria-label={`Compare ${l.name}`} /></td>
                    <td>{l.name}{l.id === currentId && <span className="tag">open</span>}<div className="hint">{l.crewSize} crew · {l.missionDurationDays} days · {l.habitat.width}×{l.habitat.length} m</div></td>
                    <td className="mono">{r.score}</td>
                    <td><span className={`status-badge small ${r.overallStatus}`}>{STATUS_TEXT[r.overallStatus]}</span></td>
                    <td className="hint">{fmt(l.updatedAt)}</td>
                    <td className="row-actions">
                      <button className="btn small" onClick={() => onOpen(l)}>Open</button>
                      <button className="btn small" onClick={() => onDuplicate(l)}>Duplicate</button>
                      <button className="btn small" onClick={() => { const n = prompt("Rename layout", l.name); if (n?.trim()) onRename(l.id, n.trim()); }}>Rename</button>
                      <button className="btn small danger" onClick={() => { if (confirm(`Delete “${l.name}”? This cannot be undone.`)) onDelete(l.id); }}>Delete</button>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          {pair.length === 2 ? <Comparison a={pair[0]} b={pair[1]} ra={results.get(pair[0].id)!} rb={results.get(pair[1].id)!} /> : <p className="empty">Select {2 - pair.length} more layout{pair.length ? "" : "s"} to compare.</p>}
        </>
      )}
    </dialog>
  );
}

function Comparison({ a, b, ra, rb }: { a: HabitatScenario; b: HabitatScenario; ra: AuditResult; rb: AuditResult }) {
  const count = (r: AuditResult, s: string) => r.findings.filter((f) => f.severity === s).length;
  // [label, valueA, valueB, which is better: "high" | "low" | null]
  const rows: [string, number | string, number | string, "high" | "low" | null][] = [
    ["Score", ra.score, rb.score, "high"],
    ["Status", STATUS_TEXT[ra.overallStatus], STATUS_TEXT[rb.overallStatus], null],
    ["Errors", count(ra, "error"), count(rb, "error"), "low"],
    ["Warnings", count(ra, "warning"), count(rb, "warning"), "low"],
    ["Floor per crew (m²)", ra.metrics.areaPerCrewMember, rb.metrics.areaPerCrewMember, "high"],
    ["Volume per crew (m³)", ra.metrics.volumePerCrewMember, rb.metrics.volumePerCrewMember, "high"],
    ["Zones with exit route", `${ra.metrics.reachableZoneCount}/${ra.metrics.totalZoneCount}`, `${rb.metrics.reachableZoneCount}/${rb.metrics.totalZoneCount}`, null],
    ["Crew · mission", `${a.crewSize} · ${a.missionDurationDays} d`, `${b.crewSize} · ${b.missionDurationDays} d`, null],
  ];
  const better = (x: number | string, y: number | string, dir: "high" | "low" | null) => dir && typeof x === "number" && typeof y === "number" && x !== y && (dir === "high" ? x > y : x < y);
  return (
    <section className="compare" aria-label="Layout comparison">
      <h3>Comparison</h3>
      <table className="cmp-table">
        <thead><tr><th></th><th>{a.name}</th><th>{b.name}</th></tr></thead>
        <tbody>
          {rows.map(([label, x, y, dir]) => (
            <tr key={label}><th>{label}</th><td className={better(x, y, dir) ? "better" : ""}>{x}{better(x, y, dir) && <span className="sr-only"> (better)</span>}</td><td className={better(y, x, dir) ? "better" : ""}>{y}{better(y, x, dir) && <span className="sr-only"> (better)</span>}</td></tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
