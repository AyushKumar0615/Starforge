import { describe, expect, it } from "vitest";
import { audit, overallStatus, scoreFindings, unscoredCategories, unscoredFindings } from "./audit";
import { ASSUMPTIONS } from "./assumptions";
import { auditBuilding } from "../safety/buildingAudit";
import { demoScenario } from "./sample";
import type { Finding, HabitatScenario, Severity } from "./types";
import { best, perfIt } from "../testing/perf";

const T = new Date("2026-01-01T00:00:00Z");
const ids = (s: HabitatScenario) => audit(s, undefined, T).findings.map((f) => f.ruleId).sort();
const move = (s: HabitatScenario, id: string, x: number, y: number, width?: number, length?: number): HabitatScenario => ({
  ...s,
  zones: s.zones.map((z) => (z.id === id ? { ...z, rect: { x, y, width: width ?? z.rect.width, length: length ?? z.rect.length } } : z)),
});

// The demo layout with its three intentional issues fixed.
const fixed = () => {
  let s = demoScenario("t");
  s = move(s, "z-work", 5.5, 5, 2.5, 3);
  s = move(s, "z-medical", 1, 5);
  s = move(s, "z-exercise", 10, 5, 2, 3);
  return s;
};

describe("audit", () => {
  it("demo scenario has exactly its three intentional issues", () => {
    expect(ids(demoScenario("t"))).toEqual(["EGR-02", "GEO-02", "NOISE-01"]);
    const r = audit(demoScenario("t"), undefined, T);
    expect(r.overallStatus).toBe("unsafe");
    expect(r.findings.find((f) => f.ruleId === "GEO-02")!.affectedZoneIds.sort()).toEqual(["z-storage", "z-work"]);
    expect(r.findings.find((f) => f.ruleId === "NOISE-01")!.affectedZoneIds.sort()).toEqual(["z-exercise", "z-work"]);
    expect(r.findings.find((f) => f.ruleId === "EGR-02")!.affectedZoneIds).toEqual(["z-medical"]);
  });

  it("valid layout has no findings, scores 100 and is safe", () => {
    const r = audit(fixed(), undefined, T);
    expect(r.findings).toEqual([]);
    expect(r.score).toBe(100);
    expect(r.overallStatus).toBe("safe");
    expect(r.routes).toHaveLength(7);
    expect(r.metrics.reachableZoneCount).toBe(7);
  });

  it("out of bounds produces GEO-01", () => expect(ids(move(fixed(), "z-sleep", 9, 0))).toContain("GEO-01"));

  it("volume per crew changes with crew size and mission length", () => {
    const twelve = audit({ ...fixed(), crewSize: 12 }, undefined, T).findings.find((f) => f.ruleId === "AREA-01")!;
    expect(twelve.evidence).toMatchObject({ volumePerCrewM3: 19.2, targetM3: 20 });
    expect(twelve.severity).toBe("warning");
    expect(audit({ ...fixed(), crewSize: 20 }, undefined, T).findings.find((f) => f.ruleId === "AREA-01")!.severity).toBe("error");
    expect(ids({ ...fixed(), crewSize: 4, missionDurationDays: 30 })).not.toContain("AREA-01");
  });

  it("crew and mission length scale sleep and storage targets", () => {
    expect(ids({ ...fixed(), crewSize: 6 })).toContain("CREW-01"); // 12 m² < 6 × 2.5
    expect(ids({ ...fixed(), missionDurationDays: 400 })).toContain("MISSION-01"); // 7.5 m² < 4 × 400 × 0.01
  });

  it("adjacency finding references both zones", () => {
    const f = audit(move(fixed(), "z-food", 2.5, 0), undefined, T).findings.find((f) => f.ruleId === "ADJ-01")!;
    expect(f.affectedZoneIds.sort()).toEqual(["z-food", "z-hygiene"]);
  });

  it("missing zone types produce REQ-01", () => {
    const s = fixed();
    expect(ids({ ...s, zones: s.zones.filter((z) => z.type !== "medical") })).toEqual(["REQ-01"]);
  });

  it("walled-in zone is unreachable (EGR-01)", () => {
    // Box the medical bay in with storage on every open side.
    const s = fixed();
    const boxed: HabitatScenario = { ...s, zones: [...s.zones, { id: "wall", type: "storage" as const, name: "Wall", rect: { x: 0, y: 2.5, width: 4, length: 3 } }].map((z) => (z.id === "z-medical" ? { ...z, rect: { x: 0, y: 6, width: 2, length: 2 } } : z)) };
    const wall2: HabitatScenario = { ...boxed, zones: [...boxed.zones, { id: "wall2", type: "storage" as const, name: "Wall 2", rect: { x: 2, y: 5.5, width: 1, length: 2.5 } }] };
    const r = audit(wall2, undefined, T);
    expect(r.findings.some((f) => f.ruleId === "EGR-01" && f.affectedZoneIds[0] === "z-medical")).toBe(true);
  });

  it("no exits makes the layout unsafe", () => {
    const r = audit({ ...fixed(), exits: [] }, undefined, T);
    expect(r.findings.some((f) => f.ruleId === "EGR-01")).toBe(true);
    expect(r.overallStatus).toBe("unsafe");
  });

  it("exit narrower than the passage width produces EGR-03", () => {
    const s = fixed();
    expect(ids({ ...s, exits: [{ ...s.exits[0], width: 0.8 }] })).toEqual(["EGR-03"]);
    expect(ids({ ...s, exits: [{ ...s.exits[0], width: 1 }] })).toEqual([]);
  });

  it("all seven zone types are recognised and routed", () => {
    const r = audit(fixed(), undefined, T);
    expect(new Set(fixed().zones.map((z) => z.type)).size).toBe(7);
    expect(r.routes.map((x) => x.zoneId).sort()).toEqual(fixed().zones.map((z) => z.id).sort());
  });

  it("is deterministic", () => expect(audit(demoScenario("t"), undefined, T)).toEqual(audit(demoScenario("t"), undefined, T)));
});

