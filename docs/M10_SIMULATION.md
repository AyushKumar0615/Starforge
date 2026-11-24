# ORBITAL M10: towards an engineering-grade 3D simulation

Status: implemented (2026-11-24). Everything here is presentation and walkthrough behaviour; **no M10 feature changes any audit rule, evacuation result, score or saved layout.** No new dependency; no schema change.

## 1. Audit of M8 + M9 integration (before implementation)

| # | Finding | Risk | M10 action |
|---|---|---|---|
| 1 | A selection change rebuilt the overlay objects of **every** storey. | Avoidable Three.js churn on large buildings. | Per-storey overlay models are reused when their own inputs are unchanged; only storeys the selection leaves or enters rebuild. |
| 2 | Each storey created its own 15 materials (150 for 10 storeys). | GPU state and memory overhead. | One shared material set for all storeys (`makeMaterialSet`), disposed once. |
| 3 | Every completed 2D edit re-ran evacuation on **all** storeys. | 70–220 ms per edit at 10 × 200 rooms. | Per-storey grid runs and analyses are cached by their exact inputs; an edit re-analyses one storey (measured 19–40 ms vs 69–199 ms cold). |
| 4 | Door openings had frames but no doors. | Interiors read as unfinished. | Sliding door leaves with modes and per-door control. |
| 5 | The walkthrough was confined to one storey. | No vertical exploration. | Stairs, ladders and lifts are usable (E / Q) with guided transfers. |
| 6 | Every storey always rendered full furniture. | 36k instances at 10 × 200 rooms. | Furniture detail: automatic (edited storey only above 12,000 furniture boxes), all, edited only. |
| 7 | M8/M9 manual QA rounds have not been run by a human; walkthrough feel never verified at real frame rate. | Unknown UX issues. | Listed in the checklist (sections H, I, J); not claimed as verified. |
| 8 | Building audit at 10 × 200 rooms blocks the page for ~0.4–1.3 s. | Pause on "Run habitat audit". | Documented; worker offloading left for a later milestone. |

## 2. Features

**Doors (`doors.ts`).** Every room door has a sliding leaf (half the wall thick) that slides into the wall. Modes: *Automatic* (doors open as the astronaut comes within 1.6 m; all open in the overview), *All open*, *All closed*. F toggles the nearest door while walking. A leaf less than 85 % open blocks the walkthrough. Doors never affect evacuation or any rule.

**Structural frame (illustrative).** External hull ribs at the window piers, a ring beam at the top of each storey's hull, floor beams every 3 m under each slab (interrupted at stair and shaft openings). Shown in the Columns/structure layer; no load meaning.

**Astronaut navigation (`navigation.ts`).**
- Smooth acceleration and deceleration; head bob; helmet lamp (L) in night and emergency lighting.
- Connection footprints (stairwell, ladder, lift and utility shafts) are solid on every storey they serve.
- **E** goes up, **Q** goes down, from within 0.9 m of a stair, ladder or lift. The camera follows the connection: up the stair flight along its real slope (0.7 m/s along the path), straight up a ladder (0.5 m/s) or lift (1 m/s + 2 s doors), then steps off at a free spot (off the end of the flight, or the first clear spot around the shaft). The edited storey follows the astronaut.
- Why guided transfers instead of free walking on stairs: a stair serving three storeys stacks its flights in one footprint, so on a middle storey free walking cannot tell "up" from "down"; a guided transfer is unambiguous and cannot leave the astronaut inside a wall.
- **HUD**: storey, plan position (x, y in metres, same as the 2D editor), heading, and the distance to the exterior exit along the evacuation model from the current spot (stairs included), plus context hints (E/Q/F).

**Lighting and surroundings (`environment.ts`).** Lighting: *Day* (sun and sky), *Night* (sun off, dim sky, light panels, helmet lamp), *Emergency* (red light panels, bright green exit signs and evacuation routes, helmet lamp). Surroundings: *Orbit* (grid and stars, default), *Lunar surface* (grey regolith disc, black sky, stars), *Mars surface* (rust ground, dusty sky). Ground shading and star field are deterministic.

**Performance.** Shared materials, per-storey overlay reuse, per-storey evacuation cache, furniture detail (see §1).

## 3. Measurements (Node, parallel test run; browser pane hidden so no frame rates)

| Measure | Result |
|---|---|
| Building evacuation, 10 × 200 rooms: cold → after editing one storey | 69–199 ms → 19–40 ms |
| Materials for the 3-deck demo (3 storeys) | ≤ 15 shared (was 15 per storey) |
| 3D architecture + objects, 10 × 200 rooms | 57–187 ms, 36,871 parts in 261 meshes |
| Browser, 3-deck demo | walkthrough HUD, emergency lighting, lunar ground and doors checked; no console errors from the app |

## 4. Limitations

- Stairs are taken by guided transfer, not free walking on the steps; the stair geometry is a straight flight with no landings.
- Door leaves are not pickable and doors are walkthrough-only (they do not close in evacuation analysis).
- Lighting presets are illustrative, not photometric; there are no per-room light sources (light panels are emissive; the helmet lamp is the only moving light).
- The structural frame is decorative: no member sizing, loads or connections.
- Automatic furniture detail hides furniture on non-edited storeys only for very large buildings (> 12,000 furniture boxes).
- Building audit at 10 × 200 rooms still runs on the main thread (~0.4–1.3 s).
- Walkthrough and transfers have not been verified at real frame rate or by a person (see the regression checklist, section J).
