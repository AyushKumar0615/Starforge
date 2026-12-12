# Architecture

## 1. Recommended architecture

A local-first single-page application:

`React UI → Application state → Domain services → Rule engine`

Persistence is handled by a small repository adapter over browser localStorage.

## 2. Suggested structure

```text
src/
  app/
    App.tsx
    routes.tsx                 # optional; avoid routing if one page is enough
  components/
    layout/
    editor/
    zones/
    results/
    comparison/
    common/
  features/
    scenario/
    habitat-editor/
    audit/
    saved-layouts/
  domain/
    types.ts
    geometry.ts
    rules/
      bounds.ts
      overlap.ts
      area.ts
      adjacency.ts
      noise.ts
      egress.ts
      index.ts
    scoring.ts
    recommendations.ts
  services/
    layoutRepository.ts
  data/
    defaults.ts
  test/
```

Adjust structure to repository size; do not create empty abstractions.

## 3. Domain separation

- UI components render state and collect user actions.
- Editor operations update scenario/layout state.
- Pure domain functions calculate geometry, checks, score, and recommendations.
- Persistence adapter serializes and validates saved scenarios.
- No network/backend required for MVP.

## 4. Coordinate model

Use logical habitat units (for example metres) for all domain geometry. SVG viewBox or a single transform maps logical units to screen coordinates. Never mix CSS pixels with domain dimensions inside rule-engine functions.

Represent each rectangular zone as `{ x, y, width, length }`. Define whether x/y indicate the top-left corner and document the convention.

## 5. Rule-engine interface

Input: validated `HabitatScenario` and `HabitatLayout`.

Output:
- `findings[]`: rule ID, severity, title, explanation, affected zone IDs, evidence, recommendation.
- `metrics`: usable area, occupied area, area per crew member, egress reachability.
- `score`: numeric score plus category breakdown.
- `overallStatus`: safe / caution / unsafe (heuristic, not certification).

Rule engine must be deterministic and independently unit-tested.

## 6. Persistence

Use versioned records, e.g. `{ schemaVersion: 1, savedAt, scenarios: [...] }`. Validate on read; if invalid, show a recoverable message rather than crashing. Do not store secrets.

## 7. Suggested implementation dependencies

Keep dependencies minimal. React, TypeScript, Vite, Tailwind, and Vitest are sufficient for the core. Add a drag/resize library only if native pointer handling becomes a bottleneck. Avoid a backend until a real requirement exists.

## 8. As built

The MVP uses a flatter structure than §2 because the app is small: `src/domain/` (pure logic and tests), `src/storage.ts`, `src/scenarioOps.ts`, `src/zoneMeta.ts`, `src/components/`, and `src/App.tsx`. State is plain React state in `App.tsx`; there is no router or state library. Screen-to-metre conversion happens in one place: `toMetres` in `src/components/HabitatCanvas.tsx`.

### Simulation layers (M12–M18)
`src/sim/lifeSupport.ts` (lumped M12 model and the step shell: power, water, shedding) → `src/sim/atmosphere.ts` (M15 zonal room network; M18 physics: orifice breach, airlocks, located equipment heat, ducted thermal control, per-room ventilation units, selected per mission by `ops.physics`) → `src/mission/mission.ts` (missions, emergencies, crew, actions including M18 experiments) → views: `MissionPanel` (dashboard and Experiments), `immersiveInput.ts` / `Habitat3DView` (3D layers). One mission state feeds all of them; there is no second simulation engine. See docs/M18_PHYSICS.md.

## 9. Evacuation engine (2.0)

`src/domain/egress.ts` is pure and has no React. `analyseEgress(scenario)` returns:
- `routes`: per zone: polyline, distance, walking time, status and narrow cells
- `unreachable`: zone → reason
- `doors`: door segment and whether it is blocked
- `bottlenecks`
- `evacuation`: longest walk and group estimate

`audit.ts` turns this into EGR-01/04/05/06 findings. `App.tsx` computes it once per completed edit (`routeSource` freezes while `dragging`), and passes the result to the canvas (`HabitatCanvas`: routes, doors, bottlenecks) and to `RouteAnalysis` (the table in the right panel). `scenarioOps.addZone` uses the same engine to choose a placement and door side for new zones.

`HabitatZone.door` is optional, so the storage and file schema stay at version 1. Old layouts load unchanged and are routed from any side.

## 10. Optimization (2.1, in progress)

