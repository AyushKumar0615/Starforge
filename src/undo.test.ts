import { describe, expect, it } from "vitest";
import { demoScenario } from "./domain/sample";
import type { HabitatScenario } from "./domain/types";
import { applyUndo, pushUndo, UNDO_LIMIT, type UndoEntry } from "./undo";

// Mirrors App.deleteZone: remove the zone and record its inverse.
function del(s: HabitatScenario, id: string): { scenario: HabitatScenario; entry: UndoEntry } {
  const index = s.zones.findIndex((z) => z.id === id);
  return { scenario: { ...s, zones: s.zones.filter((z) => z.id !== id) }, entry: { kind: "delete", zone: s.zones[index], index } };
}

describe("undo", () => {
  it("restores a deleted zone exactly: position, size, type, name, notes and list order", () => {
    const base = demoScenario("t");
    base.zones[3] = { ...base.zones[3], notes: "keep me" };
    const { scenario, entry } = del(base, base.zones[3].id);
    expect(scenario.zones).toHaveLength(6);
    const r = applyUndo(scenario, entry);
    expect(r.scenario).toEqual(base);
    expect(r.select).toBe(base.zones[3].id);
  });

  it("restores several deletions in reverse order", () => {
    const base = demoScenario("t");
    const a = del(base, "z-food");
    const b = del(a.scenario, "z-exercise");
    const c = del(b.scenario, "z-hygiene");
    let s = c.scenario;
    for (const e of [c.entry, b.entry, a.entry]) s = applyUndo(s, e).scenario;
    expect(s).toEqual(base);
  });

  it("keeps unrelated edits made after the deletion", () => {
    const base = demoScenario("t");
    const { scenario, entry } = del(base, "z-storage");
    const edited = { ...scenario, crewSize: 6, name: "Changed" };
    const r = applyUndo(edited, entry).scenario;
    expect(r.crewSize).toBe(6);
    expect(r.name).toBe("Changed");
    expect(r.zones.find((z) => z.id === "z-storage")).toEqual(base.zones.find((z) => z.id === "z-storage"));
  });

  it("is a no-op if the zone already exists (never duplicates)", () => {
    const base = demoScenario("t");
    const { entry } = del(base, "z-work");
    expect(applyUndo(base, entry).scenario).toBe(base);
  });

  it("undoes add and move/resize", () => {
    const base = demoScenario("t");
    const added = { ...base, zones: [...base.zones, { id: "n", type: "food" as const, name: "Food 2", rect: { x: 0, y: 0, width: 1, length: 1 } }] };
    expect(applyUndo(added, { kind: "add", zoneId: "n", name: "Food 2" })).toEqual({ scenario: base, select: null });
    const before = base.zones[0].rect;
    const moved = { ...base, zones: base.zones.map((z, i) => (i === 0 ? { ...z, rect: { ...z.rect, x: 5 } } : z)) };
    expect(applyUndo(moved, { kind: "rect", zoneId: base.zones[0].id, name: "x", rect: before }).scenario).toEqual(base);
  });

  it("caps the stack", () => {
    let st: UndoEntry[] = [];
    for (let i = 0; i < UNDO_LIMIT + 5; i++) st = pushUndo(st, { kind: "add", zoneId: String(i), name: "" });
    expect(st).toHaveLength(UNDO_LIMIT);
    expect((st[0] as { zoneId: string }).zoneId).toBe("5");
  });
});
