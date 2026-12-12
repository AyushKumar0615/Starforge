import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ASSUMPTIONS } from "./domain/assumptions";
import { auditBuilding } from "./safety/buildingAudit";
import { analyseBuildingEgress } from "./domain/buildingEgress";
import { demoBuilding, demoScenario } from "./domain/sample";
import { handleAuditRequest } from "./audit/auditClient";
import { evaluationKey } from "./optimize/cache";
import { evaluateFull } from "./optimize/constraints";
import { advanceMission, applyAction, createMission, habitatFor, healthRatePerH, missionStatus, opsStart, roomStates, type Mission } from "./mission/mission";
import { missionProblems } from "./mission/missionStore";
import { runStressTest, STRESS, stressKey, type StressResult } from "./safety/stressTest";
import { habitatOf, hoursToUnsafe, initialState, LIMITS_LS, readings } from "./sim/lifeSupport";
import { ThresholdsDialog } from "./components/ThresholdsDialog";
import {
  changedPaths, cloneThresholds, DEFAULT_THRESHOLDS, display, evacuationOf, FIELDS, getPath, loadThresholds, sameAsDefaults, saveThresholds, setPath, store,
  THRESHOLDS_KEY, toAssumptions, toLifeLimits, toStressConfig, validateThresholds, type Thresholds,
} from "./thresholds";

// M21 EDITABLE SAFETY THRESHOLDS (docs/M21_THRESHOLDS.md).
const T = "2026-01-01T00:00:00.000Z";
const single = demoScenario(T), deck = demoBuilding(T);
const D = () => cloneThresholds(DEFAULT_THRESHOLDS);
const kv = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const ok = (r: StressResult) => { if (!r.ok) throw new Error(r.reason); return r; };
const errs = (t: Thresholds) => validateThresholds(t).errors.map((e) => e.path);

describe("defaults are the shipped values (bit-identical behaviour)", () => {
  it("every field reads a default that matches the constants the engines use", () => {
    expect(DEFAULT_THRESHOLDS.layout.noiseSeparation).toBe(ASSUMPTIONS.noiseSeparation);
    expect(DEFAULT_THRESHOLDS.layout.volumeTargets).toEqual(ASSUMPTIONS.volumeTargets.map((v) => v.target));
    expect(DEFAULT_THRESHOLDS.life).toEqual(LIMITS_LS);
    expect(DEFAULT_THRESHOLDS.stress.windowH).toBe(STRESS.windowH);
    for (const f of FIELDS) expect(Number.isFinite(getPath(DEFAULT_THRESHOLDS, f.path))).toBe(true);
    expect(validateThresholds(DEFAULT_THRESHOLDS)).toEqual({ errors: [], warnings: [] });
  });
  it("at defaults the converters return the original objects, so caches and results are unchanged", () => {
    expect(toAssumptions(D())).toBe(ASSUMPTIONS);
    expect(toLifeLimits(D())).toBe(LIMITS_LS);
    expect(toStressConfig(D())).toEqual({});
    expect(sameAsDefaults(D())).toBe(true);
    expect(changedPaths(D())).toEqual([]);
  });
  it("display and storage scales round-trip (fractions shown in %, seconds shown in minutes)", () => {
    for (const f of FIELDS) expect(store(f, display(f, getPath(DEFAULT_THRESHOLDS, f.path)))).toBeCloseTo(getPath(DEFAULT_THRESHOLDS, f.path), 9);
    const battery = FIELDS.find((f) => f.path === "life.battery.caution")!, delay = FIELDS.find((f) => f.path === "stress.responseDelayS")!;
    expect(display(battery, 0.2)).toBe(20);
    expect(display(delay, 600)).toBe(10);
  });
});

