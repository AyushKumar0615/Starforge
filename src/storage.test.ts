import { describe, expect, it } from "vitest";
import { demoScenario } from "./domain/sample";
import { BACKUP_KEY, loadLayouts, saveLayouts, STORAGE_KEY } from "./storage";

const mem = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("storage", () => {
  it("round-trips", () => {
    const s = mem();
    const a = demoScenario("2026-01-01T00:00:00.000Z");
    expect(saveLayouts([a], s)).toBeUndefined();
    expect(loadLayouts(s)).toEqual({ scenarios: [a], kept: [], warning: undefined });
  });
  it("invalid JSON does not throw and is backed up", () => {
    const s = mem();
    s.setItem(STORAGE_KEY, "{nope");
    expect(loadLayouts(s).scenarios).toEqual([]);
    expect(loadLayouts(s).warning).toMatch(/could not be read/);
    expect(s.m.get(BACKUP_KEY)).toBe("{nope");
  });
  it("unknown schema version is handled", () => {
    const s = mem();
    s.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: 99, scenarios: [] }));
    expect(loadLayouts(s).scenarios).toEqual([]);
  });
  it("never loses records that fail validation: they are kept through any number of saves", () => {
    const s = mem();
    const a = demoScenario("2026-01-01T00:00:00.000Z");
    const longNote = { ...a, id: "long", zones: a.zones.map((z, i) => (i === 0 ? { ...z, notes: "x".repeat(3000) } : z)) };
    const dup = { ...a, name: "dup" };
    s.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: 1, scenarios: [a, dup, longNote] }));
    const first = loadLayouts(s);
    expect(first.scenarios).toEqual([a]);
    expect(first.kept).toEqual([dup, longNote]);
    expect(first.warning).toMatch(/2 saved layout.*kept unchanged/);
    // The user keeps working: saves twice, including removing every loadable layout.
    saveLayouts([a, { ...a, id: "b", name: "B" }], s, first.kept);
    const second = loadLayouts(s);
    saveLayouts([], s, second.kept);
    const third = loadLayouts(s);
    expect(third.kept).toEqual([dup, longNote]);
    expect(JSON.stringify(third.kept[1])).toContain("x".repeat(3000));
  });
  it("writes no unloadable field when nothing is kept", () => {
    const s = mem();
    saveLayouts([demoScenario("2026-01-01T00:00:00.000Z")], s);
    expect(JSON.parse(s.m.get(STORAGE_KEY)!)).not.toHaveProperty("unloadable");
  });
});
