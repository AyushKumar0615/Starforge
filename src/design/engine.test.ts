import { describe, expect, it } from "vitest";
import { auditBuilding } from "../safety/buildingAudit";
import { contains, emergencyExit, openingFits } from "../domain/envelope";
import { overlapArea } from "../domain/geometry";
import { demoBuilding, demoScenario } from "../domain/sample";
import type { HabitatScenario } from "../domain/types";
import { scenarioProblems } from "../domain/validate";
import { evaluateFull } from "../optimize/constraints";
import { nominalLoadKW, habitatOf } from "../sim/lifeSupport";
import { analyse, explainCandidate } from "./analysis";
import { evaluateDesign, lifeSupportDay } from "./evaluate";
import { generateDesigns, generationKey, type GenerationResult } from "./generate";
import { DEFAULT_PARETO } from "./objectives";
import { defaultRequirements, designSupport, requirementProblems, requirementsKey, type DesignRequirements } from "./requirements";
import { envelopeLadder, packDoubleLoaded, resizeEnvelope, withMission, withSecondaryExit } from "./transform";

const T = "2026-01-01T00:00:00.000Z";
const deepFreeze = <X,>(o: X): X => { Object.freeze(o); for (const v of Object.values(o as object)) if (v && typeof v === "object" && !Object.isFrozen(v)) deepFreeze(v); return o; };
let memo: { base: HabitatScenario; req: DesignRequirements; result: GenerationResult } | null = null;
const demoRun = () => {
  if (!memo) { const base = deepFreeze(demoScenario(T)); const req = defaultRequirements(base); memo = { base, req, result: generateDesigns(base, req) }; }
  return memo;
};

describe("requirements", () => {
  it("defaults come from the current design and project assumptions", () => {
    const s = demoScenario(T), r = defaultRequirements(s);
    expect(r).toMatchObject({ crewSize: 4, missionDurationDays: 180, maxWidthM: 12, maxLengthM: 8, clearHeightM: 2.4, minVolumePerCrewM3: 20, maxGroupEvacuationS: 120, maxPowerKW: null });
    expect(requirementProblems(r, s)).toEqual([]);
  });
  it("rejects invalid inputs with explicit messages", () => {
    const s = demoScenario(T);
    expect(requirementProblems({ ...defaultRequirements(s), crewSize: 0, maxWidthM: 1 }, s).join(" ")).toMatch(/Crew size.*Available width/);
  });
  it("priority does not change the generation key (changing it never needs regeneration)", () => {
    const r = defaultRequirements(demoScenario(T));
    expect(requirementsKey({ ...r, priority: "resource" })).toBe(requirementsKey(r));
    expect(requirementsKey({ ...r, seed: 2 })).not.toBe(requirementsKey(r));
  });
  it("multi-storey projects are explicitly unsupported rather than silently mishandled", () => {
    expect(designSupport(demoScenario(T))).toBeNull();
    expect(designSupport(demoBuilding(T))).toMatch(/single-floor/);
    expect(() => generateDesigns(demoBuilding(T), defaultRequirements(demoBuilding(T)))).toThrow(/single-floor/);
  });
});

describe("layout transformations", () => {
  const s = demoScenario(T);
  it("resizeEnvelope keeps every zone's identity and size, keeps exits on the walls, and never mutates input", () => {
    const frozen = deepFreeze(demoScenario(T));
    const r = resizeEnvelope(frozen, 10, 7);
    expect(r.habitat).toMatchObject({ width: 10, length: 7 });
    r.zones.forEach((z, i) => { expect(z.id).toBe(frozen.zones[i].id); expect([z.rect.width, z.rect.length]).toEqual([frozen.zones[i].rect.width, frozen.zones[i].rect.length]); expect(contains(r.habitat, z.rect)).toBe(true); });
    expect(r.exits.every((e) => openingFits(r.habitat, e))).toBe(true);
  });
  it("withSecondaryExit adds one emergency exit on the opposite wall, only when there is a single one", () => {
    const two = withSecondaryExit(s)!;
    expect(two.exits).toHaveLength(2);
    expect(two.exits[1].position).toEqual({ x: 12, y: 4 });
    expect(two.exits.filter(emergencyExit)).toHaveLength(2);
    expect(withSecondaryExit(two)).toBeNull();
  });
  it("double-loaded packing places every room flush on a long wall with no overlap and a corridor", () => {
    const p = packDoubleLoaded(resizeEnvelope(s, 11, 7.5))!;
    expect(p).not.toBeNull();
    for (const z of p.zones) expect(z.rect.y === 0 || Math.abs(z.rect.y + z.rect.length - 7.5) < 1e-9).toBe(true);
    for (let i = 0; i < p.zones.length; i++) for (let j = i + 1; j < p.zones.length; j++) expect(overlapArea(p.zones[i].rect, p.zones[j].rect)).toBe(0);
    expect(p.zones.every((z) => z.door?.side === (z.rect.y === 0 ? "south" : "north"))).toBe(true);
    expect(packDoubleLoaded({ ...s, zones: s.zones.map((z, i) => (i ? z : { ...z, locked: true })) })).toBeNull();
  });
  it("the envelope ladder stays inside the available footprint and respects the volume and room-area floor", () => {
    const r = defaultRequirements(s);
    const ladder = envelopeLadder(withMission(s, r), r);
    expect(ladder.length).toBeGreaterThan(0);
    const zoneArea = s.zones.reduce((t, z) => t + z.rect.width * z.rect.length, 0);
    for (const e of ladder) { expect(e.width).toBeLessThan(12); expect(e.length).toBeLessThanOrEqual(8); expect(e.width * e.length).toBeGreaterThanOrEqual(zoneArea - 1e-9); }
  });
});

