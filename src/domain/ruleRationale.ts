import { ASSUMPTIONS, type Assumptions } from "./assumptions";
import { STANDING_HEADROOM } from "./hull";

// RULE RATIONALE (HABITERRA prototype). One entry per rule id that an engine emits. Each entry says what the
// code checks, the threshold it uses (read from ASSUMPTIONS, never restated by hand), why the condition
// matters, and what could happen in this model if it is left. It is written from the rule implementations;
// it is not a standard and cites none. A test fails if an engine emits a rule id that has no entry here.

export const RATIONALE_LABEL = "Rule rationale (HABITERRA prototype)";

export type RuleRationale = {
  /** Short name of the rule. */
  name: string;
  /** What the engine checks, in plain words. */
  checks: string;
  /** The threshold the rule compares against, from ASSUMPTIONS (absent when the rule has none). */
  threshold?: (a: Assumptions) => string;
  /** Why the condition matters for a crewed habitat. */
  why: string;
  /** What could happen in this model if the finding is not addressed. */
  impact: string;
};

const m = (v: number) => `${v} m`;

export const RULE_RATIONALE: Record<string, RuleRationale> = {
  // ---- Geometry ----
  "GEO-01": { name: "Room inside the habitat", checks: "Every room footprint lies fully inside the habitat floor boundary.",
    why: "A room outside the hull has no pressurised floor under it, so its area, volume and routes would be counted for space that does not exist.",
    impact: "Space, volume and evacuation results for that room are not meaningful until it is moved inside." },
  "HULL-01": { name: "Room inside the curved shell", checks: "Every room footprint lies inside the outline of the optional curved pressure shell (tube, dome or inflatable).",
    why: "Floor outside a curved shell is not pressurised, so the room cannot be built where it is drawn.",
    impact: "Space and evacuation results for that room are not meaningful until it is moved inside the shell." },
  "HULL-02": { name: "Standing headroom under the shell", checks: "The share of a room's floor with at least the standing headroom under the curved shell.",
    threshold: () => `${STANDING_HEADROOM} m standing headroom (prototype assumption).`,
    why: "Under a curved shell the ceiling drops towards the walls; crew need standing height where they work and move.",
    impact: "Rooms that are mostly low are awkward to use; the layout loses space points." },
  "HULL-03": { name: "Room within one module", checks: "No room spans an internal bulkhead of a segmented tube; only the hatch passes through a bulkhead.",
    why: "A bulkhead is a solid pressure wall, so a room drawn across it cannot be built as one space.",
    impact: "The room and the routes through it are not meaningful until it is moved within one module." },
  "GEO-02": { name: "No overlapping rooms", checks: "No two rooms on the same storey share floor area (touching edges are allowed).",
    why: "Overlapping rooms count the same floor twice and hide which room the crew actually occupy.",
    impact: "Areas and volumes are overstated, and routes through the overlap are ambiguous." },

  // ---- Space ----
  "AREA-01": { name: "Habitable volume per crew member", checks: "Crew-accessible volume divided by crew size, compared with a target that steps with mission length.",
    threshold: (a) => `${a.volumeTargets.map((t) => `${t.target} m³ up to ${Number.isFinite(t.maxDays) ? `${t.maxDays} days` : "any length"}`).join(", ")}; below ${a.volumeErrorRatio * 100}% of the target is critical, below 100% a warning.`,
    why: "Living volume per person is a common driver of crew comfort and performance on long missions.",
    impact: "Crowding over the mission length; the layout scores lower on space." },
  "REQ-01": { name: "Required room types", checks: "The layout contains at least one room of every room type: sleep, exercise, hygiene, food, work, medical and storage.",
    why: "Each daily function needs a place assigned to it.",
    impact: "A daily function has no assigned space; related space checks cannot be satisfied." },
  "CREW-01": { name: "Sleep area per crew member", checks: "Total sleep-room floor area compared with crew size × the per-person sleep area.",
    threshold: (a) => `${a.sleepAreaPerCrew} m² per crew member`,
    why: "Each crew member needs a private sleep space for rest.",
    impact: "Not every crew member has a sleep space of the assumed size." },
  "MISSION-01": { name: "Storage for mission length", checks: "Total storage floor area compared with crew × mission days × the per-person-day storage area.",
    threshold: (a) => `${a.storageAreaPerCrewDay} m² per crew member per mission day`,
    why: "Consumables and spares for the whole mission have to be stowed somewhere.",
    impact: "Supplies for the stated mission length may not fit; storage spills into other rooms." },

  // ---- Adjacency and noise ----
  "ADJ-01": { name: "Conflicting rooms apart", checks: "Rooms of a configured conflict pair (such as food and hygiene) are not closer than the adjacency distance, edge to edge.",
    threshold: (a) => `${m(a.adjacencyDistance)}; conflict pairs: ${a.conflictPairs.map((p) => p.join("–")).join(", ")}`,
    why: "Keeping food preparation away from hygiene and medical areas limits contamination.",
    impact: "Higher assumed contamination risk between the two functions." },
  "NOISE-01": { name: "Quiet rooms away from noisy rooms", checks: "Edge-to-edge gap between each quiet room and each noisy room.",
    threshold: (a) => `${m(a.noiseSeparation)}; quiet: ${a.quietZones.join(", ")}; noisy: ${a.noisyZones.join(", ")}`,
    why: "Exercise equipment next to sleep, work or medical rooms disturbs rest and concentration.",
    impact: "Sleep and work in the quiet room are more likely to be disturbed." },

  // ---- Egress ----
  "EGR-01": { name: "Every room can reach an exit", checks: "A walkable path exists from each room's door to an emergency exit on the route grid; the door must be usable and its outside floor clear.",
    threshold: (a) => `route grid step ${m(a.gridStep)}`,
    why: "In an emergency every occupied room must have a way out.",
    impact: "Crew in that room could not evacuate in this model." },
  "EGR-02": { name: "Exit keep-clear area", checks: "No room intrudes into the keep-clear area in front of an exit.",
    threshold: (a) => `${m(a.exitClearanceDepth)} deep in front of each exit`,
    why: "The floor in front of an exit has to stay free so the crew can reach and use it.",
    impact: "The exit approach is obstructed; evacuation through it is slowed or blocked." },
  "EGR-03": { name: "Exit width", checks: "Each exit opening is at least as wide as the passage the route model assumes.",
    threshold: (a) => m(a.minPassageWidth),
    why: "The route model moves a crew member as a square of this width; a narrower exit cannot be passed under that assumption.",
    impact: "Routes through that exit are not valid in this model." },
  "EGR-04": { name: "Passage width along the route", checks: "A room's door, or the only route from it, is narrower than the passage width the route model assumes.",
    threshold: (a) => m(a.minPassageWidth),
    why: "Narrow points slow movement and can stop someone carrying equipment or helping another person.",
    impact: "The route exists only through a restricted passage; evacuation is slower and less robust." },
  "EGR-05": { name: "Door side recorded", checks: "Every room has a door side set.",
    why: "Without a door, routes assume the room can be left from any side, which is optimistic.",
    impact: "Route distances and times for those rooms may be shorter than with a real door." },
  "EGR-06": { name: "Group evacuation estimate", checks: "Response time + longest walk + exit queue for the whole crew, compared with a target.",
    threshold: (a) => `${a.evacuationTarget} s (response ${a.responseTime} s, ${a.exitHeadway} s per person at the exit, walking ${a.walkingSpeed} m/s)`,
    why: "The whole crew should be able to leave within a bounded time.",
    impact: "The indicative estimate says the crew would take longer than the target to evacuate." },
  "EGR-07": { name: "Second emergency exit", checks: "Rooms that can reach only one emergency exit independently (with each other exit taken away).",
    why: "If that one exit is blocked, the room has no way out.",
    impact: "A single blocked exit would cut these rooms off." },
  "EGR-08": { name: "Passage landing clear", checks: "No room overlaps the landing floor at the end of a passage to another module.",
    why: "The landing is where the crew step into or out of the passage.",
    impact: "Movement between modules is blocked at that end." },
  "ACC-01": { name: "Accessible door width", checks: "Room door clear width compared with the accessible width.",
    threshold: (a) => m(a.accessibleDoorWidth),
    why: "Moving an injured crew member on a stretcher needs a wider opening than walking.",
    impact: "Assisted evacuation or stretcher access through that door may not be possible." },

  // ---- Multi-storey structure ----
  "STR-01": { name: "Storeys do not collide", checks: "The gap between a storey's clear height and the next storey's floor leaves room for a slab.",
    threshold: (a) => `${m(a.minSlabThickness)} minimum slab`,
    why: "Floors cannot occupy the same height; the slab needs space.",
    impact: "The storey stack is not buildable as drawn." },
  "STR-02": { name: "Storey within the one below", checks: "An upper storey does not extend beyond the storey below it.",
    why: "Overhanging floor has no storey beneath to align with.",
    impact: "Part of the upper floor has no supporting structure in this model." },
  "STR-03": { name: "Vertical connection spans consecutive storeys", checks: "Each staircase, ladder, elevator and utility shaft serves at least two existing storeys and stops at every storey in between.",
    why: "A connection that skips a storey cannot be used to reach it.",
    impact: "The storey it skips is not connected through it." },
  "STR-04": { name: "Vertical connection inside each storey", checks: "The connection's footprint lies fully inside every storey it serves.",
    why: "A connection outside a floor cannot be stepped onto from that floor.",
    impact: "The connection is unusable on that storey." },
  "STR-05": { name: "Vertical connection not blocked", checks: "No room overlaps the connection's footprint on any storey it serves.",
    why: "A room on top of a stair or ladder blocks it.",
    impact: "The connection cannot be used on that storey." },
  "STR-06": { name: "Access to the vertical connection", checks: "At least one side of the connection has clear floor on each storey.",
    threshold: (a) => `${m(a.minPassageWidth)} of clear floor beside one side`,
    why: "The crew need floor space to step on and off.",
    impact: "The connection is unreachable on that storey." },
  "STR-07": { name: "Vertical connections do not overlap", checks: "No two connections share footprint on a common storey.",
    why: "Two connections cannot occupy the same space.",
    impact: "The layout is not buildable as drawn." },
  "STR-08": { name: "Every storey has a stair or ladder", checks: "Each storey is served by a stair or ladder (lifts and shafts are not evacuation routes in this model).",
    why: "Evacuating an upper or lower storey needs a route that works without power.",
    impact: "The storey cannot be evacuated in this model." },
  "STR-09": { name: "Average floor loading", checks: "Equipment mass plus the occupied-floor allowance, over the storey's floor area.",
    threshold: (a) => `${a.safety.floorLoadLimitKgM2} kg/m² (occupied floor counted at ${a.safety.occupiedLoadKgM2} kg/m²)`,
    why: "A floor is designed for a load; exceeding it is a structural screening concern.",
    impact: "The estimated load on this storey exceeds the prototype screening limit." },
  "STR-10": { name: "Room floor loading", checks: "Equipment mass plus the occupied-floor allowance, over the room's footprint.",
    threshold: (a) => `${a.safety.roomLoadLimitKgM2} kg/m²`,
    why: "Mass concentrated in a small footprint loads the floor locally.",
    impact: "Local floor loading in that room exceeds the screening limit." },
  "STR-11": { name: "Load centred on the floor", checks: "Offset of the estimated mass centroid from the floor centre, as a ratio of the half-dimensions.",
    threshold: (a) => `ratio ${a.safety.loadEccentricityRatio}`,
    why: "Off-centre mass loads supports unevenly.",
    impact: "Some supports carry more than an even share of the estimated load." },
  "STR-12": { name: "Supports on the floor", checks: "Each configured support point lies on the floor footprint.",
    why: "A support outside the floor carries nothing.",
    impact: "The support grid is weaker than configured." },
  "STR-13": { name: "Support coverage", checks: "Distance from any floor point to the nearest support, and spacing between neighbouring supports.",
    threshold: (a) => `reach ${m(a.safety.maxSupportReachM)}, spacing ${m(a.safety.maxSupportSpacingM)}, sampled every ${m(a.safety.supportSampleM)}`,
    why: "Long unsupported spans deflect more under load.",
    impact: "Part of the floor may be unsupported in this screening." },
  "STR-14": { name: "Module junction", checks: "Width and span of each passage between modules.",
    threshold: (a) => `width at least ${m(a.safety.minJunctionWidthM)}, span at most ${m(a.safety.maxJunctionSpanM)}`,
    why: "Junctions are structural and pressure joints as well as walkways.",
    impact: "The junction is narrower or longer than the screening limits." },

  // ---- Modules ----
  "MOD-01": { name: "Module connected to the core", checks: "A traversable passage path exists from the module to the core module.",
    why: "A module that cannot be reached from the core cannot be evacuated through it.",
    impact: "Crew in this module are cut off from the core in this model." },
  "MOD-02": { name: "No single passage between module groups", checks: "Closing this passage would separate part of the module network (a bridge in the passage graph).",
    why: "One passage carrying all traffic between module groups is a single point of failure.",
    impact: "If it is closed or blocked, part of the habitat is cut off." },
  "MOD-03": { name: "Module geometry", checks: "Modules do not overlap, each pair of modules has at most one passage, passages do not overlap, and each passage has valid geometry (aligned centres, facing hulls, clear of exterior entrances).",
    why: "Invalid geometry makes passage and route calculations unreliable.",
    impact: "Results involving these modules are not meaningful until fixed." },

  // ---- Pressure ----
  "PRE-01": { name: "Module pressure boundary", checks: "A passage whose state is set to failed.",
    why: "A failed boundary keeps a leakage path open even when a module is isolated.",
    impact: "Pressure loss can spread across this junction." },
  "PRE-02": { name: "Airlock hatches", checks: "An airlock with both inner and outer hatches open.",
    why: "Both hatches open connect the pressurised volume directly to the exterior.",
    impact: "The pressure network vents through this airlock." },
  "PRE-03": { name: "Open junctions in one pressure group", checks: "A pressure group joined through more than one open junction.",
    why: "Each open junction is a path a pressure loss can travel along.",
    impact: "Isolating a breach needs several junctions closed." },

  // ---- Emergency comparison ----
  "RES-01": { name: "Simulated pressure breach", checks: "Compartments whose simulated pressure loss reaches the exposure threshold during the event.",
    threshold: (a) => `${a.safety.pressureExposureKPa} kPa loss over ${a.safety.eventMinutes} min`,
    why: "Shows how far a breach would reach before and after isolation.",
    impact: "Those compartments are exposed in the simulated breach." },
  "RES-02": { name: "Simulated fire", checks: "Rooms where simulated smoke reaches the exposure threshold, and crew without a route after the evacuation order.",
    threshold: (a) => `${a.safety.smokeExposureMgM3} mg/m³ over ${a.safety.eventMinutes} min`,
    why: "Shows where smoke spreads and whether the crew can still leave.",
    impact: "Smoke reaches these rooms in the simulation; any stranded crew had no route." },
  "RES-03": { name: "Simulated power loss", checks: "Life-support systems that stop when primary generation is offline, from the power model.",
    threshold: (a) => `${a.safety.powerHours} h on batteries`,
    why: "Shows which systems depend on primary power and how long the batteries last.",
    impact: "Those systems are unavailable in the simulated outage." },
};

