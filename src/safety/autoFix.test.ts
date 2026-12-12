import { describe, expect, it } from "vitest";
import { auditBuilding } from "./buildingAudit";
import { autoFix } from "./autoFix";
import { demoScenario } from "../domain/sample";

const s = demoScenario("2026-01-01T00:00:00.000Z");
const errors = (x: typeof s) => auditBuilding(x).findings.filter((f) => f.severity === "error");

describe("one-click fixes for audit errors", () => {
  it("fixes each demo error without adding new ones", () => {
    const before = errors(s);
    expect(before.length).toBeGreaterThan(0);
    for (const f of before) {
      const fixed = autoFix(s, f, undefined, 5000);
      expect(fixed, f.title).not.toBeNull();
      const after = errors(fixed!);
      expect(after.length).toBeLessThan(before.length);
      expect(after.some((x) => x.id === f.id)).toBe(false);
    }
  });
  it("widens an exit narrower than the passage model", () => {
    const narrow = { ...s, exits: s.exits.map((e) => ({ ...e, width: 0.5 })) };
    const f = errors(narrow).find((x) => x.ruleId === "EGR-03")!;
    expect(f).toBeDefined();
    const fixed = autoFix(narrow, f, undefined, 5000)!;
    expect(fixed.exits.every((e) => e.width >= 0.5)).toBe(true);
    expect(errors(fixed).some((x) => x.ruleId === "EGR-03")).toBe(false);
  });
  it("enlarges a rectangular habitat when a room cannot be moved inside it", () => {
    const small = { ...s, habitat: { ...s.habitat, width: 10 } };
    const f = errors(small).find((x) => x.ruleId === "GEO-01")!;
    expect(f).toBeDefined();
    const fixed = autoFix(small, f, undefined, 10000)!;
    expect(fixed).not.toBeNull();
    expect(errors(fixed).some((x) => x.id === f.id)).toBe(false);
  });
  it("offers nothing when no change helps (no exit at all)", () => {
    const none = { ...s, exits: [] };
    const f = errors(none).find((x) => x.ruleId === "EGR-01" && !x.affectedZoneIds.length)!;
    expect(autoFix(none, f, undefined, 800)).toBeNull();
  });
});