describe("validation", () => {
  it("rejects values outside the allowed range and non-numbers", () => {
    expect(errs(setPath(D(), "layout.noiseSeparation", 50))).toContain("layout.noiseSeparation");
    expect(errs(setPath(D(), "life.o2.caution", NaN))).toContain("life.o2.caution");
    expect(errs(setPath(D(), "life.battery.caution", 1.5))).toContain("life.battery.caution"); // 150 % is out of range
  });
  it("rejects inconsistent orderings", () => {
    expect(errs(setPath(D(), "life.o2.unsafe", 19))).toContain("life.o2.unsafe"); // unsafe must be below caution
    expect(errs(setPath(D(), "life.co2.unsafe", 0.4))).toContain("life.co2.unsafe");
    expect(errs(setPath(D(), "life.pressure.unsafe", 95))).toContain("life.pressure.unsafe");
    expect(errs(setPath(D(), "life.temp.caution.0", 9))).toContain("life.temp.caution.0"); // below the unsafe low
    expect(errs(setPath(D(), "layout.deductionWarning", 20))).toContain("layout.deductionWarning");
    expect(errs(setPath(D(), "layout.minPassageWidth", 1.2))).toContain("layout.minPassageWidth"); // not a multiple of 0.5 m
    expect(errs(setPath(D(), "stress.degraded", 85))).toContain("stress.degraded");
    expect(errs(setPath(D(), "stress.responseDelayS", 900))).toContain("stress.responseDelayS"); // 15 min
  });
  it("warns (without blocking) when normal operation would read as caution", () => {
    const v = validateThresholds(setPath(D(), "life.o2.caution", 21.5));
    expect(v.errors).toEqual([]);
    expect(v.warnings.map((w) => w.path)).toContain("life.o2.caution");
  });
});

describe("persistence", () => {
  it("saves and loads a valid configuration", () => {
    const s = kv(), t = setPath(D(), "layout.noiseSeparation", 3);
    expect(saveThresholds(t, s)).toBeUndefined();
    expect(loadThresholds(s)).toEqual({ thresholds: t });
  });
  it("refuses to save an invalid configuration", () => {
    const s = kv();
    expect(saveThresholds(setPath(D(), "life.o2.unsafe", 25), s)).toMatch(/invalid/);
    expect(s.m.has(THRESHOLDS_KEY)).toBe(false);
  });
  it("falls back to defaults on unreadable, outdated or invalid data and keeps a backup", () => {
    for (const raw of ["{not json", JSON.stringify({ schemaVersion: 99, thresholds: D() }), JSON.stringify({ schemaVersion: 1, thresholds: setPath(D(), "life.o2.unsafe", 25) }), JSON.stringify({ schemaVersion: 1, thresholds: { layout: {} } })]) {
      const s = kv(); s.setItem(THRESHOLDS_KEY, raw);
      const r = loadThresholds(s);
      expect(r.thresholds).toEqual(DEFAULT_THRESHOLDS);
      expect(r.warning).toMatch(/defaults apply/);
      expect(s.m.get(`${THRESHOLDS_KEY}.unreadable-backup`)).toBe(raw);
    }
  });
  it("ignores unknown keys, and survives unavailable storage", () => {
    const s = kv(); s.setItem(THRESHOLDS_KEY, JSON.stringify({ schemaVersion: 1, thresholds: { ...D(), extra: { x: 1 } } }));
    expect(loadThresholds(s).thresholds).toEqual(DEFAULT_THRESHOLDS);
    const broken = { getItem: () => { throw new Error("blocked"); }, setItem: () => { throw new Error("blocked"); } };
    expect(loadThresholds(broken).warning).toMatch(/unavailable/);
    expect(saveThresholds(D(), broken)).toMatch(/could not be saved/);
  });
});

