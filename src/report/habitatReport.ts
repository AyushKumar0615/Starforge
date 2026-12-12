import { ASSUMPTIONS } from "../domain/assumptions";
import { connectionsOn, floorScenario, floorsOf, GROUND_ID } from "../domain/building";
import { round } from "../domain/geometry";
import { modulesOf, moduleScenario } from "../domain/modules";
import type { AuditResult, Finding, HabitatScenario, Route, Severity } from "../domain/types";
import type { Recommendation } from "../optimize/explain";
import { RATING_LABEL, STRESS_LABEL, type StressSummary } from "../safety/stressTest";
import { display, FIELDS, getPath, NASA_REFS, thresholdsFingerprint, thresholdsLabel, toAssumptions, type Thresholds } from "../thresholds";
import { ZONE_META } from "../zoneMeta";

// AUDIT REPORT (M22, pure). Builds one report model from an audit result and the exact layout it was computed
// for, then renders it as Markdown or as a self-contained printable HTML page (the browser's "Save as PDF" turns
// that into a PDF with real, selectable text; no PDF library is bundled). Every report carries:
// - the app version, the report format version and the generation time;
// - a fingerprint of the audited layout and of the layout on screen when it was exported, so a report made
//   from an out-of-date audit is marked STALE, and a saved report can later be checked against a layout
//   (checkReport);
// - the threshold profile the audit used, and a place for stress-test results.
//
// EXTENSION POINTS for work built in parallel (keep these field names):
// - `thresholds` (M21 editable thresholds): pass the active profile. Absent = the built-in ASSUMPTIONS, listed
//   as "Built-in prototype assumptions".
// - `stressTests` (M19–M20): pass one ReportSection per stress test (or a summary section). Absent = the report
//   says no stress-test results were supplied.
// - `extraSections`: any further sections (rendered after the standard ones, in order).

export const REPORT_FORMAT = "orbital-audit-report";
export const REPORT_VERSION = 1;

export type ThresholdValue = { key: string; label?: string; value: number | string | boolean; unit?: string; source?: string };
export type ThresholdProfile = { id: string; name: string; source: string; editable: boolean; values: ThresholdValue[] };
export type ReportTable = { columns: string[]; rows: (string | number)[][] };
export type ReportSection = { id: string; title: string; status?: string; summary?: string; table?: ReportTable; notes?: string[] };
export type ReportSuggestion = { phase: string; what: string; why: string; improves: string[]; worsens: string[]; state: "pending" | "applied" | "rejected" };
export type ReportSuggestions = { status: string; preset: string; stale: boolean; items: ReportSuggestion[] };

export type ReportInput = {
  audit: AuditResult;
  auditedJson: string; // JSON of the layout the audit was computed for
  currentJson: string; // JSON of the layout on screen when the report is made (stale detection)
  appVersion: string;
  generatedAt?: Date;
  suggestions?: ReportSuggestions | null;
  thresholds?: ThresholdProfile;
  stressTests?: ReportSection[] | null;
  extraSections?: ReportSection[];
};

export type RoomRow = {
  id: string; name: string; type: string; module: string; floor: string; areaM2: number;
  errors: number; warnings: number; findings: string[];
  route: { distanceM: number; timeS: number; status: string; via?: string } | null;
};
export type HazardRow = { id: string; ruleId: string; severity: Severity; category: string; area?: string; title: string; message: string; fix: string; where: string; evidence: string };
export type PlanView = { module: string; floor: string; svg: string; title: string };

export type AuditReport = {
  format: typeof REPORT_FORMAT; version: typeof REPORT_VERSION;
  appVersion: string; generatedAt: string; auditedAt: string;
  layout: { id: string; name: string; crew: number; missionDays: number; modules: number; storeys: number; rooms: number; updatedAt: string };
  fingerprint: string; currentFingerprint: string; stale: boolean;
  status: AuditResult["overallStatus"]; score: number;
  breakdown: AuditResult["scoreBreakdown"]; metrics: AuditResult["metrics"];
  rooms: RoomRow[]; hazards: HazardRow[];
  routes: { room: string; module: string; floor: string; distanceM: number; timeS: number; status: string; via?: string; narrowCells: number }[];
  unreachable: string[];
  suggestions: ReportSuggestions | null;
  thresholds: ThresholdProfile;
  stressTests: ReportSection[] | null;
  extraSections: ReportSection[];
  plans: PlanView[];
};

export const STATUS_WORD = { safe: "SAFE", caution: "CAUTION", unsafe: "UNSAFE" } as const;
const SEV_ORDER: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
const SEV_WORD: Record<Severity, string> = { error: "Error", warning: "Warning", info: "Info" };
export const REPORT_DISCLAIMER = "Design-exploration report from HABITERRA's prototype rules and simplified models. The thresholds are team heuristics unless the profile below says otherwise; nothing here is a certified or flight-qualified safety analysis.";

