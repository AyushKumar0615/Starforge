# Test Plan

## Unit tests — required

### Geometry
- Rectangle intersection detects partial overlap.
- Edge-touching rectangles are not considered overlapping.
- Containment is detected as overlap.
- Out-of-bounds detection works on each edge.
- Area calculation is correct.

### Rule engine
- No findings for a valid sample layout.
- Overlap produces GEO-02.
- Out-of-bounds produces GEO-01.
- Area per crew member changes with crew size.
- Adjacency and noise findings reference correct zones.
- Blocked/unreachable exit produces egress finding.
- Identical input produces identical score and findings.

### Persistence
- Save and load round trip.
- Invalid JSON does not crash app.
- Unknown schema version is handled safely.
- Duplicate names/IDs do not corrupt records.

## Manual end-to-end test

1. Load the demo scenario.
2. Run audit and inspect findings.
3. Select a flagged zone from the finding list.
4. Move it to resolve one issue.
5. Re-run audit and verify finding disappears.
6. Block an exit route and verify egress warning appears.
7. Save scenario.
8. Refresh browser and reopen it.
9. Duplicate scenario, make a change, and compare.
10. Complete all steps without developer tools.

## Release gate

- `npm test` (or configured equivalent) passes.
- `npm run build` passes.
- No critical console errors.
- No inert primary controls.
- Demo works at 1366×768.

## Last verified run (2026-11-19, quality review)

- `npm test`: 22/22 passed. `npm run build`: passed.
- Manual end-to-end in Chromium at 1366×768:
  - New scenario → added all seven zone types; all seven reach the exit.
  - Mouse move and corner resize snap to 0.5 m.
  - Audit: 75 / CAUTION with 5 warnings, which matches the hand-calculated score.
  - Fixed every finding via the inspector → 100 / SAFE.
  - Blocked the exit → EGR-01 ×7 + EGR-02, UNSAFE. 0.8 m exit → EGR-03.
  - Crew 0 shows "Minimum 1" and is not applied.
  - Save → reload → open → duplicate → edit (keyboard move, Delete) → save → compare: 100 SAFE vs 90 CAUTION.
  - Rename keeps the open layout "Saved". Delete works.
  - Corrupted storage shows a banner and the backup key is written.
  - No console errors.
- Mobile 375×812: no horizontal overflow; the plan sizes to its aspect ratio above the panels.

## Undo (2026-11-19)

- Unit (`src/undo.test.ts`):
  - A deleted zone is restored identically: position, size, type, name, notes and list order.
  - Several deletions undo in reverse order.
  - Later unrelated edits survive an undo.
  - Undo never duplicates a zone that already exists.
  - Add and move/resize can be undone.
  - The stack is capped at 100 entries.
- Browser:
  - Undo is disabled at start.
  - Keyboard Delete → real Cmd+Z restored the zone exactly and selected it; no navigation.
  - Ctrl+Z / Cmd+Z inside the scenario name field did not trigger app undo.
  - Mouse drag → Undo button restored the position, and a second click restored an earlier delete.
  - No console errors.

## Import / export (2026-11-19)

- Unit (`src/transfer.test.ts`, 10 tests):
  - Export format and file names.
  - Round trip of one layout and of all layouts, including notes and timestamps.
  - Unchanged duplicates are skipped.
  - An id clash gets a new id and the saved layout is not changed.
  - Name clashes are numbered "(imported)", "(imported 2)".
  - Malformed, foreign and empty files are rejected.
  - Schema version 2 and "1" are rejected.
  - Rejected data: negative or huge dimensions, fractional crew, zero-size zones, unknown zone types, duplicate zone ids, exits off the boundary, bad dates, missing zones.
  - Duplicate layout ids inside one file are rejected.
- Browser:
  - Row export downloaded the expected file name with 7 zones.
  - Re-importing the same file → "nothing new".
  - Importing an edited copy → added as "(imported)" with a new id; the original was unchanged.
  - Schema v2, negative width and non-JSON files → red messages, nothing imported.
  - Export all → cleared storage → import → stored data byte-for-byte identical.
  - No console errors.

## Review fixes: data integrity, import safety, performance (2026-11-19)

- Unit tests: 45 pass.
  - Records that fail validation, including a 3,000-character note and a duplicate id, survive repeated load/save cycles, even saving an empty library.
  - Suffixed names stay within 2,000 characters and stay valid.
  - Rejected exits: zero, two, a non-list, width 0 or 11, opening past a corner, off the wall, null position.
  - 60.5 m habitat and 201 zones rejected.
  - Mutation test: 198 junk variants never throw, never change saved layouts, and every accepted layout can be audited and opened.
  - Audit at 60 m with 200 zones runs under 1 s (measured about 47 ms per route calculation).
- Browser (Chromium, 1366×768):
  - Zero-exit file rejected; storage untouched.
  - 200-zone, 60 m layout imported, opened, all routes shown; palette disabled with a limit message.
  - Drag on that layout: median 4.6 ms per pointer move (p95 13.7, max 23); route recalculation runs once on release (36 ms). The label reads "Routes update when you release" during the drag.
  - Invalid stored layout with a 3,000-character note: banner shown, kept unchanged through two reload/save cycles.
  - Name and notes inputs cap at 2,000 characters.
  - Export all → import into an empty store: identical except the documented "(imported)" rename of a duplicate name.
  - No console errors.
- Measured with synthetic pointer events while the browser pane was hidden; the timings are main-thread work per move, not on-screen frame rate.

## ORBITAL 2.0 Phase 1: evacuation engine (2026-11-19)

- Unit tests: 61 pass (the 45 existing tests plus 16 in `src/domain/egress.test.ts`).
  - Pathfinding:
    - Open-floor distance is within 10 % of the straight line, and walk time = distance ÷ speed.
    - A wall with a gap forces a detour that never crosses the wall.
    - A fully blocked corridor gives EGR-01 "no-path" and no group estimate.
    - Routes never pass between two zones that touch only at a corner.
    - A 60 m × 60 m habitat is routed within its boundary.
    - A habitat size that isn't a multiple of 0.5 m works.
  - Doors:
    - The route starts at the door, and a door on the far side adds about 3 m.
    - A door facing the habitat wall or a neighbouring zone is blocked, with the reason stated.
    - The door offset is clamped after a resize.
    - Zones without a door are routable, get EGR-05 info and lose no score.
    - Old door-less layouts validate; bad doors are rejected.
  - Bottlenecks:
    - A 0.5 m gap gives a restricted route, hatched cells and an EGR-04 warning.
    - A 1 m gap is not a bottleneck.
    - A longer clear route is chosen over a shorter narrow one.
  - Time: the group-estimate formula is checked, and EGR-06 fires at crew 120 but not for the demo.
  - Placement: adding all seven types to an empty habitat gives every zone a door and a clear route.
- Browser (Chromium):
  - The demo shows 7 clear routes with doors, distances and times, and a group estimate of 43 s.
  - Stretching Exercise to leave a 0.5 m gap → 2 narrow routes, 4 hatched bottleneck cells, two EGR-04 warnings with locations.
  - Galley door turned to the north wall → red blocked-door marker, "DOOR BLOCKED", an EGR-01 "Door of Galley is blocked" finding, and "Door blocked" in the route table.
  - Drag with synthetic pointer events: route table values unchanged and overlay hidden during the drag; recalculated on release (7.02 → 8.02 m).
  - A legacy 200-zone, 60 m layout without doors imports, opens, shows "any side" tags and one EGR-05 info finding.
    - Drag on that layout: median 9.2 ms per pointer move (max 12.3), 20 ms recalculation on release (main-thread time with the pane hidden; not on-screen frame rate).
  - 375 px phone width: no horizontal overflow.
  - No console errors.
