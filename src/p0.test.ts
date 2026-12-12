import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "./domain/assumptions";
import { audit } from "./domain/audit";
import { auditBuilding } from "./safety/buildingAudit";
import { CREW_RESPONSE_S, FIRE, HUGGETT_J_PER_KG_O2 } from "./domain/hazards";
import { CORE } from "./domain/modules";
import { compareEmergency } from "./safety/resilience";
import { demoBuilding, demoScenario } from "./domain/sample";
import type { HabitatScenario, HabitatZone } from "./domain/types";
import { MISSION } from "./mission/mission";
import { evaluateFull, gate, lifeSupportSignature } from "./optimize/constraints";
import { planEvacuation } from "./sim/crewEvacuation";
import { advanceDrill, drillFrame, prepareDrill } from "./safety/emergencyDrill";
import { batteryCapacity, designLoadKW, nominalLoadKW, daylightAt, ENVIRONMENTS, generationKW, habitatOf, initialState, LIMITS_LS, readings, solarHourOf, step, sunlightAt, type Environment } from "./sim/lifeSupport";

// P0 FIXES from the 12 Dec 2026 audit: honest score (SC-01), optimizer safety invariants (OP-01), day/night per
// environment (PH-01), environment plumbing (PH-02), one fire and one response time (PH-03, EV-01), CO₂ caution (UX-01).

const T = "2026-01-01T00:00:00.000Z";
const room: HabitatZone = { id: "room", name: "Workroom", type: "work", rect: { x: 4, y: 3, width: 2, length: 2 }, door: { side: "south", offset: 1 } };
const single = (zones: HabitatZone[] = [room]): HabitatScenario => ({
  ...demoScenario(T), habitat: { shape: "rectangle", width: 10, length: 8, clearHeight: 2.4 }, zones,
  exits: [{ id: "primary", position: { x: 0, y: 4 }, width: 1 }, { id: "secondary", position: { x: 6, y: 8 }, width: 1 }],
});
const modular = (state: "open" | "failed" = "open"): HabitatScenario => ({
  ...single(), modules: [{ id: "lab", name: "Lab", kind: "laboratory", position: { x: 13, y: 0 }, habitat: single().habitat, zones: [{ ...room, id: "lab-room" }], exits: [] }],
  moduleConnections: [{ id: "hallway", from: CORE, to: "lab", state, kind: "airlock", height: 2, width: 1.2 }],
});
const structure = (r: ReturnType<typeof auditBuilding>) => r.scoreBreakdown.find((b) => b.category === "structure")!;

describe("P0-1 honest score: score and status can never disagree", () => {
  it("every category is scored and the maxima add up to 100", () => {
    const r = audit(single());
    expect(r.scoreBreakdown.map((b) => b.category).sort()).toEqual(["adjacency", "egress", "geometry", "noise", "space", "structure"]);
    expect(r.scoreBreakdown.reduce((t, b) => t + b.maxScore, 0)).toBe(100);
  });
  it("a heavy room costs Structure & pressure points (the audit's 50 t demo room left the score unchanged before P0)", () => {
    const s = demoScenario(T), light = auditBuilding(s), heavy = auditBuilding({ ...s, zones: s.zones.map((z, i) => (i === 0 ? { ...z, equipmentKg: 50_000 } : z)) });
    expect(heavy.findings.map((f) => f.ruleId)).toEqual(expect.arrayContaining(["STR-09", "STR-10"]));
    expect(structure(heavy).score).toBeLessThan(structure(light).score);
    expect(heavy.scoreCappedFrom ?? heavy.score).toBeLessThan(light.scoreCappedFrom ?? light.score);
    expect(heavy.score).toBeLessThanOrEqual(ASSUMPTIONS.unsafeScoreCap);
  });
  it("a failed module junction (PRE-01) costs points directly", () => {
    const open = auditBuilding(modular("open")), failed = auditBuilding(modular("failed"));
    expect(failed.findings.some((f) => f.ruleId === "PRE-01" && f.severity === "error")).toBe(true);
    expect(structure(failed).score).toBeLessThanOrEqual(structure(open).score - ASSUMPTIONS.deduction.error);
  });
  it("an unsafe layout is capped, a layout without errors is not", () => {
    for (const s of [demoScenario(T), demoBuilding(T), modular("failed"), single([room, { ...room, id: "twin", name: "Twin" }])]) {
      const r = auditBuilding(s);
      expect(r.overallStatus).toBe("unsafe");
      expect(r.score).toBeLessThanOrEqual(ASSUMPTIONS.unsafeScoreCap);
      if (r.scoreCappedFrom !== undefined) expect(r.scoreCappedFrom).toBeGreaterThan(r.score);
    }
    const ok = auditBuilding(single());
    expect(ok.overallStatus).not.toBe("unsafe");
    expect(ok.scoreCappedFrom).toBeUndefined();
    expect(ok.score).toBe(ok.scoreBreakdown.reduce((t, b) => t + b.score, 0));
  });
});

