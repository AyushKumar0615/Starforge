import { describe, expect, it } from "vitest";
import { audit as runAudit } from "../domain/audit";
import { demoScenario } from "../domain/sample";
import { compareAudits } from "./ResultsPanel";

describe("audit before/after comparison (P2)", () => {
  it("lists resolved and new findings and the score change from real audits", () => {
    const s = demoScenario("t");
    const before = runAudit(s);
    // Move the medical bay out of the exit clearance (fixes EGR-02 in the demo).
    const after = runAudit({ ...s, zones: s.zones.map((z) => (z.id === "z-medical" ? { ...z, rect: { ...z.rect, x: 2 } } : z)) });
    const c = compareAudits(before, after);
    expect(c.resolved.map((f) => f.ruleId)).toContain("EGR-02");
    expect(c.score[1]).toBeGreaterThan(c.score[0]);
    expect(compareAudits(before, before)).toMatchObject({ resolved: [], added: [] });
  });
});