`src/optimize/` is pure domain code next to `src/domain/`. `metrics.ts` (M1) calls `audit()` and `analyseEgress()`, and reuses the exported engine helpers `buildGrid`, `shortestPaths`, `doorCells` and `startPoint`. Later milestones add the constraint gate, moves, search, explanations and a Web Worker wrapper. See `docs/OPTIMIZATION_DESIGN.md`.

### 10.1 Threads (M5)

`client.ts` (main thread) ⇄ `worker.ts` (Web Worker) ⇄ `protocol.ts` (`createHandler`: runs `optimize()` and `explain()` with an `EvaluationCache`). Messages are plain data:
- to the worker: `run`, `clear-cache`
- from the worker: `progress`, `step`, `done`, `error`

The client drops messages whose `runId` is not the active run and records `inputKey` for `isStale()`. If the worker is unavailable it runs `optimize()` in the page with a reduced budget.

### 10.2 UI (M6)

`App.tsx` renders the right column as one tab bar plus the active panel: `ResultsPanel` or `OptimizePanel`.
- **Inputs:** `OptimizePanel` receives the layout as of the last completed edit (frozen during drags), so neither metrics nor checks run on pointer moves.
- **What it owns:** the `OptimizerClient`, the run result, the apply history, rejections and fresh checks.
- **Callbacks:** `onApply(rec, next)` records a zones-snapshot undo step and sets the layout; `onPreview(data)` passes ghost zones and routes to `HabitatCanvas` (`preview` prop).
- **Redo:** `undo.ts` `redoFor()` captures the zones an undo step touches, so redo works for every undo kind.

## 11. Design Intelligence (D1 + D2)

`src/design/` adds multi-objective generation on top of the optimizer without a second copy of any rule:
`generate.ts` builds a deterministic pool of transformed variants (hull size, secondary exit, corridor packing),
arranges each with `optimize()`, and evaluates each with `evaluate.ts` → `evaluateDesign()`, which only calls
`evaluateFull()`, `auditBuilding()`, `structuralSafety()`, `pressureSafety()`, `compareEmergency()` and the
life-support `advance()`. `objectives.ts`, `pareto.ts` and `analysis.ts` are pure comparison logic. Generation runs
in `design/worker.ts` behind `DesignClient` (runId filtering, terminate-to-cancel, fingerprint cache, in-page
fallback). `App.tsx` holds a read-only `designPreview` that the 2D plan and 3D view render instead of the project;
edits are blocked while it is set and apply/restore require confirmation. Details: [DESIGN_INTELLIGENCE.md](DESIGN_INTELLIGENCE.md).

## 12. UI structure (workspaces)

The application shell (`src/App.tsx`) derives one of five workspaces from its existing view state
(`consoleView`, `twinFocus`, `tab`): Mission Control, Habitat Designer, Design Intelligence, Digital Twin
and Safety & Simulation. Each workspace shows only its own sub-tabs, but every panel stays mounted
(hidden with the `hidden` attribute) so background work is never cancelled by navigation. Digital Twin
is the Mission Control console with its side panels hidden by CSS (`.twin-focus`), so the console's state
(anomaly selection, operator log, reserve margin) is shared. The selected-zone inspector is
`ZoneInspector` (in `ScenarioPanel.tsx`), rendered in the designer's Properties tab. Design tokens and
the responsive breakpoints are documented in [UI_ARCHITECTURE.md](UI_ARCHITECTURE.md). No domain,
simulation, persistence or 3D code changed in this pass.

## Engine layers after the `origin/main` merge (2026-12-13)

The four engine directories may only import downward: `domain` (pure geometry and rules) → `sim` (physics)
→ `mission` (mission engine) → `safety` (scenario orchestration). `src/safety/layering.test.ts` enforces
it on every shipped file; test files are exempt.

The merge brought three modules that import upward, so they moved into `src/safety/` (D-050):

| Module | Was | Why it moved |
| --- | --- | --- |
| `buildingAudit.ts` | `src/domain/` | drives the pressure simulation (`sim/pressureSafety`) |
| `resilience.ts` | `src/domain/` | drives the mission engine and three `sim/` modules |
| `emergencyDrill.ts` | `src/sim/` | drives the mission engine |

They are one cluster (`resilience` imports `buildingAudit`; `emergencyDrill` imports both), so they import
each other within `safety/`, which the rule allows. The MOD-* and RES-* rule ids now live in `safety/`, and
`domain/ruleRationale.test.ts` scans that directory too.

Directories above these four — `components`, `view3d`, `report`, `optimize`, `audit`, `design` — may import
any of them.
