import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "./assumptions";
import { evidenceLabel, RULE_RATIONALE, thresholdFor } from "./ruleRationale";

// Every rule id written in an engine source (domain, simulations, optimizer, design, mission, safety) must have a
// rationale entry, and every entry must belong to a rule that exists: a new rule cannot ship unexplained.
// M24 merge: safety/ joins the scan — buildingAudit (MOD-*) and resilience (RES-*) moved there when
// origin/main gave them imports from sim and mission (D-02 allows only downward imports).
const sources = import.meta.glob(["../{domain,sim,optimize,design,mission,safety}/**/*.ts", "!../**/*.test.ts", "!./ruleRationale.ts"], { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const emitted = new Set(Object.values(sources).flatMap((src) => [...src.matchAll(/["`]([A-Z]+-\d{2})["`:]/g)].map((m) => m[1])));

describe("rule rationale catalogue", () => {
  it("scans the engines (sanity: known rules from each engine are found)", () => {
    expect(Object.keys(sources).length).toBeGreaterThan(20);
    for (const id of ["GEO-01", "EGR-06", "STR-01", "STR-14", "MOD-02", "PRE-02", "RES-03", "EGR-08"]) expect(emitted).toContain(id);
  });

  it("has an entry for every rule id an engine emits, and no entry for a rule that does not exist", () => {
    expect([...emitted].filter((id) => !RULE_RATIONALE[id]).sort()).toEqual([]);
    expect(Object.keys(RULE_RATIONALE).filter((id) => !emitted.has(id)).sort()).toEqual([]);
  });

  it("every entry is complete, and thresholds are read from ASSUMPTIONS", () => {
    for (const [id, r] of Object.entries(RULE_RATIONALE)) for (const k of ["name", "checks", "why", "impact"] as const) expect(r[k].length, `${id}.${k}`).toBeGreaterThan(k === "name" ? 3 : 10);
    expect(thresholdFor("EGR-02")).toBe(`${ASSUMPTIONS.exitClearanceDepth} m deep in front of each exit`);
    expect(thresholdFor("STR-10", { ...ASSUMPTIONS, safety: { ...ASSUMPTIONS.safety, roomLoadLimitKgM2: 999 } })).toBe("999 kg/m²");
    expect(thresholdFor("EGR-07")).toBeUndefined();
  });

  it("evidence keys get a label and only the unit their suffix names", () => {
    expect(evidenceLabel("loadKgM2")).toEqual({ label: "Load", unit: "kg/m²" });
    expect(evidenceLabel("overlapM2")).toEqual({ label: "Overlap", unit: "m²" });
    expect(evidenceLabel("groupEstimateS")).toEqual({ label: "Group estimate", unit: "s" });
    expect(evidenceLabel("nearestNeighbourMaxM")).toEqual({ label: "Nearest neighbour max", unit: "m" });
    expect(evidenceLabel("smokeThresholdMgM3")).toEqual({ label: "Smoke threshold", unit: "mg/m³" });
    expect(evidenceLabel("reachableFromCore")).toEqual({ label: "Reachable from core", unit: undefined });
    expect(evidenceLabel("x")).toEqual({ label: "X", unit: undefined });
    expect(evidenceLabel("M")).toEqual({ label: "M", unit: undefined });
  });
});
