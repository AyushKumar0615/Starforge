# ORBITAL M23: Full-system integration and reliability hardening

Status: done. No new dependency, no backend, no AI-generated assessment. Nothing was rewritten; every fix is local to the code that had the problem.

## 1. What was checked
| Area | How |
|---|---|
| Emergencies × sites × mission models | Every emergency (none, breach, power, O₂, malfunction, fire, contamination) on lunar, Mars, orbit and Earth sites, with the M13, M14, M15 and M18 models, on the single-room and three-deck demos (208 runs). Each run applies 14 crew actions and simulates 30 h. Checked: no exception, no NaN in mission state, room states, air flows, markers, the 3D input and the mission report, and the stored mission passes `missionProblems`. **No problems found.** |
| Thresholds | Every threshold at its minimum and its maximum (59 valid sets): audit, egress, optimizer evaluation and report. Stress test at the extremes of its window, weight, O₂ and walking-speed settings. **One bug found** (ACC-01, below). |
| Odd layouts | One room, no doors, a trapped room, crew of 1, three decks: audit, stress test, report Markdown and PDF. No problems once ACC-01 was fixed. |
| Change propagation | In the browser: a layout edit, a rename, a save and a threshold change, each checked for audit staleness, the export warning and report content. **One bug found** (stale after rename or save, below). |
| Storage recovery | In the browser, with both stored layouts and thresholds corrupted. **One bug found** (lost warning, below). Your stored data was restored after the test. |
| Layout | Checked at 1366 × 768 and at 375 px wide (DOM measurement: no control outside the viewport, no horizontal scroll). |
| Performance | Per-render work measured on a 2,000-room building. |

## 2. Bugs fixed
1. **ACC-01 said "door is undefined m wide"** (`src/domain/audit.ts`)
   - *Problem:* doors without their own width use the default width, but the message and evidence printed the missing value. It showed whenever the accessible width threshold was raised above the default door width, and it reached the PDF and Markdown report.
   - *Fix:* the finding now states the effective width, marked "(default width)".
2. **A valid audit turned stale after renaming or saving** (`src/App.tsx`, `auditInputKey` in `src/domain/audit.ts`)
   - *Problem:* staleness compared the whole layout JSON, including the name and the `updatedAt` time that saving sets. Saving right after an audit greyed out the results, warned on export and hid the error highlights.
   - *Fix:* staleness now compares only what the audit depends on (crew, mission length, habitat, exits, rooms, storeys) and the values of the layout thresholds. The report title uses the current name.
3. **One storage warning was lost** (`src/App.tsx`)
   - *Problem:* when the saved layouts and the thresholds were both unreadable, the thresholds warning replaced the layouts warning, so the user was never told their layouts had been set aside.
   - *Fix:* both are shown.

## 3. Performance
- **Serialising the layout:** `App` serialised the whole layout to JSON on every render, twice. It is now done once per change (about 1 ms per 2,000 rooms), and the saved copy is serialised only when it changes.
- **Stress-test validation:** the stress-test panel validated the layout on every render; it now does so once per layout.
- **Report size:** a 200-room report takes about 20 ms (see M22).

## 4. Report: plan drawing (an M22 limitation addressed)
- **Plans:** the Rooms section now has a vector plan of every storey, with rooms coloured by the same risk classification as the room table and the exits in green. It is drawn with plain PDF operators, so there is still no dependency and it works offline.
- **Markdown:** the Markdown version names each plan and points to the PDF.
- **Layout:** each caption stays on the same page as its drawing.

## 5. Tests
`src/m23.test.ts` (9 tests):
- the audit staleness key: ignores name, id and save time; reacts to geometry, crew, mission length, exits and storeys;
- the ACC-01 message;
- every threshold at its minimum and maximum, with no NaN or undefined in the audit or report;
- every emergency on the M18 model on two sites and both demos, with crew actions: finite and storable;
- plan blocks: one per storey, every room drawn with its report risk, exits only on the ground deck; drawn in the PDF and named in the Markdown.

The full sweep (all four sites and four models) was run once during the review and is not part of the suite, to keep it fast.