- Multiple exits: not tested end to end, because validation allows exactly one (limitation kept).

## ORBITAL 2.1 M1: optimization metrics (2026-11-19)

- Unit tests: 80 pass (63 existing + 17 in `src/optimize/metrics.test.ts`). The engine refactor kept all 63 existing tests green, including the hand-calculated route distances.
- Hand-calculated cases:
  - **Daily walking:** door-to-door 0.354 + 11 × 0.5 + 0.354 = 6.207 m, giving 18.62 m per crew member per day and 74.49 m for the whole crew. It is the same in both directions. Missing zone types and blocked doors are listed and left out of the total.
  - **Space:**
    - empty 4 × 4 m habitat: 16 m² usable, nothing wasted
    - a sealing wall: 12 m² unreachable, 2 regions, largest free rectangle 12 m²
    - a 0.5 m strip nobody walks through: 2.5 m² sliver
  - **Violation sizes:** demo overlap 1.5 m², exit keep-clear intrusion 0.25 m², noise deficit 1.0; GEO-01 counts the area outside the habitat.
  - **Soft margin:** a 2 m gap falls 0.5 m short of 1.25 × 2 m.
  - **Efficiency cost J:** 1.0 for the baseline under every preset; drops when a term improves; falls back to the floor value when the baseline is 0.
- Determinism (identical metrics for identical input) and data model (`locked` and `dailyTrips` validate and survive export/import; bad values are rejected).
- Performance: `evaluate()` 0.3 ms on the demo, 18.5 ms at 60 m with 200 zones (Node 22, Apple silicon).
- Found and fixed while testing: the per-crew daily distance was computed from an already-rounded mean (18.63 instead of 18.62).

## ORBITAL 2.1 M2–M4: moves, safety gate, search, explanations (2026-11-19)

- Unit tests: 128 pass (80 before + 13 moves + 12 gate + 14 search + 9 explanations).
- **Moves:**
  - The input is never mutated.
  - Move and door change exactly one thing.
  - Rotation swaps width and length about the centre, stays on the grid, and turns the door with the zone (checked geometrically for all 4 sides × 3 offsets). Four rotations restore the original.
  - Swap exchanges centres and keeps sizes, doors and list order; swapping twice restores the original.
  - Generation is deterministic, never touches locked zones (not even as a swap partner), respects the allowed-move switches, keeps every zone inside the habitat and on the grid, and lists each swap once.
- **Gate:**
  - Rejects: a new overlap, leaving the habitat, entering the exit keep-clear area, blocking a door, turning a route narrow, touching a locked zone, resizing, changing a zone's type, removing a zone, changing crew or the trip table, and (strict mode only) a longer longest evacuation route.
  - Accepts: harmless door changes, rotations, and partial repair of an existing error.
- **Search:**
  - Demo: both errors fixed (one through a make-room step), the noise warning fixed, efficiency steps never lengthen the longest evacuation walk.
  - Deterministic; optimizing its own result suggests nothing (no churn); all four presets satisfy the invariants.
  - Locked zones are never moved; door suggestions appear for doorless zones only (never locked ones); move-kind switches are respected.
  - An unfixable error is reported in the notes.
  - Work budget gives a partial-budget result; a fake clock gives partial-time; cancel works.
  - Invariants hold on 12 random layouts.
- **Explanations:**
  - Every record has what and why; every non-door step improves something.
  - Before/after values equal a fresh evaluation.
  - "Could get worse" lists every measured quantity that got worse (recomputed independently).
  - Efficiency steps cite their assumption and never lengthen the longest walk; a lost route counts as worse.
- **Demo result (balanced):** 7 recommendations, ending with 0 errors, 0 warnings and score 100. Longest evacuation walk 10.31 → 9.02 m; daily walking about 56 → 40.6 m per crew member.
- **Performance:**
  - Demo: about 1,330 evaluations in about 0.25 s.
  - 60 m / 200 zones: the default work budget (3 M cell-evaluations ≈ 208 evaluations) ends the run in about 4.2 s, before the 5 s cutoff, so the result is deterministic on this machine. Status "partial-budget", 9 suggestions.
- **Found and fixed while building:**
  - Single-step search could not fix the demo overlap (needs two moves).
  - Partial repairs pushed zones into the main corridor.
  - Swap candidates grew with the square of the zone count (about 35,000 per round), so the 200-zone run hit the clock.
  - Some explanation wording was misleading.

## Review fixes after M4 (2026-11-19)

- 133 tests pass (128 + 5 regression tests).
- **Preset:** the efficiency reason follows `result.preset`. With synthetic gains of evacuation −10 % and walking −5 %, the "circulation" preset says "Shortens daily walking" and "safety" says "Shortens evacuation walking".
- **Make-room text:** states the gate guarantee (no new or larger error, no route worse, longest walk not longer), lists every trade-off, and the guarantee is verified on the step itself.
- **Repair order:** no partial repair in the demo unless it is a make-room step, and all repairs come before improvements. Mutation check: putting back the old order makes this test fail.
- **No reintroduced errors:** no step adds a new error id, and the error count never rises.
- **Partial-repair fallback:** a case where the overlap can only shrink (5 × 3 m habitat) uses partial repairs, each shrinking the error.

## ORBITAL 2.1 M5: worker, cache, cancellation (2026-11-19)

**Automated:** 150 tests pass (133 + 6 cache + 11 client/worker).
- **Cache:**
  - Every evaluation input (position, door, name, type, lock, crew, mission, habitat, exit, trip table, assumptions) changes the key.
  - Layout id, name and dates don't, but a hit returns the caller's own scenario.
  - Fill-then-stop at the limit; cleared when the starting layout changes.
  - Cold, warm and no cache give identical suggestions.
  - Results and recommendations survive `structuredClone`.
- **Client** (fake worker that runs the real handler and copies every message with `structuredClone`):
  - Same suggestions as a direct run; steps streamed in order; progress monotonic.
  - Stale detection: a layout change is stale, a rename is not.
  - Cancel mid-run keeps the steps received and drops later messages.
  - A new run cancels the old one, and the old run's messages are ignored.
  - Worker cannot start, crashes, goes silent (watchdog), or posting fails: each falls back to running in the page with a capped budget and a note.
  - An optimizer error gives "failed" and the client keeps working.
  - 200-zone run: progress reported, valid result; the warm re-run is faster with identical suggestions; cancel mid-run works.

**Real browser** (Chromium, real Web Worker via the dev server; pane hidden, so these are main-thread timings, not frame rate):
- **Demo:** done in the worker in 199 ms, 7 suggestions, 60 progress messages, 7 streamed steps, not stale.
- **200 zones (60 m):** 2.9 s, 208 evaluations (partial-budget), 9 suggestions, 17 progress messages. The longest main-thread gap during the run was **5 ms**.
- **Cancel:** after 3 progress messages, stopped within 67 ms, kept 2 steps. A new run afterwards works with a fresh worker.
- **Warm re-run:** 1.8 s against 2.9 s cold, identical suggestions.
- **Missing worker script:** fell back to the page and labelled it ("background worker was unavailable"), 6 suggestions with the reduced budget. The app kept working. The only console error was the expected failed load of the missing script.

**Production build:** with the client imported, Vite emits the worker as a separate chunk (`worker-*.js`, 42 kB). Not yet imported by the app (M6).

**Measured along the way:**
- About 1.16 MB per cached evaluation at 60 m / 200 zones. That was 1.5 MB before sharing one route analysis between audit and metrics and storing `routeCells` as bytes.
- `evaluateFull` at the limit: 13.8 ms (was about 18.5 ms).

