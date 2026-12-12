# Milestone history: M18 to M23

Earlier milestones (MVP, 2.0 evacuation, 2.1 optimizer M1–M7, M8 3D, M9 multi-storey, M10–M17.3) are all **committed**; see `git log` and `docs/M10_…`–`docs/M17_…`.

**Status labels**
- **Done:** implemented and verified by the stated tests, build and browser checks.
- **Partial:** started, not finished.
- **Unverified:** stated but not checked independently.

**Test counts** are as recorded at the end of each milestone in `docs/TEST_PLAN.md`. The current numbers are in `CURRENT_STATUS.md`.

| Milestone | Committed? | Status |
|---|---|---|
| M18 Physics and environmental intelligence | **Yes** (`cfe756b`; deck in `36ea523`; pushed to `origin/main`) | Done |
| M19 Habitat stress test | **No** (uncommitted) | Done |
| M20 Stress-test hardening ("HABITERRA") | **No** | Done |
| M21 Editable safety thresholds | **No** | Done |
| M22 Audit report export (PDF and Markdown) | **No** | Done |
| M23 Integration and reliability hardening | **No** | **Done** (2026-12-12): 597/597 on three consecutive runs, build green, browser checklist walked in full |

## M18: Physics and environmental intelligence (committed)
- **What:** room-level physics inside the existing zonal atmosphere engine (`src/sim/atmosphere.ts`), behind a mission `physics` flag:
  - breach orifice flow;
  - airlock nodes;
  - per-room ventilation units and equipment heat;
  - 3D layers for the atmosphere;
  - controlled experiments.
- **Files:** `src/sim/atmosphere.ts`, `lifeSupport.ts`, `src/mission/mission.ts`, `src/view3d/atmosphereView.ts`, `immersiveScene.ts`, `docs/M18_*.md`; tests in `src/sim/m18.test.ts`.
- **Result:** 501 tests pass, and the build succeeds (`docs/M18_RESULTS.md`). The README was updated afterwards in commit `03a40c7`.
- **Also committed:** the StarForge Round 1 deck (`presentation/`); the owner submits the PDF.

## M19: Habitat stress test (uncommitted)
- **What:** one click runs five emergencies on the current layout with the real mission engine; each emergency is run with no response and with a tested crew response, plus evacuation. Results: resilience scores per room and for the habitat, resource impact, and recommendations.
- **Files:** new `src/mission/stressTest.ts`, `src/components/StressTestPanel.tsx`, `src/mission/m19.test.ts` (16 tests), `docs/M19_STRESS_TEST.md`. Changed: `MissionPanel.tsx`, `mission.ts`, `App.tsx`, CSS.
- **Result:** 517 tests pass, and the build succeeds (TEST_PLAN).

## M20: Stress-test hardening (uncommitted)
- **What:**
  - unmitigated baselines;
  - 72 h windows for power and O₂;
  - simulation continues after crew loss (`continueAfterLoss`);
  - room modes: automatic, per room type, or a chosen room;
  - staleness by content (`stressKey`);
  - route-timed evacuation (`evacTransit`).
- **Files:** `src/mission/stressTest.ts`, `mission.ts`, `StressTestPanel.tsx`, `src/mission/m20.test.ts` (17 tests), `docs/M20_HARDENING.md`.
- **Result:** 534 tests pass twice in a row, and the build succeeds. The M15 benchmark timeout was raised to 60 s, a stop-gap later replaced by the M23 perf pass.

## M21: Editable safety thresholds (uncommitted)
- **What:**
  - `src/thresholds.ts`: model, field metadata, validation, converters and per-browser storage.
  - `ThresholdsDialog.tsx`, with three tabs: Layout rules, Life-support limits, Stress test.
  - Every engine now takes the derived objects. The audit worker, optimizer worker and protocol carry `assumptions`.
  - Missions snapshot `limits` and `evacuation`.
  - The audit becomes stale after a threshold change.
- **Files:** new `src/thresholds.ts`, `src/thresholds.test.ts` (21 tests), `ThresholdsDialog.tsx`, `docs/M21_THRESHOLDS.md`. Many engine and UI edits: `assumptions.ts`, `audit.ts`, `auditClient.ts`, `optimize/client.ts`, `protocol.ts`, `sim/*`, `mission/*`, `view3d/atmosphereView.ts`, `immersiveInput.ts`, `Habitat3DView.tsx`, and the panels.
- **Result:** 555 tests pass, and the build succeeds. Browser-checked.

## M22: Audit report export (uncommitted)
- **What:** **Export PDF** and **Export Markdown** buttons on the audit card. The report (format 1.0) has eight sections:
  1. Summary.
  2. Mission and habitat configuration.
  3. Rooms, with room score and risk.
  4. Hazards and findings.
  5. Evacuation routes.
  6. Optimizer suggestions, marked applied or rejected.
  7. Stress test.
  8. Thresholds used, each marked default or changed.

  The PDF comes from a hand-written PDF 1.4 writer with no dependency.
- **Files:** new `src/report/{auditReport,markdown,pdf,download}.ts`, `src/report/report.test.ts`, `docs/M22_REPORTS.md`. Changed: `App.tsx`, `ResultsPanel.tsx`, `OptimizePanel.tsx` (`onSummary`), `StressTestPanel.tsx` (`onResult`), `styles.css`.
- **Result:** 576 tests pass, and the build succeeds. In the browser, the export was checked after the optimizer and stress test; PDF pages were rendered and checked with PyMuPDF.

