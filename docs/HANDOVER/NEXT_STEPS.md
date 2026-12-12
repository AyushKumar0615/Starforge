# Next steps (in priority order)

> **M23 is complete and verified** (2026-12-12): `npm test` passes 597/597 on three consecutive runs, the
> build succeeds, and the browser checklist in §4 has been walked in full. Nothing is committed. The items
> below are what comes *after* M23, and need the owner's agreement first.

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
