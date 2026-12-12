import { describe, expect, it } from "vitest";
import { demoScenario } from "./domain/sample";
import { maxRollingMean } from "./science/rollingMean";
import { nodeStatus } from "./sim/atmosphere";
import { habitatOf, hoursToUnsafe, initialState, LIMITS_LS, readings } from "./sim/lifeSupport";
import { DEFAULT_THRESHOLDS, loadThresholds, NASA_REFS, nasaPreset, saveThresholds, thresholdsFingerprint, thresholdsLabel, toLifeLimits, usesNasaPreset, validateThresholds } from "./thresholds";

// NASA-STD-3001 PRESET in the editable thresholds (ported from the suman branch's threshold profiles).
const mem = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("NASA-STD-3001 preset", () => {
  it("applies only the numbers the standard states, each with its requirement id", () => {
    const n = nasaPreset();
    expect(validateThresholds(n).errors).toEqual([]);
    expect(n.life.co2.caution).toBe(0.4);
    expect(n.life.pressureHigh).toEqual({ caution: 103, unsafe: 103 });
    expect(n.life.o2).toEqual(DEFAULT_THRESHOLDS.life.o2); // Table 6.2-1 not transcribed: stays on the team value
    expect(n.layout).toEqual(DEFAULT_THRESHOLDS.layout);
    expect(NASA_REFS["life.co2.caution"]).toMatch(/V2 6004/);
    expect(NASA_REFS["life.pressureHigh"]).toMatch(/V2 6006/);
    expect(usesNasaPreset(n)).toBe(true);
    expect(usesNasaPreset(DEFAULT_THRESHOLDS)).toBe(false);
    expect([thresholdsLabel(DEFAULT_THRESHOLDS), thresholdsLabel(n)]).toEqual(["App defaults", "NASA-STD-3001 preset"]);
  });
  it("the defaults are unchanged: no upper pressure bound, LIMITS_LS returned as is", () => {
    expect(DEFAULT_THRESHOLDS.life.pressureHigh).toBeUndefined();
    expect(toLifeLimits(DEFAULT_THRESHOLDS)).toBe(LIMITS_LS);
  });
  it("an upper pressure bound flags over-pressure only under the preset", () => {
    const v = { o2: 21, co2: 0.1, total: 110, temp: 22, tox: 0 };
    expect(nodeStatus(v).pressure).toBe("nominal");
    expect(nodeStatus(v, toLifeLimits(nasaPreset())).pressure).toBe("unsafe");
  });
  it("readings and forecasts follow the limits passed in", () => {
    const h = habitatOf(demoScenario());
    const s = initialState(h);
    const hi = { ...s, n: { ...s.n, co2: s.n.co2 * 11 } }; // ≈ 0.44 kPa
    const relaxed = { ...DEFAULT_THRESHOLDS, life: { ...DEFAULT_THRESHOLDS.life, co2: { caution: 0.5, unsafe: 1 } } };
    expect(readings(hi, h, "orbit").find((r) => r.key === "co2")!.status).toBe("caution");
    expect(readings(hi, h, "orbit", toLifeLimits(relaxed)).find((r) => r.key === "co2")!.status).toBe("nominal");
    expect(hoursToUnsafe(hi, h, "orbit")).toEqual(hoursToUnsafe(hi, h, "orbit", LIMITS_LS));
  });
  it("persists the upper bound, validates it, and fingerprints differ", () => {
    const st = mem();
    expect(saveThresholds(nasaPreset(), st)).toBeUndefined();
    expect(loadThresholds(st).thresholds).toEqual(nasaPreset());
    const bad = nasaPreset(); bad.life.pressureHigh = { caution: 120, unsafe: 100 };
    expect(validateThresholds(bad).errors.map((e) => e.path)).toContain("life.pressureHigh");
    expect(thresholdsFingerprint(nasaPreset())).not.toBe(thresholdsFingerprint(DEFAULT_THRESHOLDS));
    expect(thresholdsFingerprint(nasaPreset())).toBe(thresholdsFingerprint(nasaPreset()));
  });
  it("rolling mean (V2 6004 evidence): exact on a ramp, partial when the run is shorter than the window", () => {
    const ramp = Array.from({ length: 121 }, (_, i) => ({ t: i * 60, v: i }));
    const r = maxRollingMean(ramp, 3600);
    expect(r.complete).toBe(true);
    expect(r.value).toBeCloseTo(90, 6);
    const short = maxRollingMean(ramp.slice(0, 16), 3600);
    expect(short.complete).toBe(false);
    expect(short.value).toBeCloseTo(7.5, 6);
    expect(maxRollingMean([], 60).complete).toBe(false);
  });
});
