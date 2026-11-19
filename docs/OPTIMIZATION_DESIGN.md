# ORBITAL 2.1 — Habitat Optimization: Design Proposal

Status: **approved 2026-11-19, implementation in progress** (milestone progress in §11). Date: 2026-11-19.
Scope: design only. Nothing in this document changes current behaviour.

---

## 0. What exists today (findings from the code review)

| Area | Current implementation | What it means for optimization |
|---|---|---|
| Data model (`domain/types.ts`) | Rectangular habitat in metres. Zones are axis-aligned rectangles with an optional door `{ side, offset }`. Exactly one exit. | The search space is discrete and small per zone: position on the 0.5 m grid, door side and offset, and orientation (swap width and length). |
| Rules (`domain/audit.ts`) | 14 rules in 5 categories (GEO, AREA, REQ, CREW, MISSION, ADJ, NOISE, EGR-01…06). Pure and deterministic. | Can be reused unchanged as the final judge of every candidate. |
| Score | Each category starts at its maximum (25/20/15/15/25), loses 15 per error and 5 per warning, and stops at 0. | **Unsuitable as an optimization target** (see §4.1). Keep it for display only. |
| Evacuation engine (`domain/egress.ts`) | Zones drawn onto a 0.5 m grid; Dijkstra from the exit in two passes (1 m-wide floor, then any floor). About 3–4 ms at 60 m with 200 zones. | Reused unchanged. One run gives the distance from the exit to **every** cell, a "distance field" that can score many candidate door positions without re-running. |
| Placement (`scenarioOps.addZone`) | Greedy search: wall positions first, then a route check per candidate, with a work budget based on grid size. | Already a tiny optimizer. Phase 2.1 generalizes it and should eventually replace it, so there is one placement engine. |
| Undo (`undo.ts`) | Stores the inverse of delete, add and move/resize, one zone at a time. | "Apply recommendation" needs one new kind that restores several zones in a single step. |
| Persistence / transfer | Schema v1, optional fields only, nothing ever overwritten, records that fail validation are kept. | Alternatives must be **new** layouts (new id); the original is never touched. |
| Tests | 63 Vitest tests covering domain, persistence, transfer, undo and performance. | The optimizer stays pure and testable the same way. |

---

## 1. Proposed architecture

```
UI (React)
  OptimizePanel ─ preview overlay on HabitatCanvas ─ AlternativesCompare
        │  postMessage(scenario, options)          ▲ progress / results
        ▼                                           │
Web Worker  src/optimize/worker.ts   (thin: runs optimize() off the main thread, supports cancel)
        │
Pure domain  src/optimize/*.ts   (no React, no DOM, fully unit-tested)
  metrics.ts      evaluate(scenario) → Metrics   (calls audit() and analyseEgress(), adds space/circulation metrics)
  constraints.ts  isAcceptable(before, after) → { ok, violated[] }   (hard rules, §4.2)
  moves.ts        candidate moves for one zone (move, door, rotate, swap), in a fixed order
  search.ts       local search plus seeded annealing, time and work budgets
  explain.ts      Recommendation records (what / why / improves / worsens / before-after)
  prng.ts         small seeded random generator (about 10 lines, for repeatable results)
```

- **Keep:** `audit()`, `analyseEgress()`, the assumptions file, the validation, and the storage and file format. The optimizer *calls* these and changes none of them.
- **Output:** the optimizer returns **proposals**, never a changed scenario in place. The UI decides whether to preview, apply (as a working-copy edit that can be undone), or open the result as a new unsaved layout.
- **Data model (additive, optional):** `HabitatZone.locked?: boolean` lets the user pin zones the optimizer must not move. Old files stay valid.

---

## 2. Algorithm and why

**Recommendation: deterministic local search with a strict acceptance gate, plus optional seeded simulated annealing for alternatives.**

