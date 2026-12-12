import { useRef, useState } from "react";
import { APP_VERSION } from "../appVersion";
import type { AuditResult, HabitatScenario } from "../domain/types";
import { auditReportHtml, auditReportMarkdown, buildAuditReport, checkReport, type ReportInput, type ReportSection, type ReportSuggestions, type ThresholdProfile } from "../report/habitatReport";
import { downloadText, printHtml, reportFileName } from "../report/output";

// AUDIT REPORT EXPORT (M22). Markdown download, and a printable page for "Save as PDF". A report made while the
// layout differs from the audited one is marked STALE (and the user is asked first). "Check a report" reads a
// saved Markdown/HTML report and says whether it still matches the layout on screen or a saved layout.
type Props = {
  result: { audit: AuditResult; json: string } | null;
  currentJson: string;
  layoutName: string;
  saved: HabitatScenario[];
  auditing: boolean;
  onRun: () => void;
  suggestions?: ReportSuggestions | null;
  // Extension points (M19–M21 work): pass when available; the report shows built-in values otherwise.
  thresholds?: ThresholdProfile;
  stressTests?: ReportSection[] | null;
  extraSections?: ReportSection[]; // M24: traceability matrix and assumption registry
};

export function ReportPanel({ result, currentJson, layoutName, saved, auditing, onRun, suggestions, thresholds, stressTests, extraSections }: Props) {
  const [msg, setMsg] = useState<{ kind: "ok" | "error" | "warn"; text: string } | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const stale = !!result && result.json !== currentJson;

  const make = () => {
    if (!result) return null;
    if (stale && !confirm("The layout changed after the last audit. Export anyway? The report will be marked STALE. (Cancel, then re-run the audit, for a current report.)")) return null;
    const input: ReportInput = { audit: result.audit, auditedJson: result.json, currentJson, appVersion: APP_VERSION, suggestions, thresholds, stressTests, extraSections };
    return buildAuditReport(input);
  };
  const markdown = () => {
    const r = make();
    if (!r) return;
    const name = reportFileName(r.layout.name, "md");
    downloadText(name, auditReportMarkdown(r), "text/markdown");
    setMsg({ kind: r.stale ? "warn" : "ok", text: `Saved ${name}${r.stale ? " (marked STALE)" : ""}.` });
  };
  const pdf = async () => {
    const r = make();
    if (!r) return;
    const html = auditReportHtml(r);
    if (await printHtml(html)) setMsg({ kind: r.stale ? "warn" : "ok", text: `Print dialog opened. Choose “Save as PDF” as the printer${r.stale ? " (report marked STALE)" : ""}.` });
    else {
      const name = reportFileName(r.layout.name, "html");
      downloadText(name, html, "text/html");
      setMsg({ kind: "warn", text: `This browser blocked printing, so the report was saved as ${name}. Open it and print it to PDF.` });
    }
  };
  const check = async (file: File | undefined) => {
    if (fileRef.current) fileRef.current.value = "";
    if (!file) return;
    if (file.size > 20_000_000) { setMsg({ kind: "error", text: `${file.name} is too large to be an HABITERRA report.` }); return; }
    let text: string;
    try { text = await file.text(); } catch { setMsg({ kind: "error", text: `Could not read ${file.name}.` }); return; }
    const c = checkReport(text, { json: currentJson, name: layoutName }, saved.map((l) => ({ id: l.id, name: l.name, json: JSON.stringify(l) })));
    setMsg({ kind: !c.found ? "error" : c.matches === "current" && !/exported as STALE/.test(c.message) ? "ok" : "warn", text: `${file.name}: ${c.message}` });
  };

  return (
    <section className="panel report-panel" aria-labelledby="report-title">
      <h2 id="report-title">Audit report</h2>
      {!result ? <p className="hint">Run the habitat audit to export a report.</p>
        : stale ? <div className="stale" role="status">Layout changed since the audit; a report now would be marked STALE. <button className="btn small" onClick={onRun} disabled={auditing}>{auditing ? "Auditing…" : "Re-run"}</button></div>
          : <p className="hint">Report of the audit from {new Date(result.audit.auditedAt).toLocaleTimeString()}: scores, room findings, hazards and fixes, evacuation routes, floor plans{suggestions ? ", optimizer suggestions" : ""} and the threshold profile.</p>}
      <div className="report-actions">
        <button className="btn small" onClick={markdown} disabled={!result}>Download Markdown</button>
        <button className="btn small" onClick={pdf} disabled={!result}>Print / Save as PDF</button>
        <button className="btn small ghost" onClick={() => fileRef.current?.click()}>Check a report…</button>
        <input ref={fileRef} type="file" accept=".md,.markdown,.html,.htm,text/markdown,text/html" hidden onChange={(e) => check(e.target.files?.[0])} aria-label="Choose an HABITERRA audit report to check" />
      </div>
      <div role="status" aria-live="polite">{msg && <p className={msg.kind === "ok" ? "ok-box" : msg.kind === "error" ? "error-box" : "warn-box"}>{msg.text}</p>}</div>
    </section>
  );
}