// 64-bit FNV-1a over the UTF-16 code units, as 16 hex digits. Deterministic, dependency-free; it detects
// change, it is not a security hash.
export function fingerprint(text: string): string {
  let h = 0xcbf29ce484222325n;
  const p = 0x100000001b3n, mask = 0xffffffffffffffffn;
  for (let i = 0; i < text.length; i++) { h ^= BigInt(text.charCodeAt(i)); h = (h * p) & mask; }
  return h.toString(16).padStart(16, "0");
}

// The fingerprint of a layout's content. Save stamps updatedAt (and import/duplicate can change createdAt) without
// changing the design, so both timestamps are left out: a report stays matched to its layout after Save.
export function layoutFingerprint(json: string): string {
  try {
    const o = JSON.parse(json);
    if (o && typeof o === "object" && !Array.isArray(o)) { const { createdAt: _c, updatedAt: _u, ...rest } = o; return fingerprint(JSON.stringify(rest)); }
  } catch { /* not JSON: fingerprint the text as is */ }
  return fingerprint(json);
}

// The built-in assumptions as a flat profile (numbers and flags; lists such as trip tables are left out).
export function builtInThresholds(a: Record<string, unknown> = ASSUMPTIONS): ThresholdProfile {
  const values: ThresholdValue[] = [];
  const walk = (o: Record<string, unknown>, prefix: string) => {
    for (const [k, v] of Object.entries(o)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (typeof v === "number" || typeof v === "boolean" || typeof v === "string") values.push({ key, value: typeof v === "number" ? round(v, 4) : v });
      else if (v && typeof v === "object" && !Array.isArray(v)) walk(v as Record<string, unknown>, key);
    }
  };
  walk(a, "");
  return { id: "builtin", name: "Built-in prototype assumptions", source: "src/domain/assumptions.ts (team design heuristics, not NASA or ESA limits)", editable: false, values };
}

export function suggestionsFromRecommendations(recs: Recommendation[], p: { status: string; preset: string; stale: boolean; applied: Iterable<string>; rejected: Iterable<string> }): ReportSuggestions {
  const applied = new Set(p.applied), rejected = new Set(p.rejected);
  const d = (x: Recommendation["improves"][number]) => `${x.label}: ${x.before ?? "—"} → ${x.after ?? "—"}${x.unit ? ` ${x.unit}` : ""}`;
  return {
    status: p.status, preset: p.preset, stale: p.stale,
    items: recs.map((r) => ({ phase: r.phase, what: r.what, why: r.why, improves: r.improves.map(d), worsens: r.worsens.map(d), state: applied.has(r.id) ? "applied" : rejected.has(r.id) ? "rejected" : "pending" })),
  };
}

const area = (r: { width: number; length: number }) => round(r.width * r.length);
const evidenceText = (e?: Finding["evidence"]) => (e ? Object.entries(e).map(([k, v]) => `${k}=${typeof v === "number" ? round(v, 3) : v}`).join(", ") : "");