`src/results.test.ts` (7 tests) covers the saved stress-test results of §8: round trip, staleness, data saved before this version, corrupt and unknown-version data, records that are not usable, pruning, and a storage failure.

## 6. Two test passes instead of one (benchmark split)
Timing assertions and functional assertions now run in separate passes, because a timing check is a
measurement of the machine, not of the code, and it failed whenever the suite saturated the CPU.

| Command | What runs | How |
|---|---|---|
| `npm run test:unit` | every functional test; `[perf]` tests skipped | parallel (the default) |
| `npm run test:perf` | only `[perf]` tests (`ORBITAL_PERF=1`) | `--no-file-parallelism`: one file at a time |
| `npm test` | the unit pass, then the perf pass | — |

- `src/testing/perf.ts` provides `perfIt` (registers a `[perf]` test, skipped unless `ORBITAL_PERF=1`), `best` and `bestAsync` (best of N after a warm-up).
- 27 timing tests across 21 files were converted. No limit was relaxed; two were tightened (report model + PDF 5000 → 500 ms; optimizer cache warm < 0.85 × cold, previously only warm < cold).
- The M18 benchmark that used to fail (above) now alternates the M15 and M18 runs with a warm-up and best of 3: **0.088–0.094 ms per step on 800 rooms** against the unchanged 0.25 ms limit.

**Do the optimizer and stress-test benchmarks interfere?** No: the perf pass is sequential, so they never
overlap. Measured on this machine (Node 22.23.2, 10 cores), each file alone versus the same figure inside
the full perf pass:

| Benchmark | Run alone | In the perf pass | Difference |
|---|---|---|---|
| M19: 3-deck demo (17 rooms) | 1832 ms | 1819 ms | −0.7 % |
| M19: 100-room storey | 4333 ms | 4348 ms | +0.3 % |
| M20: per-room-type mode | 4020 ms | 4000 ms | −0.5 % |
| Optimizer search, 200 zones | 3392 ms | 3393 ms | 0.0 % |
| Optimizer client, 200 zones | cold 3306 / warm 2313 ms (×0.70) | cold 3285 / warm 2299 ms (×0.70) | ×0.70 either way |

Every figure is within about 1 % of the isolated run, so the pass order does not change the measurements.

**The unit pass on a busy machine.** With ten CPU-saturating processes on ten cores, no timing assertion
failed — the unit pass no longer contains any. Eight heavy simulation tests instead exceeded Vitest's
default 5 s *per-test timeout*, among them ones in `src/mission/m15.test.ts`, `src/mission/m19.test.ts`,
`src/optimize/alternatives.test.ts` and `src/report/report.test.ts`. The same thing then happened with no
artificial load at all, on the third of three consecutive `npm test` runs (`report.test.ts` and
`m15.test.ts`, one test each): the unit pass itself runs 42 files across 10 cores, and several tests
simulate whole mission days of deterministic physics, 1–5 s of CPU each.

The cause is the harness, not the code: a 5 s per-test timeout is an accidental timing assertion inside the
one pass that D-038 deliberately freed of timing assertions. `vite.config.ts` now sets
`test: { testTimeout: 30_000 }` — about three times the worst figure measured under heavy competition
(9.7 s), still short enough to catch a genuine hang. **No assertion, threshold or benchmark limit was
changed;** every real timing limit still lives in the perf pass, where one file runs at a time.

One file was fixed instead of given more time: `src/results.test.ts` ran a full stress test per test case
(about 850 ms each, over 5 s under load). It now runs one at module scope, as the optimizer tests do, and
its seven tests take 4 ms in total.

## 7. PDF, browser and device limitations
Consolidated here (also in `docs/M22_REPORTS.md` §6 and `docs/HANDOVER/CURRENT_STATUS.md` §5).

**PDF export** (hand-written PDF 1.4 writer, `src/report/pdf.ts`; no dependency, works offline):
- Helvetica and Helvetica-Bold with WinAnsi encoding only, so characters outside Western European text
  (for example Devanagari, Chinese, Japanese, Korean, Cyrillic, Greek, emoji) are written as `?`. Layout and
  room names in those scripts should be exported as Markdown.
