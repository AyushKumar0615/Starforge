import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "../domain/assumptions";
import { auditBuilding } from "../safety/buildingAudit";
import { compareEmergency } from "../safety/resilience";
import { demoScenario } from "../domain/sample";
import { structuralSafety } from "../domain/structuralSafety";
import { engineeringReport, reportToHtml, reportToMarkdown } from "./engineeringReport";

const NOW = "2026-01-01T00:00:00.000Z";
const s = demoScenario(NOW);
const audit = auditBuilding(s, ASSUMPTIONS, new Date(0));
const base = { project: s, generatedAt: NOW, audit: { result: audit, stale: false } };

describe("habitat engineering report", () => {
  it("reports the audit's own findings, each with where, evidence, threshold, rationale and action", () => {
    const r = engineeringReport(base);
    const sec = r.sections.find((x) => x.title === "Habitat audit")!;
    expect(sec.findings!.map((f) => f.ruleId).sort()).toEqual(audit.findings.map((f) => f.ruleId).sort());
    const egr02 = sec.findings!.find((f) => f.ruleId === "EGR-02")!;
    expect(egr02.where).toContain("Medical bay");
    expect(egr02.threshold).toBe(`${ASSUMPTIONS.exitClearanceDepth} m deep in front of each exit`);
    expect(egr02.evidence.find((e) => e.label === "Clearance depth")?.value).toBe(`${ASSUMPTIONS.exitClearanceDepth} m`);
    expect(egr02.why).toBeTruthy();
    expect(sec.rows.find((x) => x.label === "Score")).toEqual({ label: "Score", value: `${audit.score}/100`, tag: "Estimated" });
  });

  it("tags every value with its source, and inputs come from the design", () => {
    const r = engineeringReport(base);
    for (const sec of r.sections) for (const row of sec.rows) expect(["Input", "Estimated", "Simulated", "Assumed"]).toContain(row.tag);
    const inputs = r.sections[0].rows;
    expect(inputs.find((x) => x.label === "Crew")).toEqual({ label: "Crew", value: String(s.crewSize), tag: "Input" });
    expect(r.sections.find((x) => x.title === "Structural screening")!.findings!.length).toBe(structuralSafety(s).findings.length);
  });

  it("says what is missing instead of filling it in: no audit, stale audit, no emergency or drill", () => {
    const none = engineeringReport({ ...base, audit: null });
    expect(none.sections.find((x) => x.title === "Habitat audit")!.note).toMatch(/not been run/);
    expect(none.notIncluded).toEqual(expect.arrayContaining(["Emergency comparison (not run for this design)", "Timed drill (not run for this design)"]));
    expect(none.sections.some((x) => /Emergency comparison|Timed emergency drill|Life support/.test(x.title))).toBe(false);
    const stale = engineeringReport({ ...base, audit: { result: audit, stale: true } });
    expect(stale.sections.find((x) => x.title === "Habitat audit")!.note).toMatch(/changed after this audit/);
  });

  it("includes a simulated emergency comparison and drill only when given, tagged Simulated", () => {
    const comparison = compareEmergency(s, { kind: "primary", moduleId: "core" }, ASSUMPTIONS, audit);
    const r = engineeringReport({ ...base, emergency: { label: "Primary exit blocked", comparison }, drill: { seconds: 60, evacuation: { total: 4, evacuated: 2, stranded: 1, completionS: null } } });
    const em = r.sections.find((x) => x.title === "Emergency comparison: Primary exit blocked")!;
    expect(em.rows.find((x) => x.label === "Rooms without a route")).toEqual({ label: "Rooms without a route", value: String(comparison.inaccessible.length), tag: "Simulated" });
    const drill = r.sections.find((x) => x.title.startsWith("Timed emergency drill"))!;
    expect(drill.rows.find((x) => x.label === "Evacuation complete at")?.value).toMatch(/Not complete/);
    expect(r.notIncluded.some((x) => x.startsWith("Emergency comparison") || x.startsWith("Timed drill"))).toBe(false);
  });

  it("Markdown and HTML carry the disclaimer, and HTML escapes design text", () => {
    const named = { ...s, name: "<script>x</script> | lab" };
    const r = engineeringReport({ ...base, project: named });
    const markdown = reportToMarkdown(r);
    expect(markdown).toContain("Not a certified engineering analysis.");
    expect(markdown).toContain("\\| lab");
    const html = reportToHtml(r, "<svg></svg>");
    expect(html).not.toContain("<script>x</script>");
    expect(html).toContain("&lt;script&gt;");
    expect(html).toContain("<svg></svg>");
    expect(html).toContain("Not a certified engineering analysis.");
  });
});
