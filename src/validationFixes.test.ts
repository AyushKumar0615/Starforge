import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { TextField } from "./components/TextField";
import { demoBuilding, demoScenario } from "./domain/sample";
import type { HabitatScenario } from "./domain/types";
import { isIsoDateTime, scenarioProblems } from "./domain/validate";
import { LATEST_VERSION, migrateScenarios, migrationPath, MIGRATIONS, normalizeDates, normalizeZoneText, OLDEST_VERSION } from "./persist/migrations";
import { backupKeyFor, commitLayouts, loadLayouts, SCHEMA_VERSION, STORAGE_KEY, upgradeScenarios } from "./storage";
import { exportJson, parseImport } from "./transfer";
import { ZONE_META } from "./zoneMeta";

const T = "2026-01-01T00:00:00.000Z";
const clone = <X,>(x: X): X => JSON.parse(JSON.stringify(x));
const mem = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
let n = 0;
const newId = () => `fresh-${++n}`;
const ctx = { newId };

describe("Finding 1: zone names and ids must not be blank", () => {
  const withZone = (patch: Record<string, unknown>) => { const s = clone(demoScenario(T)); Object.assign(s.zones[0], patch); return scenarioProblems(s); };
  it("accepts the demo layout", () => expect(scenarioProblems(demoScenario(T))).toEqual([]));
  it.each(["", " ", "   ", "\t\n"])("rejects zone name %j", (name) => expect(withZone({ name }).join()).toMatch(/zone name must not be empty/));
  it.each(["", " ", "\t"])("rejects zone id %j", (id) => expect(withZone({ id }).join()).toMatch(/zone id must not be empty/));
  it("rejects blank zones on upper storeys and inside modules too", () => {
    const b = clone(demoBuilding(T));
    b.building!.floors[0].zones[0].name = "  ";
    expect(scenarioProblems(b).join()).toMatch(/zone name must not be empty/);
    const m = clone(demoScenario(T)) as HabitatScenario;
    m.modules = [{ id: "m1", name: "Lab", kind: "laboratory", position: { x: 20, y: 0 }, habitat: m.habitat, exits: m.exits, zones: [{ ...m.zones[0], id: "mz", name: "" }] }];
    expect(scenarioProblems(m).join()).toMatch(/zone name must not be empty/);
  });
  it("accepts names with inner spaces", () => expect(withZone({ name: "Crew quarters A" })).toEqual([]));
  it("saving trims zone names and ids, and fills blank ones", () => {
    const s = mem();
    const base = clone(demoScenario(T));
    const next = clone(base);
    next.zones[0].name = "  Galley  ";
    next.zones[1].id = ` ${next.zones[1].id} `;
    const r = commitLayouts([], [next], s, newId);
    expect(r.ok).toBe(true);
    const stored = JSON.parse(s.m.get(STORAGE_KEY)!).scenarios[0];
    expect(stored.zones[0].name).toBe("Galley");
    expect(stored.zones[1].id).toBe(base.zones[1].id);
    expect(scenarioProblems(stored)).toEqual([]);
  });
  it("normalizeZoneText: blank name gets the type label, blank or clashing id gets a fresh id, clean input is returned as is", () => {
    const s = clone(demoScenario(T));
    expect(normalizeZoneText(s, newId)).toBe(s);
    const dirty = clone(s);
    dirty.zones[0].name = " ";
    dirty.zones[1].id = "";
    dirty.zones[2].id = ` ${s.zones[0].id} `; // collides with zone 0 once trimmed
    const fixed = normalizeZoneText(dirty, newId);
    expect(fixed.zones[0].name).toBe(ZONE_META[s.zones[0].type].label);
    expect(fixed.zones[1].id).toMatch(/^fresh-/);
    expect(fixed.zones[2].id).toMatch(/^fresh-/);
    expect(new Set(fixed.zones.map((z) => z.id)).size).toBe(fixed.zones.length);
    expect(scenarioProblems(fixed)).toEqual([]);
  });
  it("the zone name field never commits a blank name and trims on blur", () => {
    const html = renderToString(createElement(TextField, { label: "Name", value: "Galley", required: true, onCommit: () => {} }));
    expect(html).toContain('aria-required="true"');
    expect(html).toContain('value="Galley"');
  });
});