- Not tagged and not PDF/A: there is no reading order, no alternative text and no document language, so a
  screen reader gets an unstructured page. **The Markdown export is the accessible alternative** and carries
  the same content.
- Plans are vector 2D drawings, one per storey; there is no 3D image and no photograph.
- No embedded fonts (the two base-14 fonts are assumed present), no encryption, no digital signature, no
  attachments, no bookmarks or hyperlinks.
- Page size is fixed A4 portrait; very long room names are clipped rather than wrapped mid-word.

**Browsers and devices:**
- Verified only in the built-in Chromium preview pane at 1366 × 768 and at 375 px width (width emulation,
  not a real device). **Safari, Firefox and real phones and tablets have not been tested.**
- Touch gestures (pinch, two-finger pan) in the 2D editor and the 3D view were never exercised on a
  touchscreen; pointer events are used throughout, so they are expected to work, but this is untested.
- The 3D view needs WebGL 2; there is no software fallback, only the 2D editor.
- Web Workers are used for the audit, the optimizer and the forecast, each with an in-page fallback, so the
  app works without them (with a smaller work budget and a brief pause).
- `localStorage` is required for saving; in private windows that block it, saving is disabled and the app
  warns. All stored data is per browser and per origin: JSON export is the only backup and the only
  transfer between browsers or machines.
- Nothing was measured on a low-end device; the 10-storey × 200-room case was only measured in tests.

## 8. Saved stress-test results, and why optimizer runs are not saved
Stress-test results are now stored with layouts, in their own key (`src/results.ts`, `orbital.results`,
schema 1), never inside a layout:
- the layout format, the JSON export and layout comparison are unchanged, and layouts saved before this
  version load exactly as before;
- each record keeps the `stressKey` it was computed for, so a restored result that no longer matches the
  layout or the options is shown as stale, exactly like one from the current session;
- a result is written when the layout is saved and restored when it is opened, so the panel and the
  exported report always show the same thing;
- results for layouts that no longer exist are dropped on the next save, so the key cannot grow without
  limit (one result is about 15 kB on the demo layout and grows with the number of rooms);
- unreadable data is kept under `orbital.results.unreadable-backup` and reported, as the layout store does,
  and a storage failure never prevents the layout itself from being saved.

**Optimizer runs are deliberately not saved.** Restoring one as a usable run would mean storing the whole
`SearchResult` — both evaluations with their full egress grids, per step — which is megabytes for a large
layout and would crowd out the layouts themselves in `localStorage`. Storing only its report summary was
rejected for a different reason: the report would then contain an optimizer section that the Optimize panel
cannot show, which is exactly the kind of misleading state this project avoids. Suggestions are also
re-validated against the current layout before any preview or apply (`checkRecommendation`), so a stored
run would have to be re-checked anyway. Re-running the optimizer costs seconds and is the honest option.

## 9. Browser recheck (2026-12-12), and what it found
Walked in the built-in Chromium preview at 1366 × 768 and 375 px. Audit on the demo layout: **65 / 100,
UNSAFE**, findings and routes drawn. Optimizer: 7 suggestions, preview and apply. Stress test: run, saved,
reopened. Report: Markdown with all eight sections and the prototype disclaimer, PDF 56 kB starting
`%PDF-1.4`. 3D view renders. No horizontal overflow at either width. **No console errors.**

A second pass covered the rest of M19–M22: the **3-deck demo** (3 storeys, 4 connections, audit 65/100 with
findings named by storey, and "5/5 zones reach an exit via stairs/ladders" on the Lab deck), **undo and redo**
(7 → 8 → 7 → 8 rooms), **keyboard editing** (arrow keys move on the 0.5 m grid; zones carry accessible
labels), **the library** (save, open, side-by-side comparison with score, status, errors, warnings and
"better" markers), **JSON export and import** (a re-import of the same file adds nothing; a layout with a new
id is added), and **missions** (create, launch, run at 1 h/s, habitat action, save, reload with progress
intact, compare two missions, Markdown and JSON reports).

Five bugs were found and fixed:

