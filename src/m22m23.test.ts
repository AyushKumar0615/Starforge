import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { beforeEach, describe, expect, it } from "vitest";
import { auditCacheSize, cachedAudit, clearAuditCache, peekAudit, pruneAudits, rememberAudit } from "./audit/auditCache";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { ReportPanel } from "./components/ReportPanel";
import { auditBuilding } from "./safety/buildingAudit";
import { demoBuilding, demoScenario } from "./domain/sample";
import type { HabitatScenario } from "./domain/types";
import { commitMissions, loadMissions, MISSION_KEY } from "./mission/missionStore";
import { createMission } from "./mission/mission";
import { mergeById } from "./persist/merge";
import { auditReportHtml, auditReportMarkdown, buildAuditReport, builtInThresholds, checkReport, fingerprint, floorPlanSvg, layoutFingerprint, REPORT_FORMAT } from "./report/habitatReport";
import { reportFileName } from "./report/output";
import { BACKUP_KEY, commitLayouts, loadLayouts, SCHEMA_VERSION, STORAGE_KEY, V1_BACKUP_KEY } from "./storage";
import { exportJson, parseImport } from "./transfer";

const T = "2026-01-01T00:00:00.000Z";
const mem = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };
const layout = (id: string, name = id.toUpperCase()): HabitatScenario => ({ ...demoScenario(T), id, name });
let n = 0;
const newId = () => `id-${++n}`;
const ids = (list: { id: string }[]) => list.map((x) => x.id);

