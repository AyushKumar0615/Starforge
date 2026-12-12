import { describe, expect, it } from "vitest";
import { audit } from "./audit";
import { demoScenario } from "./sample";
import type { HabitatScenario } from "./types";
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
