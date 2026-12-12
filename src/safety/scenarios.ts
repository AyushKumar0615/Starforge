import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { allZones, ESCAPE_KINDS, servedFloors } from "../domain/building";
import { analyseBuildingEgress } from "../domain/buildingEgress";
import type { HabitatScenario, HabitatZone } from "../domain/types";
import type { Status } from "../sim/lifeSupport";

// EGRESS EMERGENCY SCENARIOS (M24, D-08). The stress test (stressTest.ts) simulates emergencies that change
// the AIR — breach, fire, power, O2, contamination — by running the mission engine over a 24 h window. These
// are the other half: emergencies that change the WAY OUT and nothing else. A locked door does not alter the
// atmosphere, so there is no physics to run; each scenario is one degraded layout measured with the egress
// engine the audit already uses. That is why they cost about a millisecond each instead of a simulation.
//
// Every number here comes from analyseBuildingEgress. Nothing is modelled, estimated or scored twice: this
// file builds degraded layouts and reads the engine's answer.
export type EgressScenarioKind = "exit-blocked" | "doors-shut" | "link-blocked";
export const EGRESS_LABEL: Record<EgressScenarioKind, string> = {
  "exit-blocked": "Emergency exit unusable",
  "doors-shut": "Internal doors fail shut",
  "link-blocked": "Stair or lift blocked",
};

export type EgressScenarioResult = {
  kind: EgressScenarioKind;
  label: string;
  what: string; // the degradation, in words, so the reader knows exactly what was assumed
  score: number; // share of rooms that still reach an exit, 0-100. Not the audit score: see the note below.
  status: Status;
  reachable: number;
  baselineReachable: number; // rooms reaching an exit BEFORE the emergency: a score below 100 with a
  // nominal status means the shortfall was already there, and this says so instead of leaving the reader to
  // guess (the D-044 rule applied here: when two true numbers disagree, state both).
  totalRooms: number;
  stranded: string[]; // room names that lose their route, worst first by floor order
  groupEstimateS: number | null; // null when no room can reach an exit at all
  baselineGroupEstimateS: number | null;
  recommendation: string;
};

// Scoring: the share of rooms that still reach an exit. The audit's own 100 − deductions scale is wrong here
// and measurably so — removing the only exit replaces seven per-room route errors with one "no exit defined"
// error, so the audit score does not move at all (65 before, 65 after) while every room is in fact cut off.
// Reachability is what the degradation actually changes, and the egress engine already computes it.
// Because a nominal status now requires every room to reach an exit, a nominal scenario always scores 100:
// the score and the status can no longer disagree. scenarios.test.ts holds that invariant.
const scoreOf = (reachable: number, total: number) => (total === 0 ? 100 : Math.round((reachable / total) * 100));

const measure = (s: HabitatScenario, a: Assumptions) => {
  const eg = analyseBuildingEgress(s, a);
  const stranded = new Set(eg.unreachable.map((u) => u.zoneId));
  const zones = allZones(s);
  return { stranded, zones, groupEstimateS: eg.evacuation.groupEstimateS, reachable: zones.length - stranded.size };
};

// Worse of two candidate degradations: fewer rooms reaching an exit first, then the slower evacuation. The
// tie-break matters — two exits can both leave every room reachable while one costs noticeably more time.
type M = ReturnType<typeof measure>;
const worseThan = (q: M, p: M) => q.reachable < p.reachable || (q.reachable === p.reachable && (q.groupEstimateS ?? Infinity) > (p.groupEstimateS ?? Infinity));

// Apply `f` to every zone on every storey. The ground floor lives on the scenario itself; the others in
// `building.floors` — the shape the rest of the codebase already uses.
const mapZones = (s: HabitatScenario, f: (z: HabitatZone) => HabitatZone): HabitatScenario => ({
  ...s,
  zones: s.zones.map(f),
  ...(s.building ? { building: { ...s.building, floors: s.building.floors.map((fl) => ({ ...fl, zones: fl.zones.map(f) })) } } : {}),
});

/**
 * Runs the egress emergency scenarios that this layout can express, in a fixed order. Pure and deterministic.
 * A scenario the layout cannot express is left out rather than reported with an empty result: a single-storey
 * habitat has no stair to block, so it gets no "stair blocked" row.
 */
