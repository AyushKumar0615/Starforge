import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "../domain/assumptions";
import { auditBuilding } from "../domain/buildingAudit";
import { demoScenario } from "../domain/sample";
import type { Finding } from "../domain/types";
import { diagnose, readNotes } from "./controlDiagnostics";
import { seriesOf, telemetry } from "./controlTelemetry";
import { readiness } from "./readiness";
import { compareMissions } from "./scenarioAnalysis";

const project = demoScenario();
const baseline = { ...auditBuilding(project, undefined, new Date(0)), findings: [] };
const finding = (severity: Finding["severity"], id = "fixture"): Finding => ({
  id, severity, ruleId: "PRE-02", category: "structure", safetyCategory: "Pressure Integrity", title: "Both airlock hatches open",
  evidence: { innerOpen: true, outerOpen: true }, affectedZoneIds: [], location: { moduleId: "core" }, message: "Exterior path open", recommendation: "Close a hatch",
});
const assess = (...findings: Finding[]) => readiness({ project, audit: { ...baseline, findings }, ...ASSUMPTIONS.control });

describe("Mission Control evidence", () => {
  it("distinguishes ready, warnings, blockers and missing audit evidence", () => {
    expect(assess().status).toBe("READY");
    expect(assess(finding("warning")).status).toBe("READY WITH WARNINGS");
    expect(assess(finding("error")).status).toBe("NOT READY");
    expect(readiness({ project, ...ASSUMPTIONS.control }).status).toBe("AWAITING AUDIT");
  });
  it("deduplicates evidence, prioritizes severity and traces diagnostic conclusions", () => {
    const report = assess(finding("warning"), finding("error"), finding("warning", "other"));
    expect(report.findings.map((item) => item.severity)).toEqual(["error", "warning"]);
    expect(report.blockers[0]).toMatchObject({ source: "PRE-02", moduleId: "core", action: "Close a hatch" });
    expect(diagnose(report.blockers[0])).toMatchObject({ cause: "Both hatches are open", strength: "Direct model evidence" });
    const unknown = { ...report.blockers[0], finding: undefined };
    expect(diagnose(unknown).cause).toBeUndefined();
  });
});

describe("Monitoring and notes", () => {
  it("flags missing and stale channels and assigns priorities from actual readings", () => {
    const feed = telemetry([{ key: "pressure", label: "Pressure", value: 65, unit: "kPa", status: "unsafe", note: "below limit" }], 1000, 3500, true);
    expect(feed).toMatchObject({ status: "Stale", available: 1, missing: 7 });
    expect(feed.streams.find((s) => s.key === "pressure")?.priority).toBe("High");
    expect(telemetry([], null, 1000, false).status).toBe("No samples");
  });
  it("orders measured values without filling gaps or mixing units", () => {
    const samples = [{ t: 2, values: { batteryKWh: 8, battery: 50 } }, { t: 1, values: { battery: 52 } },
      { t: 0, values: { batteryKWh: 9, battery: 54 } }, { t: 2, values: { batteryKWh: 7, battery: 43 } }];
    expect(seriesOf(samples, "batteryKWh")).toEqual([{ t: 0, value: 9 }, { t: 2, value: 7 }]);
    expect(seriesOf(samples, "battery")).toHaveLength(3);
  });
  it("loads timestamped operator notes and tolerates corrupt storage", () => {
    const note = { id: "n1", time: new Date(0).toISOString(), text: "Operator observation" };
    expect(readNotes(JSON.stringify([note, { id: "not a note" }]))).toEqual([note]);
    expect(readNotes("{")).toEqual([]);
  });
});

it("compares eight deterministic cases without mutating the layout", () => {
  const before = JSON.stringify(project);
  const results = compareMissions(project, "lunar", 0.03);
  expect(results).toHaveLength(8);
  expect(results).toEqual(compareMissions(project, "lunar", 0.03));
  expect(results[0].failed).toEqual([]);
  expect(results[2].failed).toContain("o2Generator");
  expect(results[3].failed).toContain("scrubber");
  expect(results[5].evacuated).toBe(true);
  expect(results[6].failed).toContain("recycler");
  expect(results[7].failed).toHaveLength(3);
  expect(JSON.stringify(project)).toBe(before);
});
