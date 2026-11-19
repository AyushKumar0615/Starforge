import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { round } from "../domain/geometry";
import type { HabitatScenario, HabitatZone } from "../domain/types";
import type { Evaluation } from "./constraints";
import { PRESETS, type Metrics, type Weights } from "./metrics";
import type { Move } from "./moves";
import type { Phase, SearchResult, Step } from "./search";

// EXPLANATIONS (ORBITAL 2.1, M4). Every number here is read from full evaluations of the layout
// before and after the step: real measurements, not estimates.

export const SUGGESTION_DISCLAIMER = "Suggested improvement under prototype assumptions. It is not a globally optimal, validated or certified layout.";

export type Delta = { key: string; label: string; unit: string; before: number | null; after: number | null; lowerIsBetter: boolean };
export type Recommendation = {
  id: string;
  index: number; // position in the sequence; each step assumes all earlier ones were applied
  phase: Phase;
  kind: Move["kind"];
  move: Move; // the exact change, re-applied and re-validated on the current layout before preview or apply
  zoneIds: string[];
  what: string;
  why: string;
  improves: Delta[];
  worsens: Delta[];
  assumptions: string[];
  makesRoomFor?: string[];
  before: Evaluation;
  after: Evaluation;
};

const fmt = (n: number) => String(round(n));
const zoneOf = (s: HabitatScenario, id: string) => s.zones.find((z) => z.id === id)!;

// Every quantity we compare, in a fixed order. Null = not available (e.g. no route).
export function measurements(e: Evaluation): Delta[] {
  const m: Metrics = e.metrics;
  const d = (key: string, label: string, unit: string, v: number | null, lowerIsBetter = true): Delta => ({ key, label, unit, before: v, after: v, lowerIsBetter });
  const out: Delta[] = [
    d("errors", "Errors", "", m.errors),
    d("warnings", "Warnings", "", m.warnings),
    d("score", "Layout score", "/100", e.audit.score, false),
    ...Object.entries(m.violationSizes).filter(([k]) => k !== "EGR-05").map(([k, v]) => d(`size:${k}`, `${k} size`, k.startsWith("GEO") || k === "EGR-02" ? "m²" : "", v)),
    d("evac:longest", "Longest evacuation walk", "m", m.evacuation.longestM),
    d("evac:mean", "Mean evacuation walk", "m", m.evacuation.meanM),
    d("evac:group", "Group evacuation estimate", "s", m.evacuation.groupEstimateS),
    d("evac:clear", "Zones with a clear route", "", m.evacuation.clear, false),
    d("evac:narrow", "Zones with a narrow route", "", m.evacuation.restricted),
    ...e.scenario.zones.map((z) => d(`route:${z.id}`, `${z.name} evacuation walk`, "m", e.egress.routes.find((r) => r.zoneId === z.id)?.distanceM ?? null)),
    d("walk:perCrew", "Daily walking per crew member", "m/day", m.circulation.perCrewMPerDay),
    ...m.circulation.pairs.map((p) => d(`walk:${p.a}-${p.b}`, `${p.a} ↔ ${p.b} distance`, "m", p.meanDistanceM)),
    d("space:wasted", "Wasted floor", "m²", m.space.wastedM2),
    d("space:usable", "Usable free floor", "m²", m.space.usableFreeM2, false),
    d("space:largest", "Largest free rectangle", "m²", m.space.largestFreeRectM2, false),
    d("space:regions", "Separate free regions", "", m.space.freeRegions),
    d("margin", "Noise/adjacency margin shortfall", "m", m.marginShortfallM),
  ];
  return out;
}

// Pair up before/after values and split into improved / worsened (|Δ| > 0.005; null counts as worst).
export function compare(before: Evaluation, after: Evaluation): { improves: Delta[]; worsens: Delta[] } {
  const b = new Map(measurements(before).map((x) => [x.key, x]));
  const all = new Map<string, Delta>();
  for (const x of measurements(after)) all.set(x.key, { ...x, before: b.get(x.key)?.before ?? null });
  for (const [k, x] of b) if (!all.has(k)) all.set(k, { ...x, after: null });
  const improves: Delta[] = [], worsens: Delta[] = [];
  for (const x of all.values()) {
    if (x.before === x.after) continue;
    // A rule size or a route that disappears/appears: null means "none" for sizes, "no route" for routes.
    const sizeKey = x.key.startsWith("size:");
    const bv = x.before ?? (sizeKey ? 0 : null), av = x.after ?? (sizeKey ? 0 : null);
    let better: boolean;
    if (bv === null || av === null) better = av !== null; // gaining a value (a route, an estimate) is better
    else if (Math.abs(av - bv) <= 0.005) continue;
    else better = x.lowerIsBetter ? av < bv : av > bv;
    (better ? improves : worsens).push({ ...x, before: sizeKey ? bv : x.before, after: sizeKey ? av : x.after });
  }
  return { improves, worsens };
}

