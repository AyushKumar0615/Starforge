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
