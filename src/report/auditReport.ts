import type { Assumptions } from "../domain/assumptions";
import { CATEGORY_LABEL, unscoredCategories, unscoredFindings } from "../domain/audit";
import { allZones, floorOfZone, floorScenario, floorsOf } from "../domain/building";
import { exitWall } from "../domain/egress";
import type { AuditResult, Finding, HabitatScenario, ZoneType } from "../domain/types";
import { DESTINATION_LABEL } from "../mission/mission";
import { RATING_LABEL, STRESS_LABEL, windowFor, type StressConfig, type StressResult } from "../safety/stressTest";
import type { Status } from "../sim/lifeSupport";
import { DEFAULT_THRESHOLDS, display, FIELDS, getPath, type Thresholds } from "../thresholds";

// AUDIT REPORT (M22, pure). Builds a document model from results that already exist: the audit result, the
// exact layout it was run on, the thresholds it used, and (if present) the last optimizer run and stress test.
// Nothing is re-simulated or invented here; every number comes from those inputs or from a stated formula.
// The model is rendered to Markdown (markdown.ts) and to PDF (pdf.ts).

export const REPORT_VERSION = "1.2"; // report format version (bump when sections or columns change)
// 1.1 (D-044): the summary names findings whose category scores 0 points, so the score cannot be read as a
// verdict on its own. No section was removed or renumbered; 1.0 readers lose only the two new summary lines.
// 1.2 (D-08): section 7 gains the egress emergencies (exit, doors, vertical links) when the stress result
// carries them. A result saved before M24 has none and the section ends where it did in 1.1.
export const REPORT_FORMAT = `ORBITAL audit report ${REPORT_VERSION}`;

export type Block =
  | { kind: "p"; text: string }
  | { kind: "note"; text: string; tone: "info" | "warning" }
  | { kind: "kv"; rows: [string, string][] }
  | { kind: "list"; items: string[] }
  | { kind: "table"; columns: string[]; widths?: number[]; rows: string[][]; align?: ("l" | "r")[] }
  // M23: a vector plan of one storey (metres, top-left origin), rooms coloured by risk; drawn in the PDF.
  | { kind: "plan"; caption: string; width: number; length: number; rooms: { x: number; y: number; w: number; h: number; label: string; risk: Status }[]; exits: { x: number; y: number; w: number; h: number }[] };
export type Section = { title: string; blocks: Block[] };
export type AuditReport = { title: string; subtitle: string; meta: [string, string][]; sections: Section[]; footer: string };

// What the optimizer panel reports up (M22): its last run, which suggestions are applied to the layout as it is.
export type OptimizerSummary = {
  preset: string; status: string; stale: boolean;
  suggestions: { what: string; why: string; phase: string; applied: boolean; rejected: boolean; improves: string[]; worsens: string[] }[];
};
export type StressSummary = { result: StressResult; stale: boolean; config: StressConfig };
export type ReportInput = {
  layout: HabitatScenario; // the layout exactly as audited
  audit: AuditResult;
  assumptions: Assumptions; // used by that audit
  thresholds: Thresholds; // the panel values in force (life-support and stress values are reported too)
  auditStale: boolean; // the layout or thresholds changed after the audit
  optimizer?: OptimizerSummary | null;
  stress?: StressSummary | null;
  site?: string; // 3D surroundings / stress-test site label
  generatedAt: string; // ISO time the report was produced
};

const STATUS_WORD = { safe: "SAFE", caution: "CAUTION", unsafe: "UNSAFE" } as const;
const SEVERITY_WORD = { error: "Error", warning: "Warning", info: "Info" } as const;
const RISK_WORD: Record<Status, string> = { nominal: "Safe", caution: "Caution", unsafe: "Unsafe" };
const n1 = (v: number) => (Number.isFinite(v) ? String(Math.round(v * 10) / 10) : "-");
const n2 = (v: number) => (Number.isFinite(v) ? String(Math.round(v * 100) / 100) : "-");
const dateText = (iso: string) => { const d = new Date(iso); return Number.isNaN(d.getTime()) ? iso : `${d.toISOString().slice(0, 16).replace("T", " ")} UTC`; };

