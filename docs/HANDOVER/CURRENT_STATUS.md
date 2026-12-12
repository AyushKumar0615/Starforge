# Current status (snapshot: 2026-12-13, after the origin/main merge)

> ## M24: THE MERGE IS DONE. The engines that blocked it arrived with it.
> `origin/main` was merged into `main` on 2026-12-13 with the owner's explicit approval ("Merge into main").
> 12 files conflicted, 34 hunks, all resolved keeping both sides. The three engines M24 had recorded as
> blocked — `src/domain/modules.ts`, `src/domain/moduleEgress.ts`, `src/sim/crewEvacuation.ts` — came in
> with the merge and were verified against the contracts written while they were missing
> (`src/safety/contracts.test.ts`, 10/10 passing). D-08's two scenarios and D-043 are **no longer blocked
> on a missing branch**; they are now ordinary work that can be done here.
> **Merge parents: ours `57fe504`, theirs `36a4eaa`.** Restore point: `git reset --hard pre-merge-m24`.

Re-check everything here yourself before relying on it (commands in §2 and §6).

> **The merge is complete and the tree is green.** §0 is the M24 status.
>
Everything from §1 down describes the project as a whole.
>
> **The independent work is finished and browser-verified (2026-12-12).** No approved M24 task remains that
> does not need the other branch. Both new UI controls were driven by hand at 1366 × 768 — see §0.5. Four defects found in the egress scenarios after they were written have been fixed (§0.1),
> the interface contracts for the three missing engines are written down in
> [../M24_CONTRACTS.md](../M24_CONTRACTS.md), and `src/safety/contracts.test.ts` checks each one the moment
> the file lands while refusing to let a replacement engine be written in the meantime.

## 0. M24 — shared safety architecture (status 2026-12-12)

M24 integrates a second contributor's branch (`origin/main`, 7 commits ahead). **Nothing has been merged.**
The design is in `docs/M24_ARCHITECTURE.md`, the eleven decisions and their evidence in
`docs/M24_DECISION_REGISTER.md`, and the decisions that were acted on in `docs/DECISIONS.md` (D-043–D-047).

### 0.1 Completed and verified on this branch
| Decision | What was done | Evidence |
|---|---|---|
| **D-044** (register D-09b) | A full score can no longer read as a verdict. `unscoredFindings` / `unscoredCategories` in `domain/audit.ts`; shown in the results panel, the score breakdown, the layout comparison and both report formats. **The existing scoring calculation is unchanged.** | 11 tests in `domain/audit.test.ts` and `report/report.test.ts`; driven in the browser (score 65, status UNSAFE, two structural errors costing 0) |
| **D-046** (register D-11) | `SCHEMA_VERSION` stays 1. `src/staleKeys.test.ts` classifies every `HabitatScenario` field against the three stale-key functions, so adding a field is a **compile error** until it is keyed. | 9 tests; backward compatibility proven in `src/m24compat.test.ts` (6 tests) |
| **D-047, part** (register D-08) | Three egress emergency families — exit unusable, doors fail shut, vertical link blocked — in `src/safety/scenarios.ts`, measured with the audit's own egress engine. Reported beside the habitat score, never folded into it. | 16 tests in `safety/scenarios.test.ts`; 0.5 ms for the set vs a 929 ms simulated suite |
| **D-047 defect fixes** (2026-12-12) | Four defects in `safety/scenarios.ts`, each of which produced a row that read as a measurement and was not one: every vertical connection was offered as blockable (so a lift could be "blocked"), doors already saved locked counted as doors that fail shut, a scenario could read **nominal** while rooms could not reach an exit (**0 / 100 — Resilient**), and `egressSummary` ranked on score alone so a caution hid behind an equal-scoring nominal. | 5 regression tests, each naming the case it came from; the summary test that re-used the implementation's own comparison was replaced. Full table in `DECISIONS.md` D-047 |
| **Contracts for the missing engines** | `docs/M24_CONTRACTS.md` (C-1 module topology, C-2 module egress, C-3 queued evacuation) and `src/safety/contracts.test.ts`. | 4 tests pass, 6 skipped-as-blocked; both guards proven to fail — a stub engine and a renamed replacement each break the suite with the message that names the file |

