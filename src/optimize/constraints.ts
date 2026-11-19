import { audit } from "../domain/audit";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { analyseEgress, type EgressAnalysis } from "../domain/egress";
import type { AuditResult, HabitatScenario } from "../domain/types";
import { scenarioProblems } from "../domain/validate";
import { evaluate, type Metrics } from "./metrics";

// SAFETY GATE (ORBITAL 2.1, M2). Hard constraints: a candidate that fails any of these is rejected
// outright. They are never weighed against efficiency.

export type Evaluation = { scenario: HabitatScenario; audit: AuditResult; egress: EgressAnalysis; metrics: Metrics };

export function evaluateFull(s: HabitatScenario, a: Assumptions = ASSUMPTIONS): Evaluation {
  const egress = analyseEgress(s, a);
  const result = audit(s, a, new Date(0), egress); // one engine run shared by audit and metrics
  return { scenario: s, audit: result, egress, metrics: evaluate(s, a, { audit: result, egress }) };
}

const routeRank = (e: Evaluation, zoneId: string) => {
  const r = e.egress.routes.find((x) => x.zoneId === zoneId);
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
    if (/^(GEO|EGR-0[123])/.test(rule) && size > (before.metrics.violationSizes[rule] ?? 0) + EPS) reasons.push(`${rule} grows`);

  // Evacuation access: no zone's route may get worse (clear → narrow → none). Covers newly blocked doors.
  for (const z of b.zones) if (routeRank(after, z.id) < routeRank(before, z.id)) reasons.push(`worsens ${z.name}'s evacuation route`);

  if (strictEvacuation) {
    const eb = before.egress.evacuation, ea = after.egress.evacuation;
    if (ea.longestRouteM > eb.longestRouteM + EPS) reasons.push("lengthens the longest evacuation route");
    if (eb.groupEstimateS !== null && (ea.groupEstimateS === null || ea.groupEstimateS > eb.groupEstimateS + EPS)) reasons.push("raises the group evacuation estimate");
  }

  if (scenarioProblems(s).length) reasons.push("result would not pass validation");
  return { ok: reasons.length === 0, reasons };
}
