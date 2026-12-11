# Product Requirements — HABITERRA

_HABITERRA: Designing Humanity Beyond Earth. Intelligent Space Habitat Design & Engineering Platform. Formerly named ORBITAL._

## 1. Product goal

Enable a user to create and evaluate a conceptual space-habitat floor plan against transparent layout heuristics, then improve it using actionable feedback.

## 2. Users

- Primary: hackathon judges and evaluators viewing a live product demo.
- Secondary: conceptual habitat planners, student designers, and space-system enthusiasts.

## 3. Functional requirements

### FR-01 Scenario setup
User can set:
- Crew size (positive integer).
- Mission duration (positive number of days).
- Habitat shape: rectangular for MVP; other shapes only if time permits.
- Habitat width, length, and clear usable height (logical units, clearly labelled).
- Exit location(s).

### FR-02 Zone library
Provide seven zone types: sleep, exercise, hygiene, food, work, medical, storage. Each zone has an editable name, type, position, width, length, and optional notes.

### FR-03 Layout editor
- Render habitat boundary and grid.
- Add zones from a palette.
- Select, drag, resize, and delete zones.
- Snap to grid, with an option to disable snapping if feasible.
- Prevent accidental off-canvas placement or visibly flag it.
- Provide reset/undo only if reliable.

### FR-04 Automated checks
Run checks on demand and optionally after edits (avoid excessive recalculation during dragging). Checks include:
- Out-of-bounds zones.
- Overlapping zones.
- Total usable area and area per crew member.
- Configured incompatible adjacencies.
- Noise-sensitive adjacency / separation.
- Exit reachability and blocked egress route.
- Mission-duration and crew-size dependent heuristic adjustments.

### FR-05 Results
Show:
- Overall status: safe / caution / unsafe (prototype heuristic status only).
- Score from 0–100 with a visible breakdown.
- Individual findings with severity, evidence, and suggested action.
- Clear distinction between hard layout errors and advisory warnings.

### FR-06 Egress
Display a route from each occupied zone to the designated exit, or a clearly labelled simplified route graph. Explain any blocked/unreachable route.

### FR-07 Persistence
Save, load, duplicate, rename, and delete scenarios in localStorage. Handle malformed or old saved records gracefully.

### FR-08 Comparison
Compare two saved layouts with score, findings count, area per crew member, and egress status.

## 4. Non-functional requirements

- Fast, predictable response for small/medium layouts.
- Clear and consistent units.
- Keyboard focus and readable contrast.
- Responsive layout; desktop-first for judging.
- No paid services or external API dependency.
- Unit tests for core geometry and rule logic.
- No fabricated scientific claims.

## 5. MVP acceptance criteria

A user can:
1. Create a scenario with crew and mission inputs.
2. Add each of the seven required zone types.
3. move, resize, and delete zones.
4. Run checks and receive explainable results.
5. See at least one intentionally failing example and fix it.
6. View an egress route and blocked-route warning.
7. Save and reload a layout.
8. Compare two saved layouts.
9. Complete the demo using the browser UI only.

## 6. Stretch goals

Only after MVP acceptance criteria pass:
- 3D preview.
- Layout auto-arrangement / optimization.
- Multiple habitat modules.
- Export to PNG or JSON.
- Optional LLM-generated plain-language explanation, strictly downstream of deterministic checks and never the source of safety decisions.