export function buildAuditReport(input: ReportInput): AuditReport {
  const layout = JSON.parse(input.auditedJson) as HabitatScenario;
  const { audit } = input;
  const fp = layoutFingerprint(input.auditedJson), cur = layoutFingerprint(input.currentJson);
  const routesByZone = new Map<string, Route>(audit.routes.map((r) => [r.zoneId, r]));
  const findingsByZone = new Map<string, Finding[]>();
  for (const f of audit.findings) for (const z of f.affectedZoneIds) findingsByZone.set(z, [...(findingsByZone.get(z) ?? []), f]);

  const rooms: RoomRow[] = [], plans: PlanView[] = [];
  const zoneWhere = new Map<string, string>();
  const modules = modulesOf(layout);
  let storeys = 0;
  for (const m of modules) {
    const ml = moduleScenario(layout, m);
    for (const f of floorsOf(ml)) {
      storeys++;
      const view = floorScenario(ml, f.id);
      const floorName = f.name;
      for (const z of view.zones) {
        const fs = findingsByZone.get(z.id) ?? [];
        const r = routesByZone.get(z.id);
        zoneWhere.set(z.id, modules.length > 1 ? `${m.name} · ${floorName}` : floorName);
        rooms.push({
          id: z.id, name: z.name, type: ZONE_META[z.type]?.label ?? z.type, module: m.name, floor: floorName, areaM2: area(z.rect),
          errors: fs.filter((x) => x.severity === "error").length, warnings: fs.filter((x) => x.severity === "warning").length,
          findings: fs.map((x) => `${x.ruleId} ${x.title}`),
          route: r ? { distanceM: round(r.distanceM), timeS: round(r.timeS), status: r.status, ...(r.via ? { via: r.via } : {}) } : null,
        });
      }
      const title = modules.length > 1 ? `${m.name}, ${floorName}` : floorName;
      plans.push({ module: m.name, floor: floorName, title, svg: floorPlanSvg(view, { title: `Floor plan: ${title}`, findings: findingsByZone, routes: routesByZone, connections: connectionsOn(ml, f.id) }) });
    }
  }
  const moduleName = new Map(modules.map((m) => [m.id, m.name]));
  const hazards: HazardRow[] = [...audit.findings]
    .sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity] || a.ruleId.localeCompare(b.ruleId))
    .map((f) => ({
      id: f.id, ruleId: f.ruleId, severity: f.severity, category: f.category, area: f.safetyCategory, title: f.title, message: f.message, fix: f.recommendation,
      where: f.affectedZoneIds.length
        ? f.affectedZoneIds.map((z) => `${rooms.find((r) => r.id === z)?.name ?? z}${zoneWhere.get(z) ? ` (${zoneWhere.get(z)})` : ""}`).join("; ")
        : f.location ? [moduleName.get(f.location.moduleId) ?? f.location.moduleId, f.location.floorId && f.location.floorId !== GROUND_ID ? f.location.floorId : ""].filter(Boolean).join(" · ") : "Whole habitat",
      evidence: evidenceText(f.evidence),
    }));
  const roomById = new Map(rooms.map((r) => [r.id, r]));
  const routes = audit.routes.map((r) => {
    const room = roomById.get(r.zoneId);
    return { room: room?.name ?? r.zoneId, module: room?.module ?? "", floor: room?.floor ?? "", distanceM: round(r.distanceM), timeS: round(r.timeS), status: r.status, ...(r.via ? { via: r.via } : {}), narrowCells: r.narrowCells.length };
  });
  return {
    format: REPORT_FORMAT, version: REPORT_VERSION, appVersion: input.appVersion,
    generatedAt: (input.generatedAt ?? new Date()).toISOString(), auditedAt: audit.auditedAt,
    layout: { id: layout.id, name: layout.name, crew: layout.crewSize, missionDays: layout.missionDurationDays, modules: modules.length, storeys, rooms: rooms.length, updatedAt: layout.updatedAt },
    fingerprint: fp, currentFingerprint: cur, stale: fp !== cur,
    status: audit.overallStatus, score: audit.score, breakdown: audit.scoreBreakdown, metrics: audit.metrics,
    rooms, hazards, routes, unreachable: rooms.filter((r) => !routesByZone.has(r.id)).map((r) => r.name),
    suggestions: input.suggestions ?? null,
    thresholds: input.thresholds ?? builtInThresholds(),
    stressTests: input.stressTests ?? null,
    extraSections: input.extraSections ?? [],
    plans,
  };
}

// M21 adapter: the editable thresholds in force (Safety thresholds dialog), followed by the built-in design
// assumptions they do not cover. A value that follows NASA-STD-3001 says so with its requirement id.
export function thresholdsForReport(t: Thresholds): ThresholdProfile {
  const std = (path: string, v: number) => (NASA_REFS[path] && v === 0.4 ? NASA_REFS[path] : "team assumption");
  const values: ThresholdValue[] = FIELDS.map((f) => { const v = getPath(t, f.path); return { key: f.path, label: `${f.section}: ${f.label}`, value: display(f, v), unit: f.unit, source: std(f.path, v) }; });
  const hi = t.life.pressureHigh;
  if (hi) values.push({ key: "life.pressureHigh", label: "Pressure: upper bound (unsafe above)", value: hi.unsafe, unit: "kPa", source: NASA_REFS["life.pressureHigh"] });
  const covered = new Set(["volumeTargets", "deduction"]);
  const built = builtInThresholds(toAssumptions(t));
  const label = thresholdsLabel(t);
  return { id: `thresholds:${thresholdsFingerprint(t)}`, name: `${label} safety thresholds + built-in design assumptions`,
    source: `Safety thresholds dialog (${label}). Values marked team assumption are prototype values, not NASA or ESA limits. Design rules: ${built.source}`, editable: label !== "App defaults",
    values: [...values, ...built.values.filter((x) => !covered.has(x.key.split(".")[0]) && !FIELDS.some((f) => f.path === `layout.${x.key}`)).map((x) => ({ ...x, source: "design assumption" }))] };
}

