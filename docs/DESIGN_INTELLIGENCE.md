# Design Intelligence (D1 + D2)

Multi-objective habitat generation and engineering comparison. Every number in this feature comes from an
existing HABITERRA engine; this module generates design variants, routes them through those engines, and
compares the results. All thresholds are prototype assumptions, not aerospace standards.

## 1. Architecture assessment (before implementation)

| Needed | Existing implementation reused | Gap filled |
|---|---|---|
| Room arrangement search | `optimize()` (`src/optimize/search.ts`): deterministic local search, lexicographic safety gate, presets, seeded exploration, work budget, cancellation | — |
| Layout metrics | `evaluateFull()` / `evaluate()` (`src/optimize/constraints.ts`, `metrics.ts`) | — |
| Rule audit, structural, pressure | `auditBuilding()` → `audit()`, `structuralSafety()`, `pressureSafety()` | — |
| Emergency resilience | `compareEmergency()` (`src/domain/resilience.ts`) | — |
| Power, water, battery | `habitatOf`, `initialState`, `advance`, `readings`, `nominalLoadKW` (`src/sim/lifeSupport.ts`) | — |
| Fingerprints, worker pattern | `evaluationKey()`, `EvaluationCache`, `OptimizerClient` | — |
| Variation beyond room placement | — | With a fixed hull, power, water and volume are identical for every layout, so the existing alternatives cannot show resource trade-offs. Added hull sizing, secondary exit and corridor packing (`src/design/transform.ts`). |
| Requirements, feasibility, objectives, Pareto, recommendation, explanations, UI, read-only preview, confirmed apply | — | `src/design/*`, `DesignPanel.tsx`, `DesignCharts.tsx`, `App.tsx` wiring |