const direction = (dx: number, dy: number) => [dy < 0 ? "north" : dy > 0 ? "south" : "", dx > 0 ? "east" : dx < 0 ? "west" : ""].filter(Boolean).join("-");

function describe(move: Move, before: HabitatScenario): string {
  if (move.kind === "swap") return `Swap ${zoneOf(before, move.zoneIds[0]).name} and ${zoneOf(before, move.zoneIds[1]).name}`;
  const z: HabitatZone = zoneOf(before, move.zoneId);
  if (move.kind === "move") {
    const dx = move.x - z.rect.x, dy = move.y - z.rect.y;
    const parts = [dx ? `x ${fmt(z.rect.x)} → ${fmt(move.x)}` : "", dy ? `y ${fmt(z.rect.y)} → ${fmt(move.y)}` : ""].filter(Boolean).join(", ");
    return `Move ${z.name} ${fmt(Math.hypot(dx, dy))} m ${direction(dx, dy)} (${parts})`;
  }
  if (move.kind === "rotate") return `Rotate ${z.name} 90° (${fmt(z.rect.width)} × ${fmt(z.rect.length)} m → ${fmt(z.rect.length)} × ${fmt(z.rect.width)} m)`;
  const along = move.door.side === "north" || move.door.side === "south" ? "from the left end" : "from the top end";
  if (z.door?.side === move.door.side) return `${z.name}: move the door along its ${move.door.side} side to ${fmt(move.door.offset)} m ${along}`;
  return `${z.name}: door ${z.door ? z.door.side : "not set (any side)"} → ${move.door.side}, centred ${fmt(move.door.offset)} m ${along}`;
}