// M19–M20 adapter: the habitat stress test (Safety tab) as report sections: one row per emergency, then the
// emergencies that change the way out (M24), if the run has them.
export function stressSectionsForReport(s: StressSummary): ReportSection[] {
  const r = s.result;
  if (!r.ok) return [{ id: "stress-tests", title: "Stress test", status: "NOT RUN", summary: r.reason }];
  const out: ReportSection[] = [{
    id: "stress-tests", title: `Stress test (${r.scenarios.length} emergencies, ${r.target.name})`,
    status: `${RATING_LABEL[r.status]} · score ${Math.round(r.score)} / 100`,
    summary: `Emergency room: ${r.target.name} (${r.target.why}). Site: ${r.destination}. Breach, fire and leak over ${s.config.windowH} h; power and O₂ failures over ${s.config.slowWindowH} h; crew response after ${Math.round(s.config.responseDelayS / 60)} min.${s.stale ? " STALE: the layout or thresholds changed after this run." : ""}`,
    table: { columns: ["Emergency", "Rating", "Score", "Unsafe rooms", "With crew response", "Lowest crew health"],
      rows: r.scenarios.map((x) => [STRESS_LABEL[x.kind] ?? x.label, RATING_LABEL[x.status], Math.round(x.score), x.rooms.filter((m) => m.status === "unsafe").length,
        x.response ? `${x.response.label}: ${Math.round(x.response.score)}${x.response.helps ? "" : " (does not help)"}` : "—", `${Math.round(x.impact.lowestHealth)} %`]) },
    notes: [...r.recommendations, ...r.notes],
  }];
  if (r.egress) out.push({
    id: "stress-egress", title: `Way-out emergencies (${r.egress.scenarios.length})`, status: `${RATING_LABEL[r.egress.status]} · ${Math.round(r.egress.score)} / 100`,
    summary: `Worst: ${r.egress.worst}. Score = share of rooms that still reach an exit (not the audit score).`,
    table: { columns: ["Emergency", "Assumed", "Rating", "Rooms reaching an exit"], rows: r.egress.scenarios.map((e) => [e.label, e.what, RATING_LABEL[e.status], `${Math.round(e.score)} %`]) },
  });
  return out;
}

// ---------- floor plan ----------

const esc = (s: unknown) => String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

type PlanOptions = { title: string; findings?: Map<string, Finding[]>; routes?: Map<string, Route>; connections?: { name: string; rect: { x: number; y: number; width: number; length: number } }[] };

// Plan view in metres (1 unit = 1 m), north up. Rooms are filled by type and outlined red (error) or amber
// (warning); type codes are printed so colour is never the only cue. Exits are green squares, evacuation
// routes dashed lines, vertical connections hatched.
export function floorPlanSvg(s: HabitatScenario, o: PlanOptions): string {
  const { width: w, length: l } = s.habitat;
  const pad = 1, W = w + 2 * pad, L = l + 2 * pad;
  const big = s.zones.length > 120;
  const font = Math.max(0.28, Math.min(0.6, Math.min(w, l) / 28));
  const parts: string[] = [];
  parts.push(`<svg xmlns="http://www.w3.org/2000/svg" viewBox="${-pad} ${-pad} ${W} ${L}" width="${round(Math.min(720, W * 24))}" role="img" aria-labelledby="t d" font-family="Helvetica, Arial, sans-serif">`);
  parts.push(`<title id="t">${esc(o.title)}</title><desc id="d">${esc(`${s.zones.length} rooms in a ${w} m × ${l} m ${s.habitat.shape === "cylinder" ? "cylindrical" : "rectangular"} floor; ${s.exits.length} exits.`)}</desc>`);
  parts.push(`<defs><pattern id="hatch" width="0.4" height="0.4" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><line x1="0" y1="0" x2="0" y2="0.4" stroke="#8892a0" stroke-width="0.08"/></pattern></defs>`);
  parts.push(s.habitat.shape === "cylinder"
    ? `<circle cx="${w / 2}" cy="${w / 2}" r="${w / 2}" fill="#f6f8fb" stroke="#1d2733" stroke-width="0.12"/>`
    : `<rect x="0" y="0" width="${w}" height="${l}" fill="#f6f8fb" stroke="#1d2733" stroke-width="0.12"/>`);
  for (const c of o.connections ?? []) parts.push(`<rect x="${c.rect.x}" y="${c.rect.y}" width="${c.rect.width}" height="${c.rect.length}" fill="url(#hatch)" stroke="#8892a0" stroke-width="0.06"><title>${esc(c.name)}</title></rect>`);
  for (const z of s.zones) {
    const fs = o.findings?.get(z.id) ?? [];
    const stroke = fs.some((f) => f.severity === "error") ? "#c62828" : fs.some((f) => f.severity === "warning") ? "#b26a00" : "#33404d";
    const sw = stroke === "#33404d" ? 0.05 : 0.14;
    const meta = ZONE_META[z.type];
    const r = z.rect;
    parts.push(`<g><title>${esc(`${z.name} (${meta?.label ?? z.type}), ${area(r)} m²${fs.length ? `: ${fs.map((f) => f.ruleId).join(", ")}` : ""}`)}</title>`
      + `<rect x="${r.x}" y="${r.y}" width="${r.width}" height="${r.length}" fill="${meta?.color ?? "#999"}" fill-opacity="0.28" stroke="${stroke}" stroke-width="${sw}"/>`
      + (big ? "" : `<text x="${r.x + r.width / 2}" y="${r.y + r.length / 2}" font-size="${font}" text-anchor="middle" fill="#111">${esc(z.name.slice(0, 24))}</text>`
        + `<text x="${r.x + r.width / 2}" y="${r.y + r.length / 2 + font * 1.1}" font-size="${font * 0.75}" text-anchor="middle" fill="#333">${esc(meta?.code ?? "")}</text>`)
      + `</g>`);
  }
  for (const z of s.zones) {
    const route = o.routes?.get(z.id);
    if (!route || route.points.length < 2) continue;
    parts.push(`<polyline points="${route.points.map((p) => `${round(p.x, 2)},${round(p.y, 2)}`).join(" ")}" fill="none" stroke="${route.status === "clear" ? "#1565c0" : "#b26a00"}" stroke-width="0.08" stroke-dasharray="0.3 0.2"/>`);
  }
  for (const e of s.exits) {
    const h = Math.max(0.5, e.width) / 2;
    parts.push(`<rect x="${e.position.x - h}" y="${e.position.y - h}" width="${2 * h}" height="${2 * h}" fill="#2e7d32"><title>${esc(`Exit ${e.kind ?? ""} ${e.width} m wide${e.state && e.state !== "open" ? `, ${e.state}` : ""}`.replace(/\s+/g, " "))}</title></rect>`);
  }
  parts.push(`</svg>`);
  return parts.join("");
}