describe("unified evaluation reuses the existing engines", () => {
  const s = demoScenario(T), req = defaultRequirements(s);
  const e = evaluateDesign(s, req);
  it("raw objectives equal the existing engines' own outputs", () => {
    const full = evaluateFull(s), audit = auditBuilding(s, undefined, new Date(0));
    expect(e.raw.safetyScore).toBe(audit.score);
    expect(e.raw.evacTime).toBe(full.metrics.evacuation.groupEstimateS);
    expect(e.raw.longestRoute).toBe(full.metrics.evacuation.longestM);
    expect(e.raw.dailyWalking).toBe(full.metrics.circulation.perCrewMPerDay);
    expect(e.raw.volumePerCrew).toBe(audit.metrics.volumePerCrewMember);
    expect(e.raw.nominalPower).toBeCloseTo(nominalLoadKW(habitatOf(s)), 3);
    expect(e.findings.map((f) => f.id)).toEqual(audit.findings.filter((f) => f.severity !== "info").map((f) => f.id));
  });
  it("the demo's intentional errors make it infeasible, naming the failed constraint", () => {
    expect(e.feasible).toBe(false);
    expect(e.failed).toContain("rules");
    expect(e.constraints.find((c) => c.id === "rules")!.detail).toMatch(/GEO-02/);
  });
  it("hard thresholds from the requirements are applied (and unset limits are not-set, not pass)", () => {
    const strict = evaluateDesign(s, { ...req, minVolumePerCrewM3: 1000, maxPowerKW: 1 });
    expect(strict.failed).toEqual(expect.arrayContaining(["volume", "power"]));
    expect(e.constraints.find((c) => c.id === "power")!.status).toBe("not-set");
    expect(evaluateDesign(s, { ...req, requiredZones: ["sleep"] }).constraints.find((c) => c.id === "zones")!.status).toBe("pass");
  });
  it("a missing evacuation estimate is 'unavailable' (counts as unsatisfied), never zero", () => {
    const walled: HabitatScenario = { ...s, zones: [...s.zones, { id: "wall", type: "storage", name: "Wall", rect: { x: 0, y: 2.5, width: 1.5, length: 3 } }] };
    const w = evaluateDesign(walled, req);
    expect(w.raw.evacTime).toBeNull(); // the room blocks the only exit
    expect(w.constraints.find((c) => c.id === "evacTime")!.status).toBe("unavailable");
    expect(w.failed).toEqual(expect.arrayContaining(["reach", "evacTime"]));
    expect(w.feasible).toBe(false);
  });
  it("is deterministic and does not mutate its input", () => {
    const f = deepFreeze(demoScenario(T));
    expect(JSON.stringify(evaluateDesign(f, req))).toBe(JSON.stringify(evaluateDesign(f, req)));
  });
  it("life-support day uses the destination (lunar nights cost more energy than orbit)", () => {
    expect(lifeSupportDay(s, "lunar").energyKWh).not.toBe(lifeSupportDay(s, "orbit").energyKWh);
  });
});

