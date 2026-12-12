# Current status (snapshot: 2026-12-12, second handover session)

Re-check everything here yourself before relying on it (commands in §2 and §6).

## 1. Git
| Item | State |
|---|---|
| Branch | `main` |
| Remote | `origin` = `https://github.com/AyushKumar0615/Starforge.git` (public) |
| Last commit | `4d5144e` docs: replace stale CLAUDE.md reference in implementation plan |
| Local vs `origin/main` | 0 ahead, 0 behind: everything committed is pushed |
| Committed and pushed | All work up to and including **M18**, the Round 1 presentation, the README overview, and the removal of `.claude/`, `CLAUDE.md` and `START_HERE_FOR_CLAUDE.md` from tracking |
| **Uncommitted** | **All of M19, M20, M21, M22 and M23** (plus this handover): 47 modified files and the untracked files listed below |
| Deployed | **Never deployed.** There is no hosting. |
| Git-ignored local files | `CLAUDE.md` and `START_HERE_FOR_CLAUDE.md` (project instructions, **not in git**; `DECISIONS_AND_CONSTRAINTS.md` restates their rules), `.claude/launch.json` (dev-server config for the desktop preview) |

**Untracked (new) files:**
- **docs:** `docs/M19_STRESS_TEST.md`, `M20_HARDENING.md`, `M21_THRESHOLDS.md`, `M22_REPORTS.md`, `M23_INTEGRATION.md`, `docs/HANDOVER/`
- **components:** `src/components/StressTestPanel.tsx`, `ThresholdsDialog.tsx`
- **engines:** `src/mission/stressTest.ts`, `src/thresholds.ts`, `src/results.ts`, `src/report/` (4 modules)
- **tests:** `src/mission/m19.test.ts`, `m20.test.ts`, `src/thresholds.test.ts`, `src/m23.test.ts`, `src/results.test.ts`, `src/report/report.test.ts`, `src/testing/perf.ts`

To see the exact list: `git status --short`. To see the size of the change: `git diff --stat`.

> ⚠ Because M19–M23 are only in this working tree, **transferring by `git clone` loses them**. Either the owner commits them first (only with explicit approval), or the next account works on this same folder or a copy of it.

## 2. Latest verified results (run 2026-12-12 on this machine: Node v22.23.2, npm 10.9.8, macOS arm64, 10 cores)
| Check | Command | Result |
|---|---|---|
| Unit pass (parallel) | `npm run test:unit` | **42 files, 568 passed, 27 skipped** (the skipped tests are the `[perf]` tests), ~30–36 s |
| Perf pass (sequential) | `npm run test:perf` | **21 files, 27 passed**, ~56–58 s |
| Total | `npm test` = both passes | **595 / 595 pass**, confirmed on **three consecutive full runs** (§2.1) |
| Production build | `npm run build` | **Succeeds** (`tsc` and `vite build`, about 1.4 s) |
| Browser checks | built-in preview | **Done 2026-12-12** at 1366 × 768 and 375 px: audit 65/100 UNSAFE, optimizer run/preview/apply, stress test run → save → reopen → restored → stale after an edit, Markdown (8 sections) and PDF (`%PDF-1.4`, 56 kB) export, thresholds validation and the "custom" badge, storage recovery for layouts, thresholds and results, 3D view, no horizontal overflow, **no console errors**. A second pass covered the 3-deck demo (cross-storey egress via stairs/ladders), undo/redo, keyboard editing, library save/open/compare, JSON export/import, and missions (create, run, action, save, reload, compare, reports). **Three bugs found and fixed** (§4). |

**Benchmark figures from the perf pass:**
- **M18, one day on 800 rooms:** 0.088–0.094 ms per step (limit 0.25); M18/M15 ≈ ×1.02.
- **Optimizer, 200 zones:** search 3.39 s; through the worker protocol the warm run takes ×0.70 of the cold run (limit ×0.85).
- **M19:** 3-deck demo (17 rooms) 1.82 s; 100-room storey 4.35 s. **M20:** per-room-type mode 4.00 s.
- **M17.2 crew routing, 200 rooms:** 28.7 ms for 40 moves.

### 2.1 Three full runs, and the interference question
`npm test` was run three times end to end after the last code change; all three passed (597/597), and the
build succeeded after them. The optimizer and stress-test benchmarks cannot interfere, because the perf pass
runs one file at a time: each file measured on its own matches its figure inside the full pass within about
1 %. The table is in `docs/M23_INTEGRATION.md` §6.