// ---------- Markdown ----------

const mdCell = (v: unknown) => String(v).replace(/\|/g, "\\|").replace(/\r?\n/g, " ");
const mdTable = (cols: string[], rows: unknown[][]) => [`| ${cols.map(mdCell).join(" | ")} |`, `| ${cols.map(() => "---").join(" | ")} |`, ...rows.map((r) => `| ${r.map(mdCell).join(" | ")} |`)];
const svgDataUri = (svg: string) => {
  const bytes = new TextEncoder().encode(svg);
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return `data:image/svg+xml;base64,${btoa(bin)}`;
};
const routeText = (r: RoomRow["route"]) => (r ? `${r.distanceM} m, ${r.timeS} s${r.status === "restricted" ? " (narrow)" : ""}${r.via ? ` via ${r.via}` : ""}` : "no route");

function sectionMd(s: ReportSection): string[] {
  return [`### ${s.title}`, "", ...(s.status ? [`Status: **${s.status}**`, ""] : []), ...(s.summary ? [s.summary, ""] : []),
    ...(s.table ? [...mdTable(s.table.columns, s.table.rows), ""] : []), ...(s.notes?.length ? [...s.notes.map((n) => `- ${n}`), ""] : [])];
}

export function auditReportMarkdown(r: AuditReport, opts: { embedPlans?: boolean } = {}): string {
  const L: string[] = [];
  L.push(`# Habitat audit report: ${r.layout.name}`, "");
  if (r.stale) L.push(`> **STALE REPORT.** The layout was changed after this audit was run (audited layout \`${r.fingerprint}\`, layout on screen \`${r.currentFingerprint}\`). Re-run the audit and export again before relying on it.`, "");
  L.push(`> ${REPORT_DISCLAIMER}`, "");
  L.push("## Traceability", "",
    `- Report format: ${r.format} v${r.version}`,
    `- App version: HABITERRA ${r.appVersion}`,
    `- Generated: ${r.generatedAt}`,
    `- Audit run: ${r.auditedAt}`,
    `- Layout id: \`${r.layout.id}\``,
    `- Layout fingerprint: \`${r.fingerprint}\``,
    `- Layout last saved/edited: ${r.layout.updatedAt}`,
    `- Threshold profile: ${r.thresholds.name} (\`${r.thresholds.id}\`)`, "");
  L.push("## Summary", "",
    `- Status: **${STATUS_WORD[r.status]}** · score **${r.score}/100** (prototype heuristic)`,
    `- ${r.layout.crew} crew · ${r.layout.missionDays}-day mission · ${r.layout.modules} module${r.layout.modules > 1 ? "s" : ""} · ${r.layout.storeys} floor view${r.layout.storeys > 1 ? "s" : ""} · ${r.layout.rooms} rooms`,
    `- Findings: ${r.hazards.filter((h) => h.severity === "error").length} errors, ${r.hazards.filter((h) => h.severity === "warning").length} warnings, ${r.hazards.filter((h) => h.severity === "info").length} notes`,
    `- Floor area ${r.metrics.totalFloorArea} m² · rooms occupy ${r.metrics.occupiedArea} m² · ${r.metrics.areaPerCrewMember} m² and ${r.metrics.volumePerCrewMember} m³ per crew member · ${r.metrics.reachableZoneCount}/${r.metrics.totalZoneCount} rooms reach an exit`, "");
  L.push("### Score breakdown", "", ...mdTable(["Category", "Score", "Max", "Explanation"], r.breakdown.map((b) => [b.label, b.score, b.maxScore, b.explanation])), "");
  L.push("## Hazards and fixes", "");
  if (!r.hazards.length) L.push("No findings.", "");
  r.hazards.forEach((h, i) => L.push(`${i + 1}. **${SEV_WORD[h.severity]} · ${h.ruleId} · ${h.title}**${h.area ? ` (${h.area})` : ""}`, `   - Where: ${h.where}`, `   - Problem: ${h.message}`, `   - Fix: ${h.fix}`, ...(h.evidence ? [`   - Evidence: ${h.evidence}`] : [])));
  if (r.hazards.length) L.push("");
  L.push("## Rooms", "", ...mdTable(["Room", "Type", "Module", "Floor", "Area m²", "Errors", "Warnings", "Evacuation route", "Findings"],
    r.rooms.map((x) => [x.name, x.type, x.module, x.floor, x.areaM2, x.errors, x.warnings, routeText(x.route), x.findings.join("; ") || "none"])), "");
  L.push("## Evacuation routes", "", "Walking distance and time from each room's door to an exterior exit at the model's walking speed (no response time or queueing; see the group estimate in the findings).", "");
  L.push(...mdTable(["Room", "Module", "Floor", "Distance m", "Time s", "Status", "Via", "Narrow cells"], r.routes.map((x) => [x.room, x.module, x.floor, x.distanceM, x.timeS, x.status, x.via ?? "", x.narrowCells])), "");
  if (r.unreachable.length) L.push(`Rooms with no evacuation route: ${r.unreachable.join(", ")}.`, "");
  L.push("## Floor plans", "");
  for (const p of r.plans) L.push(`### ${p.title}`, "", opts.embedPlans === false ? "(Plan drawing omitted; see the PDF/HTML report.)" : `![${p.title.replace(/[[\]]/g, "")}](${svgDataUri(p.svg)})`, "");
  L.push("## Optimizer suggestions", "");
  if (!r.suggestions) L.push("The optimizer was not run for this layout in this session.", "");
  else {
    L.push(`Search: ${r.suggestions.status} · preset ${r.suggestions.preset}${r.suggestions.stale ? " · **the layout changed after this search; the suggestions may no longer apply**" : ""}`, "");
    if (!r.suggestions.items.length) L.push("No suggestions.", "");
    r.suggestions.items.forEach((s, i) => L.push(`${i + 1}. [${s.state}] (${s.phase}) ${s.what}`, `   - Why: ${s.why}`, ...(s.improves.length ? [`   - Improves: ${s.improves.join("; ")}`] : []), ...(s.worsens.length ? [`   - Worsens: ${s.worsens.join("; ")}`] : [])));
    if (r.suggestions.items.length) L.push("");
  }
  L.push("## Stress tests", "");
  if (!r.stressTests) L.push("No stress-test results were supplied for this report.", "");
  else if (!r.stressTests.length) L.push("No stress tests were run.", "");
  else for (const s of r.stressTests) L.push(...sectionMd(s));
  for (const s of r.extraSections) L.push(...sectionMd({ ...s, title: s.title }));
  L.push("## Threshold profile", "", `${r.thresholds.name}. Source: ${r.thresholds.source}.${r.thresholds.editable ? " Edited by the user." : ""}`, "");
  L.push(...mdTable(["Key", "Value", "Unit", "Source"], r.thresholds.values.map((v) => [v.label ? `${v.label} (${v.key})` : v.key, v.value, v.unit ?? "", v.source ?? ""])), "");
  L.push("---", `HABITERRA ${r.appVersion} · ${r.format} v${r.version} · layout \`${r.layout.id}\` · fingerprint \`${r.fingerprint}\` · generated ${r.generatedAt}`);
  return L.join("\n") + "\n";
}

