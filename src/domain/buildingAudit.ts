import { structuralSafety } from "./structuralSafety";
import { pressureSafety } from "../sim/pressureSafety";
import { analyseModuleEgress } from "./moduleEgress";
import { moduleGraph, moduleGeometryIssues, modulesOf, moduleScenario } from "./modules";
import { storeyVolumes } from "./volume";
import { ASSUMPTIONS, type Assumptions } from "./assumptions";
import { audit, overallStatus, scoreFindings } from "./audit";
import { allZones, floorScenario, floorsOf, GROUND_ID, validateBuilding } from "./building";
import { analyseBuildingEgress, type BuildingEgress } from "./buildingEgress";
import { round } from "./geometry";
import { hullFindings, hullVolume } from "./hull";
import type { AuditResult, Finding, HabitatScenario } from "./types";

// AUDIT OF A WHOLE BUILDING (M9). A single-floor layout is audited exactly as before (audit()).
// With storeys: each storey is audited on its own floor view (bounds, overlap, neighbours, noise, routes),
// space rules (volume, required types, sleep, storage) once for the whole building, plus the structural
// consistency checks (STR-*) and one building-level evacuation estimate.
export function auditBuilding(s: HabitatScenario, a: Assumptions = ASSUMPTIONS, now = new Date(), be?: BuildingEgress): AuditResult {
  const baseline = auditGeometry(s, a, now, be);
  const pressureConfigured = modulesOf(s).some((m) => m.exits.some((e) => e.hatches)) || s.moduleConnections?.some((c) => c.state === "failed" || c.state === "open");
  const findings = [...baseline.findings, ...structuralSafety(s, a).findings, ...(pressureConfigured ? pressureSafety(s).findings : [])];
  return { ...baseline, findings, overallStatus: overallStatus(findings) };
}

function auditGeometry(s: HabitatScenario, a: Assumptions, now: Date, be?: BuildingEgress): AuditResult {
  if (s.modules?.length) return auditModules(s, a, now);
  if (!s.building) return audit(s, a, now, be?.floors.get(GROUND_ID), { viaConnections: be?.floors.get(GROUND_ID)?.routes.some((route) => !!route.via) });

  const eg = be ?? analyseBuildingEgress(s, a);
  const fs = floorsOf(s);
  const findings: Finding[] = [];
  const sv = storeyVolumes(s);
  // Curved hull: usable volume under the shell (minus crew-excluded rooms); otherwise the footprint volume.
  const volume = s.hull ? Math.max(0, hullVolume(s.hull, s.habitat.width, s.habitat.length, fs) - sv.reduce((t, f) => t + f.excluded, 0)) : sv.reduce((t, f) => t + f.accessible, 0);
  const floorArea = sv.reduce((t, f) => t + f.area, 0);

  // Space rules for the building: all rooms, total volume.
  const merged: HabitatScenario = { ...s, zones: allZones(s) };
  findings.push(...audit(merged, a, now, eg.floors.get(GROUND_ID), { volumeM3: volume }).findings.filter((f) => f.category === "space"));

  let occupied = 0, reachable = 0, total = 0;
  for (const f of fs) {
    const r = audit(floorScenario(s, f.id), a, now, eg.floors.get(f.id), { skipSpace: true, viaConnections: !f.isGround || eg.floors.get(f.id)?.routes.some((route) => !!route.via) });
    occupied += r.metrics.occupiedArea; reachable += r.metrics.reachableZoneCount; total += r.metrics.totalZoneCount;
    for (const x of r.findings)
      if (x.ruleId !== "EGR-06") findings.push({ ...x, location: { moduleId: "core", floorId: f.id }, id: `${f.id}|${x.id}`, title: `${f.name}: ${x.title}` });
  }
  const ev = eg.evacuation;
  if (ev.groupEstimateS !== null && ev.groupEstimateS > a.evacuationTarget)
    findings.push({ id: "EGR-06:building", ruleId: "EGR-06", severity: "warning", category: "egress", title: "Estimated group evacuation time above target", message: `Indicative estimate for the whole building: ${a.responseTime} s response + ${ev.longestTimeS} s longest route (including stairs/ladders as equivalent walking distance) + (${s.crewSize} − 1) × ${a.exitHeadway} s exit queue = ${ev.groupEstimateS} s. The prototype target is ${a.evacuationTarget} s.`, recommendation: "Shorten the longest route: add or move a staircase closer to distant rooms, or move those rooms nearer the stairs.", affectedZoneIds: [], evidence: { groupEstimateS: ev.groupEstimateS, targetS: a.evacuationTarget } });
  findings.push(...validateBuilding(s, a));
  if (s.hull) findings.push(...hullFindings(s, fs.map((f) => ({ ...f, zones: floorScenario(s, f.id).zones })), a));

  return {
    overallStatus: overallStatus(findings),
    score: scoreFindings(findings, a).reduce((t, b) => t + b.score, 0),
    scoreBreakdown: scoreFindings(findings, a),
    findings,
    metrics: { totalFloorArea: round(floorArea), occupiedArea: round(occupied), areaPerCrewMember: round(floorArea / s.crewSize), volumePerCrewMember: round(volume / s.crewSize), reachableZoneCount: reachable, totalZoneCount: total },
    routes: [...eg.floors.values()].flatMap((e) => e.routes),
    auditedAt: now.toISOString(),
  };
}

