import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import { evaluateFull } from "./constraints";
import { compare, explain, measurements, SUGGESTION_DISCLAIMER } from "./explain";
import { PRESETS } from "./metrics";
import { ALL_MOVES } from "./moves";
import { optimize } from "./search";

const T = "2026-01-01T00:00:00.000Z";
const result = optimize(demoScenario(T), { ...ALL_MOVES, preset: "balanced" });
const recs = explain(result, PRESETS.balanced.weights);

describe("recommendation records", () => {
  it("one per step, in order, with what / why filled in", () => {
    expect(recs.length).toBe(result.steps.length);
    expect(recs.length).toBeGreaterThan(3);
    recs.forEach((r, i) => {
      expect(r.index).toBe(i);
      expect(r.what.length).toBeGreaterThan(10);
      expect(r.why.length).toBeGreaterThan(20);
    });
  });

  it("every non-door recommendation improves at least one measured quantity", () => {
    for (const r of recs.filter((x) => x.phase !== "door" && !x.makesRoomFor)) expect(r.improves.length).toBeGreaterThan(0);
  });

  it("before/after values are real: they equal a fresh evaluation of each layout", () => {
    for (const r of recs) {
      const fresh = (s: typeof r.before.scenario) => new Map(measurements(evaluateFull(s)).map((d) => [d.key, d.before]));
      const b = fresh(r.before.scenario), a = fresh(r.after.scenario);
      for (const d of [...r.improves, ...r.worsens]) {
        if (!d.key.startsWith("size:")) {
          expect(d.before).toBe(b.get(d.key) ?? null);
          expect(d.after).toBe(a.get(d.key) ?? null);
        }
      }
    }
  });

  it("'could get worse' lists every quantity that got worse (recomputed independently)", () => {
    for (const r of recs) {
      const b = new Map(measurements(r.before).map((d) => [d.key, d]));
      for (const d of measurements(r.after)) {
        const x = b.get(d.key);
        if (!x || x.before === null || d.before === null || Math.abs(d.before - x.before) <= 0.005) continue;
        const worse = d.lowerIsBetter ? d.before > x.before : d.before < x.before;
        if (worse) expect(r.worsens.map((w) => w.key)).toContain(d.key);
      }
    }
  });

  it("first steps explain the demo's repairs in plain words", () => {
    expect(recs[0].what).toBe("Move Medical bay 0.5 m south (y 4 → 4.5)");
    expect(recs[0].why).toBe("Fixes Medical bay obstructs the exit.");
    expect(recs[0].assumptions[0]).toMatch(/exit keep-clear depth 1.5 m \(prototype assumption\)/);
    const room = recs.find((r) => r.makesRoomFor)!;
    expect(room.why).toMatch(/^Makes room so the next suggestion can fix an error involving/);
    const fixOverlap = recs[recs.indexOf(room) + 1];
    expect(fixOverlap.why).toMatch(/Fixes Storage overlaps Lab \/ work/);
  });

  it("efficiency suggestions cite their assumption and state that evacuation did not get worse", () => {
    const eff = recs.filter((r) => r.phase === "improve" && /Shortens|Recovers|room:/.test(r.why));
    expect(eff.length).toBeGreaterThan(0);
    for (const r of eff) {
      expect(r.why).toMatch(/longest evacuation walk did not get longer/);
      expect(r.assumptions.join()).toMatch(/assumption/);
      expect(r.worsens.map((w) => w.key)).not.toContain("evac:longest");
    }
  });

  it("describes rotations, swaps and door changes", () => {
    const s = demoScenario(T);
    const fake = (move: Parameters<typeof explain>[0]["steps"][number]["move"]) => {
      const before = evaluateFull(s);
      return explain({ ...result, steps: [{ phase: "improve", move, before, after: before }] })[0].what;
    };
    expect(fake({ kind: "rotate", zoneId: "z-food" })).toBe("Rotate Galley 90° (3 × 2.5 m → 2.5 × 3 m)");
    expect(fake({ kind: "swap", zoneIds: ["z-storage", "z-work"] })).toBe("Swap Storage and Lab / work");
    expect(fake({ kind: "door", zoneId: "z-sleep", door: { side: "west", offset: 1.5 } })).toBe("Crew quarters: door south → west, centred 1.5 m from the top end");
    expect(fake({ kind: "move", zoneId: "z-sleep", x: 7, y: 0.5 })).toBe("Move Crew quarters 1.12 m south-west (x 8 → 7, y 0 → 0.5)");
  });

  it("compare treats a lost route as worse and a gained one as better", () => {
    const s = demoScenario(T);
    const blocked = { ...s, zones: s.zones.map((z) => (z.id === "z-food" ? { ...z, door: { side: "north" as const, offset: 1.5 } } : z)) };
    const c = compare(evaluateFull(s), evaluateFull(blocked));
    expect(c.worsens.map((d) => d.key)).toContain("route:z-food");
    expect(compare(evaluateFull(blocked), evaluateFull(s)).improves.map((d) => d.key)).toContain("route:z-food");
  });

  it("ships a disclaimer that never claims optimality", () => {
    expect(SUGGESTION_DISCLAIMER).toMatch(/not a globally optimal/);
  });
});
