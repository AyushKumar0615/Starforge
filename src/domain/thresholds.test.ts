import { describe, expect, it } from "vitest";
import { activeProfile, classify, customFrom, maxRollingMean, parseSettings, profileProblems, PROFILES, saveSettings, loadSettings, thresholdFingerprint, toLimits, THRESHOLD_KEY, type Threshold } from "./thresholds";
import { initialState, LIMITS_LS, readings, hoursToUnsafe, habitatOf, type LsState } from "../sim/lifeSupport";
import { nodeStatus } from "../sim/atmosphere";
import { demoScenario } from "./sample";

const mem = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, m }; };
const find = (ts: Threshold[], k: Threshold["key"]) => ts.find((t) => t.key === k)!;

describe("M21 threshold profiles", () => {
  it("the app-default profile reproduces LIMITS_LS exactly and labels the standard-based CO₂ bound", () => {
    expect(toLimits(PROFILES.prototype.thresholds)).toEqual({ ...LIMITS_LS, temp: { caution: [...LIMITS_LS.temp.caution], unsafe: [...LIMITS_LS.temp.unsafe] } });
    expect(find(PROFILES.prototype.thresholds, "co2")).toMatchObject({ caution: 0.4, origin: "standard" });
    expect(find(PROFILES.prototype.thresholds, "co2").averagingS).toBeUndefined(); // instantaneous, as LIMITS_LS is used
    expect(PROFILES.prototype.thresholds.filter((t) => t.key !== "co2").every((t) => t.origin === "prototype")).toBe(true);
  });
  it("the NASA reference profile uses only stated numbers, each with its requirement id", () => {
    const n = PROFILES.nasa.thresholds;
    expect(find(n, "co2")).toMatchObject({ caution: 0.4, unsafe: 1.0, origin: "standard", averagingS: 3600 });
    expect(find(n, "co2").reference).toMatch(/V2 6004/);
    expect(find(n, "pressureHigh")).toMatchObject({ unsafe: 103, origin: "standard" });
    expect(find(n, "pressureHigh").reference).toMatch(/V2 6006/);
    // Untranscribed tables stay prototype and say so.
    for (const k of ["o2", "temp", "waterDays", "battery", "tox", "pressure"] as const) expect(find(n, k).origin).toBe("prototype");
    expect(profileProblems(n)).toEqual([]);
  });
  it("a custom profile can relax or tighten CO₂; 0.45 kPa is caution under both built-in profiles", () => {
    const v = { o2: 21, co2: 0.45, total: 101, temp: 22, tox: 0 };
    expect(nodeStatus(v).co2).toBe("caution");
    expect(nodeStatus(v, toLimits(PROFILES.nasa.thresholds)).co2).toBe("caution");
    expect(classify(find(PROFILES.nasa.thresholds, "co2"), 0.45)).toBe("caution");
    const relaxed = customFrom(PROFILES.prototype.thresholds).thresholds.map((t) => t.key === "co2" ? { ...t, caution: 0.5 } : t);
    expect(nodeStatus(v, toLimits(relaxed)).co2).toBe("nominal");
  });
  it("an upper pressure bound flags over-pressure only when the profile has one", () => {
    const v = { o2: 21, co2: 0.1, total: 110, temp: 22, tox: 0 };
    expect(nodeStatus(v).pressure).toBe("nominal");
    expect(nodeStatus(v, toLimits(PROFILES.nasa.thresholds)).pressure).toBe("unsafe");
  });
  it("readings and forecasts follow the limits passed in; the defaults are unchanged", () => {
    const h = habitatOf(demoScenario());
    const s: LsState = initialState(h);
    const hi = { ...s, n: { ...s.n, co2: s.n.co2 * 11 } }; // ≈ 0.44 kPa
    const relaxed = toLimits(customFrom(PROFILES.prototype.thresholds).thresholds.map((t) => t.key === "co2" ? { ...t, caution: 0.5 } : t));
    expect(readings(hi, h, "orbit").find((r) => r.key === "co2")!.status).toBe("caution");
    expect(readings(hi, h, "orbit", relaxed).find((r) => r.key === "co2")!.status).toBe("nominal");
    expect(hoursToUnsafe(hi, h, "orbit")).toEqual(hoursToUnsafe(hi, h, "orbit", LIMITS_LS));
  });
  it("validates custom limits (order, ranges, numbers)", () => {
    const base = customFrom(PROFILES.prototype.thresholds).thresholds;
    expect(profileProblems(base)).toEqual([]);
    expect(profileProblems(base.map((t) => t.key === "o2" ? { ...t, caution: 15, unsafe: 16 } : t))[0]).toMatch(/unsafe bound must not be above/);
    expect(profileProblems(base.map((t) => t.key === "co2" ? { ...t, caution: 1, unsafe: 0.5 } : t))[0]).toMatch(/must not be below/);
    expect(profileProblems(base.map((t) => t.key === "temp" ? { ...t, caution: [30, 20] as [number, number] } : t))[0]).toMatch(/unsafe low ≤ caution low/);
    expect(profileProblems(base.map((t) => t.key === "battery" ? { ...t, caution: 2 } : t))[0]).toMatch(/between 0 and 1/);
    expect(profileProblems(base.map((t) => t.key === "tox" ? { ...t, caution: NaN } : t))[0]).toMatch(/must be numbers/);
    expect(profileProblems([...base, base[0]])[0]).toMatch(/duplicate/);
  });
  it("persists, survives corruption and never loads an invalid custom profile", () => {
    const st = mem();
    expect(loadSettings(st).settings.profile).toBe("prototype");
    const custom = customFrom(PROFILES.nasa.thresholds).thresholds;
    saveSettings({ profile: "custom", custom }, st);
    const back = loadSettings(st).settings;
    expect(back.profile).toBe("custom");
    expect(activeProfile(back).thresholds).toEqual(custom);
    st.m.set(THRESHOLD_KEY, "{not json");
    expect(loadSettings(st)).toMatchObject({ settings: { profile: "prototype" }, warning: expect.stringMatching(/could not be read/) });
    st.m.set(THRESHOLD_KEY, JSON.stringify({ schemaVersion: 1, profile: "custom", custom: [{ ...custom[0], caution: 1, unsafe: 50 }] }));
    expect(parseSettings(st.m.get(THRESHOLD_KEY)!).settings.profile).toBe("prototype");
    st.m.set(THRESHOLD_KEY, JSON.stringify({ schemaVersion: 9, profile: "nasa", custom: null }));
    expect(loadSettings(st).settings.profile).toBe("prototype");
  });
  it("fingerprints change with any limit and are stable otherwise", () => {
    const a = thresholdFingerprint(PROFILES.nasa), b = thresholdFingerprint(PROFILES.nasa);
    expect(a).toBe(b);
    expect(thresholdFingerprint(PROFILES.prototype)).not.toBe(a);
    const c = customFrom(PROFILES.nasa.thresholds);
    expect(thresholdFingerprint({ ...c, thresholds: c.thresholds.map((t) => t.key === "co2" ? { ...t, caution: 0.41 } : t) })).not.toBe(thresholdFingerprint(c));
  });
  it("rolling mean: exact on a ramp, partial when the run is shorter than the window", () => {
    const ramp = Array.from({ length: 121 }, (_, i) => ({ t: i * 60, v: i })); // 2 h, value = minutes
    const r = maxRollingMean(ramp, 3600);
    expect(r.complete).toBe(true);
    expect(r.value).toBeCloseTo(90, 6); // last hour: mean of 60..120
    const short = maxRollingMean(ramp.slice(0, 16), 3600);
    expect(short.complete).toBe(false);
    expect(short.value).toBeCloseTo(7.5, 6);
    expect(maxRollingMean([], 60).complete).toBe(false);
  });
});