describe("P0-2 optimizer gate sees structure, pressure and life support", () => {
  const heavy = (x: number, y: number): HabitatScenario => single([{ ...room, rect: { ...room.rect, x, y }, equipmentKg: 800 }]);
  it("rejects a move that adds an off-centre load warning (STR-11), which the single-floor audit cannot see", () => {
    const before = evaluateFull(heavy(4, 3)), after = evaluateFull(heavy(0.5, 0.5));
    expect(before.safety.findings.some((f) => f.ruleId === "STR-11")).toBe(false);
    expect(after.safety.findings.some((f) => f.ruleId === "STR-11")).toBe(true);
    expect(after.audit.findings.some((f) => f.ruleId === "STR-11")).toBe(false); // the old gate's only view
    expect(gate(before, after, false).reasons.join()).toMatch(/new warning STR-11/);
    // The reverse move (fixing the warning) is allowed.
    expect(gate(after, before, false).reasons.join()).not.toMatch(/STR-11/);
  });
  it("includes pressure-boundary findings when junctions are configured", () => {
    expect(evaluateFull(modular("failed")).safety.findings.some((f) => f.ruleId === "PRE-01")).toBe(true);
  });
  it("the life-support signature ignores room positions but not which room holds the equipment or its ventilation", () => {
    const store: HabitatZone = { id: "store", name: "Stores", type: "storage", rect: { x: 1, y: 1, width: 2, length: 2 }, door: { side: "south", offset: 1 } };
    const s = single([room, store]);
    const moved = single([room, { ...store, rect: { ...store.rect, x: 6, y: 1 } }]);
    const closed = single([room, { ...store, door: { side: "south", offset: 1, state: "closed" } }]);
    expect(lifeSupportSignature(moved)).toBe(lifeSupportSignature(s));
    expect(lifeSupportSignature(closed)).not.toBe(lifeSupportSignature(s));
    expect(gate(evaluateFull(s), evaluateFull(closed), false).reasons).toContain("changes life-support equipment rooms");
  });
});

describe("P0-3 day and night follow the environment", () => {
  const h = habitatOf(demoScenario(T));
  const genAt = (env: Environment, hours: number, startHour = 6) => generationKW({ ...initialState(h, startHour, env), t: hours * 3600 }, h, env);
  it("Earth keeps the old 24 h arc exactly; Mars uses a 24.66 h sol", () => {
    for (let hr = 0; hr < 24; hr += 0.5) expect(sunlightAt("earth", hr)).toBeCloseTo(daylightAt(hr), 12);
    expect(solarHourOf({ startHour: 6, t: 24 * 3600 }, "earth")).toBeCloseTo(6, 9);
    expect(solarHourOf({ startHour: 6, t: ENVIRONMENTS.mars.sunCycleH * 3600 }, "mars")).toBeCloseTo(6, 6);
    expect(solarHourOf({ startHour: 6, t: 24 * 3600 }, "mars")).toBeLessThan(6);
  });
  it("a non-polar lunar site has ≈ 14.8 days of sunlight, then ≈ 14.8 days of night (it was a 24 h cycle)", () => {
    const halfDays = ENVIRONMENTS.lunar.sunCycleH / 2 / 24;
    expect(halfDays).toBeCloseTo(14.77, 1);
    expect(genAt("lunar", 12)).toBeGreaterThan(0); // the old model was dark again at 18:00
    expect(genAt("lunar", 24 * 7)).toBeGreaterThan(0);
    expect(genAt("lunar", 24 * 16)).toBe(0);
    expect(genAt("lunar", 24 * 28)).toBe(0);
    expect(genAt("lunar", 24 * 30)).toBeGreaterThan(0);
  });
  it("low orbit sees an eclipse every ≈ 92.7 min", () => {
    const periodMin = ENVIRONMENTS.orbit.sunCycleH * 60;
    expect(periodMin).toBeCloseTo(92.7, 1);
    const samples = Array.from({ length: 93 }, (_, i) => genAt("orbit", i / 60, 12));
    const dark = samples.filter((g) => g === 0).length;
    expect(dark).toBeGreaterThan(30);
    expect(dark).toBeLessThan(40); // ≈ 36 min eclipse
    expect(samples[0]).toBeGreaterThan(0);
  });
  it("energy storage is sized for the night: a lunar habitat keeps its systems through the first lunar night", () => {
    // Surface sizing (2026-12-12): lunar storage = 450 h of DESIGN load (nominal + heat-rejection power); orbit keeps nominal.
    expect(batteryCapacity(h, "lunar") / batteryCapacity(h, "orbit")).toBeCloseTo((designLoadKW(h) * 450) / (nominalLoadKW(h) * 24), 6);
    // Start at sunset with the store full (after a lunar day) and run 15 days of darkness on it, heating included.
    let s = { ...initialState(h, 18, "lunar") };
    s.batteryKWh = batteryCapacity(h, "lunar");
    for (let i = 0; i < 15 * 24; i++) for (let k = 0; k < 360; k++) s = step(s, h, "lunar");
    expect(s.shed).toEqual([]);
    expect(s.batteryKWh).toBeGreaterThan(0);
  });
});

