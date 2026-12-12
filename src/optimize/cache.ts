import { optimizationContext } from "./moduleContext";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import type { HabitatScenario } from "../domain/types";
import { evaluateFull, type Evaluation } from "./constraints";

// EVALUATION CACHE (ORBITAL 2.1, M5).
// Safe invalidation: the key contains EVERY input that affects an evaluation: assumptions, crew,
// mission, habitat, exits, all zone fields (incl. names, which appear in finding titles), and the
// trip table. Any change is a different key, so a stale evaluation can never be returned.
// Bounded by the total number of grid cells held (≈ memory), evicting the least recently used.

const assumptionPrints = new WeakMap<object, string>();
const fingerprint = (a: Assumptions) => {
  let p = assumptionPrints.get(a);
  if (p === undefined) assumptionPrints.set(a, (p = JSON.stringify(a, (_k, v) => (v === Infinity ? "Infinity" : v))));
  return p;
};

export function evaluationKey(s: HabitatScenario, a: Assumptions = ASSUMPTIONS): string {
  return fingerprint(a) + "\u0000" + JSON.stringify([s.crewSize, s.missionDurationDays, s.habitat, s.exits, s.zones, s.dailyTrips ?? null, s.hull ?? null, ...(optimizationContext(s) ? [optimizationContext(s)] : [])]);
}

// Policy (measured ≈ 80 bytes per grid cell per evaluation, ≈ 1.2 MB at 60 m with 200 zones):
// - scoped to one starting layout: beginRun() with a different baseline key clears the cache, because
//   evaluations derived from another layout are almost never reused;
// - within that scope it fills up to maxCells and then stops adding (no eviction). A repeated run or an
//   alternative preset revisits the baseline and early rounds first, so keeping the first entries avoids
//   the thrashing that least-recently-used eviction showed when a run is larger than the cache.
export class EvaluationCache {
  private map = new Map<string, Evaluation>();
  private cells = 0;
  private scope: string | null = null;
  hits = 0;
  misses = 0;
  constructor(readonly maxCells = 1_000_000) {} // ≈ 80 MB worst case; ≈ 69 evaluations at 60 m, ≈ 2 600 on the demo

  get size() { return this.map.size; }

  beginRun(baselineKey: string) {
    if (baselineKey !== this.scope) { this.clear(); this.scope = baselineKey; }
  }

  evaluate(s: HabitatScenario, a: Assumptions = ASSUMPTIONS): Evaluation {
    const key = evaluationKey(s, a);
    const hit = this.map.get(key);
    if (hit) {
      this.hits++;
      // Same geometry and settings, but return the caller's own scenario object (id, name, dates).
      return hit.scenario === s ? hit : { ...hit, scenario: s };
    }
    this.misses++;
    const e = evaluateFull(s, a);
    const cells = Math.max(1, e.egress.grid.N);
    if (this.cells + cells <= this.maxCells) { this.map.set(key, e); this.cells += cells; }
    return e;
  }

  clear() { this.map.clear(); this.cells = 0; this.scope = null; }
}