1. **Repair pass.** If the layout has errors (overlap, a zone outside the habitat, a blocked door, an obstructed exit, no route), first look for single moves that remove an error without adding a new one. Safety fixes are recommended before any efficiency suggestion.
2. **Improvement pass (best improvement, step by step).**
   - Each round, generate candidate moves for every unlocked zone (§2.1).
   - Rank them with a cheap estimate (§6), then fully evaluate the top K (default 24) with `audit()` and `analyseEgress()`.
   - Accept the best candidate that passes the acceptance gate (§4.2) and improves the objective by more than the reporting threshold.
   - Each accepted move is one **recommendation**.
   - Stop when no move improves the layout, or the time or work budget runs out.
3. **Alternatives.**
   - Run the same search with different goal presets (§3.3), plus a seeded simulated-annealing variant. Annealing sometimes accepts a worse step early on, which lets the search escape a local optimum and produce genuinely different layouts.
   - The same seed always gives the same result. "Generate another" means seed + 1.

### 2.1 Move set (all moves stay on the 0.5 m grid and keep zone sizes)
- **Move:** shift a zone by ±0.5…±3 m along x/y, or to spots along a wall or against a neighbour (the current `addZone` wall-first idea).
- **Door:** each of 4 sides at its centre, plus up to 2 offsets along that side. This is very cheap and often the biggest win.
- **Rotate:** swap width and length, keeping the area.
- **Swap:** exchange the positions of two zones that fit (same or smaller footprint), keeping each zone's door side relative to the zone.
- Resizing and changes to zone type, crew, habitat or exit are **not** in the move set (§4.3).

### 2.2 Why not something else

| Option | Verdict |
|---|---|
| Optimizing the 0–100 score directly | Rejected: flat regions, stops at 0, gameable (§4.1). |
| Genetic algorithm | Heavier, needs many full evaluations, and its results are hard to explain as single steps. No benefit at 7–200 zones. |
| Exact solver (MILP or constraint programming) | Needs a dependency or a big custom model. Rules like routes and bottlenecks are graph-based, not linear. Ruled out by the no-unnecessary-dependencies requirement. |
| Exhaustive search | Infeasible: 200 zones × hundreds of positions. |
| Machine learning or an LLM | Neither deterministic nor explainable, and it breaks the local-only, no-AI-safety-decisions principle (D-003). |

Local search matches the product: **every accepted step is a single explainable change**, and it is deterministic as long as ties are broken by zone id and move order.

---

## 3. Objective function and scoring

### 3.1 Lexicographic objective (no trading safety for convenience)

Candidates are compared level by level; a later level matters only when the earlier ones are equal:

| Level | Quantity (lower is better) | Notes |
|---|---|---|
| **L0 (gate)** | Must pass the hard constraints in §4.2 | Not a number to trade, a yes/no filter. |
| **L1** | Error count, then the *size* of errors: overlap m², out-of-bounds m², exit-clearance intrusion m² | The size gives the repair pass something to measure. Today a 0.25 m² overlap and a 6 m² overlap cost the same 15 points. |
| **L2** | Weighted warning count, then warning *size*: metres short of the noise gap, adjacency gap, sleep and storage area deficit, narrow-route cell count, group-estimate overshoot | Same idea: progress on a warning counts even before it is fully fixed. |
| **L3** | Efficiency cost **J** (§3.2) | Only decides between candidates that are equal on L0–L2. |

A move that removes a warning but lengthens walking is accepted. A move that shortens walking but adds any warning is not. That is requirement 4, built into the ordering.

### 3.2 Efficiency cost J (normalized, so the weights are readable)

`J = wE·E/E₀ + wC·C/C₀ + wS·S/S₀ + wM·M/M₀`, where ₀ marks the value for the starting layout, so every term starts at 1.0.

