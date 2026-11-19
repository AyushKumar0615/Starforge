import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone } from "../domain/types";
import { evaluateFull, gate } from "./constraints";
import { applyMove, type Move } from "./moves";

const T = "2026-01-01T00:00:00.000Z";
// The demo with its three issues fixed (same as audit.test.ts `fixed()`): no errors, no warnings.
const good = (): HabitatScenario => {
  const s = demoScenario(T);
  const set = (id: string, x: number, y: number, w?: number, l?: number) => (s.zones = s.zones.map((z) => (z.id === id ? { ...z, rect: { x, y, width: w ?? z.rect.width, length: l ?? z.rect.length } } : z)));
  set("z-work", 5.5, 5, 2.5, 3); set("z-medical", 1, 5); set("z-exercise", 10, 5, 2, 3);
  return s;
};
const check = (s: HabitatScenario, next: HabitatScenario, strict = false) => gate(evaluateFull(s), evaluateFull(next), strict);
const mv = (s: HabitatScenario, m: Move) => check(s, applyMove(s, m));
const edit = (s: HabitatScenario, id: string, f: (z: HabitatZone) => HabitatZone): HabitatScenario => ({ ...s, zones: s.zones.map((z) => (z.id === id ? f(z) : z)) });

describe("safety gate: rejects", () => {
  const s = good();
  it("starts from a layout with no findings", () => expect(evaluateFull(s).audit.findings.map((f) => f.ruleId)).toEqual([]));
  it("a new overlap", () => expect(mv(s, { kind: "move", zoneId: "z-storage", x: 4, y: 5 }).reasons.join()).toMatch(/new error GEO-02/));
  it("a zone leaving the habitat", () => expect(check(s, edit(s, "z-sleep", (z) => ({ ...z, rect: { ...z.rect, x: 9 } }))).reasons.join()).toMatch(/new error GEO-01/));
  it("entering the exit keep-clear area", () => expect(mv(s, { kind: "move", zoneId: "z-medical", x: 1, y: 4 }).reasons.join()).toMatch(/new error EGR-02/));
  it("blocking a door", () => {
    const r = mv(s, { kind: "door", zoneId: "z-food", door: { side: "north", offset: 1.5 } }); // faces the habitat wall
    expect(r.reasons.join()).toMatch(/new error EGR-01.*z-food|worsens Galley's evacuation route/);
  });
  it("turning a clear route narrow", () => {
    // Exercise up to y = 3.5: its own north door now opens onto a 0.5 m gap under Crew quarters.
    const r = mv(s, { kind: "move", zoneId: "z-exercise", x: 10, y: 3.5 });
    expect(r.ok).toBe(false);
    expect(r.reasons.join()).toMatch(/worsens Exercise's evacuation route/);
  });
  it("touching a locked zone", () => {
    const locked = edit(s, "z-hygiene", (z) => ({ ...z, locked: true }));
    expect(check(locked, edit(locked, "z-hygiene", (z) => ({ ...z, door: { side: "east", offset: 1 } }))).reasons.join()).toMatch(/touches locked zone Hygiene/);
  });
  it("resizing, retyping, removing zones or changing scenario settings", () => {
    expect(check(s, edit(s, "z-food", (z) => ({ ...z, rect: { ...z.rect, width: 2.5 } }))).reasons.join()).toMatch(/resizes Galley/);
    expect(check(s, edit(s, "z-food", (z) => ({ ...z, type: "work" }))).reasons.join()).toMatch(/identity/);
    expect(check(s, { ...s, zones: s.zones.slice(1) }).reasons.join()).toMatch(/adds or removes zones/);
    expect(check(s, { ...s, crewSize: 3 }).reasons.join()).toMatch(/scenario settings/);
    expect(check(s, { ...s, dailyTrips: [] }).reasons.join()).toMatch(/scenario settings/);
  });
  it("strict evacuation: a longer longest route is rejected only in efficiency mode", () => {
    // Find a door change that keeps every route clear but lengthens the longest route.
    const e = evaluateFull(s);
    const n = s.zones.flatMap((z) => (["north", "south", "east", "west"] as const).flatMap((side) => [0.5, 1, 1.5, 2, 3].map((offset) => applyMove(s, { kind: "door", zoneId: z.id, door: { side, offset } }))))
      .find((c) => { const x = evaluateFull(c); return x.egress.routes.every((r) => r.status === "clear") && x.egress.routes.length === 7 && x.egress.evacuation.longestRouteM > e.egress.evacuation.longestRouteM + 0.1; })!;
    expect(n).toBeDefined();
    expect(check(s, n, false).ok).toBe(true);
    expect(check(s, n, true).reasons.join()).toMatch(/longest evacuation route/);
  });
});

describe("safety gate: accepts", () => {
  it("a harmless door change and an identical layout", () => {
    const s = good();
    expect(check(s, s).ok).toBe(true);
    expect(mv(s, { kind: "door", zoneId: "z-storage", door: { side: "north", offset: 0.75 } }).ok).toBe(true);
  });
  it("a rotation (width and length swap is not a resize)", () => {
    const s = good();
    expect(check(s, edit(s, "z-hygiene", (z) => ({ ...z, rect: { ...z.rect } })), true).ok).toBe(true);
    const r = mv(s, { kind: "rotate", zoneId: "z-food" }); // 3 × 2.5 → 2.5 × 3 in place
    expect(r.reasons.join()).not.toMatch(/resizes/);
  });
  it("partially repairing an existing error (same overlap, smaller)", () => {
    const s: HabitatScenario = { ...good(), zones: [{ id: "a", type: "storage", name: "A", rect: { x: 4, y: 0, width: 2, length: 2 }, door: { side: "south", offset: 1 } }, { id: "b", type: "work", name: "B", rect: { x: 5, y: 0, width: 2, length: 2 }, door: { side: "south", offset: 1 } }] };
    const r = mv(s, { kind: "move", zoneId: "b", x: 5.5, y: 0 }); // overlap 2 m² → 1 m²
    expect(r.reasons.join()).not.toMatch(/GEO-02/);
  });
});
