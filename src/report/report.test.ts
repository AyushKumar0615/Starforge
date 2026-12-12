import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ASSUMPTIONS } from "../domain/assumptions";
import { allZones } from "../domain/building";
import { auditBuilding } from "../safety/buildingAudit";
import { analyseBuildingEgress } from "../domain/buildingEgress";
import { demoBuilding, demoScenario } from "../domain/sample";
import type { HabitatScenario } from "../domain/types";
import { runStressTest, STRESS } from "../safety/stressTest";
import { DEFAULT_THRESHOLDS, setPath, toAssumptions } from "../thresholds";
import { ResultsPanel } from "../components/ResultsPanel";
import { buildAuditReport, evacuationSummary, REPORT_FORMAT, roomRisks, type AuditReport, type Block, type ReportInput } from "./auditReport";
import { reportMarkdown } from "./markdown";
import { reportPdf, toWinAnsi, wrap } from "./pdf";
import { reportFileName } from "./download";
import { best, perfIt } from "../testing/perf";

// M22 AUDIT REPORT EXPORT (docs/M22_REPORTS.md).
const T = "2026-01-01T00:00:00.000Z", NOW = new Date("2026-12-12T10:00:00Z");
const deck = demoBuilding(T), single = demoScenario(T);
const input = (layout: HabitatScenario, extra: Partial<ReportInput> = {}): ReportInput => ({ layout, audit: auditBuilding(layout, ASSUMPTIONS, NOW), assumptions: ASSUMPTIONS, thresholds: DEFAULT_THRESHOLDS, auditStale: false, site: "Lunar surface", generatedAt: "2026-12-12T10:05:00Z", ...extra });
const section = (r: AuditReport, n: number) => r.sections.find((s) => s.title.startsWith(`${n}.`))!;
const tables = (r: AuditReport, n: number) => section(r, n).blocks.filter((b): b is Extract<Block, { kind: "table" }> => b.kind === "table");
const kv = (r: AuditReport, n: number) => Object.fromEntries(section(r, n).blocks.filter((b): b is Extract<Block, { kind: "kv" }> => b.kind === "kv").flatMap((b) => b.rows));
const pdfText = (b: Uint8Array) => { let s = ""; for (const x of b) s += String.fromCharCode(x); return s; };

describe("report content matches the audit", () => {
  const x = input(deck), r = buildAuditReport(x), a = x.audit;
  it("summary: score, status, finding counts and the category breakdown", () => {
    expect(kv(r, 1)["Overall score"]).toBe(`${a.score} / 100`);
    expect(kv(r, 1).Status).toBe(a.overallStatus.toUpperCase());
    expect(kv(r, 1).Findings).toBe(`${a.findings.filter((f) => f.severity === "error").length} error(s), ${a.findings.filter((f) => f.severity === "warning").length} warning(s), ${a.findings.filter((f) => f.severity === "info").length} info`);
    expect(tables(r, 1)[0].rows).toEqual(a.scoreBreakdown.map((b) => [b.label, String(b.score), String(b.maxScore), b.explanation]));
  });
  it("meta: audit date, report version, layout; configuration: crew, mission length, storeys, site", () => {
    expect(Object.fromEntries(r.meta)).toMatchObject({ "Audit date": "2026-12-12 10:00 UTC", "Report version": REPORT_FORMAT, Layout: deck.name });
    expect(kv(r, 2)).toMatchObject({ Crew: String(deck.crewSize), "Mission length": `${deck.missionDurationDays} days`, Storeys: "3", Site: "Lunar surface" });
  });
  it("rooms: one row per room on every storey, with the derived score and risk", () => {
    const rooms = tables(r, 3)[0], risks = roomRisks(deck, a, ASSUMPTIONS);
    expect(rooms.rows).toHaveLength(allZones(deck).length);
    for (const k of risks) {
      expect(k.score).toBe(Math.max(0, 100 - k.errors * ASSUMPTIONS.deduction.error - k.warnings * ASSUMPTIONS.deduction.warning));
      expect(k.risk).toBe(k.errors ? "unsafe" : k.warnings ? "caution" : "nominal");
    }
    const errorRooms = new Set(a.findings.filter((f) => f.severity === "error").flatMap((f) => f.affectedZoneIds));
    expect(risks.filter((k) => k.risk === "unsafe").map((k) => k.zoneId).sort()).toEqual([...errorRooms].sort());
  });
  it("hazards and findings: every finding once, with rule, rooms, evidence and recommended action", () => {
    const [byRule, detail] = tables(r, 4);
    expect(detail.rows).toHaveLength(a.findings.length);
    for (const f of a.findings) expect(detail.rows.some((row) => row[1] === f.ruleId && row[6] === f.recommendation)).toBe(true);
    expect(byRule.rows.reduce((t, row) => t + Number(row[2]), 0)).toBe(a.findings.length);
  });
  it("evacuation: route table equals the audited routes; the group estimate equals the egress engine's", () => {
    const routes = tables(r, 5)[0];
    expect(routes.rows).toHaveLength(a.routes.length);
    expect(evacuationSummary(deck, a, ASSUMPTIONS).groupEstimateS).toBeCloseTo(analyseBuildingEgress(deck).evacuation.groupEstimateS!, 6);
  });
  it("thresholds: every value with its setting and whether it is the default", () => {
    const rows = tables(r, 8).flatMap((t) => t.rows);
    expect(rows.every((row) => row[2] === "default")).toBe(true);
    expect(rows.find((row) => /Noise separation/.test(row[0]))![1]).toBe("2 m");
  });
});