// ---------- printable HTML (PDF via the browser's print dialog) ----------

const htmlTable = (caption: string, cols: string[], rows: unknown[][]) =>
  `<table><caption>${esc(caption)}</caption><thead><tr>${cols.map((c) => `<th scope="col">${esc(c)}</th>`).join("")}</tr></thead><tbody>${rows.map((r) => `<tr>${r.map((c) => `<td>${esc(c)}</td>`).join("")}</tr>`).join("")}</tbody></table>`;
const sectionHtml = (s: ReportSection) => `<section><h3>${esc(s.title)}</h3>${s.status ? `<p>Status: <strong>${esc(s.status)}</strong></p>` : ""}${s.summary ? `<p>${esc(s.summary)}</p>` : ""}${s.table ? htmlTable(s.title, s.table.columns, s.table.rows) : ""}${s.notes?.length ? `<ul>${s.notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul>` : ""}</section>`;

export function auditReportHtml(r: AuditReport): string {
  const footer = `HABITERRA ${r.appVersion} · ${r.format} v${r.version} · layout ${r.layout.id} · fingerprint ${r.fingerprint} · generated ${r.generatedAt}${r.stale ? " · STALE" : ""}`;
  const h: string[] = [];
  h.push(`<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>${esc(`Habitat audit report: ${r.layout.name}`)}</title>`,
    `<meta name="orbital-report-format" content="${r.format}/${r.version}"><meta name="orbital-layout-id" content="${esc(r.layout.id)}"><meta name="orbital-layout-fingerprint" content="${r.fingerprint}"><meta name="orbital-app-version" content="${esc(r.appVersion)}">`,
    `<style>
@page { size: A4; margin: 16mm 14mm 20mm; }
body { font: 10.5pt/1.4 "Segoe UI", "Noto Sans", "DejaVu Sans", Helvetica, Arial, sans-serif; color: #111; margin: 0 auto; max-width: 190mm; }
h1 { font-size: 18pt; margin: 0 0 4pt; } h2 { font-size: 13pt; margin: 14pt 0 4pt; border-bottom: 1px solid #999; break-after: avoid; } h3 { font-size: 11pt; margin: 10pt 0 3pt; break-after: avoid; }
table { border-collapse: collapse; width: 100%; margin: 4pt 0 8pt; font-size: 9pt; } caption { text-align: left; font-weight: 600; padding: 2pt 0; }
th, td { border: 1px solid #bbb; padding: 2pt 4pt; text-align: left; vertical-align: top; } th { background: #eef1f5; } tr { break-inside: avoid; }
.stale { border: 2px solid #c62828; background: #fdecea; padding: 6pt; font-weight: 600; } .note { border-left: 3px solid #777; padding-left: 6pt; color: #333; }
.status { display: inline-block; padding: 1pt 6pt; border: 1.5px solid; font-weight: 700; } .safe { color: #1b5e20; } .caution { color: #8a5200; } .unsafe { color: #b71c1c; }
.sev-error { color: #b71c1c; font-weight: 700; } .sev-warning { color: #8a5200; font-weight: 700; }
ol.hazards li { margin-bottom: 4pt; break-inside: avoid; } figure { margin: 6pt 0; break-inside: avoid; } figure svg { max-width: 100%; height: auto; } figcaption { font-size: 9pt; color: #333; }
.foot { position: fixed; bottom: 0; left: 0; right: 0; font-size: 7.5pt; color: #444; border-top: 1px solid #ccc; padding-top: 2pt; background: #fff; }
.mono { font-family: Consolas, "DejaVu Sans Mono", monospace; }
@media screen { body { padding: 16px 16px 48px; } }
</style></head><body>`);
  h.push(`<header><h1>Habitat audit report: ${esc(r.layout.name)}</h1>`);
  if (r.stale) h.push(`<p class="stale" role="alert">STALE REPORT. The layout was changed after this audit was run (audited layout <span class="mono">${r.fingerprint}</span>, layout on screen <span class="mono">${r.currentFingerprint}</span>). Re-run the audit and export again before relying on it.</p>`);
  h.push(`<p class="note">${esc(REPORT_DISCLAIMER)}</p></header><main>`);
  h.push(`<h2>Traceability</h2>`, htmlTable("Report provenance", ["Field", "Value"], [
    ["Report format", `${r.format} v${r.version}`], ["App version", `HABITERRA ${r.appVersion}`], ["Generated", r.generatedAt], ["Audit run", r.auditedAt],
    ["Layout id", r.layout.id], ["Layout fingerprint", r.fingerprint], ["Layout last saved/edited", r.layout.updatedAt], ["Threshold profile", `${r.thresholds.name} (${r.thresholds.id})`]]));
  h.push(`<h2>Summary</h2><p>Status: <span class="status ${r.status}">${STATUS_WORD[r.status]}</span> · score <strong>${r.score}/100</strong> (prototype heuristic)</p>`,
    `<p>${r.layout.crew} crew · ${r.layout.missionDays}-day mission · ${r.layout.modules} module(s) · ${r.layout.storeys} floor view(s) · ${r.layout.rooms} rooms. Floor area ${r.metrics.totalFloorArea} m², rooms occupy ${r.metrics.occupiedArea} m², ${r.metrics.areaPerCrewMember} m² and ${r.metrics.volumePerCrewMember} m³ per crew member, ${r.metrics.reachableZoneCount}/${r.metrics.totalZoneCount} rooms reach an exit.</p>`,
    htmlTable("Score breakdown", ["Category", "Score", "Max", "Explanation"], r.breakdown.map((b) => [b.label, b.score, b.maxScore, b.explanation])));
  h.push(`<h2>Hazards and fixes</h2>`);
  h.push(r.hazards.length ? `<ol class="hazards">${r.hazards.map((x) => `<li><span class="sev-${x.severity}">${SEV_WORD[x.severity]}</span> · <span class="mono">${esc(x.ruleId)}</span> · <strong>${esc(x.title)}</strong>${x.area ? ` (${esc(x.area)})` : ""}<br>Where: ${esc(x.where)}<br>Problem: ${esc(x.message)}<br>Fix: ${esc(x.fix)}${x.evidence ? `<br><small>Evidence: ${esc(x.evidence)}</small>` : ""}</li>`).join("")}</ol>` : `<p>No findings.</p>`);
  h.push(`<h2>Floor plans</h2>`);
  for (const p of r.plans) h.push(`<figure>${p.svg}<figcaption>${esc(p.title)}. Rooms outlined red have errors, amber warnings; green squares are exits; dashed lines are evacuation routes; hatched areas are stairs, ladders, elevators or shafts.</figcaption></figure>`);
  h.push(`<h2>Rooms</h2>`, htmlTable("Rooms, findings and evacuation routes", ["Room", "Type", "Module", "Floor", "Area m²", "Errors", "Warnings", "Evacuation route", "Findings"],
    r.rooms.map((x) => [x.name, x.type, x.module, x.floor, x.areaM2, x.errors, x.warnings, routeText(x.route), x.findings.join("; ") || "none"])));
  h.push(`<h2>Evacuation routes</h2><p>Walking distance and time from each room's door to an exterior exit at the model's walking speed (no response time or queueing).</p>`,
    htmlTable("Evacuation routes", ["Room", "Module", "Floor", "Distance m", "Time s", "Status", "Via", "Narrow cells"], r.routes.map((x) => [x.room, x.module, x.floor, x.distanceM, x.timeS, x.status, x.via ?? "", x.narrowCells])));
  if (r.unreachable.length) h.push(`<p><strong>Rooms with no evacuation route:</strong> ${esc(r.unreachable.join(", "))}.</p>`);
  h.push(`<h2>Optimizer suggestions</h2>`);
  if (!r.suggestions) h.push(`<p>The optimizer was not run for this layout in this session.</p>`);
  else {
    h.push(`<p>Search: ${esc(r.suggestions.status)} · preset ${esc(r.suggestions.preset)}${r.suggestions.stale ? " · <strong>the layout changed after this search; the suggestions may no longer apply</strong>" : ""}</p>`);
    h.push(r.suggestions.items.length ? `<ol>${r.suggestions.items.map((s) => `<li>[${esc(s.state)}] (${esc(s.phase)}) ${esc(s.what)}<br>Why: ${esc(s.why)}${s.improves.length ? `<br>Improves: ${esc(s.improves.join("; "))}` : ""}${s.worsens.length ? `<br>Worsens: ${esc(s.worsens.join("; "))}` : ""}</li>`).join("")}</ol>` : `<p>No suggestions.</p>`);
  }
  h.push(`<h2>Stress tests</h2>`);
  h.push(!r.stressTests ? `<p>No stress-test results were supplied for this report.</p>` : !r.stressTests.length ? `<p>No stress tests were run.</p>` : r.stressTests.map(sectionHtml).join(""));
  h.push(r.extraSections.map(sectionHtml).join(""));
  h.push(`<h2>Threshold profile</h2><p>${esc(r.thresholds.name)}. Source: ${esc(r.thresholds.source)}.${r.thresholds.editable ? " Edited by the user." : ""}</p>`,
    htmlTable("Threshold values used by this audit", ["Key", "Value", "Unit", "Source"], r.thresholds.values.map((v) => [v.label ? `${v.label} (${v.key})` : v.key, v.value, v.unit ?? "", v.source ?? ""])));
  h.push(`</main><footer class="foot">${esc(footer)}</footer></body></html>`);
  return h.join("\n");
}

// ---------- checking a saved report against layouts ----------

export type ReportCheck =
  | { found: false; message: string }
  | { found: true; layoutId: string; fingerprint: string; matches: "current" | "saved" | "none"; layoutName?: string; message: string };

// Reads the layout id and fingerprint from a Markdown or HTML report made by this module and says whether it
// still describes the layout on screen or a saved layout.
export function checkReport(text: string, current: { json: string; name: string }, saved: { id: string; name: string; json: string }[]): ReportCheck {
  const fp = /orbital-layout-fingerprint" content="([0-9a-f]{16})"/.exec(text)?.[1] ?? /Layout fingerprint: `([0-9a-f]{16})`/.exec(text)?.[1];
  const id = /orbital-layout-id" content="([^"]+)"/.exec(text)?.[1] ?? /Layout id: `([^`]+)`/.exec(text)?.[1];
  if (!fp || !id) return { found: false, message: "This file is not an HABITERRA audit report (no layout fingerprint found)." };
  const stale = /STALE REPORT/.test(text);
  // Reports exported before layoutFingerprint hashed the whole JSON (timestamps included); accept either.
  const same = (json: string) => layoutFingerprint(json) === fp || fingerprint(json) === fp;
  if (same(current.json)) return { found: true, layoutId: id, fingerprint: fp, matches: "current", layoutName: current.name, message: `The report matches the layout on screen (“${current.name}”)${stale ? ", but it was exported as STALE" : ""}.` };
  const hit = saved.find((s) => same(s.json));
  if (hit) return { found: true, layoutId: id, fingerprint: fp, matches: "saved", layoutName: hit.name, message: `The report matches the saved layout “${hit.name}”, not the layout on screen.` };
  const byId = saved.find((s) => s.id === id);
  return { found: true, layoutId: id, fingerprint: fp, matches: "none", layoutName: byId?.name, message: byId ? `Out of date: “${byId.name}” has changed since this report was made. Re-run the audit and export a new report.` : "No open or saved layout matches this report; the layout was changed or deleted since it was made." };
}
