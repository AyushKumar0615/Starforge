import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import { habitatOf, initialState, LS, step } from "../sim/lifeSupport";
import { anomalies, bestProbe, FAULT_KINDS, observe, outcome, RECOVERIES, runCase, runProbe, simulate, verify, type Case } from "./diagnosis";

const s = demoScenario(), h = habitatOf(s);
const c = (kind: Case["fault"]["kind"], severity = 0.6): Case => ({ fault: { kind, severity }, hours: 12, onsetH: 2, seed: 3, environment: "orbit" });

describe("M28 equipment performance hook", () => {
  it("no perf = unchanged behaviour", () => {
    let a = initialState(h, 6, "orbit"), b = initialState({ ...h, perf: {} }, 6, "orbit");
    for (let i = 0; i < 500; i++) { a = step(a, h, "orbit"); b = step(b, { ...h, perf: {} }, "orbit"); }
    expect(b).toEqual(a);
  });
  it("a degraded scrubber raises CO₂; a leak lowers pressure", () => {
    const base = simulate(h, "orbit", {}, 6).samples.at(-1)!;
    expect(simulate(h, "orbit", { scrubber: 0.4 }, 6).samples.at(-1)!.co2).toBeGreaterThan(base.co2 + 0.02);
    expect(simulate(h, "orbit", { leakPerH: 0.01 }, 6).samples.at(-1)!.pressure).toBeLessThan(base.pressure - 2);
    expect(LS.scrubberWithoutFans).toBeGreaterThan(0);
  });
});

describe("M28 diagnosis", () => {
  it("is deterministic for a seed", () => {
    expect(observe(h, "orbit", { kind: "scrubber", severity: 0.5 }, 6, 2, 7)).toEqual(observe(h, "orbit", { kind: "scrubber", severity: 0.5 }, 6, 2, 7));
  });
  it("finds no anomaly in a healthy run", () => {
    const obs = simulate(h, "orbit", {}, 6).samples;
    expect(anomalies(obs, obs)).toEqual([]);
  });
  for (const kind of FAULT_KINDS.filter((k) => k !== "o2Gen")) it(`identifies ${kind} at 60 % severity`, () => {
    const r = runCase(s, c(kind));
    expect(r.hypotheses[0].kind).toBe(kind);
    expect(r.hypotheses[0].probability).toBeGreaterThan(0.8);
    expect(r.unexplained).toBe(false);
  });
  it("probabilities sum to 1 and a fan-wear fault shows in the power draw", () => {
    const r = runCase(s, c("fanWear"));
    expect(r.hypotheses.reduce((a, x) => a + x.probability, 0)).toBeCloseTo(1, 6);
    expect(r.anomalies.map((a) => a.channel)).toContain("loadKW");
  });
  it("a sensor fault is fixed by recalibration, which is recommended first", () => {
    const r = runCase(s, c("co2Sensor"));
    expect(r.options[0].id).toBe("recal");
    expect(r.options.find((o) => o.id === "wait")!.readingBiased).toBe(true);
  });
  it("for a serious scrubber fault, acting beats waiting, and verification uses the true fault", () => {
    const r = runCase(s, c("scrubber", 0.8));
    const rank = { nominal: 0, caution: 1, unsafe: 2 };
    const wait = r.options.find((o) => o.id === "wait")!;
    expect(rank[r.options[0].worst]).toBeLessThanOrEqual(rank[wait.worst]);
    expect(r.options[0].id).not.toBe("wait");
    const v = verify(s, c("scrubber", 0.8), r.options[0].id, r.truthEnd);
    expect(v.id).toBe(r.options[0].id);
  });
  it("a discriminating test separates two close explanations", () => {
    const r = runCase(s, c("ductBlock", 0.3));
    const a = r.hypotheses.find((x) => x.kind === "ductBlock")!, b = r.hypotheses.find((x) => x.kind === "scrubber")!;
    const p = bestProbe(r.h, "orbit", r.truthEnd, { ...a, probability: 0.5 }, { ...b, probability: 0.5 });
    expect(p).not.toBeNull();
    const res = runProbe(r.h, "orbit", r.truthEnd, { kind: "ductBlock", severity: 0.3 }, { ...a, probability: 0.5 }, { ...b, probability: 0.5 }, p!.probe, 11);
    expect(res.a).toBeGreaterThan(res.b);
  });
  it("outcome reports unsafe timing", () => {
    const st = simulate(h, "orbit", {}, 2).end;
    const o = outcome(h, "orbit", st, { kind: "leak", severity: 1 }, RECOVERIES[0], 72);
    expect(o.worst).not.toBe("nominal");
  });
});
