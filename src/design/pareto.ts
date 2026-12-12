import { better, OBJECTIVE, type ObjectiveId, type RawValues } from "./objectives";

// PARETO ANALYSIS (Design Intelligence, D2). Pure.
// p DOMINATES q on a set of objectives when p is at least as good on every objective both have data for,
// and strictly better (beyond tolerance) on at least one. Rules:
// - objectives where either value is missing are not compared (never treated as 0); with no comparable
//   objective there is no dominance either way;
// - an infeasible design never dominates a feasible one, and infeasible designs are not on the frontier;
// - designs equal on every comparable objective are "equivalent": neither dominates, both keep their status.

export type ParetoItem = { id: string; feasible: boolean; values: RawValues };
export type ParetoStatus = "frontier" | "dominated" | "infeasible";
export type ParetoEntry = { id: string; status: ParetoStatus; dominatedBy: string[]; dominates: string[]; equivalentTo: string[]; reason: string };

export function compareOn(p: ParetoItem, q: ParetoItem, objectives: ObjectiveId[]) {
  const comparable: ObjectiveId[] = [], pBetter: ObjectiveId[] = [], qBetter: ObjectiveId[] = [];
  for (const id of objectives) {
    const o = OBJECTIVE[id];
    const pb = better(o, p.values[id], q.values[id]);
    if (pb === null) continue;
    comparable.push(id);
    if (pb) pBetter.push(id);
    else if (better(o, q.values[id], p.values[id])) qBetter.push(id);
  }
  return { comparable, pBetter, qBetter };
}

export function dominates(p: ParetoItem, q: ParetoItem, objectives: ObjectiveId[]): boolean {
  if (!p.feasible && q.feasible) return false;
  const c = compareOn(p, q, objectives);
  return c.comparable.length > 0 && c.qBetter.length === 0 && c.pBetter.length > 0;
}

const names = (ids: string[], label: (id: string) => string) => ids.map(label).join(", ");

export function paretoAnalysis(items: ParetoItem[], objectives: ObjectiveId[], label: (id: string) => string = (id) => id): Map<string, ParetoEntry> {
  const out = new Map<string, ParetoEntry>();
  const feasible = items.filter((i) => i.feasible);
  for (const item of items) {
    if (!item.feasible) {
      out.set(item.id, { id: item.id, status: "infeasible", dominatedBy: [], dominates: [], equivalentTo: [], reason: "Fails at least one hard constraint, so it is excluded from the frontier and cannot dominate a feasible design." });
      continue;
    }
    const dominatedBy = feasible.filter((o) => o !== item && dominates(o, item, objectives)).map((o) => o.id);
    const dom = feasible.filter((o) => o !== item && dominates(item, o, objectives)).map((o) => o.id);
    const equivalentTo = feasible.filter((o) => { if (o === item) return false; const c = compareOn(item, o, objectives); return c.comparable.length > 0 && !c.pBetter.length && !c.qBetter.length; }).map((o) => o.id);
    let reason: string;
    if (dominatedBy.length) {
      const d = feasible.find((o) => o.id === dominatedBy[0])!;
      const c = compareOn(d, item, objectives);
      reason = `${label(d.id)} is at least as good on every compared objective and better on ${c.pBetter.map((id) => OBJECTIVE[id].short.toLowerCase()).join(", ")}.`;
    } else if (feasible.length === 1) reason = "The only feasible design, so nothing can dominate it.";
    else {
      const wins = feasible.filter((o) => o !== item).map((o) => ({ o, c: compareOn(item, o, objectives) })).filter(({ c }) => c.pBetter.length);
      const edge = [...new Set(wins.flatMap(({ c }) => c.pBetter))].map((id) => OBJECTIVE[id].short.toLowerCase());
      reason = edge.length ? `No feasible design is at least as good on every objective: it leads on ${edge.join(", ")} against at least one alternative.` : "No feasible design is better on any compared objective.";
      if (equivalentTo.length) reason += ` Equivalent to ${names(equivalentTo, label)} on all compared objectives.`;
    }
    out.set(item.id, { id: item.id, status: dominatedBy.length ? "dominated" : "frontier", dominatedBy, dominates: dom, equivalentTo, reason });
  }
  return out;
}