// Room risk from the audit: the room's findings, scored with the audit's own points per finding (the same
// deductions the category scores use). A derived view of the audit, labelled as such in the report.
export type RoomRisk = { zoneId: string; name: string; type: ZoneType; floor: string; areaM2: number; errors: number; warnings: number; infos: number; score: number; risk: Status };
export function roomRisks(layout: HabitatScenario, audit: AuditResult, a: Assumptions): RoomRisk[] {
  const floors = new Map(floorsOf(layout).map((f) => [f.id, f.name]));
  return allZones(layout).map((z) => {
    const mine = audit.findings.filter((f) => f.affectedZoneIds.includes(z.id));
    const errors = mine.filter((f) => f.severity === "error").length, warnings = mine.filter((f) => f.severity === "warning").length, infos = mine.length - errors - warnings;
    return { zoneId: z.id, name: z.name, type: z.type, floor: floors.get(floorOfZone(layout, z.id) ?? "") ?? "", areaM2: z.rect.width * z.rect.length, errors, warnings, infos,
      score: Math.max(0, 100 - errors * a.deduction.error - warnings * a.deduction.warning), risk: errors ? "unsafe" : warnings ? "caution" : "nominal" };
  });
}
// The evacuation summary of the audited routes, with the audit's formula (responseTime + longest walk +
// (crew − 1) × exit headway); null when any room has no route (as the audit reports it).
export function evacuationSummary(layout: HabitatScenario, audit: AuditResult, a: Assumptions) {
  const ids = new Set(allZones(layout).map((z) => z.id)), routed = new Set(audit.routes.map((r) => r.zoneId));
  const missing = [...ids].filter((id) => !routed.has(id));
  const longest = audit.routes.reduce((m, r) => Math.max(m, r.distanceM), 0), longestTimeS = audit.routes.reduce((m, r) => Math.max(m, r.timeS), 0);
  return { routes: audit.routes.length, restricted: audit.routes.filter((r) => r.status === "restricted").length, missing, longestM: longest, longestTimeS,
    groupEstimateS: audit.routes.length && !missing.length ? a.responseTime + longestTimeS + (layout.crewSize - 1) * a.exitHeadway : null };
}

const evidenceText = (f: Finding) => (f.evidence ? Object.entries(f.evidence).map(([k, v]) => `${k}: ${typeof v === "number" ? n2(v) : String(v)}`).join("; ") : "");

