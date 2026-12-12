# ORBITAL architecture (handover view)

Older, more detailed design docs: `docs/ARCHITECTURE.md`, `docs/RULE_ENGINE.md`, `docs/DATA_MODEL.md`, `docs/OPTIMIZATION_DESIGN.md`, `docs/3D_DESIGN.md`, `docs/MULTI_STOREY.md`, and the `docs/M10_…`–`docs/M23_…` milestone documents. This file is the current map of how the pieces connect.

## 1. Shape of the application
- **Client only:** a single-page React 19 app built with Vite 6, with no server. `src/main.tsx` mounts `src/App.tsx`.
- **`App.tsx` (about 370 lines) is the integration hub:** it owns all cross-cutting state and passes derived data and callbacks to panels.
- **Pure engines** do all the calculation. Workers wrap the expensive ones (audit, optimizer, forecast), each with an in-page fallback.

```
App.tsx (state: scenario, floorId, result, thresholds, env, undo/redo, panel summaries)
 ├─ ScenarioPanel / FloorsDialog / LibraryDialog         – setup, storeys, saved layouts
 ├─ HabitatCanvas (SVG 2D editor)                        – edits → setScenario / updateView
 ├─ Habitat3DView (lazy, Three.js, read-only)            – renders scenario, routes, sim, mission
 ├─ right panel tabs:
 │   ├─ audit:    ResultsPanel + RouteAnalysis (+ export buttons, M22)
 │   ├─ optimize: OptimizePanel → AlternativesView        (worker: src/optimize/worker.ts)
 │   ├─ life:     LifeSupportPanel (useLifeSupport)
 │   └─ mission:  MissionPanel (useMission) + StressTestPanel (M19/M20)
 └─ ThresholdsDialog (M21)
```

## 2. Core data model (`src/domain/types.ts`)
- **`HabitatScenario`:** `{ id, name, crewSize, missionDurationDays, habitat {shape:"rectangle", width, length, clearHeight}, exits: Exit[] (exactly one), zones: HabitatZone[], dailyTrips?, building?, createdAt, updatedAt }`.
- **`HabitatZone`:** `{ id, type (sleep|exercise|hygiene|food|work|medical|storage), name, rect {x,y,width,length} in metres, door? {side, offset, width?} }`.
- **`building` (M9):** additional `floors[]`, each with its own zones and size, plus `connections[]` (stair, ladder, elevator, shaft). The ground floor is the scenario itself (`GROUND_ID`). Helpers in `src/domain/building.ts`: `floorsOf`, `floorScenario`, `withFloorScenario`, `allZones`, `floorOfZone`.
- **`AuditResult` / `Finding`:** `{ id, ruleId, severity (error|warning|info), category, affectedZoneIds, title, message, recommendation, evidence? }`, plus `score`, `overallStatus`, `scoreBreakdown`, `metrics`, `routes`, `auditedAt`.

