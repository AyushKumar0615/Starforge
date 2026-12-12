# Next steps (in priority order)

> ## The modular and Design Intelligence paths were walked in a browser (2026-12-13)
>
> Both paths work end to end, failure cases included; the table is in
> [CURRENT_STATUS.md](CURRENT_STATUS.md). Two defects were found there and fixed: Design Intelligence
> generated from values it had refused on screen, and the "candidate applied" note outlived a Restore.
> Regression tests are in `src/components/designPanel.test.tsx`. After the fixes: `tsc` clean,
> 779 unit tests pass in 64 files, 27 benchmarks pass, the build succeeds. **Nothing is committed.**
>
> Two things this turned up that are worth doing next, neither urgent:
>
> 1. **There is no DOM test environment.** Components are rendered with `renderToString`, so no test can
>    click anything. Both defects above were reachable only by hand. Adding `jsdom` plus a testing library
>    would let the apply/restore and field-validation flows be tested rather than walked.
> 2. **Both are now walked (2026-12-13).** The multi-storey path and the Emergency Simulation workspace are
>    verified end to end; the table is in [CURRENT_STATUS.md](CURRENT_STATUS.md). The multi-storey path was
>    never blocked by a `confirm()` -- "Load 3-deck demo" is not guarded, only removing a storey is -- so the
>    old M25 item about that dialog can be dropped.
> 3. **The OK side of every `confirm()` is still undriven.** The browser pane answers Cancel in ~2 ms and
>    shows no dialog, so Cancel paths test natively and OK paths cannot be reached there at all. Driving them
>    needs Claude in Chrome connected, or moving these confirmations into in-page dialogs, which would also
>    make them testable. Worth deciding before the demo.

> **M23 is complete and verified** (2026-12-12): `npm test` passes 597/597 on three consecutive runs, the
> build succeeds, and the browser checklist in §4 has been walked in full. Nothing is committed. The items
> below are what comes *after* M23, and need the owner's agreement first.

> ## M24 is in progress and partly blocked (2026-12-12)
>
> **Read §0 of [CURRENT_STATUS.md](CURRENT_STATUS.md) first** — it has the four tiers (done / partial /
> approved-not-started / blocked) and the verified figures. In short:
>
> - **The independent work is finished.** Nothing approved for M24 can still be built here. 646 tests pass
>   on three consecutive runs; `tsc --noEmit` and `npm run build` are clean.
> - **Everything still open needs Mohit's branch**, which is unavailable. D-02's last three file moves,
>   D-08's last two scenario families and D-043 all need files that do not exist in this tree.
> - **Do not write those engines here.** A replacement module, egress or evacuation engine is forbidden for
>   this milestone, and `src/safety/contracts.test.ts` fails if one appears under any name.
> - **What he must supply is specified**, per export and per assumption, in
>   [../M24_CONTRACTS.md](../M24_CONTRACTS.md). The contract tests turn themselves on when the files land.
> - **Do not merge, commit, push or deploy.** `HEAD` is still `7ea0446`; `main...origin/main` is ahead 1,
>   behind 7, and the conflict set is nine files, three of which M24 has edited.
>
> **M24 is parked as PARTIALLY COMPLETE (2026-12-12).** Both new UI controls were driven by hand in a
> browser and the results are in `CURRENT_STATUS.md` §0.5; two states could not be reached there and are
> flagged in `../UI_REGRESSION_CHECKLIST.md` §T as "walk by hand before the demo".
>
> **The next step is a decision for the owner, not a coding task:** commit the M24 work or leave it
> uncommitted, and then either get the branch or proceed without it. **A proposed M25 that needs none of
> Mohit's code is in [../M25_PLAN.md](../M25_PLAN.md)** — finish the two unverified UI states, remove the
> `confirm()` that blocks automated testing of the Floors dialog, and lift the one-exit restriction in
> `validate.ts`, which is what currently stops the egress scenarios telling good layouts from bad ones.

