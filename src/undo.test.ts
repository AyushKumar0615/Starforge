import { describe, expect, it } from "vitest";
import { demoScenario } from "./domain/sample";
import type { HabitatScenario } from "./domain/types";
import { applyUndo, pushUndo, redoFor, snapshot, UNDO_LIMIT, undoLabel, type UndoEntry } from "./undo";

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

describe("multi-zone undo and redo (M6)", () => {
  const base = () => demoScenario("t");
  it("a zones snapshot restores every listed zone exactly in one step (e.g. an applied swap)", () => {
    const s = base();
    const entry = snapshot(s, ["z-storage", "z-work"], "apply: Swap Storage and Lab / work");
    const swapped = { ...s, zones: s.zones.map((z) => (z.id === "z-storage" ? { ...z, rect: { ...z.rect, x: 5 } } : z.id === "z-work" ? { ...z, rect: { ...z.rect, x: 3 }, door: { side: "west" as const, offset: 1 } } : z)) };
    const r = applyUndo(swapped, entry);
    expect(r.scenario).toEqual(s);
    expect(undoLabel(entry)).toBe("Undo apply: Swap Storage and Lab / work");
  });
  it("redo re-does delete, add, move and multi-zone steps; undo after redo restores again", () => {
    const s = base();
    const deleted = { ...s, zones: s.zones.filter((z) => z.id !== "z-food") };
    const moved = { ...s, zones: s.zones.map((z) => (z.id === "z-food" ? { ...z, rect: { ...z.rect, x: 2 } } : z)) };
    const added = { ...s, zones: [...s.zones, { id: "n", type: "food" as const, name: "Food 2", rect: { x: 0, y: 0, width: 1, length: 1 } }] };
    const cases: [HabitatScenario, UndoEntry][] = [
      [deleted, { kind: "delete", zone: s.zones.find((z) => z.id === "z-food")!, index: 1 }],
      [moved, { kind: "rect", zoneId: "z-food", name: "Galley", rect: s.zones.find((z) => z.id === "z-food")!.rect }],
      [added, { kind: "add", zoneId: "n", name: "Food 2" }],
      [moved, snapshot(s, ["z-food"], "apply: move Galley")],
    ];
    for (const [edited, undoEntry] of cases) {
      const redo = redoFor(edited, undoEntry);
      const undone = applyUndo(edited, undoEntry).scenario;
      expect(undone).toEqual(s);
      const redone = applyUndo(undone, redo).scenario;
      expect(redone).toEqual(edited);
      expect(applyUndo(redone, redoFor(undone, redo)).scenario).toEqual(s); // the undo pushed by redo works too
    }
  });
});