### 0.2 Partially implemented — the rest needs the merge
| Decision | Done here | Waiting on `origin/main` |
|---|---|---|
| **D-045** (register D-02) | `src/safety/` created; `mission/stressTest.ts` moved there; `safety/layering.test.ts` enforces `domain → sim → mission → safety` over the shipped files (proven to fail on a deliberate upward import) | The other three moves: `resilience.ts`, `emergencyDrill.ts`, `crewEvacuation.ts`. Measured on the merged tree the full move set leaves **0 upward edges of 236** |
| **D-047** (register D-08) | 3 of the 5 new families; **8 of 10 families run** | "Module passage closed" and "module isolated" — see §0.4 |

### 0.3 Approved but not implemented
| Decision | Why not |
|---|---|
| **D-043** (register D-03) | One group-evacuation model keeping the 30 s response delay. Approved 2026-12-12. It replaces `egress.ts`'s flat formula with `sim/crewEvacuation.planEvacuation`, which is **on `origin/main`**, so it cannot start until the merge. |

### 0.5 Verified in a running browser (2026-12-12, 1366 × 768)
Driven by hand against `npm run dev`. Every figure below was read off the screen, not predicted.

| Check | Result |
|---|---|
| **Door-state control** — appears with a zone selected, labelled "Door in an emergency", three options | ✅ |
| "Self-closing (+3 s)" on the Galley | ✅ route time **6 s → 9 s**, matching the label and `ASSUMPTIONS.selfClosingDelay` |
| "Locked (no evacuation)" | ✅ route table shows `— / — / Door locked`, sorted first; no other room changes |
| Audit catches the locked door | ✅ **55/100 UNSAFE** (65 before), EGR-01 listed as "Door of Galley is locked" |
| **Egress panel with a room already stranded** | ✅ both rows read `0/7 (6/7 before)` and **"6 stranded"**, not 7 — the Galley is not charged to the emergency that did not cut it off |
| Door count excludes doors already locked | ✅ "All **6** openable internal door(s) fail shut" |
| **PDF report** carries the same numbers | ✅ `%PDF-1.4`, 52 174 bytes, all 8 sections; contains `(0 / 7 \(6 before\))` and `All 6 openable internal door\(s\)` |
| **Saved stress-test invalidation** | ✅ layout + result saved to `localStorage` at schema 1 (`orbital.results.stress[id].key` holds the `stressKey` string); changing **one door state** raised both stale banners, and the stale result stayed on screen |
| Console | ✅ no application errors (only Vite HMR WebSocket noise from the dev server) |
| Horizontal overflow at 1366 × 768 | ✅ none (`scrollWidth === clientWidth`) |

**Two states could not be reached in the browser, and neither is claimed as verified:**

1. **The multi-storey "Stair or lift blocked" row.** "Load 3-deck demo" asks a `confirm()`, which the
   Claude browser pane cannot answer, so the three-deck layout would not load. The fix it would show — the
   row naming "Main stair" rather than "Cargo lift" — is covered by `safety/scenarios.test.ts`.
2. **The "n already stranded" cell.** Unreachable on a single-storey layout by construction: `validate.ts`
   allows exactly one exit, so every egress emergency strands every room and the "nobody new" count is
   never zero. It needs the layout from (1).

Both are listed in `docs/UI_REGRESSION_CHECKLIST.md` §T as **to walk by hand before the demo**.

### 0.4 Blocked — exactly what is missing
Specified per export and per assumption in **[../M24_CONTRACTS.md](../M24_CONTRACTS.md)**; the summary below
is the short form.