For every task:
1. Inspect the relevant files.
2. Make the smallest complete change.
3. Run `npm run test:unit`, then `npm run test:perf`, then `npm run build`.
4. Check the change in the browser.
5. Update the docs.

**Don't commit, push or deploy without the owner's explicit approval.**

## 1. Finish M23 (immediate)
Items 1–6 of the earlier list are done (2026-12-12); see `MILESTONE_HISTORY.md` §M23 and `CURRENT_STATUS.md` §2
for the figures. What is left:

1. **Nothing.** The browser checklist in §4 was walked in full on 2026-12-12 and four bugs were found and
   fixed along the way (see `docs/M23_INTEGRATION.md` §9). M23 is complete and verified.
2. **Watch the per-test timeout.** `vite.config.ts` now sets `testTimeout: 30_000`, because Vitest's 5 s
   default was failing heavy deterministic simulations whenever the parallel pass saturated the machine
   (see `docs/M23_INTEGRATION.md` §6). If a test ever hits 30 s, that is a real hang or a real regression —
   find the cause; do not raise it again.

## 2. Integration and hardening still worth doing (after M23, only with the owner's agreement)
- Use one mechanism for stale checks: audit (`auditInputKey`), optimizer (`layoutKey`) and stress test
  (`stressKey`) each build their own key. They now react to the same inputs; unifying them, and documenting
  what each depends on, is still open.
- Manual pass through `docs/UI_REGRESSION_CHECKLIST.md` on a real phone or tablet and in Safari and Firefox,
  if available.
- Check large habitats in the browser (10 storeys × 200 rooms): editing, audit through the worker, 3D frame
  rate, report export, and the size of a saved stress-test result in `localStorage`.

## 3. Owner-requested items that are NOT to be started yet
- **Final demo preparation** (scripts, recordings, the Round 2 deck): only after development is complete and
  the owner asks. `docs/DEMO_SCRIPT.md` exists from earlier work.
- **Committing or pushing M19–M23:** only on the owner's explicit instruction. Commits are authored as the
  owner, with no AI co-author trailer.

## 4. Final validation checklist (browser, `npm run dev` → http://localhost:5173)
- [ ] **Load demo**, then **Run habitat audit**: score 65 / 100, UNSAFE, findings listed, routes drawn.
- [ ] **Load the 3-deck demo** (Floors…): switch storeys, audit, routes across stairs.
- [ ] **Editing:** add, move, resize and delete a zone of each of the 7 types; undo and redo; keyboard moves.
- [ ] **Staleness:**
  - rename and save keep the audit current;
  - moving a zone or changing the crew makes it stale;
  - **Thresholds → Save and apply** makes it stale;
  - re-running clears it.
- [ ] **Optimizer:** Find improvements, preview, apply and reject; the result turns stale after an edit
      **and after adding a storey or a connection** (B1); applying a suggestion with custom thresholds does
      not make the panel stale.
- [ ] **Stress test:** run in each mode (automatic, per room type, chosen room); results turn stale after an
      edit or a threshold change; **save the layout, reopen it, and the result is restored** (and a layout
      with no saved result shows nothing).
- [ ] **Thresholds dialog:** validation errors block saving; Reset all to defaults; the header shows
      "Thresholds · custom" when a value differs.
- [ ] **Export PDF and Export Markdown:**
  - file names are correct;
  - the PDF opens with a plan per storey;
  - the values match the screen;
  - the stale notes appear after an edit.
- [ ] **Missions:** create, run, apply an emergency action, save, reload and compare.
- [ ] **3D view:** opens, view modes work, walkthrough works, mission overlay shows.
- [ ] **Library:** save, open and compare two layouts; JSON export and import.
- [ ] **Storage recovery:**
  - corrupt `orbital.layouts`, `orbital.thresholds` and `orbital.results` in DevTools, then reload;
  - all warnings show and backups are kept;
  - **restore the original data afterwards.**
- [ ] **Layout:** no horizontal scroll at 1366×768 or at 375 px wide.
- [ ] **Console:** no new errors.
