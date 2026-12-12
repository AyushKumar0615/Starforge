import type { ReportSection } from "../report/habitatReport";
import { KIND_LABEL, type Assumption } from "./assumptionRegistry";
import { STATUS_LABEL, TRACE_NOTE, traceSummary, type TraceRow } from "./requirements";

// M24 → M22 report adapter: traceability matrix and assumption registry as report sections.
export function evidenceSectionsForReport(rows: TraceRow[], assumptions: Assumption[], runNote: string): ReportSection[] {
  const n = traceSummary(rows);
  return [
    { id: "traceability", title: "Standards traceability (NASA-STD-3001)",
      summary: `${n.pass} pass, ${n.fail} fail, ${n.unverified} unverified, ${n["not-modelled"]} not modelled, ${n["n/a"]} not applicable. ${runNote}`,
      table: { columns: ["Requirement", "Title", "Rev F section", "Implementation", "Verification (tests)", "Result", "Confidence", "Evidence"],
        rows: rows.map((r) => [r.id, r.title, r.revFSection, r.implementation, r.verification.join(", ") || "none", STATUS_LABEL[r.status], r.confidence, r.evidence]) },
      notes: [TRACE_NOTE] },
    { id: "assumptions", title: "Model assumption registry",
      summary: `${assumptions.length} model inputs: ${assumptions.filter((a) => a.kind === "prototype").length} team assumptions, ${assumptions.filter((a) => a.kind !== "prototype").length} from physics or published sources.`,
      table: { columns: ["Id", "Input", "Value", "Unit", "Kind", "Source", "Range used for sensitivity", "Range source"],
        rows: assumptions.map((a) => [a.id, a.label, a.value, a.unit, KIND_LABEL[a.kind], a.source + (a.toCheck ? ` ${a.toCheck}` : ""), `${a.range[0]} – ${a.range[1]}`, a.rangeSource]) },
      notes: ["Team assumptions are not validated against measurements. Ranges for team assumptions are chosen bands, not measured uncertainty."] },
  ];
}