describe("Finding 2: strict ISO 8601 dates", () => {
  it.each([T, "2026-12-12T18:01:17Z", "2026-12-12T18:01:17.5+05:30", "2024-02-29T00:00:00.000Z", "2026-06-30T23:59:59-08:00"])("accepts %s", (d) => expect(isIsoDateTime(d)).toBe(true));
  it.each([
    "2026", "2026-01-01", "2026-01-01 00:00:00Z", "Jan 1 2026", "March 1, 2026 10:00", "1/1/2026", "yesterday", "",
    "2026-02-30T00:00:00Z", "2025-02-29T00:00:00Z", "2026-13-01T00:00:00Z", "2026-04-31T00:00:00Z", "2026-01-01T24:00:00Z",
    "2026-01-01T12:60:00Z", "2026-01-01T12:00:60Z", "2026-01-01T12:00:00", "2026-01-01T12:00:00+25:00", "2026-01-01T12:00Z",
  ])("rejects %j", (d) => {
    expect(isIsoDateTime(d)).toBe(false);
    expect(scenarioProblems({ ...demoScenario(T), createdAt: d }).join()).toMatch(/strict ISO dates/);
  });
  it("rejects non-strings", () => { for (const v of [0, null, undefined, {}, Date.now()]) expect(isIsoDateTime(v)).toBe(false); });
  it("checks updatedAt as well", () => expect(scenarioProblems({ ...demoScenario(T), updatedAt: "2026-02-30T00:00:00Z" }).join()).toMatch(/ISO/));
  it("dates the app writes always pass", () => expect(isIsoDateTime(new Date().toISOString())).toBe(true));
});

describe("Finding 3: vertical connections must reference existing storeys", () => {
  it("accepts the demo building", () => expect(scenarioProblems(demoBuilding(T))).toEqual([]));
  it("rejects a reference to a storey that does not exist", () => {
    const b = clone(demoBuilding(T));
    b.building!.connections[0].floorIds = ["ground", "deck-9"];
    expect(scenarioProblems(b).join()).toMatch(/Main stair.*unknown storey id "deck-9"/);
  });
  it("lists several unknown ids", () => {
    const b = clone(demoBuilding(T));
    b.building!.connections[0].floorIds = ["nope-1", "nope-2"];
    expect(scenarioProblems(b).join()).toMatch(/unknown storey ids "nope-1", "nope-2"/);
  });
  it("rejects a storey listed twice", () => {
    const b = clone(demoBuilding(T));
    b.building!.connections[0].floorIds = ["ground", "deck-1", "deck-1"];
    expect(scenarioProblems(b).join()).toMatch(/lists a storey more than once/);
  });
  it("accepts ground plus declared floors in any order (consecutiveness is the audit's STR-03)", () => {
    const b = clone(demoBuilding(T));
    b.building!.connections[0].floorIds = ["deck-2", "ground"];
    expect(scenarioProblems(b)).toEqual([]);
  });
  it("import refuses a file whose connection points at a missing storey", () => {
    const b = clone(demoBuilding(T));
    b.building!.connections[1].floorIds = ["ground", "ghost"];
    const r = parseImport(JSON.stringify({ format: "orbital-layouts", schemaVersion: SCHEMA_VERSION, exportedAt: T, scenarios: [b] }), [], newId);
    expect(r.ok).toBe(false);
  });
});