describe("P0-4 drill, resilience and pressure loss use the chosen environment", () => {
  const power = (environment?: Environment) => prepareDrill(single(), { event: { kind: "power", moduleId: CORE }, minutes: 60, assignments: ["room"], environment });
  it("the drill defaults to orbit and otherwise uses the chosen surroundings", () => {
    expect(power().env).toBe("orbit");
    const lunar = power("lunar"), orbit = power("orbit");
    expect(lunar.initial.ls.batteryKWh).toBeGreaterThan(orbit.initial.ls.batteryKWh * 10);
    let a = lunar.initial, b = orbit.initial;
    for (let i = 0; i < 6; i++) { a = advanceDrill(lunar, a); b = advanceDrill(orbit, b); }
    expect(drillFrame(lunar, a).battery).toBeGreaterThan(drillFrame(orbit, b).battery);
  });
  it("the resilience power-failure comparison and its mission fire follow the environment", () => {
    const evidence = (env: Environment) => compareEmergency(single(), { kind: "power", moduleId: CORE }, ASSUMPTIONS, undefined, env).findings.find((f) => f.ruleId === "RES-03")!.evidence!;
    expect(Number(evidence("lunar").batteryKWh)).toBeGreaterThan(Number(evidence("orbit").batteryKWh));
  });
});

describe("P0-5 one fire and one crew response time; CO₂ caution at the NASA limit", () => {
  it("every fire model burns O₂ at Huggett's 13.1 MJ/kg (the lumped mission fire used 2 kg/h)", () => {
    const expected = (FIRE.heatW / HUGGETT_J_PER_KG_O2) * 3600;
    expect(FIRE.o2KgPerH).toBeCloseTo(5.496, 3);
    expect(MISSION.fire.o2KgPerH).toBe(expected);
    expect(MISSION.spatial.fireO2KgPerH).toBe(expected);
    expect(MISSION.fire.heatW).toBe(ASSUMPTIONS.drill.fireHeatW);
  });
  it("the drill and the audit group estimate use the same response time", () => {
    expect(ASSUMPTIONS.responseTime).toBe(CREW_RESPONSE_S);
    expect("responseS" in ASSUMPTIONS.drill).toBe(false);
    const plan = planEvacuation(single(), ["room"], ASSUMPTIONS);
    const fast = planEvacuation(single(), ["room"], { ...ASSUMPTIONS, responseTime: ASSUMPTIONS.responseTime - 10 });
    expect(plan.crew[0].finishS - fast.crew[0].finishS).toBeCloseTo(10, 6);
  });
  it("CO₂ caution is 0.40 kPa (3 mmHg, NASA-STD-3001 V2 6004)", () => {
    expect(LIMITS_LS.co2.caution).toBe(0.4);
    const h = habitatOf(demoScenario(T)), ls = initialState(h, 12, "orbit");
    const at = (kPa: number) => readings({ ...ls, n: { ...ls.n, co2: (kPa * 1000 * h.volumeM3) / (8.314 * (ls.tempC + 273.15)) } }, h, "orbit").find((r) => r.key === "co2")!.status;
    expect(at(0.38)).toBe("nominal");
    expect(at(0.45)).toBe("caution"); // nominal before P0
  });
});