| Term | Definition | Source |
|---|---|---|
| **E: evacuation** | 0.5 × longest route + 0.5 × mean route distance (m) | `analyseEgress` (existing) |
| **C: daily circulation** | Σ over zone-type pairs of *trips per day* × walking distance from door to the nearest door of the other type | New. One multi-source Dijkstra per zone type (≤ 7 runs), not one per zone. **The trip table is a new prototype assumption** (§4.4). |
| **S: wasted space** | m² of free floor that is unusable: (a) floor no 1 m person can reach from the exit; (b) narrow slivers (free but not "wide") that no route uses | New, computed from the existing grid. |
| **M: noise and adjacency margin** | Σ of max(0, 1.25 × threshold − gap) | Encourages a safety margin instead of sitting exactly at the threshold. |

Default weights (wE, wC, wS, wM) come from the preset:
- **Safety-first:** (0.6, 0.1, 0.1, 0.2)
- **Efficient circulation:** (0.2, 0.6, 0.1, 0.1)
- **Compact:** (0.2, 0.2, 0.5, 0.1)
- **Balanced:** (0.3, 0.3, 0.2, 0.2)

### 3.3 Reporting threshold
Ignore improvements smaller than the grid can resolve. A recommendation must improve L1 or L2, or reduce J by ≥ 2 % **and** shorten some distance by ≥ 0.5 m (or recover ≥ 0.5 m² of wasted space). This avoids "move 0.5 m for 0.1 % better" noise caused by grid rounding.

### 3.4 Space-utilization metrics (also shown on their own)
- Occupied area ÷ floor area.
- Usable free area: floor that is "wide" and reachable.
- Wasted area: unreachable pockets plus unused slivers.
- Number of separate free regions.
- Largest free rectangle (for future zones).
- Circulation share: the fraction of free floor that routes actually use.

---

## 4. Constraints, trade-offs, and engineering mistakes to avoid

### 4.1 Mistakes to design against
1. **Optimizing the displayed score.** It stops at 0 per category: once egress is at 0, adding more egress errors costs nothing. Deleting a zone removes its errors in exchange for one −5 REQ-01 warning. **Mitigations:** the zone set is fixed (no add or delete moves); use the lexicographic objective in §3.1; the score is reported, never optimized.
2. **Goodhart effect on evacuation distance.** Minimizing distance pulls every zone toward the exit and clogs its approach. **Mitigations:** the exit keep-clear area and "no route may become narrow" are hard gates, and the queue part of the group estimate counts in L2.
3. **Claiming "optimal".** Local search finds *improvements* from a starting point, not a global optimum. The UI must say "suggested improvement", never "optimal layout".
4. **Hidden randomness.** Map ordering, floating-point ties and `Math.random` would make results unrepeatable. **Mitigations:** a seeded random generator, a fixed move order, and ties broken by (zone id, move kind, x, y).
5. **Grid artifacts.** 0.5 m rounding creates plateaus and flip-flopping. **Mitigations:** the thresholds in §3.3, and stopping when a move would undo a previous one.
6. **Amplifying invented thresholds.** The optimizer pushes hard on whatever the assumptions say. Every recommendation names the assumption that drives it, for example "noise gap target 2.0 m (prototype assumption)".
7. **Zones without doors** (older layouts) can exit from any side, which is unrealistically easy. The optimizer **first recommends doors** for them, as separate recommendations. Moves involving a doorless zone are scored as if the suggested door were applied.
8. **An infeasible start.** If no repair move exists (for example, the habitat is too small for the zones), say so plainly instead of returning nothing silently.
9. **Distance vs adjacency conflict.** Short daily trips pull food next to hygiene and exercise next to sleep, which the rules forbid. The lexicographic order settles it: the rules win, and the explanation says so.
10. **Main-thread freezes** at 200 zones. Run it in a Web Worker with a budget and a cancel button (§6).

### 4.2 Hard constraints (the acceptance gate; any failure rejects the candidate)
- No new error of any rule, and no larger error size.
- No zone's route status gets worse (clear → narrow, or reachable → none). No door becomes blocked.
- Exit keep-clear area untouched. Every zone fully inside the habitat.
- Locked zones, zone sizes, zone types, crew, mission, habitat and exit unchanged.
- The result must pass `scenarioProblems()` validation, so applying it can never produce an unloadable layout.