describe("report variants and incomplete results", () => {
  it("states clearly when the audit is stale", () => {
    const r = buildAuditReport(input(single, { auditStale: true }));
    expect(section(r, 1).blocks[0]).toMatchObject({ kind: "note", tone: "warning" });
  });
  it("says when the optimizer or stress test was not run; reports a failed stress test", () => {
    const r = buildAuditReport(input(single));
    expect(JSON.stringify(section(r, 6))).toMatch(/has not been run/);
    expect(JSON.stringify(section(r, 7))).toMatch(/has not been run/);
    const failed = buildAuditReport(input(single, { stress: { result: { ok: false, reason: "Add at least one room before running a stress test." }, stale: false, config: STRESS } }));
    expect(JSON.stringify(section(failed, 7))).toMatch(/could not run: Add at least one room/);
  });
  it("includes optimizer suggestions with their state, and flags a stale run", () => {
    const optimizer = { preset: "Balanced", status: "Complete", stale: true, suggestions: [{ what: "Move Exercise", why: "NOISE-01", phase: "repair", applied: true, rejected: false, improves: ["Noise warnings 1 -> 0"], worsens: [] }, { what: "Rotate Galley", why: "ADJ", phase: "improve", applied: false, rejected: true, improves: [], worsens: ["Walking 10 -> 11 m"] }] };
    const r = buildAuditReport(input(single, { optimizer }));
    expect(kv(r, 6)["Applied to this layout"]).toBe("1");
    expect(tables(r, 6)[0].rows.map((row) => row[5])).toEqual(["Applied", "Rejected"]);
    expect(section(r, 6).blocks[0]).toMatchObject({ kind: "note", tone: "warning" });
  });
  it("includes the stress test (window per scenario, scores, responses) and room resilience", () => {
    const stress = runStressTest(single);
    const r = buildAuditReport(input(single, { stress: { result: stress, stale: false, config: STRESS } }));
    expect(stress.ok).toBe(true);
    if (!stress.ok) return;
    const t = tables(r, 7)[0];
    expect(t.rows).toHaveLength(5);
    expect(t.rows.map((row) => row[1])).toEqual(["24", "24", "72", "72", "24"]);
    expect(t.rows.map((row) => row[2])).toEqual(stress.scenarios.map((s) => String(s.score)));
    expect(tables(r, 3)[0].columns).toContain("Resilience");
    expect(kv(r, 7)["Habitat resilience"]).toMatch(new RegExp(`^${stress.score} / 100`));
    // A stale stress result is reported but not used for room resilience.
    const st = buildAuditReport(input(single, { stress: { result: stress, stale: true, config: STRESS } }));
    expect(tables(st, 3)[0].columns).not.toContain("Resilience");
  });
  it("reports changed thresholds and uses them for the room score", () => {
    const t = setPath(setPath(DEFAULT_THRESHOLDS, "layout.deductionError", 30), "layout.noiseSeparation", 6), a = toAssumptions(t);
    const r = buildAuditReport(input(single, { thresholds: t, assumptions: a, audit: auditBuilding(single, a, NOW) }));
    const rows = tables(r, 8).flatMap((x) => x.rows);
    expect(rows.find((row) => /Points lost per error/.test(row[0]))![2]).toBe("changed (default 15)");
    expect(JSON.stringify(section(r, 3))).toMatch(/100 − 30 per error/);
  });
  it("handles a layout with no rooms and a layout with no findings", () => {
    const empty = buildAuditReport(input({ ...single, zones: [] }));
    expect(JSON.stringify(section(empty, 3))).toMatch(/no rooms/);
    expect(reportPdf(empty).length).toBeGreaterThan(1000);
    const clean = { ...input(single), audit: { ...auditBuilding(single, ASSUMPTIONS, NOW), findings: [] } };
    expect(JSON.stringify(section(buildAuditReport(clean), 4))).toMatch(/No findings/);
  });
});