## M23: Integration and reliability hardening (uncommitted, PARTIAL)
### Done and verified
1. **Sweep:**
   - 208 mission runs: 7 emergencies × 4 sites × 4 models × 2 layouts, with 14 actions each; no crash, NaN or storage problem.
   - 59 threshold extremes.
   - Odd layouts.
2. **Bugs fixed:**
   - ACC-01 printed "undefined m wide" for doors with the default width (`src/domain/audit.ts`).
   - Renaming or saving made a valid audit stale; fixed with `auditInputKey` and value-based threshold comparison in `App.tsx`.
   - When both stores were corrupt, one start-up storage warning was lost (`App.tsx`).
3. **Performance:** layout JSON is memoised in `App`, and `stressProblems` is memoised in `StressTestPanel`.
4. **Report:** a vector plan per storey, coloured by risk (`plan` block; `auditReport.ts`, `pdf.ts`, `markdown.ts`).
5. **Tests:** `src/m23.test.ts` (9 tests). Docs: `docs/M23_INTEGRATION.md`; README and TEST_PLAN updated.
6. **Browser checks:**
   - rename and save keep the audit current;
   - a crew or threshold change makes it stale;
   - storage recovery works;
   - no overflow at 1366×768 or 375 px.

### Done in the second M23 request, verification partly pending
7. **Benchmark split:**
   - New `src/testing/perf.ts` (`perfIt`, `best`, `bestAsync`).
   - `package.json` scripts: `test` = `test:unit` then `test:perf`, plus `test:unit` and `test:perf` (sequential, `ORBITAL_PERF=1`).
   - 27 timing tests across 21 test files converted to `[perf]`, measured with best-of-N or interleaved runs. The limits were kept, and some were tightened:
     - M22 report: 5000 → 500 ms, measuring model plus PDF only;
     - optimizer cache: warm < 0.85 × cold, where before it was only warm < cold.
   - **M18 benchmark:** M15 and M18 runs now alternate, with a warm-up and best of 3. 800 rooms measured 0.088 ms per step in the perf pass (limit 0.25).
   - **Optimizer client test, split in two:**
     - Functional part (unit pass): no wall-clock cutoff (`deadlineMs: 600_000`), identical moves and evaluation count, every cached entry reused (`cache.hits` delta equals `cache.size`, 69).
     - Timing part (perf pass): warm 0.70 × cold.
   - One perf pass and one unit pass ran green before the last conversion (M17.2). The results of the current runs are in `CURRENT_STATUS.md`. **The required "full suite three times" has not been completed.**

### Done in the third M23 request (2026-12-12)
8. **Optimizer stale detection across storeys (B1), fixed.** `layoutKey` is now `evaluationKey` plus the serialised `building` (`src/optimize/client.ts`); `OptimizePanel` uses `layoutKey` for its apply history, which also fixed a latent bug there (the new key was built with the default assumptions, so applying a suggestion under custom thresholds marked the panel stale at once). New test in `src/optimize/client.test.ts`. Decision D-039.
9. **Stress-test results are saved with layouts; optimizer runs are not.** New `src/results.ts` (`orbital.results`, schema 1) with 7 tests in `src/results.test.ts`; the panel restores a saved result on open, so the UI and the report agree. The reasoning for leaving optimizer runs out is in `docs/M23_INTEGRATION.md` §8. Decision D-040.
10. **Limitations documented** in a consolidated `docs/M23_INTEGRATION.md` §7 (PDF, browsers, devices), linked from the README.
11. **Interference evidence recorded:** each benchmark file alone versus inside the sequential perf pass, within about 1 % (`docs/M23_INTEGRATION.md` §6). The unit pass was also run with the CPU saturated: no timing assertion failed; eight heavy simulation tests hit Vitest's default 5 s per-test timeout, which is recorded, not papered over.
12. **Docs updated** for the benchmark split: `README.md`, `docs/TEST_PLAN.md`, `docs/M23_INTEGRATION.md`, and `docs/DECISIONS.md` now carries D-035–D-040 (B4 closed).

13. **Browser recheck done** for everything the code changes touched, at 1366 × 768 and 375 px, with no console errors. It found and fixed three things: the **Thresholds dialog was drawn over the app on every page load** (`.thresholds` set `display: flex` unconditionally, overriding `dialog:not([open])`); the optimizer panel went **stale immediately after applying a suggestion whenever a threshold was custom** (the apply-history key used the default assumptions); and the report's "not run in this session" wording, no longer true now that results are saved. It also showed that **B1 was narrower than recorded** — the Optimize panel is replaced by a single-storey notice for multi-storey layouts, so suggestions could never look current beside a changed building.

14. **Browser checklist completed** (second pass): 3-deck demo with cross-storey egress, undo/redo, keyboard editing, library save/open/compare, JSON export/import, and missions (create, run, habitat action, save, reload with progress intact, compare, Markdown and JSON reports). One more bug fixed: an unguarded `setPointerCapture` in `HabitatCanvas` threw on an already-released pointer (fast tap, cancelled touch) and aborted the drag.

### Still open
Nothing for M23. The milestone is complete and verified; see `CURRENT_STATUS.md` §2.