### 4.3 Out of scope for 2.1 (deliberately)
Resizing zones (it changes CREW and MISSION results and the user's intent), adding or removing zones, moving the exit, multi-exit layouts, non-rectangular habitats, and 3D.

### 4.4 New assumptions this would introduce (to be labelled like the others)
- **Daily trip table:** proposed defaults, trips per crew member per day:

  | Trip | Per day |
  |---|---|
  | sleep ↔ hygiene | 3 |
  | sleep ↔ food | 3 |
  | food ↔ work | 2 |
  | work ↔ storage | 2 |
  | sleep ↔ exercise | 1 |
  | work ↔ medical | 0.2 |

  These are a team guess, **not** human-factors data, and must be editable.
- Preset weights (§3.2), reporting thresholds (§3.3), the 1.25 × margin factor and the top-K of 24.

---

## 5. UI/UX proposal

1. **Entry:** an **Optimize** button next to "Run habitat audit". It opens an *Optimization* tab in the right panel, beside the audit.
2. **Setup:**
   - Goal preset: Safety-first, Efficient circulation, Compact or Balanced.
   - Allowed moves (checkboxes): Move, Door, Rotate, Swap.
   - "Locked zones" shown as a count, with lock toggles in the zone inspector and a 🔒 badge on the canvas.
   - Time budget: Quick 1 s, Thorough 5 s.
   - Then **Find improvements**.
3. **Running:** a progress bar showing candidates evaluated, best improvement so far, and a **Cancel** button. Editing is still possible, and editing marks the results as stale.
4. **Recommendation list** (ordered: safety repairs → door changes → moves). Each card shows:
   - **What changes:** "Move Exercise 2.0 m east; door north → west."
   - **Why:** the rule or metric that drives it and its assumption, for example "NOISE-01: Exercise is 0.0 m from Lab / work; target 2.0 m (prototype assumption)".
   - **Improves:** before → after rows, such as noise gap 0.0 → 2.0 m, longest walk 10.3 → 9.1 m, wasted space 3.5 → 1.0 m².
   - **Could get worse:** every metric that worsens even slightly, for example "Galley route +0.6 m". If there are none, it says so.
   - Buttons: **Preview** (toggle), **Apply**, **Dismiss**.
5. **Preview on the canvas:** the zone's new position drawn as a dashed "ghost", an arrow from old to new, new routes drawn over old ones (old routes faded), and changed findings highlighted. Nothing is written until **Apply**.
6. **Apply:** changes only the working copy, as one undo step (Cmd+Z reverts the whole recommendation), and marks the layout "Unsaved changes". Saved layouts are never overwritten. *Apply all* applies them in order as one undo step.
7. **Alternatives tab:** up to 4 generated layouts (one per preset, plus "another" from a new seed). Each has a small plan thumbnail, and a comparison table with columns Current / A / B / C / D and rows:
   - score, errors, warnings
   - longest walk, mean evacuation distance, group estimate
   - daily circulation (m/day)
   - wasted space (m²), usable free area
   - zones moved, doors changed

   Actions: **Preview**, **Open as new layout** (copy named "… (Balanced alternative)", unsaved). The existing *Compare* dialog works on alternatives once they are saved.
8. **Space overlay toggle:** unreachable pockets shaded red and unused slivers amber, with m² totals in the legend.
9. **Honesty text:** "Suggestions are local improvements under prototype assumptions, not an optimal or certified design."

---

## 6. Performance considerations

| Quantity | Measured or estimated |
|---|---|
| `analyseEgress` at 60 m / 200 zones | 3–4 ms (measured) |
| Full `audit` at 60 m / 200 zones | 6–8 ms (measured) |
| Circulation metric (≤ 7 multi-source Dijkstras) | ≈ 7 × 3 ms ≈ 20 ms (estimate) |
| **Full evaluation per candidate at the limit** | **≈ 30 ms** → about 30 candidates per second |
| Demo-size full evaluation | < 1 ms → thousands per second |

At the limit, full evaluation of every candidate is impossible. 200 zones × ~40 moves = 8,000 candidates would take about 4 minutes per round. So:

1. **Two-stage evaluation.**
   - **Stage 1** is cheap: reuse the current exit distance field and door-cell distances. Check overlap, bounds and keep-clear for the moved zone only, using an occupancy grid; check noise and adjacency gaps for the moved zone against its neighbours.
   - **Stage 2** fully evaluates only the top K = 24 per round, which is under 1 s at the limit.
   - Stage 1 is only a ranking estimate. **Every accepted move passes the full exact evaluation.**
2. **Neighbourhood limits.** Only zones that touch a finding, or the top 20 % by contribution to J, generate moves in a round. Swaps only between zones with similar footprints (area within ±25 %).
3. **Budgets.** Wall-clock budget (1 s / 5 s), plus a deterministic **work budget** (number of evaluations). The work budget decides the result, so results don't depend on machine speed. The wall clock only cuts the run short and labels it "partial".
4. **Web Worker.** Native Vite worker, no dependency. The scenario is copied in and results copied back; cancel by message, checked between candidates. The main thread renders only progress.
5. **Caching.** Evaluations are cached by a hash of the moved zones' rectangles and doors, so swaps and undone moves aren't recomputed.
6. **Targets to verify:**
   - Demo: recommendations in < 300 ms.
   - 60 m / 200 zones: first recommendation within 1 s; the UI stays responsive (main thread < 16 ms per frame) throughout.

---

## 7. Test strategy

**Unit (Vitest, pure functions):**
- Metrics:
  - Wasted space on hand-made grids: a sealed pocket, a 0.5 m sliver, open floor = 0.
  - Circulation distance compared with hand-calculated examples, like the Phase 1 QA.
  - Normalization: J = 1.0 at the start.
- Constraint gate:
  - Rejects moves that create overlap, leave the habitat, enter the exit clearance, block a door, turn a route narrow, or move a locked zone.
  - Accepts a pure door-improvement move.
- Moves: all on the grid, inside the habitat, sizes unchanged; candidate list in a fixed order (snapshot).
- **Invariants (property tests over generated layouts):**
  - The optimizer never increases errors or warnings, never worsens any route status, never mutates its input (frozen object), and always returns layouts that pass `scenarioProblems()`.
  - Applying all recommendations gives exactly the scenario reported as the result.
- **Determinism:** same scenario + options + seed → deep-equal output, including recommendation order. A different seed changes only the annealing alternatives.
- **Golden cases:**
  - Demo layout: the repair pass fixes the overlap and the exit obstruction.
  - An already-good layout gets "no changes recommended", not churn.
  - An infeasible layout returns a clear "no feasible repair" message.
- Explanations:
  - Every field is non-empty.
  - Each before/after value equals a fresh `audit()` and `evaluate()` of the previewed scenario.
  - "Could get worse" lists every metric that worsened, checked by recomputing all metrics.
- Performance: demo < 300 ms; 60 m / 200 zones gives a first recommendation within budget.

**Integration:**
- Undo: Apply then Cmd+Z restores the exact zones.
- Persistence: a layout with `locked` round-trips through save, export and import, and older files still load.

**Browser:**
- Preview overlay, apply/undo, cancel mid-run, stale marking after an edit.
- *Open as new layout* never changes the original saved layout (checked against stored data).

**Human (cannot be automated):** whether the explanations make sense to a judge, and whether the trip-table defaults are acceptable.

---

## 8. Implementation milestones (each ends with tests + build + a local commit)

| # | Milestone | Done when |
|---|---|---|
| M1 | **Metrics:** `evaluate()` with E, C, S, M and error/warning sizes; space-utilization numbers; trip table in `assumptions.ts` | Hand-calculated tests pass; no UI |
| M2 | **Constraint gate + move generator** | Gate tests and invariant tests pass |
| M3 | **Search:** repair pass, then improvement pass; deterministic; work budget | Determinism, golden-case and invariant tests pass |
| M4 | **Explanations:** recommendation records with before/after and worse-off lists | Explanation consistency tests pass |
| M5 | **Worker + performance:** off-main-thread run, cancel, two-stage evaluation, caching | Benchmarks at 60 m / 200 zones meet the targets in §6 |
| M6 | **UI: recommendations** (panel, preview overlay, apply as one undo step, dismiss, stale state, zone lock) | Browser checks pass; undo restores exactly |
| M7 | **UI: alternatives** (presets + seeded annealing, comparison table, open as new layout) | Original never changes (verified) |
| M8 | **Space overlay, docs (RULE_ENGINE, ARCHITECTURE, README, TEST_PLAN, DECISIONS), QA pass** | QA report like Phase 1 |

Rough size: about 900–1,300 lines of domain code plus tests, and 400–600 lines of UI. No new dependencies.

---

## 9. Approved decisions (2026-11-19)

1. **Daily walking (term C) is included.**
   - A daily-trip table (trips per crew member per day, between zone types) ships with defaults in `assumptions.ts`.
   - Each layout may carry its own edited copy (`HabitatScenario.dailyTrips`, optional), so a saved or exported layout reproduces its results.
   - Every frequency is labelled a **user-configurable assumption, not a researched fact**, and is editable in the UI.
2. **Zone locks persist:** `HabitatZone.locked` (optional) is saved, exported and imported. The optimizer never moves, rotates, swaps, re-doors or deletes a locked zone.
3. **Doorless zones:** door suggestions appear as normal recommendations. Each needs Preview, then Apply or Reject.
4. **Swaps and 90° rotations are in 2.1.** Every transformation gets dedicated tests.
5. **Budget:** deterministic operation-count limit by default, sized for about 5 s at the 200-zone limit, plus a hard 5 s wall-clock safety cutoff. Results are labelled **complete** (search converged) or **partial** (a budget was hit). Cancel is always available.
6. **Add-zone placement stays as it is.** Integration with the optimizer is deferred to 2.2.

Also: safety constraints are hard gates, never weights. Evacuation is never traded for daily walking. Before/after values are real measurements from a fresh evaluation. The original layout is preserved, and nothing is applied without explicit approval. The UI always says "suggested improvement", never "optimal".

## 10. Limitations of the proposal itself

- Results are local improvements under invented prototype thresholds and trip counts. They are **not** optimal, validated by human-factors studies, or certified.
- At the 200-zone limit the search is partial within a few seconds. It will find good single moves, not a redesigned habitat.
- Grid resolution (0.5 m) limits how finely distances can be improved; gains under about 0.5 m are not reported.
- Daily circulation uses nearest-door distances and ignores time of day, crew schedules and how many people share a corridor.
- Explanations describe *which* metrics changed, not *why* a person would prefer the result. Usability needs human review.

## 11. Milestone progress

| Milestone | Status |
|---|---|
| M1 Metrics | **done** (2026-11-19). `src/optimize/metrics.ts`: `evaluate()` (violation sizes from audit evidence, E, C, S, M) and `efficiencyCost()` with 4 presets. Engine grid helpers exported from `egress.ts` with no behaviour change. `dailyTrips` and `locked` fields added (optional; schema v1). 17 tests. `evaluate()` 0.3 ms (demo) / 18.5 ms (60 m, 200 zones). |
| M2 Constraint gate + moves | **done**. `moves.ts`: move, door, 90° rotate (about the centre; the door turns with the zone), swap (centres exchanged; ±25 % footprint), fixed generation order, locked zones excluded. `constraints.ts`: `evaluateFull()` and the hard `gate()`. 25 tests. |
| M3 Search | **done**. `search.ts`:
- **Order:** repair (including a two-step "make room, then repair" lookahead), then door suggestions for doorless zones, then improvements (warnings first, then efficiency under the strict evacuation gate).
- **Deterministic:** fixed candidate order, no cycling back to an earlier state.
- **Budget:** cell-weighted work budget (default 3 M ≈ 208 evaluations at 60 m), plus a 5 s cutoff and cancel; status is complete / partial-budget / partial-time / cancelled.
- **Large layouts:** focus capped at 40 zones; swap partners limited to the 8 nearest similar-size zones.
- **Tests:** 14 search tests, including invariants on 12 random layouts. |
| M4 Explanations | **done**. `explain.ts`: one record per step with what / why / improves / could get worse / assumptions. Every value is measured from full evaluations. `SUGGESTION_DISCLAIMER`. 9 tests. Repair preference refined: remove an error, then make room, then shrink. |
| Review fixes (after M4) | **done**:
- `SearchResult.preset` is stored, and `explain()` reads its weights, so the reason always matches the goal searched for.
- Make-room text states the exact safety guarantee and lists every trade-off.
- Regression tests cover repair order and that no step reintroduces an error. The repair-order test was checked to fail against the old order. |
| M5 Worker + performance | **done**:
- **Worker protocol:** `protocol.ts` (pure handler), `worker.ts` (thin Web Worker), `client.ts` (`OptimizerClient`).
- **Runs:** one run at a time; run IDs drop messages from older runs; `isStale()` compares layout keys; cancel terminates the worker and keeps the steps already received; progress and step streaming.
- **Failures:** watchdog. If the worker cannot start, crashes, goes silent or cannot receive the layout, the search runs in the page with a 500 k budget and says so. An optimizer error is reported as failed.
- **Cache:** `cache.ts`, keyed on every input that affects an evaluation plus an assumptions fingerprint; scoped to the starting layout; fill-then-stop at 1 M cells. Work is counted for cache hits, so results never change.
- **Engine:** `Grid` is plain data now (`cellRect`/`cellCentre` are functions). The audit can reuse a precomputed route analysis (one engine run per evaluation). `routeCells` is a byte array.
- **Tests:** 17 new. |
| M6 UI: recommendations | **done**.
- **Panel:** `OptimizePanel` (setup, progress/cancel, grouped cards, preview/apply/reject/restore, stale banner, comparison with thumbnails, measured/estimate labels, editable trip table), plus a lock toggle and 🔒 badge.
- **Apply logic:** `apply.ts` (`checkRecommendation` re-validates on the current layout; `historyView` / `pushApplied` decide staleness, so undo makes a suggestion pending again and a manual edit makes all of them stale).
- **Undo:** `undo.ts` gains a multi-zone snapshot step and **redo**.
- **Canvas:** ghosts, arrows, proposed doors and routes.
- **Tests:** 11 new. |
| Audit fixes (before M7) | **done**: panels stay mounted across tab switches (no lost results or cancelled searches); shared `round`/`distance` helpers; memoized route table; manual UI regression checklist; 2 server-render regression tests. |
| M7 Alternatives | **done (browser checks partial)**:
- **Domain:** seeded exploration (`prng.ts`, `explore` option; exploration steps pass the strict gate and add no error or warning); `alternatives.ts` (preset and seeded specs, diff, dedupe, `checkAlternative`, `asNewLayout`, shared `COMPARE_ROWS`, `bestIndex`).
- **Worker and UI:** a worker `alternatives` request with per-alternative progress, streaming, cancel and fallback; `AlternativesView` sub-tab (cards, preview, open as new unsaved layout, remove, comparison with the best value marked, maximum 4).
- **Tests:** 18 new (181 total).
- **Browser so far:** generate, de-duplicate, remove, generate a seeded variant, preview (desktop).
- **Not yet checked:** "Open as new layout" in the browser, mobile layout, human run. |