## 3. Subsystems
| Subsystem | Entry points | Notes |
|---|---|---|
| **Safety and rule engine** | `audit(s, a, now)` in `src/domain/audit.ts`; `auditBuilding(s, a, now, egress?)` in `src/domain/buildingAudit.ts`; `auditInputKey(s)` (M23) | 23 rules, 5 weighted categories, score 0–100. `src/audit/auditClient.ts` runs large buildings (≥ `BACKGROUND_ROOMS`) in `auditWorker.ts`, with a watchdog and fallback. |
| **Assumptions** | `ASSUMPTIONS` in `src/domain/assumptions.ts` | Default prototype thresholds, consumed by audit, egress and optimizer. |
| **Thresholds (M21)** | `src/thresholds.ts`: `Thresholds {layout, life, stress}`, `FIELDS`, `validateThresholds`, `toAssumptions`, `toLifeLimits`, `toStressConfig`, `evacuationOf`, `loadThresholds`/`saveThresholds` (`orbital.thresholds`) | At defaults the converters return the original constants. UI: `ThresholdsDialog.tsx`. |
| **Evacuation** | `analyseEgress(s, a)` in `src/domain/egress.ts` (grid Dijkstra, 0.5 m); `analyseBuildingEgress(s, a)` in `src/domain/buildingEgress.ts` (across storeys, per-storey memo) | Live, after each completed edit (not during a drag). Group estimate = response time + longest walk + (crew − 1) × exit headway. |
| **Optimizer** | `optimize(s, opts)` in `src/optimize/search.ts`; `OptimizerClient` in `client.ts`; worker protocol in `protocol.ts`; `EvaluationCache` in `cache.ts`; `explain.ts`, `apply.ts`, `alternatives.ts` | Deterministic local search; safety gate; work budget plus a 5 s wall-clock cutoff. Single-storey only. Stale check: `isStale` / `layoutKey` = `evaluationKey` (excludes `building`; see the open issues). |
| **Life support (M12, M15, M18)** | `src/sim/lifeSupport.ts` (`step`, `advance`, `readings`, `LIMITS_LS`, `LifeLimits`), `src/sim/atmosphere.ts` (zonal rooms, airflow, M18 physics) | 10 s fixed steps. `useLifeSupport.ts` drives the standalone Life tab. |
| **Missions (M13–M15, M18)** | `src/mission/mission.ts`: `createMission`, `advanceMission`, `applyAction`, `roomStates`, `airFlows`, `missionStatus`, `limitsOf`; also `crew.ts`, `logistics.ts`, `advisor.ts` (forecast and advise, via `forecastWorker.ts`), `report.ts`, `missionStore.ts` (`orbital.missions`, `MISSION_SCHEMA`, `missionProblems`) | `Ops` flags select the model: M13 (none), M14 (`shifts`, `failures`, …), M15 (`spatial`), M18 (`physics`), M20 (`evacTransit`, `continueAfterLoss`). Seeded, reproducible. |
| **Stress test (M19, M20)** | `runStressTest(layout, {destination, zoneId, mode, config, limits, assumptions})` in `src/mission/stressTest.ts`; `stressKey`, `stressProblems`, `STRESS` | Five emergencies, each run with no response and with a tested crew response. Scores per room and for the habitat. UI: `StressTestPanel.tsx`. |
| **Reports (M22, M23)** | `buildAuditReport(input)` in `src/report/auditReport.ts` produces an `AuditReport` (sections of blocks `p`, `note`, `kv`, `list`, `table`, `plan`); `reportMarkdown` (`markdown.ts`); `reportPdf` (`pdf.ts`, hand-written PDF 1.4); `downloadFile` and `reportFileName` (`download.ts`) | Built from `result.audit`, `result.json` (the audited layout), and `result.assumptions`/`result.thresholds`, plus the `OptimizerSummary`/`StressSummary` the panels report through `onSummary`/`onResult`. |
| **3D** | `src/view3d/Habitat3DView.tsx` (lazy); `buildStoreys`, `applyStructure`, `sceneModel`, `immersiveScene`, `crewNav`, `navigation`, `materials`, `environment` | Read-only view of the same scenario. Procedural textures, instanced panels, crew routing (M17.2). |
| **Persistence** | `src/storage.ts` (`orbital.layouts`, `SCHEMA_VERSION`, `BACKUP_KEY`), `src/transfer.ts` (JSON import/export, `MAX_IMPORT_BYTES`), `missionStore.ts`, thresholds, `src/results.ts` (M23: `orbital.results`, stress-test results by layout id) | Records that can't be read are kept under `<key>.unreadable-backup` and a warning is shown. `orbital.results` sits beside the layouts, never inside them, so the layout format and the JSON export are unchanged. |
| **Undo** | `src/undo.ts` | Inverse operations, per storey (`FloorUndo` in `App`). |

## 4. Data flow and invalidation (as of now)
1. **Edits:** the editor changes `scenario` (via `setScenario`, or `updateView` for the active storey). During a drag, `routeSource` keeps the last completed layout, so routes only recompute on release.
2. **Routes:** `analyseBuildingEgress(routeSource, assumptions)` is memoised on the layout and assumptions.
3. **Audit (on demand):** `setResult({ audit, json, key: auditInputKey(s), assumptions, thresholds })`.
   - `stale` = the key differs, or the layout-threshold values differ (M23).
   - A stale audit greys the results, hides error highlights and warns on export.
4. **Optimizer:** runs on `routeSource.current` with `assumptions`. Staleness is `layoutKey` = `evaluationKey` + the serialised `building` (M23), so a change on any storey invalidates a run; the panel's apply history uses the same key.
5. **Stress test:** its panel stores the result with its `stressKey` (layout, destination, room, mode, config, limits, assumptions); a different key means stale. M23: the result is also written to `orbital.results` when the layout is saved and restored when it is opened, with the same staleness check.
6. **Missions:** each mission snapshots the habitat, plus `limits` and `evacuation` if they are not the defaults.
7. **Report:** at export time `App.exportReport` reads the audit result plus the latest optimizer and stress summaries, each with its own stale flag.
8. **Thresholds:** saved through `ThresholdsDialog` → `saveThresholds` → `setThr`. The derived `assumptions`, `lifeLimits` and `stressConfig` are memoised, and every consumer above re-derives or turns stale.

## 5. Tests
- **Vitest, tests next to their modules:** `*.test.ts` and `App.test.tsx` (server render).
- **Two passes (M23):**
  - `npm run test:unit`: parallel; skips `[perf]` tests.
  - `npm run test:perf`: sets `ORBITAL_PERF=1`, uses `--no-file-parallelism`, and runs only `[perf]` tests, one file at a time.
  - `npm test` runs both.
- **Perf helpers** in `src/testing/perf.ts`: `perfIt`, `best` (best of N after a warm-up), `bestAsync`.
- **Manual UI checklist:** `docs/UI_REGRESSION_CHECKLIST.md`.