export function egressScenarios(s: HabitatScenario, a: Assumptions = ASSUMPTIONS): EgressScenarioResult[] {
  const base = measure(s, a);
  const out: EgressScenarioResult[] = [];
  const add = (kind: EgressScenarioKind, what: string, degraded: HabitatScenario, recommendation: string) => {
    const m = measure(degraded, a);
    const stranded = m.zones.filter((z) => m.stranded.has(z.id) && !base.stranded.has(z.id)).map((z) => z.name);
    const score = scoreOf(m.reachable, m.zones.length);
    // Unsafe the moment a room loses its only way out; caution when everyone still gets out but slower than
    // the prototype target (the same threshold EGR-06 warns on); otherwise nothing changed that matters.
    const slower = m.groupEstimateS !== null && m.groupEstimateS > a.evacuationTarget && (base.groupEstimateS === null || base.groupEstimateS <= a.evacuationTarget);
    // A room that cannot reach an exit keeps this off "nominal" even when the emergency is not what cut it
    // off. Blaming this scenario for a pre-existing failure would be wrong, so the status is caution rather
    // than unsafe — but a layout where rooms are already stranded may not be reported as resilient. Without
    // this, a saved layout with every door locked read "0 / 100 — Resilient" (D-044: no misleading status).
    const alreadyCut = m.reachable < m.zones.length;
    out.push({ kind, label: EGRESS_LABEL[kind], what, score, status: stranded.length ? "unsafe" : slower || alreadyCut ? "caution" : "nominal",
      reachable: m.reachable, baselineReachable: base.reachable, totalRooms: m.zones.length, stranded, groupEstimateS: m.groupEstimateS, baselineGroupEstimateS: base.groupEstimateS, recommendation });
  };

  // 1. One emergency exit is unusable — the worst one, found by trying each. The editor allows exactly one
  // exit today (validate.ts), so in practice this is that exit and the scenario covers both "primary exit
  // blocked" and "emergency exit unavailable": with one exit they are the same result, and reporting it
  // twice under two names would be inventing a second measurement. Written per-exit so it stays correct if
  // the layout ever holds more than one.
  if (s.exits.length > 0) {
    const worstExit = s.exits
      .map((e) => ({ e, m: measure({ ...s, exits: s.exits.filter((x) => x.id !== e.id) }, a) }))
      .reduce((p, q) => (worseThan(q.m, p.m) ? q : p));
    add("exit-blocked", s.exits.length > 1
      ? `One of ${s.exits.length} emergency exits cannot be used; the others still work.`
      : "The emergency exit cannot be used (blocked, jammed or unreachable from outside).",
      { ...s, exits: s.exits.filter((x) => x.id !== worstExit.e.id) },
      s.exits.length > 1
        ? "Check that the remaining exits are reachable from every room without crossing the blocked one."
        : "A single exit is a single point of failure. A second exit on another wall is the only fix the layout model can express.");
  }

  // 2. Every internal door fails shut — the powered-door failure a power loss causes. Zones saved without a
  // door are left alone: the model treats them as leavable from any side, and inventing a side to lock would
  // be inventing the result.
  // Doors already saved locked are excluded: locking them again changes nothing, and counting them would
  // claim a degradation that did not happen. With every door already locked there is no scenario at all.
  const willShut = allZones(s).filter((z) => z.door && z.door.state !== "locked").length;
  if (willShut > 0)
    add("doors-shut", `All ${willShut} openable internal door(s) fail shut and cannot be opened by hand.`,
      mapZones(s, (z) => (z.door ? { ...z, door: { ...z.door, state: "locked" } } : z)),
      "In this model a locked door strands the room behind it: no room has a second opening. A manual override or a second door is what the layout cannot currently show.");

  // 3. One vertical connection is blocked — the worst one, found by trying each. Single-storey layouts have
  // none, so they get no row.
  // Only stairs and ladders serving two or more storeys are escape routes — buildingEgress.ts treats lifts
  // and utility shafts as obstacles, never routes (same filter as analyseBuildingEgress, reusing the
  // domain's own ESCAPE_KINDS). Blocking a lift cannot change an evacuation, so offering it as a blocked
  // route produced a row that read "Cargo lift is blocked … the other 1 connection(s) still work" at status
  // nominal on a deck that in fact had no way down at all. A layout with no escape route gets no row.
  const links = (s.building?.connections ?? []).filter((c) => ESCAPE_KINDS.includes(c.kind) && servedFloors(s, c).length >= 2);
  if (links.length > 0) {
    const worst = links
      .map((c) => ({ c, m: measure({ ...s, building: { ...s.building!, connections: links.filter((x) => x.id !== c.id) } }, a) }))
      .reduce((p, q) => (worseThan(q.m, p.m) ? q : p));
    add("link-blocked", `The ${worst.c.name} (${worst.c.kind}) is blocked; the other ${links.length - 1} vertical connection(s) still work.`,
      { ...s, building: { ...s.building!, connections: links.filter((x) => x.id !== worst.c.id) } },
      `Every storey needs a second way down that does not pass through ${worst.c.name}.`);
  }
  return out;
}

// The habitat's egress resilience is its WORST scenario, not the mean. Averaging would let a scenario that is
// total by construction for every layout (doors shut) drown the ones that actually tell layouts apart.
// Worst means by STATUS first, then by score. Ranking on score alone let a caution scenario hide behind an
// equal-scoring nominal one, which is the defect D-044 exists to prevent: the summary may never report a
// status better than the worst one it was given.
const SEVERITY: Record<Status, number> = { nominal: 0, caution: 1, unsafe: 2 };
export const egressSummary = (rs: EgressScenarioResult[]) => {
  const worst = rs.reduce<EgressScenarioResult | null>(
    (p, q) => (p === null || SEVERITY[q.status] > SEVERITY[p.status] || (SEVERITY[q.status] === SEVERITY[p.status] && q.score < p.score) ? q : p), null);
  return worst ? { score: worst.score, status: worst.status, worst: worst.kind } : null;
};