describe("M23 tab-safe saving: three-way merge", () => {
  type I = { id: string; name: string; v?: number };
  const copy = (x: I) => ({ ...x, id: `${x.id}-copy`, name: `${x.name} (conflict copy)` });
  it("keeps additions made in both tabs", () => {
    const base = [{ id: "a", name: "A" }];
    const r = mergeById<I>(base, [...base, { id: "c", name: "C" }], [...base, { id: "b", name: "B" }], copy);
    expect(ids(r.list)).toEqual(["a", "b", "c"]);
    expect(r.notes).toEqual([]);
  });
  it("applies only this tab's edits and deletes", () => {
    const base: I[] = [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C" }];
    const mine: I[] = [{ id: "a", name: "A", v: 2 }, { id: "c", name: "C" }]; // edit a, delete b
    const theirs: I[] = [{ id: "a", name: "A" }, { id: "b", name: "B" }, { id: "c", name: "C", v: 9 }]; // other tab edited c
    const r = mergeById(base, mine, theirs, copy);
    expect(r.list).toEqual([{ id: "a", name: "A", v: 2 }, { id: "c", name: "C", v: 9 }]);
  });
  it("an item changed in both tabs keeps both versions", () => {
    const base: I[] = [{ id: "a", name: "A", v: 1 }];
    const r = mergeById(base, [{ id: "a", name: "A", v: 2 }], [{ id: "a", name: "A", v: 3 }], copy);
    expect(r.list).toEqual([{ id: "a", name: "A", v: 3 }, { id: "a-copy", name: "A (conflict copy)", v: 2 }]);
    expect(r.notes).toEqual([{ kind: "conflict", id: "a", copyId: "a-copy", name: "A (conflict copy)" }]);
  });
  it("an edit wins over a delete in either direction", () => {
    const base: I[] = [{ id: "a", name: "A", v: 1 }];
    const deletedHere = mergeById(base, [], [{ id: "a", name: "A", v: 2 }], copy);
    expect(deletedHere.list).toEqual([{ id: "a", name: "A", v: 2 }]);
    expect(deletedHere.notes[0].kind).toBe("kept-edited-elsewhere");
    const deletedThere = mergeById(base, [{ id: "a", name: "A", v: 5 }], [], copy);
    expect(deletedThere.list).toEqual([{ id: "a", name: "A", v: 5 }]);
    expect(deletedThere.notes[0].kind).toBe("restored-deleted-elsewhere");
    expect(mergeById(base, base, [], copy).list).toEqual([]); // untouched here, deleted there: stays deleted
  });
});

describe("M23 tab-safe saving: layouts in localStorage", () => {
  it("the audit's two-tab reproduction keeps A, B and C (was [A, C])", () => {
    const s = mem();
    const A = layout("a"), B = layout("b"), C = layout("c");
    expect(commitLayouts([], [A], s, newId).ok).toBe(true);
    const tab1 = loadLayouts(s).scenarios, tab2 = loadLayouts(s).scenarios;
    const r1 = commitLayouts(tab1, [...tab1, B], s, newId);
    const r2 = commitLayouts(tab2, [...tab2, C], s, newId);
    expect(r1.ok && r2.ok).toBe(true);
    expect(ids(loadLayouts(s).scenarios)).toEqual(["a", "b", "c"]);
  });
  it("the same layout saved from two tabs keeps both versions with a message", () => {
    const s = mem();
    const A = layout("a");
    commitLayouts([], [A], s, newId);
    const base = loadLayouts(s).scenarios;
    commitLayouts(base, [{ ...A, crewSize: 5 }], s, newId);
    const r = commitLayouts(base, [{ ...A, crewSize: 7 }], s, () => "copy-1");
    expect(r.ok).toBe(true);
    const stored = loadLayouts(s).scenarios;
    expect(stored.map((x) => [x.id, x.crewSize, x.name])).toEqual([["a", 5, "A"], ["copy-1", 7, "A (conflict copy)"]]);
    expect(r.ok && r.message).toMatch(/Another browser tab changed the saved layouts/);
  });
  it("keeps unloadable records written by another tab", () => {
    const s = mem();
    s.setItem(STORAGE_KEY, JSON.stringify({ schemaVersion: 2, scenarios: [layout("a")], unloadable: [{ broken: true }] }));
    commitLayouts([], [layout("b")], s, newId);
    const raw = JSON.parse(s.m.get(STORAGE_KEY)!);
    expect(raw.unloadable).toEqual([{ broken: true }]);
    expect(ids(raw.scenarios)).toEqual(["a", "b"]);
  });
  it("unreadable storage is backed up before the first save", () => {
    const s = mem();
    s.setItem(STORAGE_KEY, "{nope");
    const r = commitLayouts([], [layout("a")], s, newId);
    expect(r.ok).toBe(true);
    expect(s.m.get(BACKUP_KEY)).toBe("{nope");
    expect(ids(loadLayouts(s).scenarios)).toEqual(["a"]);
  });
});

describe("M23 file-format version 2", () => {
  it("reads version 1 storage, keeps an untouched copy, and writes version 2", () => {
    const s = mem();
    const v1 = JSON.stringify({ schemaVersion: 1, scenarios: [layout("a")] });
    s.setItem(STORAGE_KEY, v1);
    const loaded = loadLayouts(s);
    expect(ids(loaded.scenarios)).toEqual(["a"]);
    expect(s.m.get(V1_BACKUP_KEY)).toBe(v1);
    commitLayouts(loaded.scenarios, [...loaded.scenarios, layout("b")], s, newId);
    expect(JSON.parse(s.m.get(STORAGE_KEY)!).schemaVersion).toBe(SCHEMA_VERSION);
    expect(SCHEMA_VERSION).toBe(3);
    loadLayouts(s);
    expect(s.m.get(V1_BACKUP_KEY)).toBe(v1); // the backup is written once
  });
  it("data from a newer version is never overwritten", () => {
    const s = mem();
    const v3 = JSON.stringify({ schemaVersion: SCHEMA_VERSION + 1, scenarios: [{ future: true }] });
    s.setItem(STORAGE_KEY, v3);
    const loaded = loadLayouts(s);
    expect(loaded.readOnly).toBe(true);
    expect(loaded.warning).toMatch(/newer version of HABITERRA/);
    const r = commitLayouts([], [layout("a")], s, newId);
    expect(r.ok).toBe(false);
    expect(s.m.get(STORAGE_KEY)).toBe(v3);
  });
  it("imports version 1 and version 2 files and exports the current version", () => {
    const v1 = JSON.stringify({ format: "orbital-layouts", schemaVersion: 1, exportedAt: T, scenarios: [layout("a")] });
    const r1 = parseImport(v1, [], newId);
    expect(r1.ok && ids(r1.added)).toEqual(["a"]);
    const out = JSON.parse(exportJson([demoBuilding()]));
    expect(out.schemaVersion).toBe(SCHEMA_VERSION);
    const r2 = parseImport(JSON.stringify(out), [], newId);
    expect(r2.ok).toBe(true);
  });
});

describe("M23 tab-safe saving: missions", () => {
  it("two tabs creating missions keep both", () => {
    const s = mem();
    const mk = (id: string) => createMission({ id, name: id, layout: demoScenario(T), destination: "lunar", crew: 4, durationDays: 2, emergency: { kind: "none", atHour: 0 }, seed: 1, now: T });
    commitMissions([], [mk("m1")], s, newId);
    const t1 = loadMissions(s).missions, t2 = loadMissions(s).missions;
    commitMissions(t1, [...t1, mk("m2")], s, newId);
    commitMissions(t2, [...t2, mk("m3")], s, newId);
    expect(ids(loadMissions(s).missions)).toEqual(["m1", "m2", "m3"]);
    expect(s.m.has(MISSION_KEY)).toBe(true);
  });
});

describe("M23 audit results of deleted layouts", () => {
  beforeEach(() => clearAuditCache());
  it("reuses a result while the layout is unchanged and drops it when the layout is deleted", () => {
    let runs = 0;
    const run = (x: HabitatScenario) => { runs++; return auditBuilding(x, undefined, new Date(T)); };
    const a = layout("a"), b = layout("b");
    cachedAudit(a, run); cachedAudit(a, run); cachedAudit(b, run);
    expect(runs).toBe(2);
    cachedAudit({ ...a, crewSize: 9 }, run); // edited: re-audited, never the old result
    expect(runs).toBe(3);
    expect(pruneAudits(["b"])).toBe(1);
    expect(auditCacheSize()).toBe(1);
    expect(peekAudit("a", JSON.stringify(a))).toBeUndefined();
    rememberAudit("c", "{}", run(b));
    expect(peekAudit("c", "{}")).toBeDefined();
    expect(peekAudit("c", "{ }")).toBeUndefined();
  });
});

describe("M23 error boundary", () => {
  it("catches a render error, shows a message and offers a retry; hidden panels show nothing", () => {
    const state = ErrorBoundary.getDerivedStateFromError(new Error("WebGL context lost"));
    const b = new ErrorBoundary({ label: "The 3D view", children: null });
    b.state = { error: state.error!, key: undefined };
    const html = renderToString(b.render() as never).replace(/<!-- -->/g, "");
    expect(html).toMatch(/The 3D view stopped working/);
    expect(html).toMatch(/WebGL context lost/);
    expect(html).toMatch(/Try again/);
    const hidden = new ErrorBoundary({ label: "X", hidden: true, children: null });
    hidden.state = { error: new Error("boom"), key: undefined };
    expect(hidden.render()).toBeNull();
  });
  it("resets when its reset key changes", () => {
    expect(ErrorBoundary.getDerivedStateFromProps({ label: "x", children: null, resetKey: 2 }, { error: new Error("e"), key: 1 })).toEqual({ key: 2, error: null });
    expect(ErrorBoundary.getDerivedStateFromProps({ label: "x", children: null, resetKey: 1 }, { error: new Error("e"), key: 1 })).toBeNull();
  });
  it("renders its children when nothing failed", () => {
    expect(renderToString(createElement(ErrorBoundary, { label: "x", children: createElement("p", null, "fine") }))).toBe("<p>fine</p>");
  });
});

describe("M22 audit report", () => {
  const s = demoBuilding();
  const json = JSON.stringify(s);
  const audit = auditBuilding(s, undefined, new Date(T));
  const base = { audit, auditedJson: json, currentJson: json, appVersion: "0.1.0+test", generatedAt: new Date(T) };

  it("carries provenance: format, app version, fingerprint, threshold profile", () => {
    const r = buildAuditReport(base);
    expect(r.format).toBe(REPORT_FORMAT);
    expect(r.appVersion).toBe("0.1.0+test");
    expect(r.fingerprint).toBe(layoutFingerprint(json));
    expect(r.fingerprint).toMatch(/^[0-9a-f]{16}$/);
    expect(r.stale).toBe(false);
    expect(r.thresholds.id).toBe("builtin");
    expect(r.thresholds.values.find((v) => v.key === "walkingSpeed")?.value).toBe(1);
    expect(r.thresholds.values.find((v) => v.key === "safety.pressureExposureKPa")).toBeDefined();
  });
  it("covers every room on every storey, every finding, and every route", () => {
    const r = buildAuditReport(base);
    expect(r.rooms.length).toBe(audit.metrics.totalZoneCount);
    expect(r.hazards.length).toBe(audit.findings.length);
    expect(r.routes.length).toBe(audit.routes.length);
    expect(r.plans.length).toBe(r.layout.storeys);
    expect(r.layout.storeys).toBeGreaterThan(1);
    // errors first
    const firstWarning = r.hazards.findIndex((h) => h.severity !== "error");
    expect(r.hazards.slice(firstWarning).some((h) => h.severity === "error")).toBe(false);
  });
  it("a report still matches its layout after Save stamps a new updatedAt; older full-JSON reports still match", () => {
    const md = auditReportMarkdown(buildAuditReport(base));
    const resaved = JSON.stringify({ ...s, updatedAt: "2030-01-01T00:00:00.000Z" });
    expect(buildAuditReport({ ...base, currentJson: resaved }).stale).toBe(false);
    expect(checkReport(md, { json: resaved, name: s.name }, [])).toMatchObject({ matches: "current" });
    expect(checkReport(md, { json: "{}", name: "x" }, [{ id: s.id, name: s.name, json: resaved }])).toMatchObject({ matches: "saved" });
    const legacy = md.replace(/`[0-9a-f]{16}`/g, "`" + fingerprint(json) + "`");
    expect(checkReport(legacy, { json, name: s.name }, [])).toMatchObject({ matches: "current" });
    expect(checkReport(md, { json: JSON.stringify({ ...s, crewSize: s.crewSize + 1 }), name: s.name }, [{ id: s.id, name: s.name, json: JSON.stringify({ ...s, crewSize: 9 }) }])).toMatchObject({ matches: "none" });
  });
  it("marks a report made from an out-of-date audit as STALE in both formats", () => {
    const r = buildAuditReport({ ...base, currentJson: JSON.stringify({ ...s, crewSize: s.crewSize + 1 }) });
    expect(r.stale).toBe(true);
    expect(auditReportMarkdown(r)).toMatch(/STALE REPORT/);
    expect(auditReportHtml(r)).toMatch(/STALE REPORT/);
    expect(auditReportMarkdown(buildAuditReport(base))).not.toMatch(/STALE REPORT/);
  });
  it("Markdown has every section, Unicode units, and an embedded floor plan", () => {
    const md = auditReportMarkdown(buildAuditReport(base));
    for (const h of ["## Traceability", "## Summary", "### Score breakdown", "## Hazards and fixes", "## Rooms", "## Evacuation routes", "## Floor plans", "## Optimizer suggestions", "## Stress tests", "## Threshold profile"]) expect(md).toContain(h);
    expect(md).toMatch(/m²/);
    expect(md).toMatch(/m³/);
    expect(md).toContain("data:image/svg+xml;base64,");
    expect(md).toContain("No stress-test results were supplied");
    expect(md).toContain("The optimizer was not run");
    expect(auditReportMarkdown(buildAuditReport(base), { embedPlans: false })).not.toContain("data:image");
  });
  it("printable HTML is a self-contained, accessible document", () => {
    const html = auditReportHtml(buildAuditReport(base));
    expect(html.startsWith("<!DOCTYPE html>")).toBe(true);
    expect(html).toContain('<html lang="en">');
    expect(html).toContain('<meta charset="utf-8">');
    expect(html).toContain('<th scope="col">');
    expect(html).toContain('role="img"');
    expect(html).toContain("@page");
    expect(html).not.toMatch(/<script/i);
    expect(html).not.toMatch(/https?:\/\/(?!www\.w3\.org)/); // no external resources
  });
  it("escapes user text in HTML and Markdown tables", () => {
    const evil = { ...s, name: '<img src=x onerror=alert(1)> | pipe', zones: s.zones.map((z, i) => (i === 0 ? { ...z, name: "<b>x</b>|y" } : z)) };
    const j = JSON.stringify(evil);
    const r = buildAuditReport({ ...base, audit: auditBuilding(evil, undefined, new Date(T)), auditedJson: j, currentJson: j });
    const html = auditReportHtml(r);
    expect(html).not.toContain("<img src=x");
    expect(html).not.toContain("<b>x</b>");
    expect(auditReportMarkdown(r)).toContain("<b>x</b>\\|y"); // Markdown keeps text, escapes table pipes
  });
  it("includes suggestions and plug-in sections when supplied", () => {
    const r = buildAuditReport({ ...base,
      suggestions: { status: "complete", preset: "balanced", stale: true, items: [{ phase: "repair", what: "Move Galley 1 m east", why: "Clears the exit", improves: ["Errors: 2 → 1"], worsens: [], state: "pending" }] },
      thresholds: { id: "nasa-std-3001", name: "Custom profile", source: "user", editable: true, values: [{ key: "co2CautionKPa", value: 0.4, unit: "kPa", source: "NASA-STD-3001 V2 6004" }] },
      stressTests: [{ id: "st1", title: "Power loss 24 h", status: "PASS", table: { columns: ["Metric", "Value"], rows: [["Min O₂", "19.8 kPa"]] } }] });
    const md = auditReportMarkdown(r);
    expect(md).toContain("Move Galley 1 m east");
    expect(md).toContain("may no longer apply");
    expect(md).toContain("### Power loss 24 h");
    expect(md).toContain("Min O₂");
    expect(md).toContain("NASA-STD-3001 V2 6004");
    expect(auditReportHtml(r)).toContain("Power loss 24 h");
  });
  it("checkReport tells whether a saved report still matches a layout", () => {
    const md = auditReportMarkdown(buildAuditReport(base));
    expect(checkReport(md, { json, name: s.name }, []).found && checkReport(md, { json, name: s.name }, []).message).toMatch(/matches the layout on screen/);
    const edited = JSON.stringify({ ...s, crewSize: 9 });
    const c = checkReport(md, { json: edited, name: s.name }, [{ id: s.id, name: s.name, json: edited }]);
    expect(c.found && c.matches).toBe("none");
    expect(c.message).toMatch(/Out of date/);
    expect(checkReport(auditReportHtml(buildAuditReport(base)), { json: edited, name: "x" }, [{ id: s.id, name: "Saved", json }]).message).toMatch(/matches the saved layout “Saved”/);
    expect(checkReport("# hello", { json, name: "x" }, []).found).toBe(false);
  });
  it("floor plan SVG draws rooms, exits and a cylinder hull", () => {
    const svg = floorPlanSvg({ ...s, habitat: { ...s.habitat, shape: "cylinder", length: s.habitat.width } }, { title: "Plan" });
    expect(svg).toContain("<circle");
    expect((svg.match(/<rect x=/g) ?? []).length).toBeGreaterThanOrEqual(s.zones.length + s.exits.length);
    expect(svg).toContain("<title id=\"t\">Plan</title>");
  });
  it("built-in thresholds and file names", () => {
    expect(builtInThresholds({ a: 1, nested: { b: true }, list: [1, 2] }).values).toEqual([{ key: "a", value: 1 }, { key: "nested.b", value: true }]);
    expect(reportFileName("Lunar Base #1", "md", new Date(T))).toBe("habiterra-audit-lunar-base-1-2026-01-01.md");
  });
  it("the report panel renders its states", () => {
    const none = renderToString(createElement(ReportPanel, { result: null, currentJson: json, layoutName: "x", saved: [], auditing: false, onRun: () => {} }));
    expect(none).toMatch(/Run the habitat audit to export a report/);
    const stale = renderToString(createElement(ReportPanel, { result: { audit, json }, currentJson: "{}", layoutName: "x", saved: [], auditing: false, onRun: () => {} }));
    expect(stale).toMatch(/would be marked STALE/);
    const ok = renderToString(createElement(ReportPanel, { result: { audit, json }, currentJson: json, layoutName: "x", saved: [], auditing: false, onRun: () => {} }));
    expect(ok).toMatch(/Download Markdown/);
    expect(ok).toMatch(/Print \/ Save as PDF/);
  });
});

describe("M22 report: M19–M21 plug-ins", async () => {
  const { DEFAULT_THRESHOLDS, nasaPreset } = await import("./thresholds");
  const { runStressTest, STRESS } = await import("./safety/stressTest");
  const { thresholdsForReport, stressSectionsForReport } = await import("./report/habitatReport");
  it("lists the thresholds in force with their NASA-STD-3001 references, then the design assumptions", () => {
    const t = thresholdsForReport(nasaPreset());
    expect(t.name).toMatch(/NASA-STD-3001 preset safety thresholds/);
    const co2 = t.values.find((v) => v.key === "life.co2.caution");
    expect(co2?.unit).toBe("kPa");
    expect(String(co2?.source)).toMatch(/3001.*V2 6004/);
    expect(t.values.find((v) => v.key === "life.pressureHigh")?.value).toBe(103);
    expect(t.values.some((v) => v.key === "gridStep")).toBe(true);
    expect(thresholdsForReport(DEFAULT_THRESHOLDS).name).toMatch(/App defaults/);
    expect(thresholdsForReport(DEFAULT_THRESHOLDS).values.some((v) => v.key === "life.pressureHigh")).toBe(false);
  });
  it("turns a stress-test run into report sections (emergencies, then way-out emergencies)", () => {
    const s = demoScenario(T);
    const r = runStressTest(s);
    const secs = stressSectionsForReport({ result: r, config: STRESS, stale: true });
    expect(secs[0].summary).toMatch(/STALE/);
    expect(secs[0].table!.rows.length).toBe(r.ok ? r.scenarios.length : 0);
    expect(secs.map((x) => x.id)).toEqual(["stress-tests", "stress-egress"]);
    const md = auditReportMarkdown(buildAuditReport({ audit: auditBuilding(s, undefined, new Date(T)), auditedJson: JSON.stringify(s), currentJson: JSON.stringify(s), appVersion: "t", stressTests: secs }));
    expect(md).toContain("Stress test (");
    expect(stressSectionsForReport({ result: { ok: false, reason: "no rooms" }, config: STRESS, stale: false })[0].status).toBe("NOT RUN");
  }, 60_000);
});
