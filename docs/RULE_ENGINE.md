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
