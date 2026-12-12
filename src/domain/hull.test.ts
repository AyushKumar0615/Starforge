import { describe, expect, it } from "vitest";
import { audit } from "./audit";
import { auditBuilding } from "../safety/buildingAudit";
import { analyseEgress } from "./egress";
import { ceilingAt, hullBlocksCell, hullFindings, hullVolume, onDeck, roomFit } from "./hull";
import { fitHull, HULL_EXAMPLES } from "./hullPresets";
import { demoScenario } from "./sample";
import { scenarioProblems } from "./validate";

describe("curved hull examples", () => {
  // The Gaganyaan capsule is a ride, not a home: it is meant to fail the space target (see rocket.test.ts).
  for (const ex of HULL_EXAMPLES.filter((x) => x.kind !== "capsule"))
    it(`${ex.label}: valid, every room inside the hull and reachable`, () => {
      const s = ex.make("2026-12-11T00:00:00.000Z");
      expect(scenarioProblems(s)).toEqual([]);
      const r = auditBuilding(s);
      expect(r.overallStatus).toBe("safe");
      expect(r.findings.filter((f) => f.ruleId.startsWith("HULL") && f.severity === "error")).toEqual([]);
      expect(r.findings.filter((f) => f.ruleId === "EGR-01")).toEqual([]);
      expect(r.metrics.reachableZoneCount).toBe(r.metrics.totalZoneCount);
    });
});

describe("hull geometry", () => {
  it("a tube's deck spans the chord, with lower headroom at the sides", () => {
    const h = { kind: "cylinder" as const, diameter: 4.4 };
    const mid = ceilingAt(h, 12, 4, { x: 6, y: 2 }), side = ceilingAt(h, 12, 4, { x: 6, y: 0 });
    expect(mid).toBeCloseTo(3.117, 2);
    expect(side).toBeCloseTo(1.833, 2);
    expect(ceilingAt(h, 12, 4, { x: 6, y: -0.5 })).toBe(-Infinity);
  });
  it("round hulls only have floor inside the inscribed circle", () => {
    const h = { kind: "dome" as const, diameter: 12 };
    expect(onDeck(h, 12, 12, { x: 6, y: 6 })).toBe(true);
    expect(onDeck(h, 12, 12, { x: 0.5, y: 0.5 })).toBe(false);
    expect(ceilingAt(h, 12, 12, { x: 6, y: 6 })).toBeCloseTo(6);
    expect(roomFit(h, 12, 12, { x: 0, y: 0, width: 2, length: 2 }, 0, 2.6).outside).toBe(true);
  });
  it("a dome switches to the circular footprint: a corner room is GEO-01 (not also HULL-01); the egress grid closes the corners but keeps the exit open", () => {
    const s = fitHull(demoScenario("2026-12-11T00:00:00.000Z"), "dome");
    expect(s.habitat.width).toBe(12);
    expect(s.habitat.shape).toBe("cylinder");
    expect(scenarioProblems(s)).toEqual([]);
    expect(audit(s).findings.some((f) => f.ruleId === "GEO-01" && f.affectedZoneIds[0] === "z-hygiene")).toBe(true);
    expect(hullFindings(s, [{ id: "ground", name: "G", elevation: 0, clearHeight: 2.4, width: 12, length: 12, isGround: true, zones: s.zones }]).some((f) => f.ruleId === "HULL-01" && f.affectedZoneIds[0] === "z-hygiene")).toBe(false);
    expect(hullBlocksCell(s.hull!, 12, 12, { x: 0, y: 0, width: 0.5, length: 0.5 })).toBe(true);
    const keep = [{ x: 0, y: 3.5, width: 1.5, length: 1 }];
    expect(hullBlocksCell(s.hull!, 12, 12, { x: 0, y: 3.5, width: 0.5, length: 0.5 }, keep)).toBe(false);
  });
  it("module bulkheads block the floor except at the hatch", () => {
    const h = { kind: "modules" as const, diameter: 4.4, modules: 3, hatchWidth: 1.3 };
    expect(hullBlocksCell(h, 18, 4, { x: 6, y: 0, width: 0.5, length: 0.5 })).toBe(true);
    expect(hullBlocksCell(h, 18, 4, { x: 6, y: 1.5, width: 0.5, length: 0.5 })).toBe(false);
    const s = HULL_EXAMPLES[1].make("2026-12-11T00:00:00.000Z");
    const blocked = { ...s, zones: [...s.zones, { id: "plug", type: "storage" as const, name: "Plug", rect: { x: 11.5, y: 1.5, width: 1, length: 1 } }] };
    expect(analyseEgress(blocked).unreachable.has("lm-sleep")).toBe(true);
    expect(auditBuilding({ ...s, zones: [...s.zones.filter((q) => q.id !== "lm-sleep2"), { ...s.zones.find((q) => q.id === "lm-sleep2")!, rect: { x: 10.5, y: 2.5, width: 3, length: 1.5 } }] }).findings.some((f) => f.ruleId === "HULL-03")).toBe(true);
  });
  it("usable volume under a curved hull is less than the bounding box", () => {
    const h = { kind: "dome" as const, diameter: 12 };
    const v = hullVolume(h, 12, 12, [{ elevation: 0, clearHeight: 2.6, width: 12, length: 12 }]);
    expect(v).toBeGreaterThan(200);
    expect(v).toBeLessThan(12 * 12 * 2.6 * 0.8);
  });
  it("layouts without a hull are unchanged", () => {
    const s = demoScenario("2026-12-11T00:00:00.000Z");
    expect(s.hull).toBeUndefined();
    expect(auditBuilding(s).findings.some((f) => f.ruleId.startsWith("HULL"))).toBe(false);
  });
  it("rejects an invalid hull on import", () => {
    const s = { ...demoScenario("2026-12-11T00:00:00.000Z"), hull: { kind: "pyramid", diameter: 4 } };
    expect(scenarioProblems(s).some((p) => p.startsWith("hull"))).toBe(true);
  });
});

