# Rule Engine Specification

## Critical principle

The official SW-4 statement requires checks for volume per crew member, neighbouring-zone conflicts, noise, and emergency exits. It does not provide numerical thresholds or a formal standard. Therefore, every numeric threshold in the prototype is an explicitly labelled configurable assumption, not a NASA/ESA or flight-safety requirement.

## Finding model

Each finding should contain:
- `id` / `ruleId`
- `severity`: `error | warning | info`
- `title`
- `message`
- `affectedZoneIds`
- `evidence` (measured values and configured threshold)
- `recommendation`
- `category`

## Initial rule catalogue

### GEO-01 — Out of bounds
Flag any zone extending beyond the habitat boundary.

### GEO-02 — Zone overlap
Flag intersections between two zones. Touching edges should not count as overlap.

### AREA-01 — Area per crew member
Calculate clear usable floor area divided by crew size. Compare against a configurable prototype target. Display the actual value and threshold. Do not call it a legal or certified minimum.

### ADJ-01 — Adjacency conflict
Use a configurable matrix of undesirable neighbours. Example candidates for prototype discussion: sleep next to exercise; medical next to noisy exercise; food next to hygiene. Treat these as configurable design heuristics, not universal rules.

### NOISE-01 — Noise-sensitive separation
Flag sleep/work zones within a configurable distance of exercise or other configured noisy zones. Show measured separation and configured target.

### EGR-01 — Exit reachability
Represent walkable space as a grid or navigation graph. Check whether each occupied zone can reach the designated exit.

### EGR-02 — Exit obstruction
Flag zones intersecting the exit clearance area or blocking the simplified route. Clearly show the route model and its limitations.

### MISSION-01 — Mission duration adjustment
Allow configured storage, hygiene, or other planning heuristics to vary with mission duration. Explain the heuristic and avoid unsupported claims.

### CREW-01 — Crew size adjustment
Scale configured area/resource heuristics with crew size. Display formulas and assumptions.

## Scoring

- Score range: 0–100.
- Show category weights and deductions openly.
- Hard errors (overlap, out of bounds, unreachable egress) should have larger deductions than advisory warnings.
- Score must be computed only from findings and configured assumptions.
- Avoid arbitrary “AI confidence” percentages.
- A layout with a critical egress failure must never be labelled simply “safe”; overall status should be unsafe under the prototype model.

## Recommendation generation

Use deterministic templates tied to rule IDs. Every recommendation must reference a real finding and affected zones. Do not generate advice for conditions that were not detected.

## Testing

Test:
- Exact boundary contact.
- Small overlap.
- Full containment.
- Zero/negative dimensions rejected at input validation.
- Multiple crew values.
- Multiple mission durations.
- Exit clear / blocked / disconnected.
- Stable score for identical input.

## Implementation status

Implemented in `src/domain/audit.ts`, with thresholds in `src/domain/assumptions.ts`. CREW-01 and MISSION-01 are implemented as sleep-area-per-crew and storage-per-crew-day checks, and AREA-01's target steps with mission length. EGR-03 (exit narrower than the passage width) was added during the quality review. Info severity exists in the type but no rule emits it yet. See README "Rules and prototype thresholds" and "Emergency route model and its limitations" for the exact numbers and the routing limits.

## Evacuation engine (ORBITAL 2.0, Phase 1)

Code: `src/domain/egress.ts`. Thresholds: `src/domain/assumptions.ts`. Tests: `src/domain/egress.test.ts`. Every number below is a **prototype assumption**, not a NASA/ESA or flight-safety requirement.

### Model

1. **Grid.** The floor is divided into `gridStep` = 0.5 m cells. A cell is *blocked* if any zone overlaps it with positive area (touching edges do not block). Zones are rasterised directly onto the grid, so building the grid costs O(zone area), not O(cells × zones).
2. **Wide and narrow floor.** A free cell is *wide* if it lies inside a fully free block of `minPassageWidth` × `minPassageWidth` (1 m × 1 m = 2 × 2 cells). Other free cells are *narrow*: a passage under 1 m.
3. **Exit cells.** These are the free cells against the exit wall that overlap the exit opening.
4. **Search.** Dijkstra's algorithm runs from the exit cells over an 8-connected grid. Orthogonal steps cost 0.5 m and diagonal steps 0.71 m. A diagonal step is allowed only if both cells beside it are passable, so routes never squeeze between two zones that meet only at a corner.
   - It runs twice: first over wide cells only, then over all free cells.
   - Each run gives the exact shortest distance from the exit to every cell, so all zones are routed in two passes. Separate A* searches (one per zone, up to 200) would give the same paths at greater cost.