export function rationaleFor(ruleId: string): RuleRationale | undefined {
  return RULE_RATIONALE[ruleId];
}

export function thresholdFor(ruleId: string, a: Assumptions = ASSUMPTIONS): string | undefined {
  return RULE_RATIONALE[ruleId]?.threshold?.(a);
}

// Evidence keys carry their unit as a suffix (loadKgM2, widthM, groupEstimateS). Only these suffixes are
// read; a key without one is shown without a unit.
const UNITS: [suffix: string, unit: string][] = [["KgM2", "kg/m²"], ["MgM3", "mg/m³"], ["KWh", "kWh"], ["KPa", "kPa"], ["M2", "m²"], ["M3", "m³"], ["Kg", "kg"], ["M", "m"], ["S", "s"]];

/** A readable label and unit for an evidence key: "loadKgM2" → { label: "Load", unit: "kg/m²" }. */
export function evidenceLabel(key: string): { label: string; unit?: string } {
  const hit = UNITS.find(([suffix]) => key.length > suffix.length && key.endsWith(suffix) && /[a-z0-9]/.test(key[key.length - suffix.length - 1]));
  const base = hit ? key.slice(0, -hit[0].length) : key;
  const words = base.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase();
  return { label: words.charAt(0).toUpperCase() + words.slice(1), unit: hit?.[1] };
}
