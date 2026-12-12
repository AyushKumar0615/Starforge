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
  if (!s.building) return audit(s, a, now, be?.floors.get(GROUND_ID));
  const eg = be ?? analyseBuildingEgress(s, a);
  const fs = floorsOf(s);
  const findings: Finding[] = [];
  const volume = s.hull ? hullVolume(s.hull, s.habitat.width, s.habitat.length, fs) : fs.reduce((t, f) => t + f.width * f.length * f.clearHeight, 0);
  const floorArea = fs.reduce((t, f) => t + f.width * f.length, 0);

  // Space rules for the building: all rooms, total volume.
  const merged: HabitatScenario = { ...s, zones: allZones(s) };
  findings.push(...audit(merged, a, now, eg.floors.get(GROUND_ID), { volumeM3: volume }).findings.filter((f) => f.category === "space"));

  let occupied = 0, reachable = 0, total = 0;
  for (const f of fs) {
    const r = audit(floorScenario(s, f.id), a, now, eg.floors.get(f.id), { skipSpace: true, viaConnections: !f.isGround });
    occupied += r.metrics.occupiedArea; reachable += r.metrics.reachableZoneCount; total += r.metrics.totalZoneCount;
    for (const x of r.findings)
      if (x.ruleId !== "EGR-06") findings.push({ ...x, id: `${f.id}|${x.id}`, title: `${f.name}: ${x.title}` });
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