5. **Doors.** A zone's door is `{ side, offset }`: a `doorWidth` = 1 m opening centred `offset` metres along that side. The offset is clamped to the side if the zone is later resized. The route must start from a free cell just outside the opening.
   - If none of those cells is free, because the door faces the habitat wall or another zone, the door is **blocked** (EGR-01).
   - Zones without a door (layouts made before doors existed) may use any free cell along any side, and EGR-05 says so.
6. **Route status.**
   - *clear*: reachable in the wide-only search.
   - *restricted*: reachable only in the all-cells search. The narrow cells it uses are the bottlenecks (EGR-04, hatched amber).
   - *unreachable*: `door-blocked`, `no-path` or `no-exit` (EGR-01).
   - A longer clear route is always preferred over a shorter restricted one.
7. **Distance.** The path length between cell centres, plus the short legs from the door midpoint (or the nearest point of the zone, for zones without a door) to the first cell, and from the last cell to the exit wall. The first cell is chosen by this **total**, including the door leg (fixed in the Phase 1 QA pass). It is reported to 0.01 m. The drawn polyline drops collinear points.

### Time estimates

| Quantity | Formula | Meaning |
|---|---|---|
| Walk (per route) | distance ÷ `walkingSpeed` (1.0 m/s) | One person walking alone, already moving. A theoretical minimum. |
| Longest walk | max over all routes | The furthest zone. |
| Group estimate | `responseTime` (30 s) + longest walk + (crew − 1) × `exitHeadway` (1 s) | Indicative planning figure: alarm response, then the furthest person walks, then everyone queues through one exit opening. Not computed while any zone has no route. |

EGR-06 warns when the group estimate exceeds `evacuationTarget` (120 s). These figures are **not** crowd-flow results. They ignore crew positions, corridor congestion, merging, smoke, lighting, injuries, suits, microgravity and mobility differences. They must not be presented as a certified evacuation time.

### Limitations

- **0.5 m resolution:** widths are measured in whole cells. A 0.75 m gap counts as narrow, and a 1 m gap off the grid may count as narrow. This errs on the cautious side. For habitat sizes that are not a multiple of 0.5 m, the last partial strip is not walkable.
- **Speed is constant:** narrow passages do not slow walking in the model; they are only flagged.
- **One exit:** validation requires exactly one exit because the editor edits one. The engine routes to the nearest of several openings if more are ever allowed.
- **Zones are solid blocks** with a single door. Walking inside a zone is not counted.

### Performance (measured 2026-11-19, Node 22, Apple silicon)

| Layout | Route analysis | Full audit |
|---|---|---|
| Demo, 12 × 8 m, 7 zones | 0.2 ms | under 1 ms |
| 60 × 60 m, 200 zones (limit) | 2.8–4.2 ms | 6–8 ms |

The previous breadth-first model took about 47 ms per analysis at the limit. Adding a zone to a 60 m habitat that already holds 199 zones took 8 ms, using a placement search bounded by grid size. Routes are recalculated after each completed edit, never on pointer moves during a drag.

## Door width and emergency state (M11)

Each door may set `width` (clear opening, 0.5–3 m; default `doorWidth` 1.0 m) and `state` (`normal`, `self-closing`, `locked`). Without them, results are exactly as before.

- **Locked** door: the room has no evacuation route (reason `door-locked`). **EGR-01** error "Door of X is locked".
- **Self-closing** door: the room's route time gains `selfClosingDelay` (3 s); the distance is unchanged. The group estimate uses route times.
- Door **narrower than `minPassageWidth`** (1 m): the room's route is restricted. **EGR-04** warning "Door of X is narrower than the passage model".
- **ACC-01** (warning, egress): door narrower than `accessibleDoorWidth` (0.9 m, prototype assumption for wheelchair or stretcher access).

All three thresholds are prototype assumptions in `src/domain/assumptions.ts`, not standards.
