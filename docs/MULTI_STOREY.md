# ORBITAL M9: Multi-storey habitat architecture

Status: implemented (2026-11-24). Prototype: every threshold is an assumption in `src/domain/assumptions.ts`; nothing here is a structural, pressure or evacuation standard, and no check certifies anything.

## 1. Schema (backward compatible, no version bump)

One optional field on `HabitatScenario`:

```ts
building?: {
  groundName?: string;
  floors: Floor[];                 // storeys other than the ground floor
  connections: VerticalConnection[];
}
Floor = { id, name, elevation, clearHeight, width, length, zones }
VerticalConnection = { id, name, kind: "stair" | "elevator" | "ladder" | "shaft", rect, floorIds, utilities?: ("power" | "water" | "air" | "comms")[] }
```

- The **ground floor is the existing top-level habitat, exits and zones** (id `ground`, elevation 0). A layout without `building` is exactly a pre-M9 layout: it loads, saves, exports, audits and renders as before (tests compare results for equality).
- All storeys share the ground floor's **origin (top-left corner) and units (metres)**. Elevation is the floor surface above the ground floor surface (negative = lower level). Floor-to-floor height is derived from the next storey's elevation.
- Upper and lower storeys have **no exterior exit**; they evacuate by stairs and ladders.
- A connection has **one footprint on every storey it serves**; `floorIds` must be a continuous range of storeys.
- Zone ids are unique across the whole building (validated), so selection, findings and routes stay keyed by zone id.
- Validation (`scenarioProblems`) checks the shape of `building` when present: up to 10 storeys, 200 rooms per storey, 50 connections, elevation ±500 m, storey size limits as the ground floor. Structural consistency is *not* rejected on load; the audit reports it, so a layout can always be opened and fixed.

## 2. Floor views

`floorScenario(s, floorId)` returns an ordinary single-floor `HabitatScenario` for one storey (the scenario itself for the ground floor). The 2D editor, inspector, add-zone placement, undo/redo, route table and per-storey audit all work on this view; `withFloorScenario` writes edits back (shared fields such as name, crew, mission and daily trips go to the scenario). Undo steps remember their storey: undoing switches to it.

## 3. Evacuation across storeys (`domain/buildingEgress.ts`)

The single-floor engine is extended, not replaced: `analyseEgress(s, a, { portals, blockers })`.
1. On each storey, grid walking distances between targets: the exterior exit (ground) and the footprint ("landing") of each stair and ladder.
2. A small graph of (connection, storey) landings: same-storey walks plus vertical legs costed as an equivalent walking distance per metre climbed (stairs 2 m/m, ladders 4 m/m: prototype assumptions). Dijkstra from the exit gives each landing its remaining distance.
3. Each storey is analysed by the unchanged engine with landings as extra destinations (portals) whose start cost is that remaining distance. Room routes, narrow passages and blocked doors work as on a single floor. `Route.via` names the connection; `distanceM` includes the rest of the way.
4. Route chains (`chains`) join the room's route, same-storey walks between landings and the final walk to the exit, storey by storey. A storey whose rooms have no stair or ladder leading to the exit is in `disconnectedFloors`; its rooms are unreachable.

Elevators and utility shafts are never evacuation routes and block the floor cells they stand on. Not modelled: crowding on stairs, smoke, mobility, vertical travel time beyond the distance factor.

## 4. Audit

`auditBuilding` runs:
- the existing audit per storey (geometry, neighbours, noise, routes), with titles prefixed by the storey name;
- space rules (volume per crew, required types, sleep, storage) once for the whole building;
- one building-level group evacuation estimate;
- structural consistency checks (category "structure", listed but not scored):

| Rule | Severity | Check |
|---|---|---|
| STR-01 | error | Storey elevation leaves less than the minimum slab (0.2 m) above the storey below (also two storeys at one elevation). |
| STR-02 | warning | A storey extends beyond the storey it sits on (no aligned support). |
| STR-03 | error | A connection serves fewer than two, unknown or non-consecutive storeys. |
| STR-04 | error | A connection footprint is outside a storey it serves. |
| STR-05 | error | A room covers a connection footprint. |
| STR-06 | error | A stair, ladder or elevator has no free floor next to it on a storey (no entry/exit). |
| STR-07 | error | Two connections share floor area on a common storey (conflicting shafts). |
| STR-08 | error | A storey other than the ground has no stair or ladder (elevator-only or unconnected). |

Every STR message says it is a consistency check of the layout geometry, not a structural engineering calculation.

## 5. 3D

- One group per storey at its elevation (plus the exploded-view gap). Storeys are built in the ground floor's horizontal frame so they line up; `storeys.ts` caches each storey's architecture, so an edit rebuilds only that storey.
- Hull walls rise to the next storey's slab; the roof is drawn only where no storey sits on it; slabs and roofs have openings where connections pass.
- Stairs (steps, stringers, posts), elevators (glass shaft, car on the lowest storey), emergency ladders (rails and rungs) and utility shafts (glass enclosure with colour-coded conduits: electrical yellow, water blue, ventilation grey, communications green). All pickable: the label names the connection, its utilities and the storeys it serves.
- Storey controls (Layers & settings → Storeys): all / only the edited storey / up to the edited storey, per-storey show/hide, exploded view 0–8 m. An elevation ruler lists storeys with elevations; clicking one makes it the edited storey and moves the camera to its height.
- Camera presets frame the whole building. Section and Transparent modes work across storeys. The selected room's evacuation route is drawn across storeys; **Walk exit route** follows it, down the stairs. The walkthrough runs on the edited storey (start beside a stair or ladder on storeys without an exterior exit).

## 6. Interface

- **Floors…** button next to Undo/Redo (single-floor layouts show "+ Floors…"); a storey selector appears once there are several storeys.
- Floors dialog: add a floor above or below (default floor-to-floor = clear height + 0.4 m), rename, set elevation, clear height and size, remove (asks first), compare two storeys side by side (plans and metrics), add/edit/delete vertical connections (type, storey range, footprint, utilities), and the list of consistency checks. "Load 3-deck demo" opens a three-storey example.
- On storeys without an exterior exit the Scenario panel explains that rooms evacuate by stairs and ladders.
- The 2D plan shows connection footprints on each storey they serve (hatched, labelled STAIR / LIFT / LADDER / SHAFT).

## 7. Limits (documented, tested)

| Limit | Value | Why / evidence |
|---|---|---|
| Storeys | 10 including the ground floor | Tested: 10 × 200 rooms evacuation ≈ 75–220 ms, full audit ≈ 0.4–1 s, 3D build ≈ 60–150 ms, 261 meshes. |
| Rooms per storey | 200 (unchanged) | Same as the single-floor limit. |
| Connections | 50 | Import sanity bound. |

## 8. Known limitations

- **Optimizer:** single-storey layouts only. On multi-storey layouts the Optimize tab explains this instead of offering suggestions that would ignore stairs, shafts and other storeys.
- Floor and connection edits (Floors dialog) are not on the undo stack; removing a storey asks for confirmation.
- Connections are edited by numbers in the dialog, not dragged on the plan.
- Stairs are axis-aligned straight flights in 3D; no landings, turns or headroom check.
- Utilities are a foundation: shafts carry and display systems across storeys; no horizontal distribution, capacity, flow or load calculation.
- The walkthrough does not climb stairs (route following does); use the elevation ruler to change storey.
- Storeys share one origin; offsets between storeys are not modelled.
