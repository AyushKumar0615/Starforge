# Real-world habitat shapes

Real habitats are not boxes. HABITERRA can now put a layout inside a curved pressure shell:

| Shape | Inspired by | What changes |
|---|---|---|
| Rigid cylinder module | ISS-class modules (about 4.3–4.5 m diameter; the Destiny lab is about 8.5 m long) | Flat deck across the chord of the tube; headroom falls towards the sides |
| Linked cylinder modules | ISS-style string of modules joined by berthing hatches (the CBM hatch is roughly 1.27 m square) | A bulkhead at every joint; crew can only pass through the hatch |
| Inflatable (expandable) module | TransHab-class module (about 8.2 m diameter, several decks) | Round deck; only the floor inside the circle is usable; decks stack inside |
| Surface dome | 12 m lunar or Mars dome concept (illustrative) | Round deck; headroom falls to zero at the rim |

Dimensions are rounded public figures. Room plans, crew sizes and missions in the examples are illustrative, not real mission data. Nothing here is a validated engineering model.

## How to use it
- **Scenario setup → Habitat shape**: pick a pressure shell for the current layout. Rooms stay where they are, so you can see at once which ones no longer fit.
- **Real-world-inspired examples**: four complete layouts (cylinder, three linked modules, two-deck inflatable, dome) that pass the audit.
- The 2D plan shows the shell outline, the unusable floor outside a round shell (hatched), floor with less than 1.9 m headroom (amber) and module bulkheads with their hatches.
- The 3D view draws the curved shell with frames. Cutaway removes the panels facing the camera, Interior removes the top, Transparent fades it. Walls of rooms near the shell are lowered to fit under it. The walkthrough is bounded by the shell and the bulkheads.

## What the engine does with a hull (`src/domain/hull.ts`)
- **Routes**: floor outside a round shell, and module bulkheads except at their hatches, are closed in the evacuation grid. The floor in front of the exit (its keep-clear area) stays open.
- **HULL-01** (error): a room pokes through the shell.
- **HULL-02** (warning): less than half of a room (not storage) has 1.9 m standing headroom. 1.9 m is a prototype assumption.
- **HULL-03** (error): a room crosses a module bulkhead.
- **AREA-01** uses the usable volume under the shell (deck area inside the shell × local headroom, capped at each storey's clear height) instead of width × length × height.

Layouts without a hull behave exactly as before. The `hull` field is optional in the file format and is checked on import.