export function buildAuditReport(x: ReportInput): AuditReport {
  const { layout, audit, assumptions: a } = x;
  const zones = allZones(layout), names = new Map(zones.map((z) => [z.id, z.name]));
  const roomNames = (ids: string[]) => (ids.length ? ids.map((id) => names.get(id) ?? id).join(", ") : "Whole habitat");
  const floors = floorsOf(layout), multi = floors.length > 1;
  const sections: Section[] = [];

  // 1. Summary
  const errors = audit.findings.filter((f) => f.severity === "error"), warnings = audit.findings.filter((f) => f.severity === "warning"), infos = audit.findings.filter((f) => f.severity === "info");
  // D-044: findings whose category is worth 0 points. The score cannot show them, so the report states the
  // count, which categories, and that the status — not the score — is the verdict.
  const unscored = unscoredFindings(audit.findings, a);
  const unscoredWhere = unscoredCategories(audit.findings, a).map((c) => CATEGORY_LABEL[c]).join(", ");
  const unscoredErrors = unscored.filter((f) => f.severity === "error").length;
  const summary: Block[] = [
    { kind: "kv", rows: [["Overall score", `${audit.score} / 100${unscored.length ? " (does not include the unscored findings below)" : ""}`], ["Status", STATUS_WORD[audit.overallStatus]], ["Findings", `${errors.length} error(s), ${warnings.length} warning(s), ${infos.length} info`],
      ...(unscored.length ? [["Reported but not scored", `${unscored.length} finding(s)${unscoredErrors ? `, ${unscoredErrors} error(s)` : ""} in ${unscoredWhere}`] as [string, string]] : []),
      ["Rooms", String(zones.length)], ["Rooms with an evacuation route", `${audit.metrics.reachableZoneCount} / ${audit.metrics.totalZoneCount}`]] },
    { kind: "table", columns: ["Category", "Score", "Max", "How it was scored"], widths: [2, 0.7, 0.7, 4.6], align: ["l", "r", "r", "l"], rows: audit.scoreBreakdown.map((b) => [b.label, String(b.score), String(b.maxScore), b.explanation]) },
    { kind: "note", tone: "info", text: "Status rule: UNSAFE if any error, CAUTION if any warning, otherwise SAFE. The score and status are prototype heuristics computed from configurable assumptions; they are not a certification." },
  ];
  if (unscored.length) summary.push({ kind: "note", tone: "warning", text: `${unscoredWhere} is reported but carries 0 points in this prototype's scoring, so ${unscored.length} finding(s)${unscoredErrors ? `, including ${unscoredErrors} error(s),` : ""} do not lower the score above. They are listed in full in section 4 and they do set the status. Read the status, not the score, as the verdict. Rules: ${[...new Set(unscored.map((f) => f.ruleId))].sort().join(", ")}.` });
  if (x.auditStale) summary.unshift({ kind: "note", tone: "warning", text: "The layout or the thresholds changed after this audit. Everything below describes the layout as it was audited; re-run the audit for the current layout." });
  sections.push({ title: "1. Summary", blocks: summary });

  // 2. Mission and habitat configuration
  sections.push({ title: "2. Mission and habitat configuration", blocks: [
    { kind: "kv", rows: [["Layout", layout.name], ["Crew", String(layout.crewSize)], ["Mission length", `${layout.missionDurationDays} days`], ["Site", x.site ?? "-"],
      ["Storeys", String(floors.length)], ["Habitat (ground floor)", `${n2(layout.habitat.width)} × ${n2(layout.habitat.length)} m, clear height ${n2(layout.habitat.clearHeight)} m`],
      ["Exits", layout.exits.map((e) => `${n2(e.width)} m wide`).join(", ") || "none"], ["Vertical connections", String(layout.building?.connections.length ?? 0)]] },
    ...(multi ? [{ kind: "table" as const, columns: ["Storey", "Elevation (m)", "Size (m)", "Clear height (m)", "Rooms"], align: ["l", "r", "l", "r", "r"] as ("l" | "r")[], rows: floors.map((f) => [f.name, n2(f.elevation), `${n2(f.width)} × ${n2(f.length)}`, n2(f.clearHeight), String(zones.filter((z) => (floorOfZone(layout, z.id) ?? "") === f.id).length)]) }] : []),
    { kind: "kv", rows: [["Floor area", `${n2(audit.metrics.totalFloorArea)} m²`], ["Occupied by rooms", `${n2(audit.metrics.occupiedArea)} m²`], ["Floor area per crew member", `${n2(audit.metrics.areaPerCrewMember)} m²`], ["Volume per crew member", `${n2(audit.metrics.volumePerCrewMember)} m³`]] },
  ] });

  // 3. Rooms
  const risks = roomRisks(layout, audit, a), stressOk = x.stress && x.stress.result.ok && !x.stress.stale ? x.stress.result : null;
  const resilience = new Map(stressOk && stressOk.ok ? stressOk.rooms.map((r) => [r.zoneId, r]) : []);
  const routeOf = new Map(audit.routes.map((r) => [r.zoneId, r]));
  const cols = ["Room", ...(multi ? ["Storey"] : []), "Type", "Area (m²)", "Errors", "Warnings", "Room score", "Risk", "Route", ...(resilience.size ? ["Resilience"] : [])];
  sections.push({ title: "3. Rooms: scores and risk classification", blocks: [
    { kind: "p", text: `Room score = 100 − ${a.deduction.error} per error − ${a.deduction.warning} per warning naming the room (the audit's own points per finding; floor 0). Risk: Unsafe with any error, Caution with any warning, otherwise Safe. Findings about the whole habitat are not counted against a room.${resilience.size ? " Resilience is the room's mean stress-test score." : ""}` },
    zones.length ? { kind: "table", columns: cols, widths: cols.map((c) => ({ Room: 1.7, Storey: 1.2, Type: 1, "Area (m²)": 0.9, Errors: 0.8, Warnings: 0.95, "Room score": 0.9, Risk: 0.85, Route: 1.5, Resilience: 1.25 } as Record<string, number>)[c] ?? 1), align: cols.map((c) => (["Area (m²)", "Errors", "Warnings", "Room score", "Resilience"].includes(c) ? "r" : "l")), rows: risks.sort((p, q) => p.score - q.score || p.name.localeCompare(q.name)).map((r) => {
      const rt = routeOf.get(r.zoneId), res = resilience.get(r.zoneId);
      return [r.name, ...(multi ? [r.floor] : []), r.type, n1(r.areaM2), String(r.errors), String(r.warnings), String(r.score), RISK_WORD[r.risk], rt ? `${n1(rt.distanceM)} m, ${Math.round(rt.timeS)} s${rt.status === "restricted" ? " (narrow)" : ""}` : "No route", ...(resilience.size ? [res ? `${res.score} (${RATING_LABEL[res.status]})` : "-"] : [])];
    }) } : { kind: "note", tone: "warning", text: "The layout has no rooms." },
  ] });

  // M23: plans of every storey, rooms coloured by the same risk classification.
  const riskOf = new Map(risks.map((k) => [k.zoneId, k.risk]));
  for (const f of floors) {
    const v = floorScenario(layout, f.id), ex = f.isGround ? layout.exits : [];
    sections[sections.length - 1].blocks.push({ kind: "plan", caption: `Plan${multi ? ` of ${f.name}` : ""}: ${f.width} × ${f.length} m. Red = Unsafe, amber = Caution, grey = Safe; green = exit.`, width: f.width, length: f.length,
      rooms: v.zones.map((z) => ({ x: z.rect.x, y: z.rect.y, w: z.rect.width, h: z.rect.length, label: z.name, risk: riskOf.get(z.id) ?? "nominal" })),
      exits: ex.map((e) => { const side = exitWall(e, f.width, f.length), d = 0.3, half = e.width / 2;
        return side === "west" || side === "east" ? { x: side === "west" ? 0 : f.width - d, y: e.position.y - half, w: d, h: e.width } : { x: e.position.x - half, y: side === "north" ? 0 : f.length - d, w: e.width, h: d }; }) });
  }

  // 4. Hazards and findings
  const byRule = new Map<string, Finding[]>();
  for (const f of audit.findings) byRule.set(f.ruleId, [...(byRule.get(f.ruleId) ?? []), f]);
  const order = (f: Finding) => (f.severity === "error" ? 0 : f.severity === "warning" ? 1 : 2);
  sections.push({ title: "4. Hazards and findings", blocks: audit.findings.length ? [
    { kind: "table", columns: ["Hazard (rule)", "Severity", "Count", "Rooms affected"], widths: [3, 1, 0.7, 4], align: ["l", "l", "r", "l"], rows: [...byRule.entries()].sort((p, q) => order(p[1][0]) - order(q[1][0]) || p[0].localeCompare(q[0])).map(([rule, fs]) => [`${rule}: ${fs[0].title}`, SEVERITY_WORD[fs[0].severity], String(fs.length), roomNames([...new Set(fs.flatMap((f) => f.affectedZoneIds))])]) },
    { kind: "table", columns: ["#", "Rule", "Severity", "Finding", "Rooms", "Evidence", "Recommended action"], widths: [0.45, 1.35, 0.95, 3.1, 1.6, 1.9, 2.9], align: ["r", "l", "l", "l", "l", "l", "l"],
      rows: [...audit.findings].sort((p, q) => order(p) - order(q)).map((f, i) => [String(i + 1), f.ruleId, SEVERITY_WORD[f.severity], `${f.title}. ${f.message}`, roomNames(f.affectedZoneIds), evidenceText(f), f.recommendation]) },
  ] : [{ kind: "p", text: "No findings: every rule passed under the thresholds listed in section 8." }] });

  // 5. Evacuation
  const ev = evacuationSummary(layout, audit, a);
  sections.push({ title: "5. Evacuation routes", blocks: [
    { kind: "kv", rows: [["Rooms with a route", `${ev.routes} of ${zones.length}`], ["Routes needing a narrow passage", String(ev.restricted)], ["Longest route", `${n1(ev.longestM)} m, ${Math.round(ev.longestTimeS)} s walking`],
      ["Group evacuation estimate", ev.groupEstimateS === null ? "Not available: at least one room has no route" : `${Math.round(ev.groupEstimateS)} s (response ${a.responseTime} s + longest walk + ${a.exitHeadway} s per extra person; target ${a.evacuationTarget} s)`]] },
    ...(ev.missing.length ? [{ kind: "note" as const, tone: "warning" as const, text: `No evacuation route: ${roomNames(ev.missing)}.` }] : []),
    { kind: "table", columns: ["Room", "Distance (m)", "Walk (s)", "Status"], align: ["l", "r", "r", "l"], rows: [...audit.routes].sort((p, q) => q.distanceM - p.distanceM).map((r) => [names.get(r.zoneId) ?? r.zoneId, n1(r.distanceM), String(Math.round(r.timeS)), r.status === "restricted" ? "Narrow passage" : "Clear"]) },
    { kind: "p", text: `Model: shortest walkable path on a ${a.gridStep} m grid from each room's door to the exit (across storeys by stairs and ladders), walking at ${a.walkingSpeed} m/s. Indicative, not a crowd simulation.` },
  ] });

  // 6. Optimizer
  const opt = x.optimizer;
  sections.push({ title: "6. Optimizer recommendations and applied corrections", blocks: !opt ? [{ kind: "p", text: "The optimizer has not been run for this layout in this session." }] : [
    ...(opt.stale ? [{ kind: "note" as const, tone: "warning" as const, text: "These suggestions were computed for an earlier version of the layout or thresholds." }] : []),
    { kind: "kv", rows: [["Goal", opt.preset], ["Search", opt.status], ["Suggestions", String(opt.suggestions.length)], ["Applied to this layout", String(opt.suggestions.filter((s) => s.applied).length)]] },
    opt.suggestions.length ? { kind: "table", columns: ["#", "Suggestion", "Why", "Improves", "May worsen", "State"], widths: [0.4, 3, 3, 2, 2, 1.1], align: ["r", "l", "l", "l", "l", "l"],
      rows: opt.suggestions.map((s, i) => [String(i + 1), s.what, s.why, s.improves.join("; ") || "-", s.worsens.join("; ") || "-", s.applied ? "Applied" : s.rejected ? "Rejected" : "Not applied"]) } : { kind: "p", text: "The last run found no change that improves this layout." },
    { kind: "note", tone: "info", text: "Suggestions come from a deterministic local search; they are improvements under the stated assumptions, not optimal or certified layouts." },
  ] });

  // 7. Emergency simulation
  const st = x.stress;
  sections.push({ title: "7. Emergency simulation (stress test)", blocks: !st ? [{ kind: "p", text: "No stress test is available for this layout: it has not been run, and none was saved with the layout." }] : !st.result.ok ? [{ kind: "note", tone: "warning", text: `The stress test could not run: ${st.result.reason}` }] : [
    ...(st.stale ? [{ kind: "note" as const, tone: "warning" as const, text: "This stress test was run on an earlier version of the layout, options or thresholds." }] : []),
    { kind: "kv", rows: [["Habitat resilience", `${st.result.score} / 100 (${RATING_LABEL[st.result.status]})`], ["Site", DESTINATION_LABEL[st.result.destination]], ["Emergency room", `${st.result.target.name} (${st.result.target.why})`]] },
    { kind: "table", columns: ["Scenario", "Window (h)", "Score", "With response", "Rooms affected", "Lowest crew health", "Notes"], widths: [1.6, 0.8, 0.7, 1, 1, 1.1, 3.6], align: ["l", "r", "r", "r", "r", "r", "l"],
      rows: st.result.scenarios.map((s) => [`${STRESS_LABEL[s.kind]}${s.target ? ` (${s.target.name})` : ""}`, String(windowFor(s.kind, st.config)), String(s.score), s.response ? `${s.response.score}` : "-", `${s.affected.length} / ${s.rooms.length}`, `${s.impact.lowestHealth} %${s.impact.crewLost ? ` (lost after ${s.impact.crewLostH} h)` : ""}`,
        [s.response ? `Response: ${s.response.label}.` : "", s.impact.shed.length ? `Load-shed: ${s.impact.shed.join(", ")}.` : "", s.evacuation ? `Evacuation: lowest health ${s.evacuation.lowestHealth} %${s.evacuation.lastOutS !== null ? `, last out ~${s.evacuation.lastOutS} s` : ""}.` : ""].filter(Boolean).join(" ")]) },
    // D-08: the egress emergencies, when the result carries them. A result saved before M24 has no `egress`
    // block and the section simply ends after the simulated scenarios.
    ...(st.result.egress ? [
      { kind: "p" as const, text: `Way out of the habitat — ${st.result.egress.score} / 100 (${RATING_LABEL[st.result.egress.status]}), the worst of the emergencies below. These change the route out, not the air, so they are measured on the layout with the audit's egress model rather than simulated, and they are NOT included in the habitat resilience score above.` },
      { kind: "table" as const, columns: ["Emergency", "What was assumed", "Rooms reaching an exit", "Rooms stranded"], widths: [1.6, 4.0, 1.6, 2.8], align: ["l" as const, "l" as const, "r" as const, "l" as const],
        // "before" appears only when rooms were already cut off in the saved layout, so the reader can tell a
        // shortfall this emergency caused from one it merely inherited.
        rows: st.result.egress.scenarios.map((e) => [e.label, e.what,
          `${e.reachable} / ${e.totalRooms}${e.baselineReachable < e.totalRooms ? ` (${e.baselineReachable} before)` : ""}`,
          e.stranded.length ? `${e.stranded.length}: ${e.stranded.slice(0, 4).join(", ")}${e.stranded.length > 4 ? ", …" : ""}` : e.reachable < e.totalRooms ? `None by this emergency; ${e.totalRooms - e.reachable} already stranded` : "None"]) },
      { kind: "list" as const, items: st.result.egress.scenarios.map((e) => `${e.label}: ${e.recommendation}`) },
    ] : []),
    ...(st.result.recommendations.length ? [{ kind: "list" as const, items: st.result.recommendations }] : []),
    { kind: "p", text: "Simulated with the mission engine (room-level physics); crew health is a simulated exposure score, not a medical model." },
  ] });

  // 8. Thresholds and assumptions
  const T = x.thresholds;
  const thrRows = (group: "layout" | "life" | "stress") => FIELDS.filter((f) => f.group === group).map((f) => {
    const v = display(f, getPath(T, f.path)), d = display(f, getPath(DEFAULT_THRESHOLDS, f.path));
    return [`${f.section}: ${f.label}`, `${v} ${f.unit}`, v === d ? "default" : `changed (default ${d})`];
  });
  sections.push({ title: "8. Thresholds and assumptions used", blocks: [
    { kind: "note", tone: "warning", text: "Every value below is a team-chosen prototype assumption. None has been verified against NASA, ESA or any other standard." },
    { kind: "p", text: "Layout rules (as used by this audit):" },
    { kind: "table", columns: ["Value", "Setting", "Source"], widths: [5, 2, 2], rows: thrRows("layout") },
    { kind: "p", text: "Fixed rule inputs (not editable in the app):" },
    { kind: "kv", rows: [["Conflict pairs", a.conflictPairs.map((p) => p.join("–")).join(", ")], ["Quiet / noisy zones", `${a.quietZones.join(", ")} / ${a.noisyZones.join(", ")}`], ["Route grid", `${a.gridStep} m`], ["Category maxima", Object.entries(a.categoryMax).filter(([, v]) => v > 0).map(([k, v]) => `${k} ${v}`).join(", ")], ["Stairs / ladders", `${a.stairDistancePerMetre} / ${a.ladderDistancePerMetre} m of walking per m climbed`]] },
    { kind: "p", text: "Life-support limits (life support, missions, stress test):" },
    { kind: "table", columns: ["Value", "Setting", "Source"], widths: [5, 2, 2], rows: thrRows("life") },
    { kind: "p", text: "Stress-test settings:" },
    { kind: "table", columns: ["Value", "Setting", "Source"], widths: [5, 2, 2], rows: thrRows("stress") },
  ] });

  return {
    title: "Habitat safety audit report",
    subtitle: `${layout.name} · ORBITAL`,
    meta: [["Audit date", dateText(audit.auditedAt)], ["Report generated", dateText(x.generatedAt)], ["Report version", REPORT_FORMAT], ["Layout", layout.name]],
    sections,
    footer: `${REPORT_FORMAT} · ${layout.name} · prototype assessment, not a certification`,
  };
}
