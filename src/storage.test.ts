import { describe, expect, it } from "vitest";
import { demoScenario } from "./domain/sample";
import { BACKUP_KEY, loadLayouts, saveLayouts, STORAGE_KEY } from "./storage";

const mem = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("storage", () => {
  it("round-trips", () => {
    const s = mem();
    const a = demoScenario("2026-01-01T00:00:00.000Z");
    expect(saveLayouts([a], s)).toBeUndefined();
    expect(loadLayouts(s)).toEqual({ scenarios: [a], warning: undefined });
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
  it("skips duplicate ids and invalid records", () => {
    const s = mem();
    const a = demoScenario("2026-01-01T00:00:00.000Z");
    s.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: 1, scenarios: [a, { ...a, name: "dup" }, { ...a, id: "x", crewSize: -1 }] }));
    const r = loadLayouts(s);
    expect(r.scenarios).toEqual([a]);
    expect(r.warning).toMatch(/2 saved layout/);
  });
});