describe("layout thresholds change the audit, routes and optimizer", () => {
  it("noise separation and sleep area change the findings; points per error change the score", () => {
    const base = auditBuilding(single);
    const noisy = auditBuilding(single, toAssumptions(setPath(D(), "layout.noiseSeparation", 6)));
    expect(noisy.findings.filter((f) => f.ruleId === "NOISE-01").length).toBeGreaterThan(base.findings.filter((f) => f.ruleId === "NOISE-01").length);
    expect(auditBuilding(single, toAssumptions(setPath(D(), "layout.sleepAreaPerCrew", 10))).findings.some((f) => f.ruleId === "CREW-01")).toBe(true);
    // Points before the unsafe-layout cap (the demo has errors, so both displayed scores are capped at 49).
    const raw = (r: ReturnType<typeof auditBuilding>) => r.scoreCappedFrom ?? r.score;
    expect(raw(auditBuilding(single, toAssumptions(setPath(D(), "layout.deductionError", 5))))).toBeGreaterThan(raw(base));
  });
  it("walking speed changes route times; the audit worker uses the assumptions it is sent", () => {
    const a = toAssumptions(setPath(D(), "layout.walkingSpeed", 0.5));
    const t1 = [...analyseBuildingEgress(single).floors.values()][0].routes[0].timeS, t2 = [...analyseBuildingEgress(single, a).floors.values()][0].routes[0].timeS;
    expect(t2).toBeGreaterThan(t1 * 1.5);
    const viaWorker = handleAuditRequest({ id: 1, scenario: single, now: T, assumptions: a });
    expect(viaWorker.ok && viaWorker.result.score).toBe(auditBuilding(single, a, new Date(T)).score);
  });
  it("the optimizer evaluates with the thresholds and treats a threshold change as a different input (stale)", () => {
    const a = toAssumptions(setPath(D(), "layout.noiseSeparation", 6));
    expect(evaluationKey(single, a)).not.toBe(evaluationKey(single));
    expect(evaluateFull(single, a).audit.findings.length).toBeGreaterThan(evaluateFull(single).audit.findings.length);
  });
});

describe("life-support limits change life support, missions and the stress test", () => {
  const OPS = { shifts: "staggered" as const, resupplyDays: 0, failures: false, spares: 4, autoRepair: false, spatial: true, physics: true };
  const mk = (extra: Partial<Mission> = {}) => createMission({ id: "t", name: "t", layout: deck, destination: "lunar", crew: 4, durationDays: 3, emergency: { kind: "none", atHour: 1 }, seed: 1, now: T, ops: OPS, ...extra });
  it("readings and forecasts use the habitat's limits", () => {
    const h = habitatOf(single), s = initialState(h), strict = toLifeLimits(setPath(D(), "life.o2.caution", 21.5));
    expect(readings(s, h, "lunar").find((r) => r.key === "o2")!.status).toBe("nominal");
    expect(readings(s, { ...h, limits: strict }, "lunar").find((r) => r.key === "o2")!.status).toBe("caution");
    expect(hoursToUnsafe(s, { ...h, limits: strict }, "lunar")).toBeDefined();
  });
  it("a mission keeps its own limits: statuses and room states follow them; older missions keep the defaults", () => {
    const strict = toLifeLimits(setPath(D(), "life.o2.caution", 21.5));
    const m0 = mk(), m1 = mk({ limits: strict });
    const s0 = advanceMission(m0, m0.state, opsStart(m0) + 3600), s1 = advanceMission(m1, m1.state, opsStart(m1) + 3600);
    expect(habitatFor(m1).limits).toBe(strict);
    expect(habitatFor(m0).limits).toBeUndefined();
    expect(missionStatus({ ...m0, state: s0 })).toBe("nominal");
    expect(missionStatus({ ...m1, state: s1 })).toBe("caution");
    expect(roomStates({ ...m1, state: s1 }).some((r) => r.worst.includes("o2"))).toBe(true);
  });
  it("crew harm starts at the configured unsafe limit (defaults give the previous harm)", () => {
    const h = habitatOf(single), s = initialState(h), rs = readings(s, h, "lunar");
    expect(healthRatePerH(rs, s, false, false)).toBeGreaterThanOrEqual(0); // 21.3 kPa O₂ is not harmful by default
    const L = toLifeLimits(setPath(setPath(D(), "life.o2.caution", 23), "life.o2.unsafe", 22));
    expect(healthRatePerH(rs, s, false, false, L)).toBeLessThan(0); // now below the unsafe limit
  });
  it("stored mission snapshots are validated", () => {
    const m = mk({ limits: toLifeLimits(setPath(D(), "life.o2.caution", 20)), evacuation: evacuationOf(setPath(D(), "layout.responseTime", 90)) });
    expect(missionProblems(m)).toEqual([]);
    expect(missionProblems({ ...m, limits: { ...m.limits!, o2: { caution: 15, unsafe: 18 } } })).toContain("invalid life-support limits");
    expect(missionProblems({ ...m, evacuation: { responseTime: -1, exitHeadway: 1, walkingSpeed: 1 } })).toContain("invalid evacuation timing");
  });
  it("evacuation uses the mission's response time", () => {
    const slow = mk({ evacuation: evacuationOf(setPath(D(), "layout.responseTime", 300)), ops: { ...OPS, evacTransit: true } }), fast = mk({ ops: { ...OPS, evacTransit: true } });
    const go = (m: Mission) => { const s = advanceMission(m, m.state, opsStart(m) + 3600); const e = applyAction(m, s, { type: "evacuate" }); return Math.max(...Object.values(e.transit!).map((x) => x.until - e.t)); };
    expect(go(slow) - go(fast)).toBeCloseTo(300 - ASSUMPTIONS.responseTime, 6);
  });
});

