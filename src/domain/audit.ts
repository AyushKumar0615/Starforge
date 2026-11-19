import { ASSUMPTIONS, volumeTarget, type Assumptions } from "./assumptions";
import { analyseEgress, exitClearance, type EgressAnalysis } from "./egress";
import { area, gap, insideBounds, overlapArea, overlaps, round } from "./geometry";
import { ZONE_TYPES, type AuditResult, type Category, type Finding, type HabitatScenario, type HabitatZone, type Severity } from "./types";

const CATEGORY_LABEL: Record<Category, string> = {
  geometry: "Bounds & overlap",
  space: "Habitable space",
  adjacency: "Neighbour conflicts",
  noise: "Noise separation",
  egress: "Emergency egress",
};

function finding(ruleId: string, severity: Severity, category: Category, zones: HabitatZone[], title: string, message: string, recommendation: string, evidence?: Finding["evidence"]): Finding {
  return { id: [ruleId, ...zones.map((z) => z.id)].join(":"), ruleId, severity, category, title, message, recommendation, evidence, affectedZoneIds: zones.map((z) => z.id) };
}

const pairs = <T,>(xs: T[]) => xs.flatMap((a, i) => xs.slice(i + 1).map((b) => [a, b] as const));

// `egress` may be passed in when the caller already analysed this exact scenario (saves a second run).
export function audit(s: HabitatScenario, a: Assumptions = ASSUMPTIONS, now = new Date(), egress?: EgressAnalysis): AuditResult {
  const { width: W, length: L, clearHeight: H } = s.habitat;
  const f: Finding[] = [];

  // GEO-01
  for (const z of s.zones)
    if (!insideBounds(z.rect, W, L))
      f.push(finding("GEO-01", "error", "geometry", [z], `${z.name} is outside the habitat`, `${z.name} extends beyond the ${W} × ${L} m habitat boundary.`, `Move or shrink ${z.name} so it sits fully inside the boundary.`, { outsideM2: round(area(z.rect) - overlapArea(z.rect, { x: 0, y: 0, width: W, length: L })) }));

  // GEO-02
  for (const [x, y] of pairs(s.zones))
    if (overlaps(x.rect, y.rect)) {
      const o = round(overlapArea(x.rect, y.rect));
      f.push(finding("GEO-02", "error", "geometry", [x, y], `${x.name} overlaps ${y.name}`, `The two zones share ${o} m² of floor. Touching edges are allowed; overlap is not.`, `Move ${y.name} or ${x.name} apart so they no longer overlap.`, { overlapM2: o }));
    }

  // AREA-01 (also CREW/MISSION-dependent: target steps with mission length, divided per crew member)
  const volumePerCrew = round((W * L * H) / s.crewSize);
  const vTarget = volumeTarget(s.missionDurationDays, a);
  if (volumePerCrew < vTarget) {
    const sev = volumePerCrew < vTarget * a.volumeErrorRatio ? "error" : "warning";
    f.push(finding("AREA-01", sev, "space", [], "Habitable volume per crew member is below target", `${W} × ${L} × ${H} m ÷ ${s.crewSize} crew = ${volumePerCrew} m³ each. The prototype target for a ${s.missionDurationDays}-day mission is ${vTarget} m³.`, `Enlarge the habitat footprint or height, or reduce crew size.`, { volumePerCrewM3: volumePerCrew, targetM3: vTarget, missionDays: s.missionDurationDays, crew: s.crewSize }));
  }

  // REQ-01
  const missing = ZONE_TYPES.filter((t) => !s.zones.some((z) => z.type === t));
  if (missing.length)
    f.push(finding("REQ-01", "warning", "space", [], "Required zone types missing", `This layout has no ${missing.join(", ")} zone.`, `Add ${missing.join(", ")} from the zone palette.`, { missing: missing.join(", ") }));

  // CREW-01
  const sleep = s.zones.filter((z) => z.type === "sleep");
  const sleepArea = round(sleep.reduce((t, z) => t + area(z.rect), 0));
  const sleepTarget = round(s.crewSize * a.sleepAreaPerCrew);
  if (sleep.length && sleepArea < sleepTarget)
    f.push(finding("CREW-01", "warning", "space", sleep, "Sleep area too small for crew", `Sleep zones total ${sleepArea} m². Target is ${s.crewSize} crew × ${a.sleepAreaPerCrew} m² = ${sleepTarget} m².`, `Enlarge the sleep zone(s) by ${round(sleepTarget - sleepArea)} m² or add another.`, { sleepAreaM2: sleepArea, targetM2: sleepTarget }));

  // MISSION-01
  const storage = s.zones.filter((z) => z.type === "storage");
  const storageArea = round(storage.reduce((t, z) => t + area(z.rect), 0));
  const storageTarget = round(s.crewSize * s.missionDurationDays * a.storageAreaPerCrewDay);
  if (storage.length && storageArea < storageTarget)
    f.push(finding("MISSION-01", "warning", "space", storage, "Storage too small for mission length", `Storage totals ${storageArea} m². Target is ${s.crewSize} crew × ${s.missionDurationDays} days × ${a.storageAreaPerCrewDay} m² = ${storageTarget} m².`, `Enlarge storage by ${round(storageTarget - storageArea)} m² or shorten the mission.`, { storageAreaM2: storageArea, targetM2: storageTarget }));

  // ADJ-01
  for (const [x, y] of pairs(s.zones)) {
    const conflict = a.conflictPairs.some(([p, q]) => (x.type === p && y.type === q) || (x.type === q && y.type === p));
    const g = round(gap(x.rect, y.rect));
    if (conflict && g < a.adjacencyDistance)
      f.push(finding("ADJ-01", "warning", "adjacency", [x, y], `${x.name} is next to ${y.name}`, `${x.type} and ${y.type} are a configured conflict pair. They are ${g} m apart; the threshold is ${a.adjacencyDistance} m.`, `Move ${x.name} or ${y.name} at least ${a.adjacencyDistance} m apart, or place a neutral zone between them.`, { gapM: g, thresholdM: a.adjacencyDistance }));
  }

  // NOISE-01
  for (const q of s.zones.filter((z) => a.quietZones.includes(z.type)))
    for (const n of s.zones.filter((z) => a.noisyZones.includes(z.type))) {
      const g = round(gap(q.rect, n.rect));
      if (g < a.noiseSeparation)
        f.push(finding("NOISE-01", "warning", "noise", [q, n], `${n.name} is too close to ${q.name}`, `Noisy ${n.type} zone is ${g} m from quiet ${q.type} zone; target separation is ${a.noiseSeparation} m.`, `Move ${n.name} at least ${round(a.noiseSeparation - g)} m further from ${q.name}.`, { gapM: g, targetM: a.noiseSeparation }));
    }

  // EGR-01 / 04 / 05 / 06 (route model in egress.ts), EGR-02 / 03 (exit geometry)
  const eg = egress ?? analyseEgress(s, a);
  if (!s.exits.length) f.push(finding("EGR-01", "error", "egress", [], "No emergency exit defined", "The habitat has no exit, so no zone can be evacuated.", "Add an exit in Scenario setup."));
  else
    for (const z of s.zones) {
      const why = eg.unreachable.get(z.id);
      if (why === "door-blocked")
        f.push(finding("EGR-01", "error", "egress", [z], `Door of ${z.name} is blocked`, `The floor just outside ${z.name}${z.door ? "'s" : ""} ${z.door ? `${z.door.side} door` : "sides"} is covered by another zone or is the habitat wall, so nobody can leave the zone.`, z.door ? `Move the door to a side that faces open floor, or move the zone blocking it.` : `Move ${z.name} so at least one side faces open floor.`, { door: z.door?.side ?? "any side" }));
      else if (why)
        f.push(finding("EGR-01", "error", "egress", [z], `No route from ${z.name} to the exit`, `No walkable path (even through narrow gaps of ${a.gridStep} m) connects ${z.name}'s door to the exit${eg.blockedExitIds.length ? "; the floor at the exit opening itself is blocked" : ""}.`, `Open a corridor of at least ${a.minPassageWidth} m between ${z.name}'s door and the exit.`, { gridStepM: a.gridStep }));
    }
  for (const r of eg.routes)
    if (r.status === "restricted") {
      const z = s.zones.find((x) => x.id === r.zoneId)!;
      const at = r.narrowCells[0];
      f.push(finding("EGR-04", "warning", "egress", [z], `Route from ${z.name} needs a narrow passage`, `The only route from ${z.name} passes ${round(r.narrowCells.length * a.gridStep)} m of floor narrower than ${a.minPassageWidth} m (first at x ${at.x}, y ${at.y} m). It is shown hatched on the plan.`, `Widen that passage to at least ${a.minPassageWidth} m, or move ${z.name}'s door so a wider route exists.`, { narrowCells: r.narrowCells.length, minPassageWidthM: a.minPassageWidth, distanceM: r.distanceM }));
    }
  const noDoor = s.zones.filter((z) => !z.door);
  if (noDoor.length)
    f.push(finding("EGR-05", "info", "egress", noDoor, `${noDoor.length} zone(s) have no door set`, `Routes for ${noDoor.map((z) => z.name).slice(0, 5).join(", ")}${noDoor.length > 5 ? ", …" : ""} assume the zone can be left from any side (layouts saved before doors existed).`, "Select each zone and set its door side in the inspector.", { zones: noDoor.length }));
  const ev = eg.evacuation;
  if (ev.groupEstimateS !== null && ev.groupEstimateS > a.evacuationTarget)
    f.push(finding("EGR-06", "warning", "egress", [], "Estimated group evacuation time above target", `Indicative estimate: ${a.responseTime} s response + ${ev.longestTimeS} s longest walk + (${s.crewSize} − 1) × ${a.exitHeadway} s exit queue = ${ev.groupEstimateS} s. The prototype target is ${a.evacuationTarget} s.`, "Shorten the longest route (move distant zones or their doors closer to the exit) or reduce crew size.", { groupEstimateS: ev.groupEstimateS, targetS: a.evacuationTarget }));
  for (const e of s.exits) {
    if (e.width < a.minPassageWidth)
      f.push(finding("EGR-03", "error", "egress", [], "Exit narrower than the passage model", `The exit opening is ${e.width} m wide; the route model assumes ${a.minPassageWidth} m clear passage.`, `Widen the exit to at least ${a.minPassageWidth} m in Scenario setup.`, { exitWidthM: e.width, passageWidthM: a.minPassageWidth }));
    const c = exitClearance(e, W, L, a);
    for (const z of s.zones)
      if (overlaps(z.rect, c))
        f.push(finding("EGR-02", "error", "egress", [z], `${z.name} obstructs the exit`, `${z.name} intrudes into the ${a.exitClearanceDepth} m keep-clear area in front of the exit.`, `Move ${z.name} out of the shaded exit clearance area.`, { overlapM2: round(overlapArea(z.rect, c)), clearanceDepthM: a.exitClearanceDepth }));
  }

  const scoreBreakdown = (Object.keys(CATEGORY_LABEL) as Category[]).map((c) => {
    const mine = f.filter((x) => x.category === c);
    const errors = mine.filter((x) => x.severity === "error").length;
    const warnings = mine.filter((x) => x.severity === "warning").length;
    const max = a.categoryMax[c];
    const lost = errors * a.deduction.error + warnings * a.deduction.warning;
    return { category: c, label: CATEGORY_LABEL[c], maxScore: max, score: Math.max(0, max - lost), explanation: mine.length ? `${errors} error(s) × −${a.deduction.error}, ${warnings} warning(s) × −${a.deduction.warning}, capped at 0` : "No issues found" };
  });

  // Sum of clipped zone areas minus pairwise overlaps (exact unless three zones overlap one spot).
  const clipped = s.zones.reduce((t, z) => t + overlapArea(z.rect, { x: 0, y: 0, width: W, length: L }), 0);
  const occupiedArea = round(clipped - pairs(s.zones).reduce((t, [x, y]) => t + overlapArea(x.rect, y.rect), 0));

  return {
    overallStatus: f.some((x) => x.severity === "error") ? "unsafe" : f.some((x) => x.severity === "warning") ? "caution" : "safe",
    score: scoreBreakdown.reduce((t, b) => t + b.score, 0),
    scoreBreakdown,
    findings: f,
    metrics: { totalFloorArea: round(W * L), occupiedArea, areaPerCrewMember: round((W * L) / s.crewSize), volumePerCrewMember: volumePerCrew, reachableZoneCount: eg.reachable.size, totalZoneCount: s.zones.length },
    routes: eg.routes,
    auditedAt: now.toISOString(),
  };
}
