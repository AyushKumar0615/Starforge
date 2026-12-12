import { allZones, GROUND_ID } from "../domain/building";
import { analyseModuleEgress } from "../domain/moduleEgress";
import { connectionGeometry, moduleGraph, modulesOf } from "../domain/modules";
import { structuralSafety } from "../domain/structuralSafety";
import { pressureSafety } from "../sim/pressureSafety";
import { SYSTEM_ROOM } from "../sim/atmosphere";
import { SYSTEMS } from "../sim/lifeSupport";
import { overlapArea, overlaps, round } from "../domain/geometry";
import { optimizationContext, optimizationProject } from "./moduleContext";
import { audit } from "../domain/audit";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { analyseEgress, roomDoors, type EgressAnalysis } from "../domain/egress";
import type { AuditResult, Finding, HabitatScenario } from "../domain/types";
import { scenarioProblems } from "../domain/validate";
import { evaluate, type Metrics } from "./metrics";

// SAFETY GATE (ORBITAL 2.1, M2). Hard constraints: a candidate that fails any of these is rejected
// outright. They are never weighed against efficiency.

// `safety` (P0-2): project-level findings the single-floor audit cannot see: structural screening (STR-09…14),
// pressure boundaries (PRE-*, when hatches or junction states are configured, as in auditBuilding) and a
// life-support placement signature. The gate never trades any of them for efficiency.
export type SafetyView = { findings: Finding[]; lifeSupport: string };
export type Evaluation = { scenario: HabitatScenario; audit: AuditResult; egress: EgressAnalysis; metrics: Metrics; networkRoutes?: AuditResult["routes"]; networkEvacuation?: EgressAnalysis["evacuation"]; safety: SafetyView };

// Which room holds each life-support system (the zonal model's rule: the first room of the system's type,
// atmosphere.ts SYSTEM_ROOM), with that room's volume inputs and whether its door/duct link stays open.
// The zonal model depends on these, not on room positions, so an unchanged signature means unchanged life support.
export function lifeSupportSignature(project: HabitatScenario): string {
  const zones = allZones(project);
  return JSON.stringify(SYSTEMS.map((k) => {
    const z = zones.find((q) => q.type === SYSTEM_ROOM[k]);
    if (!z) return [k, null];
    const doors = roomDoors(z);
    const open = !doors.length || doors.some((d) => !d.state || ["normal", "open"].includes(d.state));
    return [k, z.id, [z.rect.width, z.rect.length].sort((p, q) => p - q), open];
  }));
}

export function safetyView(project: HabitatScenario, a: Assumptions = ASSUMPTIONS): SafetyView {
  const pressureConfigured = modulesOf(project).some((m) => m.exits.some((e) => e.hatches)) || project.moduleConnections?.some((c) => c.state === "failed" || c.state === "open");
  return {
    findings: [...structuralSafety(project, a).findings, ...(pressureConfigured ? pressureSafety(project).findings : [])],
    lifeSupport: lifeSupportSignature(project),
  };
}

export function evaluateFull(s: HabitatScenario, a: Assumptions = ASSUMPTIONS): Evaluation {
  const context = optimizationContext(s);
  if (!context) {
    const egress = analyseEgress(s, a);
    const result = audit(s, a, new Date(0), egress);
    return { scenario: s, audit: result, egress, metrics: evaluate(s, a, { audit: result, egress }), safety: safetyView(s, a) };
  }

  const project = optimizationProject(s);
  const network = analyseModuleEgress(project, a, false);
  const egress = network.get(context.moduleId)!.floors.get(context.floorId)!;
  const result = audit(s, a, new Date(0), egress, { viaConnections: true });
  if (context.floorId === GROUND_ID) {
    const modules = modulesOf(project);
    for (const connection of moduleGraph(project).edges) {
      if (connection.from !== context.moduleId && connection.to !== context.moduleId) continue;
      const geometry = connectionGeometry(modules, connection)!;
      const landing = (connection.from === context.moduleId ? geometry.from : geometry.to).landing;
      for (const zone of s.zones.filter((z) => overlaps(landing, z.rect))) result.findings.push({
        id: `EGR-08:${connection.id}:${zone.id}`, ruleId: "EGR-08", severity: "error", category: "egress",
        title: `${zone.name} blocks a module passage`, message: "The room overlaps the passage landing.",
        recommendation: "Keep the floor at the passage landing clear.", affectedZoneIds: [zone.id], evidence: { overlapM2: overlapArea(landing, zone.rect) },
      });
    }
  }
  const networkRoutes = [...network.values()].flatMap((m) => [...m.floors.values()].flatMap((floor) => floor.routes));
  const longestRouteM = networkRoutes.reduce((longest, route) => Math.max(longest, route.distanceM), 0);
  const longestTimeS = networkRoutes.reduce((longest, route) => Math.max(longest, route.timeS), 0);
  const groupEstimateS = networkRoutes.length && [...network.values()].every((m) => !m.unreachable.length) ? round(a.responseTime + longestTimeS + (project.crewSize - 1) * a.exitHeadway) : null;
  const networkEvacuation = { longestRouteM, longestTimeS, groupEstimateS };
  const metrics = evaluate(s, a, { audit: result, egress: { ...egress, evacuation: networkEvacuation } });
  return { scenario: s, audit: result, egress, metrics, networkRoutes, networkEvacuation, safety: safetyView(project, a) };
}