describe("addZone placement", () => {
  it("adding all seven types to an empty habitat keeps every zone routable", async () => {
    const { addZone, blankScenario } = await import("../scenarioOps");
    const { ZONE_TYPES } = await import("./types");
    let s = blankScenario();
    for (const t of ZONE_TYPES) s = addZone(s, t).scenario;
    const r = audit(s, undefined, T);
    expect(r.findings.filter((f) => f.ruleId.startsWith("GEO") || f.ruleId.startsWith("EGR"))).toEqual([]);
    expect(r.metrics.reachableZoneCount).toBe(7);
  });
});

describe("performance at the limits", () => {
  perfIt("audits a 60 m × 60 m habitat with 200 zones quickly", () => {
    const zones = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: "storage" as const, name: `Z${i}`, rect: { x: (i % 20) * 3, y: Math.floor(i / 20) * 6, width: 2, length: 2 } }));
    const s: HabitatScenario = { ...demoScenario("t"), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 2.4 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], zones };
    const r = audit(s, undefined, T);
    const ms = best(() => audit(s, undefined, T), 5);
    expect(r.metrics.reachableZoneCount).toBe(200);
    expect(ms).toBeLessThan(1000); // generous for slow CI; typically well under 100 ms
  });
});

// D-044 — the score and the status must not contradict each other silently.
// `categoryMax.structure` is 0 (since M9), so a structural finding sets the status and costs no points: the
// audit can report a full score and UNSAFE at once. The scoring is deliberately left as it is; what these
// tests pin down is that the unscored findings are reported, keep their severity, and are discoverable by
// every surface that shows a score. Nothing here may be "fixed" by hiding or downgrading a finding.
describe("unscored findings (D-044)", () => {
  const T2 = new Date("2026-01-01T00:00:00Z");
  // The clean demo plus an upper storey whose floor surface collides with the ground floor's clear height
  // (STR-01, error) and which has no stair or ladder (STR-08, error). Both are category "structure".
  const withBadStorey = (): HabitatScenario => ({
    ...fixed(),
    building: { floors: [{ id: "upper", name: "Upper deck", elevation: 1, clearHeight: 2.2, width: 12, length: 8, zones: [] }], connections: [] },
  });
  const f = (ruleId: string, severity: Severity, category: Finding["category"]): Finding =>
    ({ id: ruleId, ruleId, severity, category, title: ruleId, message: "", recommendation: "", affectedZoneIds: [] });

  // M24 merge: suman's P0-1 (approved by the owner) gives "structure" 20 points and caps the score of an unsafe
  // layout, so the D-044 case — a full score on an UNSAFE layout — can no longer happen with the defaults.
  // unscoredFindings stays: it still names findings in any category configured to be worth 0 points.
  it("REGRESSION: an UNSAFE layout cannot show a full score (structure is scored and unsafe is capped)", () => {
    const clean = auditBuilding(fixed(), ASSUMPTIONS, T2);
    expect(clean.score).toBe(100);
    expect(clean.overallStatus).toBe("safe");
    expect(unscoredFindings(clean.findings)).toEqual([]);

    const r = auditBuilding(withBadStorey(), ASSUMPTIONS, T2);
    expect(r.overallStatus).toBe("unsafe");
    expect(r.score).toBeLessThanOrEqual(ASSUMPTIONS.unsafeScoreCap);
    expect(r.findings.filter((x) => x.category === "structure").map((x) => x.ruleId).sort()).toEqual(["STR-01", "STR-08"]);
    expect(unscoredFindings(r.findings)).toEqual([]); // structure is worth points now
  });

  it("does not hide, remove or downgrade anything: the unscored findings are still in the result", () => {
    const r = auditBuilding(withBadStorey(), ASSUMPTIONS, T2);
    for (const u of unscoredFindings(r.findings)) {
      const inResult = r.findings.find((x) => x.id === u.id);
      expect(inResult).toBe(u); // the same object, not a copy with a softened severity
      expect(inResult!.severity).toBe("error");
      expect(inResult!.recommendation.length).toBeGreaterThan(0);
    }
    expect(r.findings.filter((x) => x.severity === "error").length).toBe(2);
  });

  it("structural errors cost points in the structure category", () => {
    const clean = auditBuilding(fixed(), ASSUMPTIONS, T2);
    const bad = auditBuilding(withBadStorey(), ASSUMPTIONS, T2);
    const str = (r: typeof clean) => r.scoreBreakdown.find((b) => b.category === "structure")!.score;
    expect(str(bad)).toBeLessThan(str(clean));
    expect(bad.scoreCappedFrom ?? bad.score).toBe(bad.scoreBreakdown.reduce((t, b) => t + b.score, 0));
  });

  it("a structural warning alone gives CAUTION below a full score", () => {
    const findings = [f("STR-02", "warning", "structure")];
    expect(overallStatus(findings)).toBe("caution");
    expect(scoreFindings(findings).reduce((t, b) => t + b.score, 0)).toBeLessThan(100);
    expect(unscoredFindings(findings)).toHaveLength(0);
  });

  it("the status never reads safe while an error exists, whatever the category", () => {
    for (const category of ["geometry", "space", "adjacency", "noise", "egress", "structure"] as const) {
      expect(overallStatus([f("X-01", "error", category)])).toBe("unsafe");
      expect(overallStatus([f("X-01", "warning", category)])).toBe("caution");
      expect(overallStatus([f("X-01", "info", category)])).toBe("safe");
    }
  });

  it("is driven by categoryMax, not by the category name", () => {
    const findings = [f("STR-01", "error", "structure"), f("GEO-01", "error", "geometry")];
    const unscoredStructure = { ...ASSUMPTIONS, categoryMax: { ...ASSUMPTIONS.categoryMax, structure: 0 } };
    expect(unscoredFindings(findings, unscoredStructure).map((x) => x.ruleId)).toEqual(["STR-01"]);
    // Give structure points and it stops being unscored; take geometry's away and it starts.
    const scored = { ...ASSUMPTIONS, categoryMax: { ...ASSUMPTIONS.categoryMax, structure: 10 } };
    expect(unscoredFindings(findings, scored)).toEqual([]);
    const flipped = { ...ASSUMPTIONS, categoryMax: { ...ASSUMPTIONS.categoryMax, structure: 10, geometry: 0 } };
    expect(unscoredFindings(findings, flipped).map((x) => x.ruleId)).toEqual(["GEO-01"]);
  });

  it("reports nothing to show when every finding is scored", () => {
    const r = audit(demoScenario("t"), undefined, T2); // 3 intentional issues, all in scored categories
    expect(r.findings.length).toBe(3);
    expect(unscoredFindings(r.findings)).toEqual([]);
    expect(unscoredCategories(r.findings)).toEqual([]);
  });
});
