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
    expect(JSON.parse(text)).toMatchObject({ format: "orbital-layouts", schemaVersion: 3, exportedAt: T });
  });
  it("names files", () => {
    expect(exportFileName([{ ...a(), name: "Lunar / Outpost #2!" }], new Date(T))).toBe("habiterra-lunar-outpost-2-2026-01-01.json");
    expect(exportFileName([a(), b()], new Date(T))).toBe("habiterra-layouts-2026-01-01.json");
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

  it("keeps suffixed names within the text limit so they stay valid after reload", async () => {
    const { LIMITS, scenarioProblems } = await import("./domain/validate");
    const long = "N".repeat(LIMITS.textLength);
    const r = parseImport(exportJson([{ ...b(), name: long }]), [{ ...a(), name: long }], newId);
    if (!r.ok) throw new Error(r.error);
    expect(r.added[0].name).toHaveLength(LIMITS.textLength);
    expect(r.added[0].name.endsWith(" (imported)")).toBe(true);
    expect(scenarioProblems(r.added[0])).toEqual([]);
  });

  it("rejects names and notes over the text limit", () => {
    expect(err(file([{ ...a(), name: "n".repeat(2001) }]))).toMatch(/name must be text/);
    expect(err(file([{ ...a(), zones: a().zones.map((z) => ({ ...z, notes: "x".repeat(2001) })) }]))).toMatch(/invalid zone/);
  });

  it("rejects malformed and foreign files", () => {
    expect(err("{not json")).toMatch(/not valid JSON/);
    expect(err("[]")).toMatch(/not a HABITERRA layout file/);
    expect(err(JSON.stringify({ schemaVersion: 1, scenarios: [a()] }))).toMatch(/not a HABITERRA/);
    expect(err(file([]))).toMatch(/no layouts/);
  });

  it("rejects unsupported schema versions", () => {
    expect(err(file([a()], { schemaVersion: 4 }))).toMatch(/newer version of HABITERRA \(format version 4\)/);
    expect(err(file([a()], { schemaVersion: 0 }))).toMatch(/Unsupported schema version 0/);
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
    expect(bad((s) => (s.exits[0].position = { x: 3, y: 3 }))).toMatch(/on one habitat wall/);
    expect(bad((s) => (s.createdAt = "yesterday"))).toMatch(/ISO dates/);
    expect(bad((s) => delete s.zones)).toMatch(/zones/);
  });

  it("accepts zero or multiple entrances and validates each opening", () => {
    const bad = (exits: unknown) => err(file([{ ...a(), exits }]));
    const e = a().exits[0]; // west wall, centre y = 4, width 1, habitat 12 × 8
    expect(parseImport(file([{ ...a(), exits: [] }]), [], newId).ok).toBe(true);
    expect(parseImport(file([{ ...a(), exits: [e, { ...e, id: "exit-2", position: { x: 12, y: 4 } }] }]), [], newId).ok).toBe(true);
    expect(bad("west")).toMatch(/exits must be a list/);
    expect(bad([{ ...e, width: 0 }])).toMatch(/invalid entrance/);
    expect(bad([{ ...e, width: 11 }])).toMatch(/invalid entrance/);
    expect(bad([{ ...e, position: { x: 0, y: 7.8 } }])).toMatch(/on one habitat wall/); // opening sticks past the corner
    expect(bad([{ ...e, position: { x: 0, y: -1 } }])).toMatch(/on one habitat wall/);
    expect(bad([{ ...e, position: null }])).toMatch(/invalid entrance/);
  });

  it("enforces the 60 m habitat and 200 zone limits", () => {
    expect(err(file([{ ...a(), habitat: { ...a().habitat, width: 60.5 } }]))).toMatch(/up to 60 m/);
    const z = a().zones[0];
    const many = Array.from({ length: 201 }, (_, i) => ({ ...z, id: `z${i}` }));
    expect(err(file([{ ...a(), zones: many }]))).toMatch(/at most 200/);
  });

  it("never throws, never changes saved layouts, and only accepts layouts the editor can open", async () => {
    const { audit } = await import("./domain/audit");
    const { exitSpec } = await import("./scenarioOps");
    const saved = Object.freeze([Object.freeze(a())]);
    const before = JSON.stringify(saved);
    const junk = [null, undefined, 0, -1, 1e9, NaN, "", "x", [], {}, true];
    const paths: string[][] = [["id"], ["name"], ["crewSize"], ["missionDurationDays"], ["habitat"], ["habitat", "width"], ["habitat", "shape"], ["exits"], ["exits", "0"], ["exits", "0", "width"], ["exits", "0", "position"], ["exits", "0", "position", "x"], ["zones"], ["zones", "0"], ["zones", "0", "type"], ["zones", "0", "rect"], ["zones", "0", "rect", "width"], ["createdAt"]];
    let accepted = 0;
    for (const path of paths)
      for (const value of junk) {
        const s: any = structuredClone(b());
        let o = s;
        for (const k of path.slice(0, -1)) o = o[k];
        o[path.at(-1)!] = value;
        const r = parseImport(JSON.stringify({ format: "orbital-layouts", schemaVersion: 1, scenarios: [s] }), saved as any, newId);
        if (r.ok) {
          accepted++;
          for (const l of r.added) { expect(() => audit(l)).not.toThrow(); expect(() => exitSpec(l)).not.toThrow(); }
        }
      }
    expect(JSON.stringify(saved)).toBe(before);
    expect(accepted).toBeLessThan(paths.length * junk.length); // the junk really was rejected, not waved through
  });

  it("rejects duplicate layout ids inside one file", () => {
    expect(err(file([a(), { ...b(), id: "a" }]))).toMatch(/same id \(a\)/);
  });
});
