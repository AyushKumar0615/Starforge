import { useState } from "react";
import { missionReport, reportMarkdown } from "../mission/report";
import type { Mission } from "../mission/mission";
import { engineeringReport, reportToHtml, reportToMarkdown, type ReportInput } from "../report/engineeringReport";
import { planSnapshot } from "../report/planSnapshot";
import type { Workspace } from "../shell/workspaces";
import { download } from "../ui/download";
import { EmptyState } from "../ui/primitives";

const fileName = (n: string, suffix: string) => `${n.replace(/[^\w-]+/g, "_").slice(0, 60) || "habitat"}-${suffix}`;

type Props = {
  hidden: boolean;
  /** Everything the report reads, built by App from state it already holds (no generatedAt: set on export). */
  input: Omit<ReportInput, "generatedAt">;
  missions: Mission[];
  onGo: (w: Workspace) => void;
};

/** Mission Reports: the habitat engineering report (Markdown, printable HTML) and the saved missions' reports. */
export function ReportsPanel({ hidden, input, missions, onGo }: Props) {
  const [notice, setNotice] = useState<string | null>(null);
  const name = input.project.name || "habitat";
  const build = () => engineeringReport({ ...input, generatedAt: new Date().toISOString() });
  const html = () => reportToHtml(build(), planSnapshot() ?? undefined);
  const print = () => {
    const w = window.open("", "_blank");
    if (!w) { setNotice("The browser blocked the print window. Download the HTML report and print it from there."); return; }
    w.document.write(html()); w.document.close(); w.focus(); w.print();
  };
  // What the report will contain, and where to go to add what is missing.
  const sources: { label: string; state: "Included" | "Stale" | "Not included"; why?: string; go: Workspace }[] = [
    { label: "Habitat audit", go: "designer", ...(!input.audit ? { state: "Not included", why: "not run" } : input.audit.stale ? { state: "Stale", why: "out of date: re-run it before exporting" } : { state: "Included" }) },
    { label: "Emergency comparison", go: "emergency", ...(input.emergency ? { state: "Included" } : { state: "Not included", why: "not run for this design" }) },
    { label: "Timed drill", go: "emergency", ...(input.drill ? { state: "Included" } : { state: "Not included", why: "not run for this design" }) },
  ];
  return <aside className="panel right reports-panel" aria-label="Mission Reports" hidden={hidden}>
    <h2>Mission Reports</h2>
    <section>
      <h3>Habitat engineering report</h3>
      <p className="hint">Design inputs, volume, the habitat audit with an explanation of every finding, structural and pressure screening, and the life-support sandbox. Every value is tagged Input, Estimated, Simulated or Assumed. A prototype summary, not a certified analysis.</p>
      <ul className="insp-list report-sources">
        {sources.map((x) => <li key={x.label} className="link-row-static">
          <span className={`pill ${x.state === "Included" ? "ok" : "warn"}`}>{x.state}</span>
          <span>{x.label}{x.why && <span className="hint"> · {x.why}</span>}</span>
          {x.why && <button className="btn small" onClick={() => onGo(x.go)}>Open</button>}
        </li>)}
      </ul>
      <div className="row-actions">
        <button className="btn primary" onClick={() => download(fileName(name, "engineering-report.md"), reportToMarkdown(build()), "text/markdown")}>Download Markdown</button>
        <button className="btn" onClick={() => download(fileName(name, "engineering-report.html"), html(), "text/html")}>Download HTML</button>
        <button className="btn" onClick={print}>Print / Save as PDF</button>
      </div>
      <p className="hint">The printable version includes the 2D plan when the plan is on screen; a 3D snapshot is not included.</p>
      {notice && <p className="warn-box" role="status">{notice}</p>}
    </section>
    <section>
      <h3>Mission reports</h3>
      {missions.length ? <ul className="insp-list">{missions.map((m) => <li key={m.id} className="link-row-static">
        <span>{m.name} <span className="hint">· {m.state.outcome === "running" ? "in progress" : m.state.outcome}</span></span>
        <button className="btn small" onClick={() => download(fileName(m.name, "mission-report.md"), reportMarkdown(missionReport(m)), "text/markdown")}>Markdown</button>
        <button className="btn small" onClick={() => download(fileName(m.name, "mission-report.json"), JSON.stringify(missionReport(m), null, 2), "application/json")}>JSON</button>
      </li>)}</ul>
        : <EmptyState title="No saved missions" action={<button className="btn small" onClick={() => onGo("missionsim")}>Open Mission Simulation</button>}>Mission reports appear here once a mission has been created.</EmptyState>}
    </section>
  </aside>;
}