function auditModules(s: HabitatScenario, a: Assumptions, now: Date): AuditResult {
  const modules = modulesOf(s), graph = moduleGraph(s), routes = analyseModuleEgress(s, a);
  const layouts = modules.map((m) => ({ module: m, layout: moduleScenario(s, m) }));
  const results = layouts.map(({ module, layout }) => auditGeometry(layout, a, now, routes.get(module.id)));
  const rows = layouts.flatMap(({ module, layout }) => storeyVolumes(layout).map((row) => ({ ...row, isolated: module.isolated })));
  const floorArea = rows.reduce((sum, row) => sum + row.area, 0);
  const accessible = rows.reduce((sum, row) => sum + (row.isolated ? 0 : row.accessible), 0);
  const findings: Finding[] = results.flatMap((r, i) => r.findings.filter((f) => f.category !== "space").map((f) => ({
    ...f, location: { ...f.location, moduleId: modules[i].id }, id: `${modules[i].id}|${f.id}`, title: `${modules[i].name}: ${f.title}`,
  })));
  findings.push(...audit({ ...s, zones: layouts.flatMap(({ layout }) => allZones(layout)) }, a, now, routes.get(modules[0].id)?.floors.get(GROUND_ID), { volumeM3: accessible }).findings.filter((f) => f.category === "space"));
  for (const id of graph.disconnected) {
    const module = modules.find((m) => m.id === id)!;
    findings.push({ id: `MOD-01:${id}`, ruleId: "MOD-01", category: "egress", severity: "warning", title: `${module.name} is disconnected from the core`, location: { moduleId: id }, evidence: { reachableFromCore: false },
      message: "There is no traversable passage to the core module.", recommendation: "Check passage state and module isolation.", affectedZoneIds: [] });
  }
  for (const id of graph.bridges) {
    const link = graph.edges.find((c) => c.id === id)!;
    findings.push({ location: { moduleId: link.from }, affectedModuleIds: [link.from, link.to], evidence: { passageId: id, widthM: link.width }, id: `MOD-02:${id}`, ruleId: "MOD-02", category: "egress", severity: "warning", title: "Inter-module single point of failure",
    message: "Closing this passage separates part of the module network.", recommendation: "Provide another passage or a local emergency exit.", affectedZoneIds: [] });
  }
  for (const issue of moduleGeometryIssues(s)) findings.push({ id: `MOD-03:${issue.id}`, ruleId: "MOD-03", category: "structure", severity: "error", title: "Invalid module geometry",
    location: { moduleId: issue.moduleIds[0], floorId: GROUND_ID }, affectedModuleIds: issue.moduleIds, evidence: issue.evidence,
    message: issue.message, recommendation: "Adjust module positions or passage dimensions.", affectedZoneIds: [] });
  const scoreBreakdown = scoreFindings(findings, a);
  const sum = (key: "occupiedArea" | "reachableZoneCount" | "totalZoneCount") => results.reduce((n, result) => n + result.metrics[key], 0);
  return { findings, scoreBreakdown, score: scoreBreakdown.reduce((n, b) => n + b.score, 0), overallStatus: overallStatus(findings),
    metrics: { totalFloorArea: round(floorArea), occupiedArea: round(sum("occupiedArea")), areaPerCrewMember: round(floorArea / s.crewSize),
      volumePerCrewMember: round(accessible / s.crewSize), reachableZoneCount: sum("reachableZoneCount"), totalZoneCount: sum("totalZoneCount") },
    routes: results.flatMap((r) => r.routes), auditedAt: now.toISOString() };
}