describe("stress-test settings and limits change the stress test", () => {
  const base = ok(runStressTest(single));
  // Shorter window, caution counted like unsafe, and a CO₂ caution level below normal operation (allowed, with a warning).
  const t = setPath(setPath(setPath(D(), "stress.windowH", 12), "stress.cautionWeight", 1), "life.co2.caution", 0.2);
  const custom = ok(runStressTest(single, { config: toStressConfig(t), limits: toLifeLimits(t) }));
  it("windows, ratings and limits are applied", () => {
    expect(custom.scenarios.find((s) => s.kind === "breach")!.rooms[0].unsafeH + custom.scenarios.find((s) => s.kind === "breach")!.rooms[0].cautionH).toBeLessThanOrEqual(12);
    const o2 = (r: typeof base) => r.scenarios.find((s) => s.kind === "o2")!;
    expect(o2(custom).score).toBeLessThan(o2(base).score); // CO₂ caution now counts, and fully
    expect(validateThresholds(t).errors).toEqual([]);
  });
  it("the result key changes with settings, limits and assumptions (results go stale)", () => {
    const k = stressKey(single);
    expect(stressKey(single, { config: toStressConfig(t) })).not.toBe(k);
    expect(stressKey(single, { limits: toLifeLimits(t) })).not.toBe(k);
    expect(stressKey(single, { assumptions: toAssumptions(setPath(D(), "layout.walkingSpeed", 0.5)) })).not.toBe(k);
    expect(stressKey(single, { assumptions: ASSUMPTIONS })).toBe(k); // defaults do not count as a change
  });
});

describe("panel", () => {
  it("renders every field with its unit, default, range and the assumption disclaimer", () => {
    const html = renderToString(createElement(ThresholdsDialog, { open: false, thresholds: D(), onClose: () => {}, onSave: () => undefined })).replace(/<!-- -->/g, "");
    expect(html).toMatch(/Safety thresholds/);
    expect(html).toMatch(/team-chosen prototype values/);
    expect(html).toMatch(/Values marked Assumption are team-chosen prototype values/);
    expect(html).toMatch(/Use NASA-STD-3001 values/);
    expect(html).toMatch(/Volume per crew member, missions ≤ 30 days/); // the first group is shown
    expect(html).toMatch(/Default 10 · allowed 1–500/);
    expect(html).toMatch(/Assumption/);
    expect(html).toMatch(/disabled=""[^>]*>Save and apply/); // nothing to save yet
  });
});