## ORBITAL 2.1 M6: recommendations panel and preview (2026-11-19)

**Automated (Vitest): 161 pass** (150 + 8 apply/integration + 3 undo/redo).
- `checkRecommendation`:
  - Applying every demo suggestion in order passes each re-check, matches the search's numbers and ends at the optimized layout.
  - Out of order, "Move Storage" before its make-room step is refused ("new error GEO-02").
  - A zone locked after the run is refused ("touches locked zone").
  - Already applied, or the zone deleted: refused.
  - The input is never mutated.
- Apply history: undo returns a suggestion to pending; a manual edit is stale; a rename is not stale; applying after an undo drops the undone branch.
- **200 zones:** all 9 suggestions applied in order with fresh re-checks (about 30 ms each, 35 ms worst).
- Undo/redo:
  - A multi-zone snapshot restores a swap exactly.
  - Redo then undo round-trips delete, add, move and multi-zone steps.
- **Integration (the panel's full flow):** search → re-check → apply as undo steps → undo all (exact original) → redo all (optimized layout); applied statuses follow.

**Browser, real mouse and keyboard input** (Chromium, 1366×768 unless noted; real Web Worker; pane hidden, so timings are main-thread work):
- Optimize tab → Find improvements: 7 suggestions in 2 groups. "Nothing has been changed yet": the plan is unchanged.
- **Preview:**
  - Suggestion 3 out of order shows "NOT VALID NOW" with the reason, and its Apply is disabled.
  - Suggestion 1 shows a dashed PROPOSED ghost, an arrow, and the new routes.
- **Apply:** 1, 2 and 3 in order: each shows Applied and becomes one undo step ("Undo apply: …").
- **Undo/redo:** ⌘Z made suggestion 3 pending again; ⌘⇧Z re-applied it.
- **Reject:** Reject, then Restore.
- **Stale:** a manual arrow-key move shows the stale banner and all Apply buttons are disabled; undoing the move removes it.
- **Comparison:** original / current / all applied, with measured/estimate labels and thumbnails.
- **Locks and trips:**
  - Lock via the inspector shows 🔒. A new run never touches the locked zone and reports the 2 errors it cannot fix.
  - Editing sleep ↔ hygiene to 5 trips/day updates daily walking from 55.99 to 74.23 m/day.
  - After Save, reload and reopen, the lock and the trip table persist.
- **Keyboard:** arrow keys switch tabs and keep focus on the tab; Tab moves into the panel; Escape closes a preview.
- **200-zone layout** (imported, opened, run with a click): 2.8 s in the worker, 9 suggestions, "Partial: the search used its full work budget". Longest main-thread pause 55 ms (once, when results arrive). Preview about 110 ms, Apply about 100 ms.
- **Mobile 375×812:** no horizontal overflow, cards readable, and Preview scrolls the plan into view.

**Found and fixed during this milestone:**
- Screen-reader-only text stretched the page to 3,130 px (panels now `position: relative`).
- "Efficiency cost (original = 1.00)" showed 0.80 for the original; it now shows values relative to the first column.
- "Floor used by routes" was coloured better/worse; it is now neutral.
- Keyboard focus was lost when switching tabs (the tab bar is now rendered once).
- Preview on mobile was out of sight.
- The unfixable-error note now mentions unlocking.

**Not tested by a person:** a manual walk-through by a human tester, touch input, Safari/Firefox, screen readers (only the accessibility tree was inspected), and on-screen frame rate.

## Audit fixes before M7 (2026-11-19)

- **Unit tests:** 163 pass (161 + 2 in `src/App.test.tsx`, rendering the real App via `react-dom/server`). Neither needs a new dependency.
  - Regression: both right-hand panels are mounted and only the inactive one is hidden. Mutation check: putting back the old conditional rendering makes the test fail.
  - `RouteAnalysis` is memoized.
  - The helper consolidation changed no results: all earlier tests, including the hand-calculated distances, pass unchanged.
- **Browser** (real Web Worker; tab switches by page script to land mid-run, because tool round-trips are slower than the search; `Worker` constructor instrumented to count workers, run requests and terminations):
  - Started a 200-zone run and switched to Audit after 0.5 s, when the search had checked 96 layouts. While hidden it kept running.
  - Back on Optimize, 175 had been checked; it finished with 9 suggestions ("Partial: … work budget").
  - **Exactly 1 run request, no new worker, 0 terminations.** Returning to Optimize did not start a duplicate search.
  - Earlier in the session, a run that finished while the Audit tab was open kept its 9 suggestions after switching back.
- **Drag on the 200-zone layout with the route table visible:** median 6.9 ms per pointer move (was 9.2 ms), p95 8.5 ms, max 12.4 ms. The route table did not change during the drag (MutationObserver: 0 changes).
- **Manual checklist added:** `docs/UI_REGRESSION_CHECKLIST.md`. Not yet run by a human.

## M8: 3D view (2026-11-24)

**Automated: 207 pass** (+21 in `src/view3d/` and +1 app-structure test).
- Mapping: corners, round trip, box footprint.
- Camera presets: Plan looks straight down with the 2D top at the top; the others frame the whole habitat; a narrow viewport moves the camera back.
- Scene model:
  - Walls per room, and door strips exactly equal to `doorSegment`.
  - The hull gap is exactly the exit opening.
  - Doorless rooms get 4 walls; an empty habitat works.
  - The overlap volume equals the GEO-02 intersection; exit obstruction equals the EGR-02 intersection.
  - Error rooms are red; a blocked door is red with a marker; bottlenecks are the engine's.
  - Routes are the engine's points; the selected route is highlighted; a preview replaces the routes with ghosts and arrows.
  - Deterministic, with a summary text.
- Three.js adapter (Node, no WebGL): instance counts and positions/colours equal the model; picking returns the zone id; dispose releases all geometries and materials.
- 200 zones: model about 1 ms, model + objects 3.7 ms (measured alone; the CI threshold is generous).
- App structure: 2D is the default; the 3D toggle is present; no 3D markup before it is opened.

**Build:** Three.js is only in the lazy `Habitat3DView-*.js` chunk (563 kB, 141 kB gzipped); the main bundle has 0 `WebGLRenderer` references.

**Browser** (Chromium, real clicks; pane hidden, so timings are main-thread work, not frame rate):
- 3D renders the demo. The Plan preset matches the 2D orientation.
- Clicking Crew quarters in 3D selects it in the 2D inspector and the 3D label. Switching to 2D keeps the selection.
- After an audit, error rooms are red and the summary reports 2 errors.
- 200 zones: camera moves 0.3–2 ms; a selection change takes 109 ms end to end (mostly React re-rendering the hidden 2D plan and the panels).
- 375 px: no overflow; touch goes to the 3D controls.
- No console errors.

**Not tested:**
- By a human: orbit feel, touch on a real phone, GPU frame rate on a low-end device, Safari and Firefox.
- The "WebGL unavailable" fallback in a real browser without WebGL.

## M8 upgrade: advanced 3D (2026-11-24)

**Automated: 238 pass** (+31 vs 207; view3d tests reorganised).
- Architecture (`structure.test.ts`): `cut`; room walls full height and inside the room; door opening exactly at `doorSegment` with a lintel from door height to wall height, frame and threshold, and no collider in the opening; ceilings and light panels; doorless rooms; wall settings clamped; hull outside the floor with the exit gap, lintel, threshold and exit sign; windows between sill and head, none near the exit, none when disabled or in a low habitat; slab, roof, columns; spawn clear of colliders even with the demo's obstructed exit; deterministic.
- Furniture: every demo room furnished; items inside walls, non-overlapping, clear of the door; aisles between walls; type-appropriate items; tiny room stays empty; parts carry room/item/label and never exceed a low ceiling; item bounds.
- Walker and modes (`walker.test.ts`): forward/strafe/diagonal speed; stops at walls and slides; no tunnelling at 40 m/s; can back out of a collider; bounds; mouse look pitch clamp; in the demo, walks through the Galley door but not through its wall; route following pose and end; mode defaults, overrides, cutaway sides, section plane.
- Adapter: one instance per part, batched (<45 meshes); positions and colours; picking walls → room, furniture → item + room, hull → nothing; PBR material properties; modes change visibility/opacity without rebuilding; overlay layer toggles; dispose releases everything.
- 200 zones: architecture 3.5–9 ms, overlays 0.6 ms, architecture + objects 15 ms, overlays for a selection change ~1 ms (Node, parallel run).

**Build:** main bundle unchanged (344 kB); 3D chunk 601 kB (152 kB gzipped); GTAO + composer in separate chunks (~39 kB) loaded only on High.

**Browser** (Chromium; the pane was hidden, so requestAnimationFrame ran at ~2 fps and timings are render calls, not frame rate):
- Cutaway, Exterior (closed hull with windows), Section (X cut, grid not cut), all six modes switch; 13 layer toggles present.
- Plan preset matches 2D. Real click on a bed selects "Bed · Crew quarters" and the room in the inspector.
- Walkthrough: first-person view from the exit with door frames and routes; keys move; Esc leaves and restores the orbit camera. Route following for Crew quarters shows the HUD and moves along the route.
- After an audit the summary reports 2 rule errors.
- Five architecture rebuilds: GPU geometries 32 → 32, textures 5 → 5 (no leak). Demo render 0.4 ms.
- 200 zones (`big200.json`): 35 draw calls, ~75k triangles, render 0.4 ms Medium / 1.1 ms High; opening the layout 196 ms.
- 375 px: no horizontal overflow; toolbars wrap without overlapping; the settings panel stays on screen; walkthrough disabled with "Walkthrough needs a mouse and keyboard"; quality defaults to Low.
- Console: no errors from the 3D view (errors seen came from synthetic test events dispatched on `window`).

**Not tested:** mouse look under real pointer lock (scripted clicks don't grant it), walkthrough feel at real frame rate, a real phone GPU, Safari/Firefox, WebGL-unavailable fallback.

## M9: multi-storey architecture (2026-11-24)

**Automated: 286 pass** (+48 vs 238; M8 tests unchanged).
- Backward compatibility: a single-floor layout is one ground storey whose view is the layout itself; building evacuation and building audit equal the single-floor results exactly; a stored pre-M9 record (schema 1, no building) loads unchanged; a building round-trips through storage and export/import.
- Floor model: storeys sorted by elevation; floor views have their own size and rooms and no exterior exit; edits write back to one storey only; add above/below with default heights; rename and move; remove (connections shortened or dropped; back to a plain layout when nothing is left).
- Structural checks: the demo building passes; STR-01 to STR-08 each triggered by a constructed case; messages state they are not engineering calculations.
- Evacuation: every room on all three demo storeys reaches the exit via a stair or ladder; landing costs rise by 2.8 m × 2 per storey; chains run storey by storey to the exit point; an elevator-only building disconnects the upper storeys; a blocked stair falls back to the ladder; ladders cost 4 m per m; lifts and shafts are obstacles.
- Building audit: storey-prefixed findings, building-wide space rules, unique finding ids, structural findings unscored.
- Validation: malformed building, floor, connection; zone ids unique across storeys; at most 10 storeys.
- 3D storeys: single-floor architecture identical to M8; hull height to the next slab; roof only on the top storey; slab openings at connections; stair rise, ladder only between the upper decks, lift car on the lowest storey, four utility conduits; shared frame for smaller storeys; upper-storey walkthrough start clear of colliders; connections pickable; unchanged input returns the same storey objects; an edit on one storey rebuilds only that storey; cross-storey route as one 3D line and followed in 3D.
- Performance (Node, parallel run; alone in brackets where measured): building evacuation 2 / 5 / 10 storeys × 200 rooms: 17–100 / 35–125 / 73–219 ms; building audit 45–157 / 129–376 / 399–999 ms; 3D architecture + objects 30–35 / 35–64 / 57–148 ms with 53 / 131 / 261 meshes.

**Build:** main bundle 376 kB (121 kB gzipped), +32 kB for the building model and Floors dialog; 3D chunk 611 kB (156 kB gzipped).

**Browser** (Chromium, pane hidden, so no frame-rate numbers):
- "+ Floors…" on a single-floor layout; Load 3-deck demo; storey selector; ground deck shows STAIR / LIFT / SHAFT footprints; Lab deck shows its rooms, LADDER and STAIR, routes leading to them, "5/5 zones reach an exit via stairs/ladders", distances including the stairs (24.8–31.8 m), and the no-exterior-exit note instead of exit fields.
- Audit: storey-prefixed findings; clicking a Ground deck finding while editing the Lab deck switches storeys and selects the room.
- Adding a room on the Lab deck, switching to the ground floor and pressing Undo switches back and removes it.
- 3D: three storeys stacked; summary text names storeys and connections; exploded view; "Only the edited storey"; elevation ruler moves to the Lab deck; clicking the Clinic in 3D selects it (label "· Lab deck", inspector updated); Walk exit route enabled.
- GPU memory: adding and removing a storey and two wall-height rebuilds: geometries 105 → 120 → 96, textures 5 → 5 (no growth). 3-storey demo: 109 draw calls, 1.4 ms per render.
- 375 px: no page overflow; toolbars and elevation buttons wrap without overlap; Floors dialog stacks into cards; Optimize tab shows the multi-storey notice.
- No console errors.

**Not tested:** route following and walkthrough at real frame rate, a 10-storey building in the browser (Node only), touch on a real phone, Safari/Firefox.

## M10: 3D simulation step (2026-11-24)

**Automated: 303 pass** (+17 in `src/view3d/m10.test.ts`; M8/M9 tests unchanged except one count: corner columns are now labelled, since the structure layer also holds ribs and beams).
- Doors: one leaf per room door, inside the opening, sliding into the wall; automatic / open / closed modes and overrides; slide speed; colliders only when mostly closed; nearest door; a closed door stops the walkthrough at the doorway, an open one lets it through.
- Structural frame: ribs never across a window or the exit; one ring beam per side; floor beams every 3 m, interrupted at slab openings.
- Navigation: links and obstacles from connections; stairwell is solid; E beside the stair climbs along the flight (low end → high end, 0 → 2.8 m) to the next storey and steps off clear of colliders; Q back down; ladder and lift transfers with their durations; null when nothing is in reach or at the top; smooth acceleration/deceleration; HUD exit distance consistent with the evacuation model.
- Lighting/surroundings: preset properties; deterministic stars and ground shading in range.
- Furniture detail: automatic threshold, forced modes.
- Performance: an edit on one storey reuses the other storeys' evacuation analyses (identity) with identical results; shared materials (≤ 15 for 3 storeys) survive storey disposal; 10 × 200 rooms evacuation cold vs after one edit (69–199 ms → 19–40 ms).

**Build:** main 377 kB (121 kB gzipped); 3D chunk 629 kB (162 kB gzipped, +18 kB).

**Browser** (Chromium; pane hidden, ~2 fps animation, so motion feel was not judged):
- 3-deck demo, Exterior on the lunar surface: hull ribs and ring beams on every storey, ground disc, dark sky.
- Emergency lighting: dim red interiors, lamps; Day restores.
- Walkthrough: HUD "Ground deck · x 1.2 m, y 3.4 m · heading 90° · exit 1.4 m along the evacuation route · F: close door"; helmet lamp lights the corridor; Esc restores the orbit camera.
- Doors: All closed mode animates leaves shut in the overview.
- Console: only errors from synthetic test key events dispatched on `window` (the App key handler is now guarded against non-element targets).

**Not tested:** E/Q transfers and door toggling in the browser at real frame rate (unit-tested only), mouse look, Safari/Firefox, a real phone, a 10-storey building in the browser.

## M11: immersive simulation (2026-11-24)

### Automated (Vitest): 330 pass (+27)
- `domain/doorStates.test.ts` (7): unchanged results without the new fields; locked → `door-locked`, EGR-01 error, no group estimate; self-closing adds time, not distance; width sets the opening, < 1 m restricts the route (EGR-04), < 0.9 m ACC-01, wide door clean; locked door on an upper storey; validation; optimizer keeps width/state.
- `audit/auditClient.test.ts` (5): small layouts synchronous and identical; large layouts via the worker protocol, identical results; newest request wins; fallback on crash / no Worker / watchdog; blocking benchmark.
- `view3d/stairs.test.ts` (4): straight, landing, switchback plans inside the footprint; steps climb in their flight's direction.
- `view3d/simulation.test.ts` (7): mode states; lifts out of service refuse the lift but stairs work; drill exit detection and result; room-at; sun arc; light pool; locked leaves stay shut.
- `view3d/m10.test.ts` (+4): collision index never misses; identical walk with and without the index; collision benchmark; gait and crouch.
- Updated expectations: the demo stair now has a mid-landing (storeys, navigation tests).

### Build
Main 382 kB (123 kB gzipped); 3D chunk 637 kB (165 kB gzipped); audit worker 30 kB and bloom 10 kB as separate lazy chunks.

### Browser checks done by Claude (Chromium, browser pane hidden: ~2 fps animation, no frame-rate or feel judgement)
- Real Web Worker audit of 10 × 200 rooms: done via the worker, 401 findings, 473 ms; main-thread audit 331 ms blocking; longest pause during the worker run 69 ms.
- 3-deck demo render 0.8 ms cached shadows vs 1.6 ms every frame; 116 draw calls; 6 pool lights active.
- Night lighting: interiors lit around the camera.
- Fire drill: settings message, lighting locked to emergency, HUD "Drill 2 s".
- Inspector: Galley door set to Locked → "6/7 zones reach an exit", DOOR LOCKED label, "Door locked" in the route table; back to Normal → 7/7. Door width field present.
- Console: no errors.

### Manual QA still required (not done by a person)
Checklist sections H (M8), I (M9), J (M10), K (M11): walkthrough feel at real frame rate, mouse look, E/Q along landings and switchbacks, crouch, gait, room lights, drill to completion, power failure, bloom on High, sun slider, Safari/Firefox, a real phone, a 10-storey building loaded in the app.

## M12: advanced habitat simulation (2026-11-24)

### Automated (Vitest): 356 pass (+26)
- `sim/lifeSupport.test.ts` (17): habitat from storeys; initial sea-level air; a day with all systems holds O₂ and keeps CO₂ low; O₂ generator off loses exactly the crew's 4 × 0.84 kg; scrubber off gains the crew's CO₂; no ventilation weakens the scrubber; electrolysis water 1.125 kg/kg and recycler 85 %; breach leaks 5 %/h and reaches unsafe pressure; emergency O₂ release and stop; battery charges by day and drains at night; load shedding order and restore; thermal control through a lunar night, overheating without it; Mars generates less; rates and hours-to-unsafe; readings and thresholds; determinism; 30-day benchmark.
- `view3d/m12.test.ts` (7): flat pad, terrain relief, deterministic craters off the pad, sky per place; equipment found from furniture, V actions, status-light colours; avatar stride.
- `App.test.tsx` (+2): Life support tab mounted and hidden; dashboard renders the model's unsafe breach values, systems, emergency release and the not-certified note.

### Build
Main 397 kB (128 kB gzipped, +15 kB: model, runner, dashboard); 3D chunk 643 kB (167 kB gzipped).

### Browser regression checks done by Claude (Chromium; pane hidden, ~2 fps animation)
- 3-deck demo → Life support tab: nominal at start; hull breach at 1 h/s for ~4 s → O₂ 17.76 kPa and pressure 84.4 kPa (Caution), tab shows "!"; continued → pressure 64.2 kPa (Unsafe) and the 3D view switched to alarm lighting.
- 3D lunar surface at 08:00: terrain with craters, Earth and sun disc visible, environment map generated; dashboard shows the same place and time.
- Walkthrough: helmet readout "O₂ 17.76 kPa · CO₂ 0.086 kPa · P 84.4 kPa · T 23.2 °C · Batt 100% · CAUTION"; visor frame; T shows the astronaut avatar and hides the visor; leaving removes the avatar.
- Render: 0.6 ms exterior, 1.0 ms cutaway; no console errors.

### Manual QA still required
Checklist sections H–L: V interactions with equipment at real frame rate (walk to a storage room's life-support unit), status lights changing, avatar animation feel, the sun and Earth in different places and times, Mars sky at night, mobile layout of the dashboard, Safari/Firefox.

## M13: persistent missions (2026-11-24)

### Automated (Vitest): 377 pass (+21)
- `mission/mission.test.ts` (19): timeline per destination; full no-emergency mission (phases in order, objectives met, history); Mars transit skipped cheaply; reproducibility (37.5 s vs 1 h vs single chunk; save → JSON → continue; same actions → same outcome); breach seal + repressurise (refused while open) → recovered; breach ignored → health falls, recovery fails; power failure → repair; O₂ depletion → release + repair; seeded malfunction → repair (no-op repairs return the same state); fire (O₂/CO₂/heat, evacuation shelters, no return while burning, suppression, recovery); crew lost → failed, all objectives closed, finished mission frozen; crew-health bands; reserves and markers; persistence (own key, layouts untouched, duplicate, invalid kept, unreadable backed up, validation); 30-day mission benchmark (≈ 0.3–1.1 s).
- `App.test.tsx` (+2): Mission tab mounted/hidden with the creation form; active breach mission renders its clock, simulated crew-health label, repair action, recovery objective, log and evacuation estimate.
- M12 tests updated for battery sizing (24 h of nominal load).

### Build
Main 430 kB (138 kB gzipped, +33 kB: mission engine, store, panel); 3D chunk 649 kB.

### Browser checks done by Claude (Chromium)
- Desktop: created "QA fire drill" (3-deck demo, lunar, fire at 2 h); ran at 6 h/s; saved on pause (state in `orbital.missions`); fire broke out in Stores at T+3d 11:00; actions offered: suppression, evacuate (~67 s from the evacuation model), emergency O₂, repressurise; suppression + evacuation → "Fire suppressed", crew back inside, recovery objective met after 1.2 h.
- Reload: the mission listed at 42 %, opened at T+3d 12:20 with its log; 3D strip "Habitat operations · T+3d 12:20 · crew health 85 % (simulated)".
- Mobile 375 px: no page or panel overflow; tabs wrap to two rows; panel readable.
- Console: only stale hot-reload errors from mid-edit moments; all modules load (HTTP 200) after a clean reload.

### Manual QA still required
Checklist section M (all scenarios by a person, V repairs and extinguisher in the walkthrough at real frame rate, markers visible in 3D during an active fire/breach/malfunction, long 1 day/s runs, localStorage limits with large layouts), plus the open sections H–L.

## M14: mission operations and decision support (2026-11-25)

### Automated (Vitest): 399 pass (+22)
- `mission/m14.test.ts` (21): schedule normaliser (full day = M12 average); roster and staggered groups; staggered shifts lower the peak metabolic load with the same mean; one day of operations uses the M12 daily O₂ (±1 %) with the fastest CO₂ rise in the exercise window; crew markers in rooms of the scheduled type; repairs need a crew member, use a spare, prefer an engineer, take crew-hours; improvised repair at 3×, slower non-engineer; evacuation pauses repairs and refuses new ones; food use and resupply (food, water, spares, N₂); fatigue from a night repair; seeded failure plan and failures at their time; fire damages equipment after 30 min unless suppressed; 12 h shelter limit; standing order (fatal without it, complete with it, every failure repaired); reproducibility (odd chunking, save → reload → continue); M13 records still validate and run; invalid M14 fields reported; forecast equals the engine run ahead (incl. crew lost); advisor's first step is the recovery action for breach/fire/power/O₂ and beats doing nothing; nothing recommended in nominal operations; report (exact M14 stats, sampled M13 peaks, labelled Markdown) and comparison; benchmark.
- `App.test.tsx` (+1): an M14 mission renders crew (groups), supplies, forecast, a ranked recommendation with its reasons, report downloads.
- All 377 earlier tests unchanged and passing.

### Performance (measured, same machine, Vitest, 3 runs)
- 30-day mission: M14 model 537–591 ms vs the same mission on the M13 model 282–297 ms (≈ 1.9×; ≈ 19 ms per simulated day, so 1 day/s playback uses ≈ 2 % of a core).
- 48 h forecast: 11–19 ms. Advisor during a fire (7 forecasts of 24 h): 113–158 ms; in the browser ≈ 230 ms wall time while yielding between simulations.

### Build
Main 458 kB (148 kB gzipped, +28 kB); 3D chunk unchanged.

### Browser checks done by Claude (Chromium, desktop pane)
- The M13 "QA fire drill" mission still loads and opens (no `ops`).
- M14 mission (lunar, breach at 30 h, staggered, standing order): run at 1 day/s; the crew table showed activities and rooms by schedule; the standing order sealed the breach and the recovery objective was met after 2.0 h; forecast shown when paused; advisor "No available action improves the 24 h forecast".
- M14 fire drill (no standing order): forecast "Crew lost at T+3d 16:18"; advisor ranked "Activate fire suppression" first (crew survives vs crew lost, 0.0 h vs 3.4 h unsafe); Apply logged "Fire suppression activated".
- 3D: the scene held one capsule per crew member (4) plus the fire marker; status strip correct (checked through a temporary debug hook, removed).
- Locate selected the crew member's room in the editor; Markdown report download produced `M14_fire_drill-report.md`; comparison table of the M13 and M14 drills rendered.
- Mobile 375 px with an M14 mission open: no overflow. Console: no errors.

### Manual QA still required
Checklist section N (crew capsules legible in 3D at real frame rate, schedule plausibility over a day, advisor on every scenario, long runs with failures and resupply, report contents opened in an editor, comparison choices), plus the open sections H–M.

## M15: spatial life support and predictive operations (2026-11-25)

### Automated (Vitest): 433 pass (+34)
- `mission/m15.test.ts` (33): network shape (rooms, halls, door/stair/shaft links, air utility, locked/self-closing doors, equipment rooms, caching); exchange conserves gases and evens out a CO₂ pulse; a room-less habitat matches the lumped M12 model; fans off → CO₂ higher in crew rooms than the scrubber room; breach isolated (sealed room < 70 kPa, others > 99 kPa, habitat status nominal) vs open (all < 97 kPa); fire isolated goes out for lack of O₂, open spreads unsafe smoke; per-person exposure; leak contained by isolation, repaired, recovery met; overheating cascade fails equipment; isolated rooms avoided; shelter; locked door strands crew on evacuation; `project` shortage dates; food projection matches the engine within 1 %; per-crew consumption totals; water priority keeps the 3-day floor; power priority order and rationing (exactly 75 % food, more fatigue); forecast hides planned failures (equals the hidden-plan run, risk > 0, failure does happen) and a drill not yet started; fatigue, shortages and worst room predicted; worker protocol equals a direct run, client fallback and one-at-a-time; advisor for fire/breach/contamination (recovery or isolation first, reasons, consequences, alternatives); chunking and save → reload determinism; corrupted room state kept not loaded; M13/M14 have no room model and ignore room actions; report model M15 with isolations; markers in the event's room and crew in rooms of the right type; ventilation link states and overlay colours; benchmark.
- `mission/m14.test.ts`, `App.test.tsx` and all other 399 earlier tests unchanged and passing.

### Performance (measured, same machine, Vitest, 3 isolated runs, three-deck demo: 20 nodes, 24 links)
- 30-day mission: M15 1601–1621 ms vs the same mission on the M14 model 463–479 ms (≈ 3.4×; ≈ 54 ms per simulated day, so 1 day/s playback uses ≈ 5 % of a core). M14 vs M13 in the same runs: 470–483 vs 221–234 ms (unchanged ratio).
- 48 h forecast: 31–33 ms (runs in a worker while the mission runs). Advisor during a fire: 861–881 ms for 15 forecasts of 24 h (M14: 130 ms for 7). In the browser pane ≈ 4 s wall time while yielding (progress counter shown).
- Profile: 20 % in the zonal exchange itself; the rest spread over mission bookkeeping. Optimisations applied: cached network, zonal hook and habitat per layout; precomputed room lookups and isolation refs (2.8 s → 1.6 s).

### Build
Main 494 kB (160 kB gzipped, +36 kB); forecast worker chunk 51 kB.

### Browser checks done by Claude (Chromium, desktop pane)
- Saved M13 and M14 missions still listed; the M14 fire drill opens with the M14 dashboard (no rooms section).
- New M15 fire mission on the three-deck demo (no standing order): while running, the forecast header showed "live, from T+3d 12:42" (worker) and stayed nominal before the drill; after the fire started: "Crew lost at T+3d 20:06 … first unsafe … (Stores)", shortages, fatigue peak, failure risk 8 %.
- Advisor: "Activate fire suppression" → "Shelter the crew in Storage" → "Isolate Stores", each with reasons and expected consequences; 16 options simulated; alternatives listed. Apply logged "Fire suppression activated"; Isolate in the rooms table logged "Isolated Stores: door and ventilation dampers closed".
- 3D: room tints by status and by contaminants, door posts and hatch rings drawn; the overlay selector sits in the mission strip.
- Mobile 375 px: no page overflow (the rooms table scrolls inside its own box). Console: no errors.

### Manual QA still required
Checklist section O, plus the open sections H–N.

## M16: immersive 3D evolution (2026-11-25)

### Automated (Vitest): 452 pass (+19)
- `view3d/immersive.test.ts` (19): one unit per system in the simulation's equipment room, inside it, clear of furniture, door keep-clear and each other (single floor and three decks), exterior units outside the hull, cache; circulation placement when no storage/work room; `wallSlot`; unit status (running, off, shed, failed, repair with progress, overheat, radiator, solar day/night/failure, battery level, tilt); unit commands (toggle, repair, power repair, none during a repair, battery) and that a command is the logged mission action; airlock per exit outside the hull with hatch and spot; walking out of the exit into the airlock (blocked by the hatch, M10 world still stops at the hull), vacuum fenced, units solid; crew paths (same room, door to door, across storeys via a connection, out through the exit), path length and interpolation; postures for every activity, lying and sitting, spacesuit switch, unchanged M12 avatar call; live input from a fire mission (crew = markers, flames, smoke, one flow per link), breach airflow towards the low-pressure room, repair progress (crew-hours and M13 elapsed time), M13 fire smoke fallback, sandbox; effect scales; Earth environment (temperatures, solar factor, thermal balance, a complete Earth mission that validates); object counts and benchmark of the Three.js layer (built in Node without WebGL).
- All 433 earlier tests unchanged and passing.

### Performance
- Layer (Node, three-deck fire mission, 3 runs): build 9.7–10.0 ms, unchanged update 0.32–0.34 ms, animation 0.034–0.036 ms per frame.
- Browser (three-deck fire mission, desktop pane, hidden): draw calls 135 → 241 with the layer; full frame with `gl.finish` 0.39 → 0.78 ms; 49 k triangles. The layer animates at ≈ 30 frames/s only while shown.
- Engine: M15 30-day mission 1649–1653 ms (unchanged after sharing `linkFlow`).
- Build: main 497 kB (161 kB gzipped, +3 kB); 3D chunk 687 kB (182 kB gzipped, +32 kB).

### Browser checks done by Claude (Chromium, desktop pane)
- M15 fire mission on the three-deck demo: the scene held 9 units (all "running"), 1 airlock, 6 crew figures, flames, 17 smoke volumes and airflow particles on 3 storeys; the old capsules and fire cone were not drawn. Close-up: cabinet with fan ring and status light, seated and working figures, particles at the doors. Exterior: solar arrays and the airlock module with its hatch light.
- Clicking a unit selected "Thermal control unit · Storage"; its button logged "Thermal control switched off" and the unit turned grey. Clicking a crew figure showed its status and Follow; running the mission moved the figure along its path with the camera following.
- Evacuate: every crew member got a target inside the airlock and a spacesuit; the log showed the evacuation.
- Earth analog site in the sandbox: blue sky, grassland, units running. Found and fixed a sky-dome clipping artefact (the dome is now centred under the camera; pre-existing since M12, visible only on the bright Earth sky).
- Console: no errors. A temporary debug hook used to count scene objects was removed.

### Manual QA still required
Checklist section P (needs a visible window: animation smoothness, figure postures and walking at real frame rates, walkthrough into the airlock, V/I in the walkthrough, legibility under emergency lighting, mobile/touch), plus the open sections H–O.


## M17: realistic 3D and immersive environment (2026-11-25)

### Automated (Vitest): 466 pass (+14)
- `view3d/m17.test.ts` (14): every procedural texture exactly periodic at both seams, deterministic, unit normals; texture generation time and GPU memory budget; triplanar patch anchors in the standard and physical shaders (and refusal of unknown shaders); detail on every lit material class; furniture pieces inside their item footprint (all rooms, three decks); interior equipment models (triangles, draw calls, footprint, unit ids for picking); antenna aim; antenna clear of airlocks; room panels inside their room and clear of furniture at panel height; astronaut joints (sitting feet on the floor, knees only bend backwards, lying, ≤ 12 meshes); grid routing around a box and straight when clear; routed legs between all room pairs on every deck clear of colliders; continuous stair climb; camera boom; rock fields, moons, star colours and Milky Way; immersive layer with models on the three-deck fire mission (objects, draw calls, reroute and animation benchmark).
- All 452 earlier tests unchanged and passing.

### Performance (see docs/M17_REALISTIC3D.md §5)
- Browser, three-deck fire mission, Medium, 2016 × 952 px, `gl.finish`, 30 frames, M16 and M17 measured the same way the same hour: draw calls 251 → 353; frame median 5.1 → 7.1 ms.
- Node: layer build 24 ms; reroute all crew 2.4 ms; animation 0.040 ms/frame; textures ≈ 100 ms, 2.6 MB.
- M15 engine benchmark unchanged (1.90 s M16 code vs 1.94 s M17, same machine and hour).
- Build: 3D chunk 728 kB (197 kB gzipped, +41 kB / +15 kB gzipped); main unchanged.

### Browser checks done by Claude (Chromium, small desktop pane, partly hidden)
- Orbit sandbox: textured Earth with atmosphere rim, solar arrays with cell texture, battery rack, radiator, antenna; wall panels with seams; furniture detail. Exterior: hull insulation first rendered as glittering noise at grazing angles, softened and re-checked (quilted diamonds visible).
- Mobile (375 × 812): the 3D settings panel with the room light list fits (16–276 px), no horizontal scroll.
- Three-deck fire mission: loads in emergency lighting with the evacuated crew in the airlock; no console errors; walkthrough in third person: the boom stays behind the astronaut in a narrow corridor.

### Manual QA still required
Checklist section Q, plus sections H–P.


## M17.1: review fixes (2026-11-26)

### Automated (Vitest): 470 pass (+4)
- `view3d/m17.test.ts`: instanced room panels (two meshes per storey, shared geometry/materials, one instance per panel, per-room status colour, every instance facing into its room); camera boom stopped by a shut door; continuous height when a crew member is re-routed mid-stair (fails on the previous code with a 0.80 m drop); panel benchmark on the three-deck demo and a 200-room habitat.

### Performance
See docs/M17_REALISTIC3D.md §7 (Node and browser tables, old and new measured the same hour). The §5 raw-WebGL draw-call figures could not be reproduced with `renderer.info` and are marked unreliable there.

### Manual QA still required
Checklist Q.5 (panels: orientation and colours in a visible window), Q.6 (third person: close a door behind you; the camera stays on your side), Q.7 (crew on stairs at high playback speed).


## M17.2: crew routing performance (2026-11-26)

### Automated (Vitest): 475 pass (+5)
- `view3d/m17.test.ts` "crew routing performance": coarse-grid routing on a 200-room storey keeps every routed leg ≥ 0.1 m from colliders (> 95 % of legs routed); a 0.55 m door blocks the coarse grid and the router falls back to the fine grid through the gap; buffers are reused and repeated routes come from the cache; 40 simultaneous re-routes do no routing work in the simulation update, every animation frame stays bounded and all are routed; benchmark of 40 moves on the 3-deck demo, 200 and 800 rooms.
- Existing M17 routing (all room pairs, three decks), stair continuity and the M17.1 mid-stair re-route test still pass.

### Performance
See docs/M17_REALISTIC3D.md §8 (before/after tables).

### Manual QA still required
Checklist Q.7 with a large layout and a running mission at high speed: no visible stall at shift changes.


## M17.3: review fixes 5–7 (2026-11-26)

### Automated (Vitest): 480 pass (+5)
- `view3d/m17.test.ts` "3D view logic and review fixes 5–7": door rule for crew (auto, overrides, closed mode, locks, nobody walking); camera boom against a shut door frame by frame (side, smoothing, ceiling); crew figure walking through the layer never inside a collider; crouch-walk feet on the floor while the feet travel; antenna aim shares the sky's Earth direction and the dish points along it.
- Routing and panel benchmarks re-run in isolation: unchanged (see docs/M17_REALISTIC3D.md §9).

### Manual QA still required
Checklist Q.6: crouch-walk in third person (C, then T): legs step, no gliding; against a closed door the camera stays on your side.

## M18: physics and environmental intelligence (2026-11-26)

See [M18_TEST_PLAN.md](M18_TEST_PLAN.md) (automated tests and manual checks) and [M18_RESULTS.md](M18_RESULTS.md) (measurements). 21 new tests (20 in `src/sim/m18.test.ts`, 1 server-render test); the full suite has 501 tests.

## M19: habitat stress test

`src/mission/m19.test.ts` (16 tests):
- **Emergency room:** the default is the most-occupied room, a chosen room is used, an unknown room falls back to the default, and seeded missions are unchanged.
- **Coverage:** all five scenarios run, and every room on every storey is scored.
- **Scores:** room, scenario and habitat scores match the documented formulas.
- **Responses:**
  - isolating the breached room improves the breach outcome;
  - suppression changes the fire outcome;
  - isolation contains the chemical leak.
- **Resource impact:** power and O₂ failures report their effect on the battery and water.
- **Site:** at the Earth site a breach does not depressurise.
- **Determinism:** the same layout and options give the same result.
- **Progress:** reported progress only increases while the test runs.
- **Edge cases:** an empty layout, an invalid layout and one without an exit give a reason instead of running; overlapping zones still run.
- **UI:** the panel renders, including on an empty layout.
- **Benchmark:** the 3-deck demo and a 100-room storey.

Full suite: 517 tests pass, and the build succeeds. Checked in the browser:
- progress updates while it runs;
- the result and "Show on plan" highlighting appear;
- the stale notice appears after an edit;
- there are no console errors.

## M20: stress test hardening

`src/mission/m20.test.ts` has 17 tests, one block per fix: crew loss, power and O₂ impact, several emergency rooms, stale detection by content, and route-timed evacuation, plus the panel and a benchmark (details in [M20_HARDENING.md](M20_HARDENING.md)).

- **Updated tests:** two M19 assertions now follow the new documented behaviour, and the M15 benchmark has an explicit 60 s timeout (it asserts no timing).
- **Full suite:** 534 tests pass, twice in a row, and the build succeeds.
- **Checked in the browser:**
  - each-room-type mode, 7 rooms in about 3.2 s with live progress;
  - a rename does not make the result stale, a crew change does;
  - at 375 px, controls stack and nothing overflows the page width; at 1024 px, the controls show in two columns;
  - no console errors.

## M21: editable safety thresholds

`src/thresholds.test.ts` has 21 tests:
- **Defaults:** they match the shipped constants, and the converters return the original objects, so results don't change.
- **Display units:** the scales round-trip (fractions shown as %, seconds shown as minutes).
- **Validation:** ranges, non-numbers, ordering rules, and warnings that allow saving.
- **Persistence:** round-trip, refusing to save invalid values, falling back from unreadable, outdated or invalid data with a backup copy, unknown keys, and unavailable storage.
- **Engines use the values:**
  - the audit: noise, sleep area and points per error;
  - routes and the audit worker: walking speed;
  - the optimizer: evaluation and stale key;
  - life-support readings;
  - missions: their own limits, the defaults kept for older missions, harm thresholds, validation of stored snapshots, and evacuation timing;
  - the stress test: settings, limits, and the result key.
- **Panel:** a server render showing the disclaimer, defaults and ranges, with Save disabled until something changes.

Full suite: 555 tests pass, and the build succeeds. Checked in the browser:
- editing noise separation marks the audit stale, and the re-run score drops from 65 to 55;
- the header shows "Thresholds · custom", and the value persists across a reload;
- an invalid O₂ order shows an error and disables Save;
- a warning-only change can be saved;
- reset to defaults works;
- the panel is full screen with one column at 375 px and has two columns at 1024 px;
- the stress test runs with the panel wired in.

## M22: audit report export

`src/report/report.test.ts` has 21 tests:
- **Content matches the audit:** score, status, finding counts and breakdown; date, version and configuration; one room row per room, with the room-score formula and risk; every finding with its rule and recommended action, and hazard counts; routes, with the group estimate equal to the egress engine's; thresholds.
- **Variants:** a stale audit; optimizer or stress test missing or failed; optimizer suggestion states and a stale run; stress windows, scores and resilience, where a stale result is not used for resilience; changed thresholds; no rooms; no findings.
- **Markdown:** all eight sections, aligned tables, no undefined or NaN values, pipes escaped.
- **PDF:**
  - structure: header, every object at its xref offset, stream lengths, page count, "Page N of N";
  - contains the figures, uses built-in fonts only, every byte ≤ 255;
  - deterministic;
  - text encoding and wrapping;
  - a 200-room habitat paginates with every room listed and table headers repeated.
- **UI:** export buttons appear only with an audit; file names are safe.

Full suite: 576 tests pass, and the build succeeds. Checked in the browser:
- after audit, optimizer (one suggestion applied) and stress test, the exported Markdown and PDF have the right names and MIME types, a valid PDF header, a score matching the screen (80), "Applied to this layout" = 1, and the stress result;
- after a later edit, the button warns, and the report keeps the audited crew value and carries the stale notes;
- the PDF pages render correctly in an independent reader (PyMuPDF).

## M23: integration and regression

`src/m23.test.ts` has 9 tests:
- the audit staleness key: ignores name, id and save time; changes with geometry, crew, mission length, exits and storeys;
- ACC-01 reports the effective door width;
- every threshold at its minimum and maximum gives an audit and report with no NaN or undefined;
- every emergency on the M18 model, on lunar and Mars sites and both demos, with crew actions, stays finite and passes `missionProblems`;
- report plans: one per storey, rooms with their report risk, exits on the ground deck; drawn in the PDF, named in the Markdown.

`src/results.test.ts` has 7 tests for stress-test results saved with layouts (`src/results.ts`): round trip with the key, staleness after a layout or option change, data saved before this version, corrupt and unknown-version data (backed up, never read), records that are not a usable result, pruning of deleted layouts, and a storage failure reported instead of thrown.

**Two passes.** Timing assertions live in `[perf]` tests (`perfIt` from `src/testing/perf.ts`) and no longer run beside the functional tests, because they measured the machine under parallel load rather than the code:

| Command | What runs | How |
|---|---|---|
| `npm run test:unit` | all functional tests, `[perf]` skipped | parallel |
| `npm run test:perf` | only `[perf]` tests (`ORBITAL_PERF=1`) | one file at a time (`--no-file-parallelism`) |
| `npm test` | the unit pass, then the perf pass | — |

`vite.config.ts` sets `testTimeout: 30_000`. Vitest's 5 s default was itself a timing assertion in the functional pass: several tests simulate whole mission days (1–5 s of CPU) and failed the timeout whenever the 42 parallel files saturated the machine — including on a third consecutive `npm test` run with nothing else running. 30 s is about three times the worst figure measured under ten competing processes and still catches a hang. No assertion or benchmark limit was changed.

Full suite: **597 tests — 570 in the unit pass and 27 in the perf pass** (2026-12-12, Node 22.23.2, macOS arm64; the unit pass reports the 27 as skipped and the perf pass the 570). No limit was relaxed in the split; the report benchmark went from 5000 to 500 ms and the optimizer cache check from "warm < cold" to "warm < 0.85 × cold". The M18 800-room benchmark, previously flaky at 0.31–0.33 ms per step under parallel load, now measures **0.088–0.094 ms per step** against the unchanged 0.25 ms limit (M15 and M18 runs alternate, warm-up plus best of 3). Optimizer and stress-test benchmarks cannot interfere, because the perf pass is sequential; measured per-file figures match the full-pass figures within about 1 % (table in `docs/M23_INTEGRATION.md` §6). The build succeeds. Checked in the browser:
- **staleness:** renaming and saving keep the audit current, and the report uses the new name; a crew change makes it stale and reverting clears it; a threshold change makes it stale;
- **storage recovery:** with corrupted layouts and thresholds the app starts, keeps backup copies and shows both warnings;
- **layout:** no overflow at 1366 × 768 or 375 px.
