import { describe, expect, it } from "vitest";
import { demoScenario } from "./domain/sample";
import type { HabitatScenario } from "./domain/types";
import { exportFileName, exportJson, parseImport } from "./transfer";

const T = "2026-01-01T00:00:00.000Z";
const a = (): HabitatScenario => ({ ...demoScenario(T), id: "a", name: "Alpha", zones: demoScenario(T).zones.map((z, i) => (i === 0 ? { ...z, notes: "bunk notes" } : z)) });
const b = (): HabitatScenario => ({ ...demoScenario(T), id: "b", name: "Beta", crewSize: 6, missionDurationDays: 400 });
let n = 0;
const newId = () => `new-${++n}`;
const file = (scenarios: unknown, extra: object = {}) => JSON.stringify({ format: "orbital-layouts", schemaVersion: 1, exportedAt: T, scenarios, ...extra });
const err = (text: string) => { const r = parseImport(text, [], newId); expect(r.ok).toBe(false); return r.ok ? "" : r.error; };

describe("export", () => {
  it("is pretty-printed JSON with format and schema version", () => {
    const text = exportJson([a()], new Date(T));
    expect(text).toContain('\n  "format": "orbital-layouts"');
    expect(JSON.parse(text)).toMatchObject({ format: "orbital-layouts", schemaVersion: 1, exportedAt: T });
  });
  it("names files", () => {
    expect(exportFileName([{ ...a(), name: "Lunar / Outpost #2!" }], new Date(T))).toBe("orbital-lunar-outpost-2-2026-01-01.json");
    expect(exportFileName([a(), b()], new Date(T))).toBe("orbital-layouts-2026-01-01.json");
  });
});

describe("import", () => {
  it("round-trips one and all layouts with every property, zone, exit and timestamp intact", () => {
    for (const set of [[a()], [a(), b()]]) {
      const r = parseImport(exportJson(set), [], newId);
      expect(r).toEqual({ ok: true, added: set, notes: [] });
    }
  });

  it("skips layouts that are already saved unchanged", () => {
    const r = parseImport(exportJson([a(), b()]), [a()], newId);
    expect(r.ok && r.added.map((s) => s.name)).toEqual(["Beta"]);
    expect(r.ok && r.notes[0]).toMatch(/already saved/);
  });

  it("never overwrites: same id with different content gets a new id and a unique name", () => {
    const saved = a();
    const changed = { ...a(), crewSize: 9 };
    const r = parseImport(exportJson([changed]), [saved], () => "fresh");
    if (!r.ok) throw new Error(r.error);
    expect(r.added).toEqual([{ ...changed, id: "fresh", name: "Alpha (imported)" }]);
    expect(r.notes.join(" ")).toMatch(/new layout.*renamed/);
  });

  it("renames on name clash only, numbering repeat imports", () => {
    const r = parseImport(exportJson([{ ...b(), name: "Alpha" }]), [a(), { ...b(), id: "x", name: "Alpha (imported)" }], newId);
    expect(r.ok && r.added[0]).toMatchObject({ id: "b", name: "Alpha (imported 2)" });
  });

  it("rejects malformed and foreign files", () => {
    expect(err("{not json")).toMatch(/not valid JSON/);
    expect(err("[]")).toMatch(/not an ORBITAL layout file/);
    expect(err(JSON.stringify({ schemaVersion: 1, scenarios: [a()] }))).toMatch(/not an ORBITAL/);
    expect(err(file([]))).toMatch(/no layouts/);
  });

  it("rejects unsupported schema versions", () => {
    expect(err(file([a()], { schemaVersion: 2 }))).toMatch(/Unsupported schema version 2/);
    expect(err(file([a()], { schemaVersion: "1" }))).toMatch(/Unsupported schema version "1"/);
  });

  it("rejects invalid dimensions and data, importing nothing", () => {
    const bad = (patch: (s: any) => void) => { const s: any = structuredClone(a()); patch(s); return err(file([b(), s])); };
    expect(bad((s) => (s.habitat.width = -3))).toMatch(/“Alpha” is invalid: habitat/);
    expect(bad((s) => (s.habitat.length = 1e6))).toMatch(/habitat/);
    expect(bad((s) => (s.crewSize = 2.5))).toMatch(/crew size/);
    expect(bad((s) => (s.zones[0].rect.width = 0))).toMatch(/invalid zone/);
    expect(bad((s) => (s.zones[0].type = "lounge"))).toMatch(/invalid zone/);
    expect(bad((s) => (s.zones[1].id = s.zones[0].id))).toMatch(/duplicate zone id/);
    expect(bad((s) => (s.exits[0].position = { x: 3, y: 3 }))).toMatch(/boundary/);
    expect(bad((s) => (s.createdAt = "yesterday"))).toMatch(/ISO dates/);
    expect(bad((s) => delete s.zones)).toMatch(/zones/);
  });

  it("rejects duplicate layout ids inside one file", () => {
    expect(err(file([a(), { ...b(), id: "a" }]))).toMatch(/same id \(a\)/);
  });
});