describe("candidate generation", () => {
  it("same requirements and seed reproduce the same candidates", () => {
    const { base, req, result } = demoRun();
    const again = generateDesigns(base, req);
    expect(JSON.stringify(again)).toBe(JSON.stringify(result));
    expect(again.key).toBe(generationKey(base, req));
  }, 30_000); // two full generations
  it("never mutates the original habitat (deep-frozen input)", () => {
    const { base } = demoRun();
    expect(Object.isFrozen(base.zones[0].rect)).toBe(true);
    expect(base.habitat.width).toBe(12);
  });
  it("produces at least three meaningfully different, valid designs", () => {
    const { result } = demoRun();
    expect(result.candidates.length).toBeGreaterThanOrEqual(3);
    const layouts = new Set(result.candidates.map((c) => JSON.stringify([c.scenario.habitat, c.scenario.exits, c.scenario.zones])));
    expect(layouts.size).toBe(result.candidates.length);
    for (const c of result.candidates) {
      expect(scenarioProblems(c.scenario)).toEqual([]);
      expect(c.scenario.zones.map((z) => z.id).sort()).toEqual(demoScenario(T).zones.map((z) => z.id).sort());
      expect(c.scenario.habitat.width).toBeLessThanOrEqual(12);
    }
    // Different strategies reach different engineering outcomes, not only different labels.
    const powers = new Set(result.candidates.map((c) => c.evaluation.raw.nominalPower));
    const redundancy = new Set(result.candidates.map((c) => c.evaluation.raw.resilience));
    expect(powers.size).toBeGreaterThan(1);
    expect(redundancy.size).toBeGreaterThan(1);
  });
  it("the safety candidate keeps evacuation routes with the primary exit blocked; the resource candidate draws least power", () => {
    const { result } = demoRun();
    const by = (id: string) => result.candidates.find((c) => c.id === id)!;
    expect(by("A").evaluation.raw.resilience).toBe(100);
    expect(by("C").evaluation.raw.nominalPower).toBe(Math.min(...result.candidates.map((c) => c.evaluation.raw.nominalPower!)));
  });
  it("every candidate's evaluation is the shared evaluation of its own scenario (isolated, recomputable)", () => {
    const { req, result } = demoRun();
    for (const c of result.candidates) expect(JSON.stringify(evaluateDesign(c.scenario, req))).toBe(JSON.stringify(c.evaluation));
  });
  it("a different seed can change the seeded variants but stays deterministic", () => {
    const { base, req } = demoRun();
    const s2 = generateDesigns(base, { ...req, seed: 7 });
    expect(JSON.stringify(generateDesigns(base, { ...req, seed: 7 }).candidates)).toBe(JSON.stringify(s2.candidates));
  });
  it("impossible requirements yield explicitly infeasible candidates and no recommendation", () => {
    const base = demoScenario(T);
    const r = generateDesigns(base, { ...defaultRequirements(base), minVolumePerCrewM3: 500 });
    expect(r.candidates.length).toBeGreaterThan(0);
    expect(r.candidates.every((c) => !c.evaluation.feasible && c.evaluation.failed.includes("volume"))).toBe(true);
    const a = analyse(r, DEFAULT_PARETO, "balanced");
    expect(a.recommended).toBeNull();
    expect(a.recommendation).toMatch(/No candidate satisfies every hard constraint/);
  });
  it("cancellation stops generation", () => {
    const base = demoScenario(T);
    let n = 0;
    expect(() => generateDesigns(base, defaultRequirements(base), { shouldCancel: () => ++n > 50 })).toThrow(/cancelled/);
  });
});

describe("analysis and explanations", () => {
  it("the recommendation is feasible and on the frontier; infeasible candidates are never recommended", () => {
    const { result } = demoRun();
    for (const p of ["safety", "volume", "resource", "balanced"] as const) {
      const a = analyse(result, DEFAULT_PARETO, p);
      const rec = a.rows.find((r) => r.id === a.recommended)!;
      expect(rec.evaluation.feasible).toBe(true);
      expect(rec.pareto!.status).toBe("frontier");
    }
    // Force the best-scoring candidate infeasible: it must not be recommended.
    const a0 = analyse(result, DEFAULT_PARETO, "balanced");
    const tampered = { ...result, candidates: result.candidates.map((c) => (c.id === a0.recommended ? { ...c, evaluation: { ...c.evaluation, feasible: false, failed: ["structure" as const] } } : c)) };
    const a1 = analyse(tampered, DEFAULT_PARETO, "balanced");
    expect(a1.recommended).not.toBe(a0.recommended);
    expect(a1.rows.find((r) => r.id === a0.recommended)!.pareto!.status).toBe("infeasible");
  });
  it("explanations are built from measured values and constraint results", () => {
    const { result } = demoRun();
    const a = analyse(result, DEFAULT_PARETO, "balanced");
    const c = result.candidates[0];
    const ex = explainCandidate(c, a);
    expect(ex.provenance[0]).toContain(`${c.scenario.habitat.width} m`);
    expect(ex.satisfied.length + ex.failed.length).toBe(c.evaluation.constraints.filter((x) => x.status !== "not-set").length);
    expect([...ex.strengths, ...ex.weaknesses].join(" ")).toMatch(/\d/);
    expect(ex.tradeoffs).not.toBeNull();
  });
  it("the current design is a reference: normalized with the candidates, but not in the frontier", () => {
    const { result } = demoRun();
    const a = analyse(result, DEFAULT_PARETO, "balanced");
    expect(a.rows[0].id).toBe("current");
    expect(a.rows[0].pareto).toBeNull();
    expect(a.currentDominatedBy.length).toBeGreaterThan(0); // the demo has deliberate errors
  });
});