**One fix came out of this:** the first set of three runs had run 3 fail two tests (`report.test.ts`,
`m15.test.ts`) on Vitest's default 5 s **per-test timeout** — not on a timing assertion, since the unit pass
has none left. The same eight tests fail it under artificial load. The cause is the harness: the unit pass
runs 42 files across 10 cores and several tests simulate whole mission days of deterministic physics.
`vite.config.ts` now sets `testTimeout: 30_000` (about 3× the worst measured figure, still catching a hang),
and `src/results.test.ts` was fixed rather than given more time. **No assertion, threshold or benchmark
limit was changed**; the three runs quoted above are the runs after that fix.

## 3. Unfinished tasks
**None for M23.** The whole browser checklist in `NEXT_STEPS.md` §4 has been walked, the suite passes three
times in a row and the build succeeds. Nothing is committed, pushed or deployed.

Not covered by anything here, and still true: no real phone or tablet, no Safari or Firefox, and no run on
a 10-storey × 200-room habitat in the browser (see §5 and `NEXT_STEPS.md` §2).

Everything the owner asked for in the M23 requests is done: three full-suite runs, the interference
evidence, the optimizer stale key (B1 — narrower than recorded; see §4), saving results with layouts
(stress tests saved, optimizer runs deliberately not), the consolidated limitations section, the doc
updates, and the browser recheck.

## 4. Known bugs and inconsistencies (open)
| # | Issue | Where | Severity |
|---|---|---|---|
| — | B1, B2, B3 and B4 are **closed** (optimizer stale key; docs after the benchmark split; README future scope; `docs/DECISIONS.md` now carries D-035–D-040). | — | — |
| — | **B1 was narrower than recorded.** Adding a storey never left suggestions "looking current": `App.tsx` replaces the Optimize panel with a single-storey notice for any multi-storey layout. The key is still widened (so `isStale` is correct for every caller, floor names excluded so a ground-storey rename does not invalidate a run), and it uncovered the real bug below. | `src/optimize/client.ts` | — |
| — | **Found and fixed in the browser recheck:** (a) `.thresholds` set `display: flex` unconditionally, overriding `dialog:not([open]) { display: none }`, so the **Thresholds dialog was drawn over the app on every page load** (`src/styles.css`); (b) `OptimizePanel` built its apply-history key with the default assumptions and compared it with the active ones, so with any **custom threshold the panel went stale the moment a suggestion was applied**; (c) the report said a stress test had not been run "in this session", no longer true now that results are saved (`src/report/auditReport.ts`); (d) an unguarded `setPointerCapture` in `HabitatCanvas` threw on a pointer that was already gone (fast tap, cancelled touch) and aborted the drag — the drag state is now set first and the capture is attempted in a `try`; (e) running the audit wiped a stress-test result that was on screen, because `ResultsPanel` returned a different `<aside>` per state and React rebuilt the moved `StressTestPanel` (one panel now, body conditional inside); (f) two browser tabs silently erased each other's saved layouts — `saveLayouts` now refuses a write when the stored `savedAt` is not the one this tab last saw. | — | — |
| B5 | Deleting a layout leaves its saved stress-test result in `orbital.results` until the next save, which prunes it. Harmless, but the key is briefly larger than it needs to be. | `src/results.ts`, `src/App.tsx` | Low |

## 5. Known limitations (by design or not yet addressed)
- **Prototype thresholds:** thresholds and scores are prototype assumptions; nothing is certified.
- **Geometry:** rectangular habitat footprints; exactly one exit; the optimizer works on a single storey only.
- **Evacuation:** times are indicative (one walking speed plus a group formula); there is no crowd simulation.
- **Atmosphere:** each room is well mixed; no humidity or stratification.
- **Optimizer results are session-only** and are not saved with a layout, by decision D-040: a report includes
  them only if the optimizer was run in the current session. Stress-test results **are** saved
  (`orbital.results`) and restored when a layout is opened.
- **Thresholds are per browser** (localStorage) and aren't saved with a layout. Reports list the values used.
- **PDF, browser and device limits:** the full list is `docs/M23_INTEGRATION.md` §7 — in short, Western
  European text only, not tagged for screen readers (Markdown is the accessible alternative), 2D plans only,
  and only the built-in Chromium preview has been tested (no Safari, Firefox or real phone or tablet).
- **No automated UI interaction tests:** use the manual checklist in `docs/UI_REGRESSION_CHECKLIST.md`.
- **Storage:** all data is in localStorage; use JSON export to back it up.

## 6. Verify independently before continuing
```bash
git status --short && git log --oneline -3
npm install
npm run test:unit
npm run test:perf
npm run build
```
Then run `npm run dev`, open http://localhost:5173 and walk through `NEXT_STEPS.md` §4.
