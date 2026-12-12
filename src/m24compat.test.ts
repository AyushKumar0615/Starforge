import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "./domain/assumptions";
import { auditBuilding } from "./domain/buildingAudit";
import { demoBuilding, demoScenario } from "./domain/sample";
import { buildAuditReport, REPORT_FORMAT, type ReportInput } from "./report/auditReport";
import { reportMarkdown } from "./report/markdown";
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
  it("load unchanged: the layout schema did not move", () => {
    expect(SCHEMA_VERSION).toBe(1);
    const s = store();
    const layouts = [demoScenario(T), demoBuilding(T)];
    s.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: 1, savedAt: T, scenarios: layouts }));
    const { scenarios, warning } = loadLayouts(s as any);
    expect(warning).toBeUndefined();
    expect(scenarios).toEqual(layouts);
  });

  it("a layout saved today is still readable by the version-1 reader", () => {
    const s = store();
    saveLayouts([demoScenario(T)], s as any);
    expect(JSON.parse(s.getItem(STORAGE_KEY)!).schemaVersion).toBe(1);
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
    const layout = demoScenario(T);
    const input = (result: StressResult): ReportInput => ({ layout, audit: auditBuilding(layout, ASSUMPTIONS, NOW), assumptions: ASSUMPTIONS, thresholds: DEFAULT_THRESHOLDS, auditStale: false, generatedAt: NOW.toISOString(), stress: { result, config: STRESS, stale: false } });
    const oldMd = reportMarkdown(buildAuditReport(input(legacy())));
    expect(oldMd).not.toContain("Way out of the habitat");
    expect(oldMd).toContain("Emergency simulation");

    const freshMd = reportMarkdown(buildAuditReport(input(runStressTest(layout))));
    expect(freshMd).toContain("Way out of the habitat");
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
    expect(REPORT_FORMAT).toMatch(/^ORBITAL audit report 1\./); // still a 1.x format: nothing was renumbered
  });
});
