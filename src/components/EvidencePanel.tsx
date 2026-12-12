import { useMemo, useState } from "react";
import { assumptionRegistry, assumptionSummary, KIND_LABEL, type AssumptionKind } from "../science/assumptionRegistry";
import { STATUS_LABEL, TRACE_NOTE, traceSummary, type TraceRow } from "../science/requirements";

// EVIDENCE PANEL (M24). Standards traceability for the layout on screen, and the registry of model assumptions.
type Props = { rows: TraceRow[]; runNote: string };

export function EvidencePanel({ rows, runNote }: Props) {
  const [open, setOpen] = useState<string | null>(null);
  const [kind, setKind] = useState<AssumptionKind | "all">("all");
  const [view, setView] = useState<"trace" | "assumptions">("trace");
  const [expanded, setExpanded] = useState(false);
  const n = traceSummary(rows);
  const list = useMemo(() => assumptionRegistry(), []);
  const counts = assumptionSummary(list);
  const shown = kind === "all" ? list : list.filter((a) => a.kind === kind);
  return (
    <section className={`panel m24-evidence${expanded ? " open" : ""}`} aria-labelledby="evidence-title">
      <div className="m24-head">
        <h2 id="evidence-title">Evidence</h2>
        <button className="btn small ghost" aria-expanded={expanded} onClick={() => setExpanded(!expanded)}>{expanded ? "Hide" : "Show"}</button>
      </div>
      {!expanded ? <p className="m21-ref">NASA-STD-3001 traceability: <span className="verdict pass">{n.pass} pass</span> · <span className="verdict fail">{n.fail} fail</span> · <span className="verdict caution">{n.unverified} unverified</span> · {n["not-modelled"]} not modelled. {counts.prototype} of {list.length} model inputs are team assumptions.</p> : <>
      <div className="m21-profiles" role="tablist" aria-label="Evidence view">
        <button role="tab" aria-selected={view === "trace"} className={`btn small${view === "trace" ? "" : " ghost"}`} onClick={() => setView("trace")}>NASA standards</button>
        <button role="tab" aria-selected={view === "assumptions"} className={`btn small${view === "assumptions" ? "" : " ghost"}`} onClick={() => setView("assumptions")}>Assumptions ({list.length})</button>
      </div>
      {view === "trace" ? <>
        <div className="m19-summary" aria-label="Requirement results">
          <span className="verdict pass">{n.pass} pass</span><span className="verdict fail">{n.fail} fail</span>
          <span className="verdict caution">{n.unverified} unverified</span><span className="verdict muted">{n["not-modelled"]} not modelled</span>
        </div>
        <p className="m21-ref">{runNote}</p>
        <table className="m19-table">
          <thead><tr><th>Requirement</th><th>Result</th></tr></thead>
          <tbody>{rows.map((r) => <tr key={r.id} className={open === r.id ? "selected" : ""}>
            <td><button className="linkish" aria-expanded={open === r.id} onClick={() => setOpen(open === r.id ? null : r.id)}><strong>{r.id}</strong> {r.title}</button>
              {open === r.id && <div className="m19-detail">
                <p>{r.text}</p>
                <ul>
                  <li><b>Rev F section:</b> {r.revFSection}</li>
                  <li><b>Applies to:</b> {r.applicability}</li>
                  <li><b>In HABITERRA:</b> {r.implementation}</li>
                  <li><b>Tests:</b> {r.verification.length ? r.verification.join(", ") : "none"}</li>
                  <li><b>Evidence:</b> {r.evidence} <i>({r.confidence})</i></li>
                </ul>
              </div>}</td>
            <td><span className={`verdict ${r.status === "pass" ? "pass" : r.status === "fail" ? "fail" : r.status === "unverified" ? "caution" : "muted"}`}>{STATUS_LABEL[r.status]}</span></td>
          </tr>)}</tbody>
        </table>
        <p className="m21-ref">{TRACE_NOTE}</p>
      </> : <>
        <div className="m21-profiles" aria-label="Filter by source">
          {(["all", "prototype", "physics", "literature"] as const).map((k) => <button key={k} className={`btn small${kind === k ? "" : " ghost"}`} aria-pressed={kind === k} onClick={() => setKind(k)}>
            {k === "all" ? `All (${list.length})` : `${KIND_LABEL[k]} (${counts[k]})`}</button>)}
        </div>
        <table className="m19-table">
          <thead><tr><th>Input</th><th>Value</th><th>Source</th></tr></thead>
          <tbody>{shown.map((a) => <tr key={a.id}>
            <td>{a.label}<div className="m21-ref">Range {a.range[0]} – {a.range[1]} · {a.usedBy}</div></td>
            <td>{a.value} {a.unit}</td>
            <td><span className={`origin ${a.kind === "prototype" ? "prototype" : "standard"}`}>{KIND_LABEL[a.kind]}</span><div className="m21-ref">{a.source}{a.toCheck ? ` ${a.toCheck}` : ""}</div></td>
          </tr>)}</tbody>
        </table>
        <p className="m21-ref">Team assumptions are not validated against measurements. Their ranges are chosen bands for sensitivity analysis, not measured uncertainty.</p>
      </>}
      </>}
    </section>
  );
}