The two remaining D-08 families are **not stubbed, faked or approximated**. They need types and engines that
do not exist on this branch:

**"Module passage closed"** needs, all from `origin/main`:
- `src/domain/types.ts`: `ModuleConnection` = `{ id, from, to, kind: "corridor"|"airlock"|"door", width, height, state }`, `OperationalState` = `"open"|"closed"|"locked"|"disabled"|"failed"`, and `HabitatScenario.moduleConnections?: ModuleConnection[]`
- `src/domain/modules.ts`: `modulesOf`, `moduleGraph`, `connectionGeometry`, `CORE`
- `src/domain/moduleEgress.ts`: `analyseModuleEgress(s, a, includeChains)`

**"Module isolated"** needs the same three files plus:
- `HabitatModule.isolated?: boolean` and `HabitatScenario.coreIsolated?: boolean` (both in `origin/main`'s `types.ts`)

**How they plug in.** `analyseModuleEgress` returns `Map<moduleId, ReturnType<analyseBuildingEgress>>` — per
module, the same shape `scenarios.ts` already reads. Only the private `measure()` helper in
`src/safety/scenarios.ts` changes: it sums `unreachable` and zone counts across the modules instead of
reading one building. The degradations are then one line each — set the worst connection's `state` to
`"closed"`, or the worst module's `isolated` to `true` — and both reuse the existing `add()` helper,
scoring and status rules unchanged. **No new engine, and no second copy of any calculation.**

## 1. Git
| Item | State |
|---|---|
| Branch | `main` |
| Remote | `origin` = `https://github.com/AyushKumar0615/Starforge.git` (public) |
| Last commit | **`7ea0446e5ede0ac0eae1c64ac7fe6c4c815150d8`** — feat(orbital): add M19–M23 — stress test, hardening, thresholds, reports, integration |
| Upstream head | **`02143de8900d0e559bbab0ff3d946b06c2a71538`** — "Updated project", Mohit Soni, Sat 12 Dec 2026 19:31:05 +0530 |
| Local vs `origin/main` | **1 ahead, 7 behind.** `origin/main` carries a second contributor's work (modules, resilience, pressure safety, drills, and a newer `src/design/` area). **It has NOT been merged and the owner has put the merge on hold.** |
| Remote reachable? | **Yes.** `git ls-remote` succeeded on 2026-12-12 and `git fetch --dry-run` reported nothing new, so `02143de` is current, not a stale local copy. The branch has stopped moving; it is **Mohit** who is unavailable, not the remote. (An earlier note in this session said the remote was unreachable — that was wrong.) |
| Other remote branches | `refs/heads/suman` = `afd3a3221bd434756de788711650ab1841a89cf0` (not examined) |
| **Conflict set, re-measured 2026-12-12** against `02143de`, read-only via `git merge-tree --write-tree` | **9 files:** `README.md`, `docs/UI_REGRESSION_CHECKLIST.md`, `src/App.tsx`, `src/components/HabitatCanvas.tsx`, `src/components/ResultsPanel.tsx`, `src/domain/audit.ts`, `src/mission/mission.ts`, `src/sim/useLifeSupport.ts`, `src/styles.css`. **Three of these — `ResultsPanel.tsx`, `styles.css`, `audit.ts` — are files M24 has edited**, so the merge must keep both sides there, not take one wholesale. `docs/UI_REGRESSION_CHECKLIST.md` is now also one of ours. |
| Committed and pushed | Everything up to and including **M23** is committed locally (`7ea0446`); M19–M23 are committed but **not pushed** |
| **Uncommitted** | **All of M24** — 17 modified files and 7 untracked ones (§1.1). Nothing is committed, pushed or deployed. |
| Deployed | **Never deployed.** There is no hosting. |
| Git-ignored local files | `CLAUDE.md` and `START_HERE_FOR_CLAUDE.md` (project instructions, **not in git**; `DECISIONS_AND_CONSTRAINTS.md` restates their rules), `.claude/launch.json` (dev-server config for the desktop preview) |

### 1.1 The uncommitted M24 change
**Untracked (new) files:**
- **docs:** `docs/M24_ARCHITECTURE.md`, `docs/M24_DECISION_REGISTER.md`, `docs/M24_CONTRACTS.md`
- **engine:** `src/safety/scenarios.ts` (egress emergency families)
- **tests:** `src/safety/scenarios.test.ts`, `src/safety/contracts.test.ts`, `src/safety/layering.test.ts`, `src/staleKeys.test.ts`, `src/m24compat.test.ts`

**Renamed:** `src/mission/stressTest.ts` → `src/safety/stressTest.ts` (D-045; no logic changed, 9 import sites updated).

**Modified:** `docs/DECISIONS.md`, `docs/M22_REPORTS.md`, `docs/UI_REGRESSION_CHECKLIST.md`,
`docs/HANDOVER/{CURRENT_STATUS,NEXT_STEPS}.md`, `src/domain/audit.ts`, `src/domain/audit.test.ts`,
`src/components/{ResultsPanel,LibraryDialog,StressTestPanel}.tsx`, `src/report/{auditReport,report.test}.ts`,
`src/styles.css`, `src/{results,thresholds}.ts` and their tests, `src/mission/{m19,m20}.test.ts`.

**Reviewed for removals, twice, most recently 2026-12-12 after the defect fixes.** The tracked diff is 504
insertions and 34 deletions; **20 of the 34 are in `src/` and every one was read.** Eleven are import paths
rewritten by the file move, one is a comment path, one is `const CATEGORY_LABEL` widened to `export const`,
one is the report version string, and the rest are lines replaced by longer versions of themselves. The
other 14 deletions are in documentation this session rewrote.

Checked mechanically, not by eye: **no export was lost** from `domain/audit.ts`, `report/auditReport.ts`,
`results.ts`, `thresholds.ts`, `components/StressTestPanel.tsx` or `safety/stressTest.ts` (compared across
the rename: every function survives, 252 → 268 lines, and the only new names are four locals in the egress
block). No field was dropped from `StressResult` or the report summary. All 8 report sections and all 5
summary rows still render — confirmed by rendering a real report, after an earlier check misread a
multi-line expression and appeared to show two rows missing. No test was deleted (`audit.test.ts` 13 → 20,
`report.test.ts` 21 → 25, `scenarios.test.ts` 11 → 16), and the panel gained a section rather than losing
one (3 → 4 `<h3>`).

To see the exact list: `git status --short`. To see the size of the change: `git diff --stat`.

> ⚠ M24 is only in this working tree, so **transferring by `git clone` loses it**. Either the owner commits
> it first (only with explicit approval), or the next account works on this same folder or a copy of it.
> M19–M23 are committed at `7ea0446` but **not pushed**, so a clone from `origin` does not have them either.

## 2. Latest verified results (run 2026-12-12 on this machine: Node v22.23.2, npm 10.9.8, macOS arm64, 10 cores)
| Check | Command | Result |
|---|---|---|
| Unit pass (parallel) | `npm run test:unit` | **47 files, 619 passed, 33 skipped** (27 are the `[perf]` tests; 6 are the contract tests, skipped because the engines they check are not on this branch), 29.3 / 29.9 / 30.4 s |
| Perf pass (sequential) | `npm run test:perf` | **21 files, 27 passed**, 57.8 / 57.8 / 57.9 s |
| Total | `npm test` = both passes | **646 pass, 0 fail** (619 unit + 27 perf), **identical on three consecutive runs** of both passes |
| TypeScript | `npx tsc --noEmit` | **Clean**, no output |
| Production build | `npm run build` | **Succeeds** (`tsc` and `vite build`, 1.17 s) |

**M24 has added 51 tests so far** (568 → 619 unit), across seven files: `safety/scenarios.test.ts` (16),
`safety/contracts.test.ts` (4 + 6 skipped-as-blocked), `safety/layering.test.ts` (2), `staleKeys.test.ts`
(10), `m24compat.test.ts` (6), plus 7 in `domain/audit.test.ts` and 4 in `report/report.test.ts`.

**No test was deleted or weakened.** Two assertions changed, both because the behaviour they described
changed deliberately: the report format string moved 1.0 → 1.2 (section 1 and section 7 gained rows), and a
door-count message became "N openable internal door(s)" when doors already locked stopped being counted. One
test was *replaced* rather than changed — the egress summary test re-used the implementation's own
comparison, so it passed with the ranking defect in place; it now asserts the property.

**The 6 skipped contract tests are blocked work, not passing work.** They are reported as skipped on
purpose, so the count cannot be mistaken for coverage of engines that are not here.

The figures below this line are from the M23 session and were not re-measured for M24.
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
**M24 is unfinished by decision** — see §0.2, §0.3 and §0.4. The merge is on hold, so D-01 and every decision
downstream of it (D-04, D-05, D-06, D-07a, D-09a, D-10), the approved D-043, D-045's remaining three file
moves and D-047's last two scenario families are all waiting on it. D-07b is on hold separately by the
owner's instruction, pending measurement.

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


## §9 — The `origin/main` merge (2026-12-13)

Approved by the owner in this session ("i want to push everything done til now on main", then "Merge into
main"). Merge parents: ours `57fe504` (the M24 commit), theirs `36a4eaa`.

**Scale.** 140 files changed. 12 conflicted, 34 hunks. Every conflict was resolved by keeping both sides;
nothing from either branch was dropped. Verified mechanically: no export present in either parent is
missing from the merged tree, and all 13 feature anchors (Thresholds button and dialog, stress panel,
report export, D-044 unscored note, D-047 egress emergencies, saved stress results, mission snapshot
limits, Design Intelligence, Reports panel, volume ledger, modules panel) are still wired.

**The four decisions it forced** are D-048 (stylesheet), D-049 (`emergency.zoneId`), D-050 (three engines
moved to `src/safety/`), D-051 (the stress test's exit requirement) in [DECISIONS.md](../DECISIONS.md).

**Bugs the merge introduced, found and fixed here:**

| What | Found by | Fix |
| --- | --- | --- |
| `auditInputKey` omitted `modules`, `moduleConnections`, `coreIsolated`, so a modular project's audit stayed marked fresh after a module moved | `staleKeys.test.ts` (D-11), which fails to compile when a scenario field is unclassified | the three fields joined the key and the classification |
| six upward imports across the engine layers | `layering.test.ts` (D-02) | D-050 |
| `?? ` in the emergency room draw skipped `rnd()`, so the same seed diverged | read during conflict resolution | D-049 |
| a layout with no exit passed the stress test's validation | `m19.test.ts` | D-051 |
| the thresholds dialog rendered as collapsed columns | opening it in a browser | D-048 |

**Verification, 2026-12-13.** `npx tsc --noEmit` clean. `npm run test:unit` three consecutive runs:
774 passed, 27 skipped, 63 files, every run. `npm run test:perf` three runs: 27 passed, every run.
`npm run build` succeeds (the >500 kB chunk warning is pre-existing and is an M25 item).
Browser at 1366 × 768: app loads with no console errors, no horizontal overflow, seven right-hand panels
mounted, the thresholds dialog renders correctly with all three tabs, the audit runs, and the export and
stress controls are present.

**Not verified in a browser:** the multi-storey and modular paths (the three-deck demo is behind a
`confirm()` the Claude browser pane cannot answer), Design Intelligence generation, and the Emergency
Simulation workspace. These are covered by unit tests only — walk them by hand before the demo.