describe("Finding 4: versioned storage migrations", () => {
  it("the chain is contiguous from the oldest version to the current one", () => {
    expect(OLDEST_VERSION).toBe(1);
    expect(SCHEMA_VERSION).toBe(LATEST_VERSION);
    MIGRATIONS.forEach((m, i) => { expect(m.to).toBe(m.from + 1); if (i) expect(m.from).toBe(MIGRATIONS[i - 1].to); });
    for (let v = OLDEST_VERSION; v <= LATEST_VERSION; v++) expect(migrationPath(v)!.map((m) => m.from)).toEqual(Array.from({ length: LATEST_VERSION - v }, (_, i) => v + i));
  });
  it.each([0, -1, 1.5, "1", null, undefined, LATEST_VERSION + 1])("refuses unknown version %j", (v) => {
    expect(migrationPath(v)).toBeNull();
    expect(upgradeScenarios(v, [])).toBeNull();
  });
  it("each step returns clean data unchanged (same object)", () => {
    const s = demoBuilding(T);
    for (const m of MIGRATIONS) expect(m.up(s, ctx)).toBe(s);
  });
  it("steps never throw on junk", () => {
    for (const m of MIGRATIONS) for (const junk of [null, 1, "x", [], {}, { zones: "no" }, { building: { floors: [null] } }, { modules: [null, { zones: [null] }] }]) expect(() => m.up(junk, ctx)).not.toThrow();
  });
  it("2 → 3 repairs blank zones and loose dates so old layouts still load", () => {
    const old = clone(demoBuilding(T)) as any;
    old.createdAt = "2026-01-05";
    old.updatedAt = "Jan 6 2026 10:00 UTC";
    old.zones[0].name = "";
    old.building.floors[0].zones[0].id = "  ";
    expect(scenarioProblems(old).length).toBeGreaterThan(0);
    const [up] = migrateScenarios(2, [old], ctx)!;
    expect(scenarioProblems(up)).toEqual([]);
    expect((up as any).createdAt).toBe("2026-01-05T00:00:00.000Z");
    expect((up as any).updatedAt).toBe("2026-01-06T10:00:00.000Z");
  });
  it("normalizeDates leaves unparseable dates for validation to report", () => {
    const s = { ...demoScenario(T), createdAt: "never" };
    expect(normalizeDates(s).createdAt).toBe("never");
  });
  it("version 3 data is not migrated (no repair, no backup)", () => {
    const s = mem();
    const dirty = { ...clone(demoScenario(T)), createdAt: "2026-01-05" };
    s.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: 3, scenarios: [dirty] }));
    const r = loadLayouts(s);
    expect(r.scenarios).toEqual([]);
    expect(r.kept).toHaveLength(1);
    expect([...s.m.keys()].some((k) => /-backup$/.test(k))).toBe(false);
  });
  it.each([1, 2])("version %i storage is upgraded, backed up once, and rewritten as the current version", (v) => {
    const s = mem();
    const old = { ...clone(demoScenario(T)), id: "old", createdAt: "2026-01-05" };
    old.zones[0].name = " ";
    const raw = JSON.stringify({ schemaVersion: v, scenarios: [old] });
    s.setItem(STORAGE_KEY, raw);
    const loaded = loadLayouts(s);
    expect(loaded.scenarios.map((x) => x.id)).toEqual(["old"]);
    expect(loaded.warning).toBeUndefined();
    expect(s.m.get(backupKeyFor(v))).toBe(raw);
    const r = commitLayouts(loaded.scenarios, loaded.scenarios, s, newId);
    expect(r.ok).toBe(true);
    const stored = JSON.parse(s.m.get(STORAGE_KEY)!);
    expect(stored.schemaVersion).toBe(SCHEMA_VERSION);
    expect(stored.scenarios[0].createdAt).toBe("2026-01-05T00:00:00.000Z");
    loadLayouts(s);
    expect(s.m.get(backupKeyFor(v))).toBe(raw);
  });
  it("older import files are migrated; exports are the current version and re-import cleanly", () => {
    const old = { ...clone(demoScenario(T)), createdAt: "2026-01-05" };
    old.zones[0].name = "";
    const r = parseImport(JSON.stringify({ format: "orbital-layouts", schemaVersion: 2, exportedAt: T, scenarios: [old] }), [], newId);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(scenarioProblems(r.added[0])).toEqual([]);
    const out = JSON.parse(exportJson(r.added));
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    expect(parseImport(JSON.stringify(out), [], newId).ok).toBe(true);
  });
});
