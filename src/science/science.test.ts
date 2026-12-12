import { describe, expect, it } from "vitest";
import { audit as auditScenario } from "../domain/audit";
import { demoScenario as sampleScenario } from "../domain/sample";
import { DEFAULT_THRESHOLDS, nasaPreset } from "../thresholds";
import { buildAuditReport, auditReportMarkdown } from "../report/habitatReport";
import { assumptionRegistry } from "./assumptionRegistry";
import { evidenceSectionsForReport } from "./report";
import { REQUIREMENTS, traceability, traceSummary } from "./requirements";
import { breachRate, nominalRun } from "./verifyRun";

const s = sampleScenario();

describe("M24 assumption registry", () => {
  const list = assumptionRegistry();
  it("has unique ids, finite values and ranges that contain the value", () => {
    expect(new Set(list.map((a) => a.id)).size).toBe(list.length);
    for (const a of list) {
      expect(Number.isFinite(a.value), a.id).toBe(true);
      expect(a.range[0] <= a.value && a.value <= a.range[1], `${a.id} ${a.range} ${a.value}`).toBe(true);
      expect(a.source.length, a.id).toBeGreaterThan(3);
    }
  });
  it("labels electrolysis stoichiometry as physics with the exact value", () => {
    const w = list.find((a) => a.id === "ls.waterPerKgO2")!;
    expect(w.kind).toBe("physics");
    expect(w.value).toBeCloseTo(36 / 32, 6);
  });
});

describe("M24 verification runs", () => {
  it("nominal run is deterministic and physically plausible", () => {
    const a = nominalRun(s, "lunar", 6), b = nominalRun(s, "lunar", 6);
    expect(a).toEqual(b);
    expect(a.pressureMinKPa).toBeGreaterThan(80);
    expect(a.pressureMaxKPa).toBeLessThan(110);
    expect(a.o2FractionMax).toBeGreaterThan(0.15);
    expect(a.o2FractionMax).toBeLessThan(0.3);
    expect(a.co2AvgComplete).toBe(true);
    expect(a.co2Max1hKPa).toBeLessThanOrEqual(a.co2MaxKPa + 1e-9);
  });
  it("breach rate is zero into Earth's atmosphere and positive into vacuum", () => {
    expect(breachRate(s, "earth").kPaPerMin).toBe(0);
    expect(breachRate(s, "lunar").kPaPerMin).toBeGreaterThan(0);
  });
});

describe("M24 traceability", () => {
  const audit = auditScenario(s);
  const rows = traceability({ audit, thresholds: nasaPreset(), environment: "lunar", run: nominalRun(s, "lunar", 3), breach: breachRate(s, "lunar") });
  it("evaluates every requirement once", () => {
    expect(rows.length).toBe(REQUIREMENTS.length);
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length);
  });
  it("every referenced test file exists", () => {
    const files = new Set(Object.keys(import.meta.glob("/src/**/*.test.{ts,tsx}")).map((k) => k.slice(1)));
    files.add("src/science/science.test.ts"); // import.meta.glob leaves out the importing file itself
    expect(files.size).toBeGreaterThan(10);
    for (const r of REQUIREMENTS) for (const f of r.verification) expect(files.has(f), `${r.id}: ${f}`).toBe(true);
  });
  it("never passes a requirement whose numbers are not transcribed", () => {
    for (const id of ["V2 6003", "V2 6012", "Rev F 8.1"]) expect(rows.find((r) => r.id === id)!.status).not.toBe("pass");
  });
  it("CO₂ passes for the sample in nominal operation and fails when the CO₂ is forced high", () => {
    expect(rows.find((r) => r.id === "V2 6004")!.status).toBe("pass");
    const bad = traceability({ audit, thresholds: nasaPreset(), environment: "lunar", breach: null, run: { ...nominalRun(s, "lunar", 3), co2Max1hKPa: 0.6 } });
    expect(bad.find((r) => r.id === "V2 6004")!.status).toBe("fail");
  });
  it("egress follows the audit: an error finding makes it fail", () => {
    expect(rows.find((r) => r.id === "Rev F 8.3")!.status).toBe(audit.findings.some((f) => f.severity === "error" && ["EGR-01", "EGR-02", "EGR-03"].includes(f.ruleId)) ? "fail" : "pass");
    const broken = { ...audit, findings: [...audit.findings, { id: "x", ruleId: "EGR-01", severity: "error" as const, category: "egress" as const, title: "No route", message: "", recommendation: "", affectedZoneIds: [] }] };
    expect(traceability({ audit: broken, thresholds: nasaPreset(), environment: "lunar", run: null, breach: null }).find((r) => r.id === "Rev F 8.3")!.status).toBe("fail");
  });
  it("without a run or audit nothing passes", () => {
    const empty = traceability({ audit: null, thresholds: DEFAULT_THRESHOLDS, environment: "orbit", run: null, breach: null });
    expect(traceSummary(empty).pass).toBe(0);
  });
  it("adds traceability and assumption sections to the audit report", () => {
    const sections = evidenceSectionsForReport(rows, assumptionRegistry(), "note");
    const json = JSON.stringify(s);
    const md = auditReportMarkdown(buildAuditReport({ audit, auditedJson: json, currentJson: json, appVersion: "test", extraSections: sections }));
    expect(md).toContain("Standards traceability (NASA-STD-3001)");
    expect(md).toContain("V2 6004");
    expect(md).toContain("Model assumption registry");
    expect(md).toContain("not NASA verification");
  });
});