const routeRank = (e: Evaluation, zoneId: string) => {
  const r = (e.networkRoutes ?? e.egress.routes).find((x) => x.zoneId === zoneId);
  return !r ? 0 : r.status === "restricted" ? 1 : 2;
};
const EPS = 0.005;

// `strictEvacuation`: for pure efficiency moves (no error or warning fixed), the longest evacuation
// route and the group estimate may not get longer either. Daily walking never buys evacuation distance.
export function gate(before: Evaluation, after: Evaluation, strictEvacuation: boolean): { ok: boolean; reasons: string[] } {
  const reasons: string[] = [];
  const b = before.scenario, s = after.scenario;

  // Fixed facts: crew, mission, habitat, exit, trip table, zone identities, types, sizes, locks.
  if (s.crewSize !== b.crewSize || s.missionDurationDays !== b.missionDurationDays || JSON.stringify(s.habitat) !== JSON.stringify(b.habitat) || JSON.stringify(s.exits) !== JSON.stringify(b.exits) || JSON.stringify(s.dailyTrips) !== JSON.stringify(b.dailyTrips))
    reasons.push("changes scenario settings");
  if (s.zones.length !== b.zones.length) reasons.push("adds or removes zones");
  for (const z of b.zones) {
    const n = s.zones.find((x) => x.id === z.id);
    if (!n) { reasons.push(`removes ${z.name}`); continue; }
    if (n.type !== z.type || n.name !== z.name || n.notes !== z.notes || !!n.locked !== !!z.locked) reasons.push(`changes ${z.name}'s identity`);
    const dims = (r: typeof z.rect) => [r.width, r.length].sort((p, q) => p - q).join("×");
    if (dims(n.rect) !== dims(z.rect)) reasons.push(`resizes ${z.name}`);
    if (z.locked && JSON.stringify(n) !== JSON.stringify(z)) reasons.push(`touches locked zone ${z.name}`);
  }

  // No new error, and no existing error grows.
  const errIds = (e: Evaluation) => new Set(e.audit.findings.filter((f) => f.severity === "error").map((f) => f.id));
  const was = errIds(before);
  for (const id of errIds(after)) if (!was.has(id)) reasons.push(`new error ${id}`);
  for (const [rule, size] of Object.entries(after.metrics.violationSizes))
    if (/^(GEO|EGR-0[1238])/.test(rule) && size > (before.metrics.violationSizes[rule] ?? 0) + EPS) reasons.push(`${rule} grows`);

  // P0-2 structural, pressure and life-support invariants (never traded for score): no new error or warning,
  // no finding gets more severe, and every life-support system stays in the same, still ventilated, room.
  const rank = { info: 0, warning: 1, error: 2 } as const;
  const prior = new Map(before.safety.findings.map((f) => [f.id, rank[f.severity]]));
  for (const f of after.safety.findings) if (f.severity !== "info" && rank[f.severity] > (prior.get(f.id) ?? 0)) reasons.push(`new ${f.severity} ${f.id}`);
  if (after.safety.lifeSupport !== before.safety.lifeSupport) reasons.push("changes life-support equipment rooms");

  // Evacuation access: no zone's route may get worse (clear → narrow → none). Covers newly blocked doors.
  for (const z of b.zones) if (routeRank(after, z.id) < routeRank(before, z.id)) reasons.push(`worsens ${z.name}'s evacuation route`);

  for (const r of before.networkRoutes ?? []) {
    if (b.zones.some((z) => z.id === r.zoneId)) continue;
    const updated = after.networkRoutes?.find((route) => route.zoneId === r.zoneId);
    if (!updated || routeRank(after, r.zoneId) < routeRank(before, r.zoneId) || updated.distanceM > r.distanceM + EPS || updated.timeS > r.timeS + EPS)
      reasons.push("worsens evacuation outside the edited floor");
  }

  if (strictEvacuation) {
    const eb = before.networkEvacuation ?? before.egress.evacuation, ea = after.networkEvacuation ?? after.egress.evacuation;
    if (ea.longestRouteM > eb.longestRouteM + EPS) reasons.push("lengthens the longest evacuation route");
    if (eb.groupEstimateS !== null && (ea.groupEstimateS === null || ea.groupEstimateS > eb.groupEstimateS + EPS)) reasons.push("raises the group evacuation estimate");
  }

  if (scenarioProblems(optimizationProject(s)).length) reasons.push("result would not pass validation");
  return { ok: reasons.length === 0, reasons };
}