describe("3D structure inside a curved hull", () => {
  it("drops the box hull and lowers room walls where the shell comes down", async () => {
    const { buildStoreys } = await import("../view3d/storeys");
    const { defaultWallSettings } = await import("../view3d/structure");
    const s = HULL_EXAMPLES[3].make("2026-12-11T00:00:00.000Z");
    const st = buildStoreys(s, defaultWallSettings(s))[0].structure;
    expect(st.parts.some((p) => p.layer === "shell" || p.layer === "roof")).toBe(false);
    const wallTops = st.parts.filter((p) => p.layer === "walls" && p.zoneId === "do-exercise").map((p) => p.box.centre.y + p.box.size.y / 2);
    expect(Math.min(...wallTops)).toBeLessThan(2.6);
    expect(Math.max(...wallTops)).toBeCloseTo(2.6, 5);
    // the floor outside the dome is closed to the walkthrough
    expect(st.colliders.length).toBeGreaterThan(st.parts.filter((p) => p.collide).length);
  });
  it("box layouts keep their box hull", async () => {
    const { buildStoreys } = await import("../view3d/storeys");
    const { defaultWallSettings } = await import("../view3d/structure");
    const s = demoScenario("2026-12-11T00:00:00.000Z");
    expect(buildStoreys(s, defaultWallSettings(s))[0].structure.parts.some((p) => p.layer === "shell")).toBe(true);
  });
  it("a horizontal tube needs a rectangular deck; round shells sit on Mohit's circular footprint", () => {
    const tube = fitHull(demoScenario("2026-12-11T00:00:00.000Z"), "cylinder");
    expect(tube.habitat.shape).toBe("rectangle");
    expect(scenarioProblems({ ...tube, habitat: { ...tube.habitat, shape: "cylinder", length: tube.habitat.width } }).some((p) => p.includes("horizontal tube"))).toBe(true);
    for (const ex of HULL_EXAMPLES.filter((e) => e.kind === "dome" || e.kind === "inflatable")) expect(ex.make("2026-12-11T00:00:00.000Z").habitat.shape).toBe("cylinder");
  });
});