1. **The Thresholds dialog was drawn on every page load** (`src/styles.css`). `.thresholds` set
   `display: flex` unconditionally, which overrode the browser's `dialog:not([open]) { display: none }`, so
   the closed dialog covered the app on startup — a `.thresholds[open]` rule with the same value was
   already there, so the unconditional one was simply wrong. `display` is now only on `[open]`.
2. **The report said a stress test had not been run "in this session"** (`src/report/auditReport.ts`), which
   stopped being true once results are saved with layouts. It now says no stress test is available because
   none was run and none was saved.
3. **An unguarded `setPointerCapture` could abort a drag** (`src/components/HabitatCanvas.tsx`). The call
   throws `NotFoundError` when the pointer is already gone — a very fast tap or a cancelled touch — and the
   exception left `drag.current` unset, so the gesture was lost and an uncaught error reached the console.
   The drag state is now set first and the capture is attempted in a `try`; pointer move, up and cancel are
   on the SVG root, so a drag works without capture. This matters most on touch devices, which are the
   untested platform in §7.

A later audit of the whole repository (`/ponytail-audit`) found two more, both fixed and verified in the
browser:

4. **Running the audit wiped a stress-test result that was on screen** (`src/components/ResultsPanel.tsx`).
   The panel returned a different `<aside>` for "no audit yet", which put `stress` at another index among
   its children. React rebuilds a child that moves, so `StressTestPanel` was destroyed and recreated and the
   result it held was gone — ~30 s of simulation, with no message, and the report's stress section empty at
   the moment you would export it. A *saved* result survived (the rebuilt panel re-reads it), which is why
   this had not been noticed. There is now one panel with the body conditional inside it, so `routes`,
   `stress` and the disclaimer keep their positions; the audit body moved to an `AuditBody` component in the
   same file. Pinned by a test that compares the index of `stress` among the panel's children in both
   states (checked against the old structure: it was 3 and 7, so the test does fail on the old code).
5. **Two browser tabs silently erased each other's saved layouts** (`src/storage.ts`). Each tab holds the
   library copy it read when it opened, and `saveLayouts` wrote that whole copy back, so the second tab to
   save overwrote everything the first had saved since — no warning, no recovery. `saveLayouts` now compares
   the stored `savedAt` stamp with the one this tab last read or wrote and refuses with `CONFLICT`
   ("Another tab saved layouts after this tab loaded them…") instead of guessing how to merge. Verified with
   two real tabs: the second tab's save is refused, the first tab's layout is untouched, and after a reload
   the second tab saves normally. `orbital.missions`, `orbital.results` and `orbital.thresholds` still have
   this weakness; they were left alone because each has a different shape and the layouts are what a user
   would lose.

**B1 is narrower than the handover described.** The handover said adding a storey leaves optimizer
suggestions looking current. It does not: `App.tsx` replaces the whole Optimize panel with a
"single-storey layouts only" notice as soon as a layout has more than one storey or any connection, so a
run can never be displayed next to a multi-storey layout. The key fix is still right (`isStale` is now
honest for every caller), but its *user-visible* effect is the second bug it uncovered, which was real and
is now verified fixed in the browser: `OptimizePanel` built its apply-history key with the **default**
assumptions while comparing it against a key built with the **active** ones, so with any custom threshold
the panel went stale the instant a suggestion was applied. Because the optimizer only ever runs on
single-storey layouts, `layoutKey` also deliberately leaves floor names out: renaming the ground storey
sets `building.groundName`, and a rename must not invalidate a valid run (the same rule as the audit key).

## 10. Not changed, and open
- **Optimizer scope:** the search still works on one storey at a time. Its *stale* key now covers the whole
  building (so adding a storey or a connection marks a run stale), while the evaluation cache key stays
  scoped to one storey, which is what it evaluates.
- **Three stale mechanisms:** the audit (`auditInputKey`), the optimizer (`layoutKey`) and the stress test
  (`stressKey`) each build their own key. They now react to the same inputs, but unifying them is still open.
- **Prototype only:** all thresholds remain prototype assumptions; nothing here is a certification.