Risks identified: duplicate safety calculations (avoided: `evaluate.ts` only calls engines and compares
thresholds); non-determinism from the search's wall-clock cutoff (avoided: budget-only); multi-storey and
modular projects (explicitly unsupported, like the optimizer's multi-storey case).

## 2. Data flow

```
DesignRequirements ──┐
current design ──────┼─► generateDesigns()  (worker)
                     │     1. withMission()                        crew / duration / height
                     │     2. footprint probe: envelopeLadder() → resize → arrange → evaluate, smallest feasible
                     │     3. pool: {available, intermediate, minimal} × {exits as is, +secondary}
                     │                × {scaled, corridor packing} × optimizer goal {safety, compact, balanced(seed)}
                     │        each: transform → optimize() → evaluateDesign()
                     │     4. strategies A–D pick the best distinct pool member by weighted normalized score
                     └─► GenerationResult (cloneable) ─► analyse(objectives, priority) ─► UI
```

## 3. Hard constraints

Evaluated by `evaluateDesign()`; each result has a status (`pass`, `fail`, `unavailable`, `not-set`), a detail
built from the measurement and the engine it came from.

| Id | Constraint | Source |
|---|---|---|
| rules | No layout rule errors (overlap, outside hull, blocked exit…; AREA-01 is covered by `volume`) | `auditBuilding()` |
| reach | Every room has an evacuation route | `analyseEgress()` |
| evacTime | Group evacuation ≤ limit (no estimate → unavailable) | egress group estimate |
| volume | Volume per crew ≥ minimum | audit metrics |
| zones | Required zone types present | zone list |
| structure | No structural-integrity errors | `structuralSafety()` |
| pressure | No pressure-integrity errors | `pressureSafety()` |
| separation | No NOISE-01 / ADJ-01 (only when enabled) | audit |
| power / water | Below the optional limits | `nominalLoadKW()`, life-support day |
| lifeSupport | No unsafe reading over a simulated day | `advance()` + `readings()` |

`feasible` = no `fail` and no `unavailable`.

## 4. Objectives, normalization and weights

See `OBJECTIVES` in `src/design/objectives.ts` (id, unit, direction, tolerance, source, description).
Tolerance = the precision of the source engine; differences within it are ties for dominance and for
"best value" highlighting.

Normalization (`normalize`): min–max per objective over the comparison set (candidates + current design),
direction-aware, 1 = best, 0 = worst. Missing values stay `null`. With no spread every present value is 1.

Weighted score (`weightedScore`): Σ wᵢ·nᵢ / Σ wᵢ over objectives that have a value; `coverage` reports the
share of weight that had data. `PRIORITY_WEIGHTS`:

| Priority | Weights |
|---|---|
| Safety-first | safety score 3, evacuation 3, exit redundancy 3, longest route 1, floor load 1, pressure 1 |
| Volume efficiency | wasted floor 3, daily walking 2, volume per crew 1, comfort 1, safety score 1 |
| Resource efficiency | power 3, energy 3, battery low 2, water 1 |
| Balanced | every objective 1 |

The same weights define strategies A–D (selection from the pool) and the recommendation.

## 5. Pareto analysis

`src/design/pareto.ts`. p dominates q on the selected objectives when, over the objectives both have data for,
p is never worse beyond tolerance and is better on at least one; no comparable objective → no dominance.
Infeasible designs are not on the frontier and never dominate feasible ones. Equal designs are reported as
equivalent and both keep frontier status. Each entry has a generated reason.

Recommendation (`analyse`): the feasible frontier candidate with the highest priority-weighted score (ties by
letter). No feasible candidate → no recommendation, with an explicit message. The current design is a
reference row: it shares the normalization scale but is not in the frontier; the panel says which candidates
dominate it.

## 6. Determinism, caching, cancellation

- Search: `deadlineMs = ∞`, fixed `workBudget` (600 000 per variant), seeded exploration only for the
  balanced goal (requirement seed). Same inputs → byte-identical `GenerationResult` (tested).
- Client cache key: `evaluationKey(layout, assumptions) + requirementsKey + budget`. Priority is not part of
  the key (it does not affect generation). LRU of 8 results.
- Cancel terminates the worker; the handler also honours an in-worker cancel message between evaluations.
- Worker failure (cannot start, crash, silent past the watchdog) → same generation in the page.

On the demo (12 m × 8 m, 7 rooms) a full run is about 40 optimizer searches and takes ~0.5 s in Node.

## 7. UI and integration

`DesignPanel` (Design Intelligence workspace, with a 1 → 2 → 3 stepper; the editing column is hidden there): requirements with source badges,
generate / cancel / regenerate (next seed) with progress, candidate cards (strategy, feasibility, Pareto status,
key metrics, top strength and weakness), comparison (table with raw values and constraint rows, Pareto scatter
with selectable axes, parallel-coordinates profile), explanation and selection.

Preview: `App` keeps `designPreview`; the 2D plan, 3D view and Mission-Control-derived props render
`designPreview.scenario` instead of the project, with the candidate's own findings. `updateProject`, undo
entries and undo/redo are blocked while previewing; leaving the Design Intelligence workspace, Escape, opening Mission Control or
loading a layout ends the preview. Apply confirms (listing hull, exits, crew/mission and room changes), keeps
the project id and name, clears undo, and stores the original for Restore. Save as new uses the existing
`persist()` with a new id.

## 8. Limitations

- Single-floor, single-module projects only.
- Room sizes, types and counts never change; requirements such as sleep area per crew depend on the rooms drawn.
- Corridor packing applies to rectangular hulls without locked rooms or extra doors.
- Water use depends almost only on crew size; resource objectives use the lumped life-support model.
- The design space is small and documented; this is decision support, not a global optimum.

## 9. Tests

`src/design/objectives.test.ts`, `pareto.test.ts`, `engine.test.ts`, `client.test.ts`, and a server-render check
in `src/App.test.tsx`. Preview, apply/restore and save-as-new were verified in the browser (see
`docs/UI_REGRESSION_CHECKLIST.md`, section Design Intelligence).
