import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "../../domain/assumptions";
import { auditBuilding } from "../../safety/buildingAudit";
import { demoScenario } from "../../domain/sample";
import type { Finding } from "../../domain/types";
import { ReportsPanel } from "../ReportsPanel";
import { FindingExplanation } from "./FindingExplanation";

const s = demoScenario("2026-01-01T00:00:00.000Z");
const audit = auditBuilding(s, ASSUMPTIONS, new Date(0));
const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("explainable finding", () => {
  it("shows where, rule, threshold, evidence with units, why, impact and the engine's action", () => {
    const f = audit.findings.find((x) => x.ruleId === "EGR-02")!;
    const t = text(renderToString(createElement(FindingExplanation, { f, project: s })));
    for (const part of ["Medical bay", "EGR-02 · Exit keep-clear area", `${ASSUMPTIONS.exitClearanceDepth} m deep in front of each exit`, "Clearance depth", "Why it matters", "Possible impact", f.recommendation, "Rule rationale (HABITERRA prototype)"]) expect(t).toContain(part);
  });

  it("a rule without a catalogue entry shows no rationale, only what the finding itself says", () => {
    const f: Finding = { id: "X", ruleId: "ZZZ-99", severity: "warning", category: "space", title: "t", message: "m", recommendation: "Do this.", affectedZoneIds: [] };
    const t = text(renderToString(createElement(FindingExplanation, { f, project: s })));
    expect(t).toContain("Do this.");
    expect(t).not.toMatch(/Why it matters|Possible impact|Rule rationale|Threshold/);
  });
});

describe("Mission Reports panel", () => {
  it("lists what the report includes and what is missing, and offers the exports", () => {
    const html = text(renderToString(createElement(ReportsPanel, { hidden: false, missions: [], onGo: () => {}, input: { project: s, audit: { result: audit, stale: true } } })));
    expect(html).toMatch(/Stale Habitat audit · out of date/);
    expect(html).toMatch(/Not included Emergency comparison · not run for this design/);
    for (const b of ["Download Markdown", "Download HTML", "Print / Save as PDF", "No saved missions"]) expect(html).toContain(b);
  });
});
