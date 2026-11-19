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