describe("Markdown", () => {
  const md = reportMarkdown(buildAuditReport(input(deck)));
  it("has the title, all eight sections, tables and the footer; no undefined or NaN", () => {
    expect(md.startsWith("# Habitat safety audit report")).toBe(true);
    for (let i = 1; i <= 8; i++) expect(md).toMatch(new RegExp(`^## ${i}\\. `, "m"));
    expect(md).toMatch(/^\| Category \| Score \| Max \| How it was scored \|$/m);
    expect(md).toMatch(/^\|---\|---:\|---:\|---\|$/m);
    expect(md).not.toMatch(/undefined|NaN/);
    expect(md.trim().endsWith("_")).toBe(true);
  });
  it("escapes pipes inside cells", () => {
    const r: AuditReport = { title: "T", subtitle: "S", meta: [], footer: "F", sections: [{ title: "1. X", blocks: [{ kind: "table", columns: ["A"], rows: [["a | b"]] }] }] };
    expect(reportMarkdown(r)).toMatch(/\| a \\\| b \|/);
  });
});

describe("PDF", () => {
  const bytes = reportPdf(buildAuditReport(input(deck))), text = pdfText(bytes);
  it("is a well-formed PDF 1.4: header, objects at their xref offsets, trailer and page count", () => {
    expect(text.startsWith("%PDF-1.4")).toBe(true);
    expect(text.trimEnd().endsWith("%%EOF")).toBe(true);
    const xrefAt = Number(text.match(/startxref\n(\d+)/)![1]);
    expect(text.slice(xrefAt, xrefAt + 4)).toBe("xref");
    const offsets = [...text.slice(xrefAt).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
    offsets.forEach((o, i) => expect(text.slice(o, o + `${i + 1} 0 obj`.length)).toBe(`${i + 1} 0 obj`));
    const pages = Number(text.match(/\/Count (\d+)/)![1]);
    expect(pages).toBeGreaterThan(1);
    expect((text.match(/\/Type \/Page /g) ?? []).length).toBe(pages);
    expect(text).toMatch(new RegExp(`\\(Page ${pages} of ${pages}\\) Tj`));
    for (const m of text.matchAll(/<< \/Length (\d+) >>\nstream\n/g)) expect(text.slice(m.index! + m[0].length + Number(m[1]), m.index! + m[0].length + Number(m[1]) + 10)).toBe("\nendstream");
  });
  it("contains the audit figures and uses only the built-in fonts (offline, nothing embedded)", () => {
    expect(text).toMatch(/\(65 \/ 100\) Tj/);
    expect(text).toMatch(/\(UNSAFE\) Tj/);
    expect(text).toMatch(/\/BaseFont \/Helvetica /);
    expect(text).not.toMatch(/FontFile|http/);
    expect([...bytes].every((b) => b <= 255)).toBe(true);
  });
  it("is deterministic: the same report gives the same bytes", () => {
    expect(reportPdf(buildAuditReport(input(deck)))).toEqual(bytes);
  });
  it("maps text to the PDF font encoding and wraps long text and long words", () => {
    expect(toWinAnsi("O₂ ≤ 21 kPa → ok — 12 × 8 m²")).toBe("O2 <= 21 kPa -> ok \x97 12 \xd7 8 m\xb2");
    expect(toWinAnsi("日本")).toBe("??");
    const lines = wrap("word ".repeat(80), 200, 9);
    expect(lines.length).toBeGreaterThan(3);
    expect(wrap("x".repeat(300), 100, 9).length).toBeGreaterThan(3);
  });
  const big = (): HabitatScenario => {
    const types = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"] as const;
    return { ...deck, building: undefined, habitat: { shape: "rectangle", width: 60, length: 58, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 29 }, width: 1 }], crewSize: 40,
      zones: Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Room ${i}`, rect: { x: 1 + (i % 20) * 2.9, y: 1 + Math.floor(i / 20) * 5.6, width: 2.6, length: 4 }, door: { side: "south" as const, offset: 0.8 } })) };
  };
  it("large habitat: 200 rooms paginate with every room listed and repeated table headers", () => {
    const b = reportPdf(buildAuditReport(input(big()))), s = pdfText(b);
    console.log(`M22: 200-room report, ${Number(s.match(/\/Count (\d+)/)![1])} pages, ${Math.round(b.length / 1024)} KB`);
    for (let i = 0; i < 200; i++) expect(s).toContain(`(Room ${i}) Tj`);
    expect((s.match(/\(Room\) Tj/g) ?? []).length).toBeGreaterThan(2); // the rooms table header repeats on each page it spans
  });
  perfIt("200-room report (audit, model and PDF) builds quickly", () => {
    const x = input(big()), ms = best(() => reportPdf(buildAuditReport(x)), 5);
    console.log(`M22 bench: 200-room report model and PDF ${ms.toFixed(1)} ms`);
    expect(ms).toBeLessThan(500); // measured about 20 ms
  });
});

describe("export UI", () => {
  it("the audit panel offers PDF and Markdown export once an audit exists", () => {
    const audit = auditBuilding(single, ASSUMPTIONS, NOW);
    const html = renderToString(createElement(ResultsPanel, { routes: null, result: audit, stale: false, onRun: () => {}, onFinding: () => {}, activeFindingId: null, onExport: () => {} }));
    expect(html).toMatch(/>Export PDF</);
    expect(html).toMatch(/>Export Markdown</);
    const none = renderToString(createElement(ResultsPanel, { routes: null, result: null, stale: false, onRun: () => {}, onFinding: () => {}, activeFindingId: null, onExport: () => {} }));
    expect(none).not.toMatch(/Export PDF/);
  });
  it("file names are safe", () => {
    expect(reportFileName("Demo — Lunar outpost (with issues)", "pdf")).toBe("Demo_Lunar_outpost_with_issues-audit-report.pdf");
    expect(reportFileName("///", "md")).toBe("habitat-audit-report.md");
  });
});

// D-044 — a report must not show a score that reads as a verdict when findings carry no points.
describe("unscored findings in the report (D-044)", () => {
  const bad: HabitatScenario = { ...single, building: { floors: [{ id: "upper", name: "Upper deck", elevation: 1, clearHeight: 2.2, width: single.habitat.width, length: single.habitat.length, zones: [] }], connections: [] } };
  const x = input(bad), r = buildAuditReport(x);

  it("the summary names the count, the categories and the rules, and qualifies the score", () => {
    expect(x.audit.overallStatus).toBe("unsafe");
    const rows = kv(r, 1);
    expect(rows["Overall score"]).toContain("does not include the unscored findings");
    expect(rows["Reported but not scored"]).toMatch(/^2 finding\(s\), 2 error\(s\) in Floors & vertical links$/);
    const notes = section(r, 1).blocks.filter((b): b is Extract<Block, { kind: "note" }> => b.kind === "note");
    const warning = notes.find((n) => n.tone === "warning" && n.text.includes("0 points"))!;
    expect(warning.text).toContain("STR-01, STR-08");
    expect(warning.text).toContain("Read the status, not the score");
  });

  it("every unscored finding still appears in the hazards section, in full", () => {
    const [grouped, detail] = tables(r, 4);
    for (const id of ["STR-01", "STR-08"]) {
      expect(grouped.rows.some((row) => row[0].startsWith(`${id}:`))).toBe(true);
      const row = detail.rows.find((x) => x[1] === id)!;
      expect(row[2]).toBe("Error"); // severity as emitted, not softened
      expect(row[6].length).toBeGreaterThan(0); // the recommendation survives
    }
  });

  it("Markdown and PDF both carry it", () => {
    const md = reportMarkdown(r);
    expect(md).toContain("Reported but not scored");
    expect(md).toContain("STR-01, STR-08");
    const text = pdfText(reportPdf(r));
    expect(text).toContain("Reported but not scored");
  });

  it("a layout with no unscored findings gains no extra lines", () => {
    const plain = buildAuditReport(input(deck));
    expect(kv(plain, 1)["Overall score"]).toBe(`${input(deck).audit.score} / 100`);
    expect(kv(plain, 1)["Reported but not scored"]).toBeUndefined();
    expect(section(plain, 1).blocks.filter((b) => b.kind === "note" && b.text.includes("0 points"))).toHaveLength(0);
  });
});
