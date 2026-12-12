# ORBITAL: master handover

Read this file first, then, in order: `CURRENT_STATUS.md`, `DECISIONS_AND_CONSTRAINTS.md`, `ARCHITECTURE.md`, `MILESTONE_HISTORY.md`, `NEXT_STEPS.md`. Written 2026-12-12 from the actual repository, Git state and a fresh test and build run.

## 1. Purpose and problem
- **Event:** StarForge 2026 hackathon, Software track, problem **SW-4: Habitat Layout Creator**. Team **Vincitore**; team leader Ayush.
- **Brief:** `docs/PROBLEM_STATEMENT.md`, `docs/PROJECT_REQUIREMENTS.md`.
- **What ORBITAL is:** a browser-only tool for designing space-habitat layouts.
  - Set up a mission (crew size, mission length, habitat size, exit).
  - Arrange the 7 required zone types: sleep, exercise, hygiene, food, work, medical, storage.
  - Get **deterministic, explained** checks: what was checked, the measured value, the threshold, and the fix.
  - See evacuation routes, simulate life support and missions, stress-test emergencies, and export audit reports.
- **Principles:** honest prototype thresholds (never certification), zero budget, no backend, no AI safety scoring.

## 2. Feature inventory (all implemented)
| Area | Feature | Milestone |
|---|---|---|
| Scenario | Crew, mission days, rectangular habitat W × L × H, one exit, demo layouts (single-storey with deliberate faults; three-deck) | MVP, M9 |
| 2D editor | SVG plan in metres, 0.5 m grid; add, select, move, resize and delete zones; doors; keyboard; undo and redo; snapping | MVP |
| Multi-storey | Up to 10 storeys; stairs, ladders, lifts, shafts; per-storey editing; cross-storey evacuation; storey comparison | M9 |
| Safety audit | 23 rules (GEO, AREA, REQ, CREW, MISSION, ADJ, NOISE, EGR-01…06, ACC-01, STR-01…08); score 0–100 in 5 categories; safe / caution / unsafe; findings with evidence and a recommendation; background worker for large buildings | MVP, M9, M11 |
| Evacuation | Grid Dijkstra from each door to the exit; bottlenecks; walking times; group estimate | 2.0 |
| Optimizer | Deterministic local search (move, door, rotate, swap); hard safety limits; preview, apply, reject; alternatives; worker with cancellation; cache | 2.1 M1–M7 |
| 3D | Three.js view of the same model; view modes; walkthrough; procedural materials; equipment; site surroundings (lunar, Mars, orbit, Earth); crew figures and routing | M8, M10, M11, M16, M17 |
| Life support | O₂, CO₂, pressure, temperature, power and battery, water; per-room atmosphere and airflow; room physics (breaches, airlocks, heat) | M12, M15, M18 |
| Missions | Timeline, crew with roles, health and schedule, failures, spares, resupply; 6 emergencies plus experiments; 48 h forecast; advisor; save, compare, report | M13–M15, M18 |
| Stress test | 5 emergencies, no response vs crew response, plus evacuation; room modes; resilience scores; recommendations | M19, M20 |
| Thresholds | In-app editor for layout rules, life-support limits and stress settings; validation; reset; stored per browser; missions snapshot them | M21 |
| Reports | Audit report as PDF (built in, offline) and Markdown: 8 sections plus a plan per storey | M22, M23 |
| Persistence | Versioned localStorage library, JSON import and export, layout comparison, recovery of corrupt data | MVP+ |

## 3. Technology stack
- **App:** React 19, TypeScript ~5.7, Vite 6, plain CSS, Three.js 0.187.
- **Tests:** Vitest 3.2.
- **Runtime:** Node 22 (tested v22.23.2), npm 10.
- **No other runtime dependencies,** no backend, no external API calls at runtime. Details: `ARCHITECTURE.md`.

## 4. Folder structure
```
README.md                 overview, features, run instructions (some sections out of date, see CURRENT_STATUS §4)
docs/                     design docs, decision log, milestone docs M10–M23, TEST_PLAN, UI checklist, HANDOVER/
presentation/             StarForge Round 1 deck (PPTX, PDF submitted) and notes
src/App.tsx               integration hub (state, staleness, export)
src/components/           panels and dialogs (HabitatCanvas, ResultsPanel, OptimizePanel, MissionPanel, StressTestPanel, ThresholdsDialog, …)
src/domain/               types, geometry, audit rules, egress, building, assumptions, samples, validation
src/optimize/             search, moves, constraints, metrics, cache, worker, client, protocol, apply, explain, alternatives
src/sim/                  life support and zonal atmosphere (M18 physics)
src/mission/              mission engine, crew, logistics, advisor and forecast worker, mission store and report, stress test
src/report/               audit report model, Markdown, PDF writer, download
src/view3d/               Three.js view, scene building, materials, navigation, immersive layer
src/audit/                audit worker and client
src/thresholds.ts         editable thresholds (M21)
src/storage.ts, transfer.ts, undo.ts, scenarioOps.ts, zoneMeta.ts
src/testing/perf.ts       benchmark helpers (M23)
```
**Local-only (git-ignored):** `CLAUDE.md` and `START_HERE_FOR_CLAUDE.md`, the original project instructions. Their rules are restated in `DECISIONS_AND_CONSTRAINTS.md`.

## 5. Commands
```bash
npm install          # install dependencies (Node 18/20/22+)
npm run dev          # http://localhost:5173 (Load demo; Floors… → Load 3-deck demo)
npm test             # unit pass (parallel) then perf pass (sequential)
npm run test:unit    # functional tests only, [perf] tests skipped
npm run test:perf    # timing benchmarks only, one file at a time (ORBITAL_PERF=1)
npm run build        # tsc type-check + vite build → dist/
npm run preview      # serve dist/
```

## 6. Implementation status (summary; details in `CURRENT_STATUS.md`)
- **Complete and verified:** the MVP and every milestone through **M23**.
- **Tests:** **597/597 pass** (570 unit + 27 perf) on **three consecutive full runs** (2026-12-12). The **build succeeds**.
- **Git:** **M19–M23 are uncommitted** (working tree only). Everything up to M18 is committed and pushed. Never deployed.
- **M23 is closed:** three full-suite runs, benchmark figures with evidence that the passes do not interfere, the optimizer stale key, stress-test results saved with layouts, the consolidated limitations section, the doc updates, and the full browser checklist. Four bugs were found and fixed during the recheck; see `docs/M23_INTEGRATION.md` §9.

## 7. Outstanding work and limitations
See `CURRENT_STATUS.md` §3–5: bugs B1–B4, and the limitations (prototype thresholds, rectangular habitats, one exit, single-storey optimizer, session-only optimizer and stress results, PDF text and accessibility limits, untested browsers and devices).

## 8. Exact next steps
M23 is finished, so there is no outstanding development task. Everything in `NEXT_STEPS.md` §2 is optional and needs the owner's agreement first; §3 lists what must not be started yet. **Don't commit, push, deploy or start demo work without explicit approval.**

## 9. Must be verified independently by the next account
- Git state and that the M19–M23 files are present: if they are missing, you have a clone, not this working tree.
- `npm run test:unit`, `npm run test:perf` and `npm run build` results on your machine. Perf limits were set from this machine's measurements; on a much slower machine, report the numbers rather than raising limits.
- Browser behaviour, which hasn't been rechecked since the benchmark split.
- Every claim in this handover that you rely on; the code is the source of truth.