function why(step: Step, improves: Delta[], worsens: Delta[], a: Assumptions, w: Weights): { text: string; assumptions: string[] } {
  const b = step.before, x = step.after;
  const ids = (e: Evaluation, sev: string) => new Map(e.audit.findings.filter((f) => f.severity === sev).map((f) => [f.id, f]));
  const fixed = (sev: string) => { const after = ids(x, sev); return [...ids(b, sev).values()].filter((f) => !after.has(f.id)); };
  const assumptionFor: Record<string, string> = {
    "NOISE-01": `noise separation ${a.noiseSeparation} m`, "ADJ-01": `neighbour distance ${a.adjacencyDistance} m`, "EGR-02": `exit keep-clear depth ${a.exitClearanceDepth} m`,
    "EGR-04": `minimum passage width ${a.minPassageWidth} m`, "CREW-01": `sleep area ${a.sleepAreaPerCrew} m² per crew`, "MISSION-01": `storage ${a.storageAreaPerCrewDay} m² per crew-day`,
    "EGR-06": `evacuation target ${a.evacuationTarget} s`,
  };
  const cite = (rules: string[]) => rules.filter((r) => assumptionFor[r]).map((r) => `${r}: ${assumptionFor[r]} (prototype assumption)`);

  if (step.makesRoomFor) {
    const names = step.makesRoomFor.map((id) => zoneOf(b.scenario, id).name).join(", ");
    const costs = worsens.length ? `Trade-offs: ${worsens.map((d) => `${d.label} ${d.before ?? "none"} → ${d.after ?? "none"}${d.unit && d.before !== null && d.after !== null ? " " + d.unit : ""}`).join("; ")}.` : "No measured trade-offs.";
    return { text: `Makes room so the next suggestion can fix an error involving ${names}. It passes every safety rule: no new or larger error, no evacuation route gets worse, and the longest evacuation walk does not get longer. ${costs}`, assumptions: [] };
  }
  if (step.phase === "explore") {
    return { text: "Exploration step for an alternative layout (seeded): accepted to reach a different arrangement. It passes every safety rule and adds no error or warning, but on its own it may be slightly less efficient.", assumptions: [] };
  }
  if (step.phase === "door") {
    const z = zoneOf(b.scenario, (step.move as { zoneId: string }).zoneId);
    const r = x.egress.routes.find((t) => t.zoneId === z.id);
    return { text: `${z.name} has no door, so its route assumed it could be left from any side. This is the door side with the best result that keeps every evacuation route at least as good (evacuation walk ${r ? fmt(r.distanceM) + " m" : "n/a"}).`, assumptions: [`door width ${a.doorWidth} m (prototype assumption)`] };
  }
  const errs = fixed("error"), warns = fixed("warning");
  if (errs.length) return { text: `Fixes ${errs.map((f) => f.title).join("; ")}.`, assumptions: cite(errs.map((f) => f.ruleId)) };
  if (warns.length) return { text: `Resolves ${warns.map((f) => f.title).join("; ")}.`, assumptions: cite(warns.map((f) => f.ruleId)) };
  const shrunk = improves.filter((d) => d.key.startsWith("size:"));
  if (step.phase === "repair" || shrunk.length) {
    const sizes = shrunk.map((d) => `${d.label} ${fmt(d.before!)} → ${fmt(d.after!)}${d.unit ? " " + d.unit : ""}`);
    return { text: `Reduces an existing ${step.phase === "repair" ? "error" : "warning"} (${sizes.join("; ")}) without creating a new one.`, assumptions: cite(shrunk.map((d) => d.key.slice(5))) };
  }
  // Efficiency: name the term with the largest gain, weighted by the preset the search used.
  const mb = b.metrics, ma = x.metrics;
  const E = (m: Metrics) => 0.5 * m.evacuation.longestM + 0.5 * m.evacuation.meanM;
  const rel = (p: number, q: number) => (p > 0 ? (p - q) / p : 0);
  const terms = [
    { g: w.e * rel(E(mb), E(ma)), text: `Shortens evacuation walking: longest ${fmt(mb.evacuation.longestM)} → ${fmt(ma.evacuation.longestM)} m, mean ${fmt(mb.evacuation.meanM)} → ${fmt(ma.evacuation.meanM)} m.`, as: [`walking speed ${a.walkingSpeed} m/s (prototype assumption)`] },
    { g: w.c * rel(mb.circulation.perCrewMPerDay, ma.circulation.perCrewMPerDay), text: `Shortens daily walking from ${fmt(mb.circulation.perCrewMPerDay)} to ${fmt(ma.circulation.perCrewMPerDay)} m per crew member per day.`, as: ["daily trip table (user-configurable assumption, not researched data)"] },
    { g: w.s * rel(mb.space.wastedM2, ma.space.wastedM2), text: `Recovers wasted floor: ${fmt(mb.space.wastedM2)} → ${fmt(ma.space.wastedM2)} m².`, as: [`minimum passage width ${a.minPassageWidth} m (prototype assumption)`] },
    { g: w.m * rel(mb.marginShortfallM, ma.marginShortfallM), text: `Gives noisy and quiet zones more room: margin shortfall ${fmt(mb.marginShortfallM)} → ${fmt(ma.marginShortfallM)} m.`, as: [`preferred margin ${a.marginFactor} × the noise/neighbour thresholds (prototype assumption)`] },
  ];
  const best = terms.reduce((p, q) => (q.g > p.g ? q : p));
  return { text: `${best.text} The safety rules are unchanged, and the longest evacuation walk did not get longer.`, assumptions: best.as };
}

export function explain(result: SearchResult, a: Assumptions = ASSUMPTIONS): Recommendation[] {
  const weights = PRESETS[result.preset].weights;
  return result.steps.map((step, index) => {
    const { improves, worsens } = compare(step.before, step.after);
    const w = why(step, improves, worsens, a, weights);
    const zoneIds = step.move.kind === "swap" ? [...step.move.zoneIds] : [step.move.zoneId];
    return {
      id: `${index}:${step.move.kind}:${zoneIds.join("+")}`, index, phase: step.phase, kind: step.move.kind, move: step.move, zoneIds,
      what: describe(step.move, step.before.scenario), why: w.text, improves, worsens, assumptions: w.assumptions,
      ...(step.makesRoomFor ? { makesRoomFor: step.makesRoomFor } : {}),
      before: step.before, after: step.after,
    };
  });
}
