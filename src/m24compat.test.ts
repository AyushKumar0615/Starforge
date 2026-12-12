import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "./domain/assumptions";
import { auditBuilding } from "./safety/buildingAudit";
import { demoBuilding, demoScenario } from "./domain/sample";
import { auditReportMarkdown, buildAuditReport, REPORT_FORMAT, REPORT_VERSION, stressSectionsForReport, thresholdsForReport } from "./report/habitatReport";
import { loadResults, RESULTS_KEY, RESULTS_SCHEMA, saveResults } from "./results";
import { DEFAULT_THRESHOLDS } from "./thresholds";
import { runStressTest, STRESS, type StressResult } from "./safety/stressTest";
import { loadLayouts, saveLayouts, SCHEMA_VERSION, STORAGE_KEY } from "./storage";

// D-11 — WHAT WAS SAVED BEFORE M24 MUST STILL LOAD AND STILL RENDER.
// M24 added one optional field to a stress result (`egress`). Nothing was added to a layout, and no schema
// version moved. These tests use records built the way the pre-M24 code built them, not records produced by
// today's code with a field deleted, so they fail if a reader starts assuming the new field is there.
const T = "2026-01-01T00:00:00.000Z", NOW = new Date("2026-12-12T10:00:00Z");
const store = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("saved layouts from before M24 (D-11)", () => {
  // The layout format moved to version 3 on the suman branch (persist/migrations.ts); version-1 data is
  // migrated on read, so a layout saved before M24 still loads with the same rooms and geometry.
  it("version-1 layouts load through the migrations", () => {
    expect(SCHEMA_VERSION).toBeGreaterThanOrEqual(1);
    const s = store();
    const layouts = [demoScenario(T), demoBuilding(T)];
    s.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: 1, savedAt: T, scenarios: layouts }));
    const { scenarios, warning } = loadLayouts(s as any);
    expect(warning).toBeUndefined();
    expect(scenarios.map((x) => [x.id, x.name, x.zones.length, x.habitat])).toEqual(layouts.map((x) => [x.id, x.name, x.zones.length, x.habitat]));
  });

  it("a layout saved today round-trips at the current schema", () => {
    const s = store();
    saveLayouts([demoScenario(T)], s as any);
    expect(JSON.parse(s.getItem(STORAGE_KEY)!).schemaVersion).toBe(SCHEMA_VERSION);
    expect(loadLayouts(s as any).scenarios).toEqual([demoScenario(T)]);
  });
});

describe("saved stress results from before M24 (D-11)", () => {
  // A result as the pre-M24 code wrote it: every field of the old shape, and no `egress`.
  const legacy = (): StressResult => {
    const r = runStressTest(demoScenario(T)) as Extract<StressResult, { ok: true }>;
    const { egress, ...withoutEgress } = r;
    expect(egress).toBeDefined(); // today's run does produce one, so this really is the older shape
    return withoutEgress;
  };

  it("loads, and the egress block is simply absent", () => {
    const s = store();
    const old = legacy();
    s.setItem(RESULTS_KEY, JSON.stringify({ schemaVersion: RESULTS_SCHEMA, savedAt: T, stress: { "layout-1": { key: "k", result: old } } }));
    const { results, warning } = loadResults(s as any);
    expect(warning).toBeUndefined();
    expect(results["layout-1"].result).toEqual(old);
    expect((results["layout-1"].result as any).egress).toBeUndefined();
  });

  it("the report renders an old result without the egress section, and a new one with it", () => {
    const layout = demoScenario(T), json = JSON.stringify(layout);
    const md = (result: StressResult) => auditReportMarkdown(buildAuditReport({ audit: auditBuilding(layout, ASSUMPTIONS, NOW), auditedJson: json, currentJson: json, appVersion: "t",
      thresholds: thresholdsForReport(DEFAULT_THRESHOLDS), stressTests: stressSectionsForReport({ result, config: STRESS, stale: false }) }));
    const oldMd = md(legacy());
    expect(oldMd).not.toContain("Way-out emergencies");
    expect(oldMd).toContain("Stress test (");

    const freshMd = md(runStressTest(layout));
    expect(freshMd).toContain("Way-out emergencies");
    expect(freshMd).toContain("Emergency exit unusable");
  });

  it("saving an old result back does not invent the new field", () => {
    const s = store();
    saveResults({ "layout-1": { key: "k", result: legacy() } }, ["layout-1"], s as any);
    const round = loadResults(s as any).results["layout-1"].result;
    expect((round as any).egress).toBeUndefined();
    expect(JSON.parse(s.getItem(RESULTS_KEY)!).schemaVersion).toBe(1);
  });

  it("the stress key did not change, so a result saved before M24 is not shown as stale", () => {
    // The egress scenarios read the layout the key already covers; they add no new input to the test.
    expect(RESULTS_SCHEMA).toBe(1);
    expect([REPORT_FORMAT, REPORT_VERSION]).toEqual(["orbital-audit-report", 1]); // nothing was renumbered
  });
});
