# ORBITAL 3D — Architecture Assessment and M8 Plan

Status: **approved 2026-11-24; M8.1–M8.5 implemented** (see §10). Date: 2026-11-24.
Scope: design only. Nothing in this document changes current behaviour.

Ground rules (from the project owner):
- The 2D editor stays and **remains the source of truth**.
- The safety and evacuation engine is **not** rewritten.
- 3D is **generated from the existing domain model**.
- No paid services, as few new dependencies as possible, and saved layouts stay compatible.

---

## 1. Architecture assessment

### 1.1 What already exists and can be reused as-is

| Need in 3D | Already available | Where |
|---|---|---|
| Habitat footprint and height | `habitat.width`, `habitat.length`, `habitat.clearHeight` (metres) | `domain/types.ts` |
| Rooms | `HabitatZone.rect` (top-left x, y, width, length, in metres) and `type` | `domain/types.ts` |
| Doors | `doorSegment(rect, door)`: the exact opening on the zone edge, clamped | `domain/egress.ts` |
| Exit opening and keep-clear area | `exitWall`, `exitClearance`, `Exit.position` / `width` | `domain/egress.ts` |
| Corridors (walkable floor) | `buildGrid()`: free and "wide" (≥ 1 m) cells on the 0.5 m grid | `domain/egress.ts` |
| Evacuation routes | `EgressAnalysis.routes` (polylines in metres, clear or narrow), `bottlenecks` (cells), `doors` (blocked flag), `unreachable` | `domain/egress.ts` |
| Violations | `audit().findings`: rule id, severity, affected zone ids, evidence (overlap m² and so on) | `domain/audit.ts` |
| Optimizer preview | `PreviewData { from, to, routes, valid }` | `components/OptimizePanel.tsx` |
| Selection, highlight, drag-freeze | `selectedId`, `highlight.ids`, `routeSource` (layout frozen during a 2D drag) | `App.tsx` |

**Conclusion:** M8 needs **no change** to the domain model, engine, optimizer, storage or file format. 3D is a new *view*. It reads the same `scenario`, `egress`, `audit` findings, selection and preview that the 2D canvas already receives.

### 1.2 What the model does *not* have (and how M8 deals with it)

| Missing | M8 choice | Labelled as |
|---|---|---|
| Wall thickness | Thin walls (0.08 m) drawn **inside** each zone's rectangle, so touching zones never overlap and the 2D geometry is unchanged | "schematic walls, not structural" |
| Per-zone height | Every room uses `habitat.clearHeight`; room walls are drawn to a "cut" height (default 60 %) so you can see inside | view setting, not data |
| Ceilings, furniture, hatches | Not drawn | out of scope |
| Explicit corridor objects | Corridors are the free floor, shown by tinting walkable cells (wide vs narrow) from `buildGrid()` | derived, no new data |
| Multiple floors or curved hulls | Not supported (the habitat is a single-level rectangle) | out of scope; listed in §8 |

### 1.3 Is 3D a good fit for the current architecture?

Yes, as a **read-only, derived view first**. Data flows one way: `scenario → scene`. Editing stays in 2D for M8, so there's no second source of truth and no synchronisation conflict. Selection is the only interaction that flows back (clicking a room in 3D selects it everywhere).

---

## 2. Recommended technology

| Option | Verdict |
|---|---|
| **`three` (Three.js) only**, with an imperative scene builder inside one React component | **Recommended.** One runtime dependency, plus `@types/three` as a dev dependency. `OrbitControls` ships inside `three` (`three/examples/jsm/controls/OrbitControls.js`). It is free and widely used. |
| Three.js + React Three Fiber (`@react-three/fiber`) | Not now. It is a nicer declarative API, but adds several transitive packages (a React reconciler, a store and others) and its own version coupling with React 19. Our scene is rebuilt from data in one pass anyway, so declarative per-object components gain little. Reconsider if 3D editing (M9+) needs many interactive React-managed objects. |
| `@react-three/drei` helpers | No. It is large, and we only need orbit controls, which `three` already provides. |
| Babylon.js | Heavier, and a different ecosystem. No advantage here. |
| CSS 3D transforms / hand-written WebGL | No dependency, but no lighting or picking, and too much custom code to maintain. Not worth it. |

**Cost:**
- **Size:** `three` is about 600 kB minified, about 150 kB gzipped (to be measured at install).
- **Loading:** it is **loaded only when the user first opens 3D** (dynamic `import()`, a separate Vite chunk), so the 2D app does not get heavier.
- **Version:** pin an exact version (for example `0.170.x`, checked at install time), because Three.js changes its API between minor versions.

Dependencies to approve: `three` (runtime) and `@types/three` (dev). No services, no accounts, no costs.

---

## 3. Coordinate transformation design

One function owns the mapping, the same rule as `toMetres()` in 2D:

```
2D domain (metres)                     3D scene (metres, Three.js)
origin: habitat top-left corner        origin: habitat centre on the floor
x → right                              X = x − W/2
y → down (screen)                      Z = y − L/2        (2D "down" = towards the default camera)
(height not in 2D)                     Y = up; floor at Y = 0, ceiling at Y = clearHeight
```

- **Units:** 1 scene unit = 1 metre. No scaling anywhere, so distances shown in 3D are the same numbers as in 2D, the audit and the route panel.
- **A zone rect** `{x, y, width, length}` becomes a box with centre `(x + width/2 − W/2, h/2, y + length/2 − L/2)` and size `(width, h, length)`.
- **A door segment** `[p, q]` on side S becomes an opening in that wall, from `p` to `q` along the wall, floor to 2.0 m (door height is a labelled assumption). Because it uses the same `doorSegment()`, the 3D opening is exactly where the 2D door marker and the route start are.
- **Route polylines** (`Route.points`) map point by point, lifted to Y = 0.03 m so they don't z-fight the floor. Z-fighting is the flicker when two surfaces sit at exactly the same depth.
- **Grid cells** (walkable floor, bottlenecks) map with `cellRect()` and the same transform.
- **The inverse (picking):** a ray hit on a room mesh carries its `zoneId` in `userData`, so no coordinate inversion is needed for selection.

The mapping is pure and unit-tested in both directions, including round-trip and the habitat corners.

---

## 4. Component architecture

```
App.tsx (unchanged state: scenario, egress, findings, selection, preview)
 └─ stage: [2D | 3D] toggle (view mode kept in App state; 2D is the default)
     ├─ HabitatCanvas (2D SVG) ............. unchanged, still the editor
     └─ Habitat3DView (lazy-loaded) ........ new, read-only view
          ├─ useThreeRenderer(canvas) ....... renderer, camera, OrbitControls, resize, dispose, render-on-demand
          ├─ buildSceneModel(input) ........ PURE: domain → plain "scene description" (no Three.js) — unit-tested
          ├─ applySceneModel(model, scene) . thin adapter: description → Three.js objects (instanced meshes, lines)
          ├─ cameraPresets(habitat) ........ PURE: top/plan, isometric, front, side, fit-to-habitat
          └─ HTML overlay ................... selected room label, legend, camera buttons, "schematic" note
```

**Why a "scene description" layer?**
- `buildSceneModel()` turns `{ scenario, egress, findings, selection, preview }` into plain data: wall segments, room volumes, openings, route lines, tinted floor cells, violation boxes, each with a kind and a colour.
- It has no WebGL, so it is testable in Node like every other domain function. It is the place where "what should 3D show" is decided and reviewed.
- The adapter (`applySceneModel`) only turns that description into Three.js objects, so it stays small and dumb.

### What M8 draws

| Element | Representation |
|---|---|
| Floor | One plane, W × L, neutral grey, with a 1 m grid. |
| Outer hull walls | Wall segments along the habitat boundary, full `clearHeight`, semi-transparent. The exit is a gap in the wall, framed in green, with the keep-clear area as a hatched green floor patch. |
| Rooms | Thin walls on each zone's perimeter (inset 0.04 m) up to the cut height, coloured by zone type with the same palette as 2D, plus a translucent floor patch. **The door is a gap** in the right wall segment, with a white frame; red if the door is blocked. |
| Corridors | Walkable floor tinted subtly. Narrow (< 1 m) cells used by routes are amber (bottlenecks), like 2D. |
| Evacuation routes | Lines on the floor, blue when clear and amber dotted when narrow, ending at the exit. The selected room's route is highlighted. |
| Violations | Rooms with an error get red edges. An overlap (GEO-02) gets a red translucent box of the exact overlap volume. Exit obstruction (EGR-02) gets a red box of the intruding part. Unreachable rooms get a red "NO ROUTE" marker. |
| Optimizer preview | The proposed room position as a dashed or ghost volume, with an arrow (same `PreviewData` as 2D). This could slip to M8.6 if time is short. |
| Selection | Click a room: it is selected in 2D, 3D, the inspector and the route table. The selected room gets a white outline. |

### Controls
- **OrbitControls:** left-drag orbits, right-drag or two fingers pan, wheel or pinch zooms. Camera limits stop it going below the floor, getting closer than 1 m, or further than 3 × the habitat size.
- **Camera preset buttons:** *Plan* (top-down, matches 2D), *Isometric*, *Front*, *Side*, *Fit*. Keyboard: 1–5 while the 3D view has focus.
- **Switching 2D ↔ 3D** keeps the selection. *Plan* view lines up with the 2D plan, so switching is not disorienting.

---

## 5. Performance strategy

Target: 60 m × 60 m with 200 zones, smooth on a typical laptop.

1. **Instancing.** All wall segments use one `InstancedMesh` of a unit box (one draw call for about 1,000–1,600 segments). Room floor patches are a second instanced mesh, and floor cells (walkable, bottleneck) a third. Routes are one `LineSegments` buffer. That's about 10 draw calls in total, not thousands.
2. **Render on demand.** There is no continuous animation loop. The view renders only when the camera moves, the data changes, or the window resizes. An idle 3D view costs no GPU.
3. **Rebuild only after a completed edit.** The view consumes `routeSource` / `egress`, which are already frozen during a 2D drag, so it never rebuilds on pointer moves. A rebuild is cheap: the target is under 16 ms for 200 zones, checked by a benchmark test of `buildSceneModel` + `applySceneModel` without WebGL.
4. **Hidden = idle.** When 2D is shown, the 3D view stops rendering, but its scene stays in memory, so switching back is instant.
5. **Lazy load.** Three.js is not in the main bundle. The production build test checks that it is a separate chunk.
6. **Dispose.** Geometries and materials are reused across rebuilds (instanced matrices are updated in place) and disposed when the view unmounts, to avoid GPU memory leaks.
7. **Labels.** There are no text labels per room at 200 zones. Only the selected or hovered room gets an HTML label. Zone type is shown by colour **and** in the legend and selection label, never by colour alone.
8. **Pixel ratio** is capped at 2, and antialiasing is on (this can be turned off if a device is slow).

---

## 6. Testing strategy

| Layer | How | Examples |
|---|---|---|
| Coordinate mapping (pure) | Vitest | Corners, centre, round trip, metres preserved, Y-up |
| `buildSceneModel` (pure) | Vitest | Wall count per room. The door gap equals `doorSegment` exactly. The exit gap equals the exit opening. A blocked door is red. GEO-02 overlap box = overlap rect × height. Bottleneck cells = `egress.bottlenecks`. Route points = `egress.routes` mapped. Locked or legacy (doorless) zones handled. Empty habitat. Determinism. |
| `applySceneModel` (Three.js without a renderer) | Vitest, Node: Three.js objects can be built without WebGL | Instance counts match the model. A rebuild reuses objects. `dispose()` releases geometries. **Benchmark:** 200 zones under 16 ms. |
| Camera presets (pure) | Vitest | *Fit* frames the whole habitat; *Plan* looks straight down |
| App structure | Existing `react-dom/server` test | 2D is the default; the 3D toggle is present; the 3D chunk is not loaded in the server render |
| Build | Vite build | Three.js emitted as a separate chunk, main bundle not grown by Three.js |
| Rendering, controls, WebGL | **Manual** (no new test tools), added to `UI_REGRESSION_CHECKLIST.md` | Orbit, pan, zoom, presets, selection sync, 200-zone smoothness, mobile touch, the "WebGL unavailable" message |

WebGL rendering itself cannot be tested in the current Node test setup. That is a documented limitation, as with the rest of the UI.

---

## 7. Detailed M8 implementation plan

Each step ends with tests, a build and a local commit.

| Step | Work | Done when |
|---|---|---|
| **M8.1** | Approve and install `three` + `@types/three` (exact versions). `src/view3d/coords.ts` (mapping) and `cameraPresets.ts`, both pure. | Mapping and preset tests pass; no UI yet |
| **M8.2** | `src/view3d/sceneModel.ts`: `buildSceneModel()` for the floor, hull walls with the exit gap, room walls with door gaps, room floors, walkable and bottleneck cells, routes, violation boxes and selection. | Scene-model tests pass, including door/exit gap accuracy and the 200-zone build time |
| **M8.3** | `applySceneModel()` adapter (instanced meshes, lines, materials, dispose) and `Habitat3DView` (lazy-loaded renderer, OrbitControls, render on demand, resize, WebGL-missing fallback). | Adapter tests pass (instance counts, reuse, dispose); a 3D view renders the demo in the browser |
| **M8.4** | A 2D/3D toggle in the stage bar; selection sync (click in 3D selects everywhere, and the selected room is highlighted in 3D); camera preset buttons and keys; legend and "schematic" note; keyboard focus handling. | Toggle keeps the selection; *Plan* matches 2D; checklist items pass |
| **M8.5** | Violations and routes polish: blocked doors, NO ROUTE, overlap and obstruction boxes; the selected room's route highlighted; performance pass at 200 zones; mobile layout and touch controls. | Browser checks at 1366 × 768 and 375 × 812; 200-zone orbit smooth; build chunk check |
| **M8.6** (optional) | Optimizer preview in 3D (ghost volumes and arrows from `PreviewData`). | The preview matches 2D for the demo suggestions |
| **Close** | Docs (README, ARCHITECTURE, DECISIONS, TEST_PLAN, checklist), full suite, build, commit. | All green |

Not in M8: editing in 3D (drag rooms), multi-level habitats, curved hulls, a first-person walk-through, shadows or textures, exporting 3D models.

---

## 8. Risks and compatibility

| Risk | Mitigation |
|---|---|
| **New dependency and bundle size** | Only `three` (+ types). Lazy-loaded chunk; exact version pinned; size measured at install. |
| **WebGL unavailable or slow** (old devices, some VMs, headless tests) | A clear "3D view needs WebGL" message that keeps 2D fully usable; capped pixel ratio; render on demand. |
| **The 3D view looks more "real" than the data** (wall thickness, heights, doors) | Visible "Schematic 3D: walls, heights and doors are illustrative; measurements come from the 2D model" note. No new numbers are computed in 3D. |
| **Two views disagreeing** | 3D reads the same `scenario`, `egress` and findings objects that 2D receives. It computes no geometry of its own except the mapping, and door and exit gaps come from the engine's functions. Tests compare them. |
| **Scope creep** (3D editing, multi-level) | Explicitly out of M8; 2D stays the editor. |
| **Accessibility** (a 3D canvas is not screen-reader friendly) | 2D remains the accessible primary view. The 3D canvas gets a text summary (`aria-label`: room count, routes, violations), keyboard camera presets, and selection announced through the existing panels. |
| **Testing gap** (no automated rendering tests) | Pure scene-model and adapter tests in Node, plus manual checklist items for rendering. |
| **Saved data and file format** | **Unchanged.** No new fields, schema stays v1, import/export and the optimizer are untouched. The view mode (2D/3D) is UI state only and is not saved. |
| **Optimizer and worker** | Untouched. 3D only displays its results (routes, preview). |

## 9. Decisions needed before M8

1. Approve adding **`three`** (runtime) and **`@types/three`** (dev) as the only new dependencies, versus also adding React Three Fiber.
2. Default room wall **cut height**: 60 % of clear height (to see inside), or full height with a "cutaway" toggle?
3. Is the **optimizer preview in 3D** (M8.6) in scope for M8, or deferred?
4. **Door height** assumption for openings: 2.0 m?

## 10. Implementation record (M8)

**Decisions taken at approval:**
- Dependencies: `three` 0.187.0 and `@types/three` 0.187.0 only, pinned exactly (no React Three Fiber, no drei).
- Room walls cut at 60 % of clear height.
- Door height 2.0 m (assumption).
- 3D optimizer preview included (ghost volumes and arrows from `PreviewData`).

**Code** (`src/view3d/`):

| File | Role |
|---|---|
| `coords.ts` | The single 2D→3D mapping, plus view constants |
| `cameraPresets.ts` | Plan, isometric, front, side and fit poses |
| `sceneModel.ts` | Pure domain → draw description |
| `applyScene.ts` | Three.js adapter: instanced meshes, merged lines, picking, dispose |
| `Habitat3DView.tsx` | Lazy-loaded view: renderer, OrbitControls, render on demand, resize, click-to-select, keys 1–5, WebGL fallback, schematic note, screen-reader summary |

App: a "2D plan | 3D view" toggle; the 3D view mounts on first use and stays mounted (hidden) after that.

**Measured:**
- Scene model for 200 zones: 1.0–1.2 ms. Model plus Three.js objects: 3.7 ms (14 objects ≈ draw calls).
- Camera move at 200 zones: 0.3–2 ms main-thread work.
- 3D chunk 563 kB (141 kB gzipped), loaded only on first use. The main bundle contains no Three.js.

**Deviations from §4:**
- Corridors are tinted only where the floor is 1 m wide ("walk"); narrow cells used by routes are amber.
- Doorless (older) rooms are drawn with four full walls; their routes still assume any side.
- No per-room hover label: the label is shown for the selected room only.

## 11. Advanced 3D (M8 upgrade, 2026-11-24)

The read-only view became an architectural model, still generated only from the 2D layout. **No schema change and no new dependency:** walkthrough, ambient occlusion and the environment map come from `three/examples/jsm`, which ships with the pinned `three` 0.187.0.

**Two builds, rebuilt for different reasons:**

| Build | Inputs | Rebuilt when |
|---|---|---|
| Architecture (`structure.ts` → `applyStructure`) | layout, wall settings | a 2D edit completes, wall height/thickness/windows change |
| Overlays (`sceneModel.ts` → `applySceneModel`) | layout, evacuation analysis, audit findings, selection, optimizer preview | selection, audit, preview, edits |
| (neither) | mode, layers, section plane, cutaway sides, quality | never: visibility, opacity and clipping change in place |

**Architecture** (`structure.ts`, pure):
- Floor slab with thickness (top at 0); hull 0.25 m thick outside the floor, full clear height; roof; four corner columns.
- The exit is a real opening in the hull with a lintel above door height, a green threshold and an illuminated exit sign.
- Hull windows every 4 m (1.2 m wide, sill 0.9 m, head ≤ 2.0 m and ≤ clear height − 0.3 m), never within 0.6 m of the exit; a low habitat gets none.
- Room walls at full wall height (default: the clear height), inset inside each room rectangle so touching rooms never overlap. The door side is cut exactly at the engine's `doorSegment`, with a lintel above door height (2.0 m), a frame (two jambs and a head in the room colour) and a threshold.
- Ceiling with a light panel per room. Room floor finish in the zone colour.
- Every part has a layer and a material class; footprints of solid parts are the walkthrough colliders.

**Furniture** (`furniture.ts`, pure and deterministic): an ordered catalogue per zone type (beds and lockers; treadmill, ergometer, rack; shower, basin, waste unit; galley counter, dining table with seats, hydroponic rack; workstation, lab bench, technical rack; medical bed, cabinet, monitor; storage cabinets and a life-support unit) plus an emergency kit beside the door. Items go against the walls (the wall opposite the door first), never into a 1 m door keep-clear area, never overlapping, with a 0.8 m aisle between items on different walls. An item that does not fit is skipped. Furniture never affects any check.

**Rendering:** standard/physical materials per class (matte walls, brushed metal, clear glass, unlit light panels and exit signs), a room environment map, hemisphere + directional sun, ACES tone mapping, fog and a ground grid for depth. Quality: Low (no shadows, 1× pixels; default on touch devices), Medium (soft shadows; default), High (adds GTAO ambient occlusion; post-processing code is loaded only when High is chosen).

**Modes** (`modes.ts`, pure): Exterior, Interior, Cutaway (default; roof, ceilings and the hull sides facing the camera removed, updated as the camera moves), Section (a vertical clipping plane across X or Y, position slider), Transparent, Structural. Layer toggles (13: floors, hull, roof, walls, doors, windows, ceilings, lighting, columns, furniture, routes, safety findings, corridors) override the mode until the mode changes. No mode hides routes or safety findings by default.

**Exploration** (`walker.ts`, pure): first-person walkthrough from just inside the exit (first spot clear of obstructions). W/S or ↑/↓ move, A/D step sideways, ←/→ turn, mouse look with pointer lock (click the view), Shift doubles speed, speed slider, Esc leaves and restores the orbit camera. Movement slides along walls, sub-steps so it cannot tunnel through thin walls, and passes through door openings because openings have no collider. **Walk exit route** follows the selected room's evacuation route (the engine's own points) to the exit. Disabled on touch-only devices with a reason. Camera presets and orbit/pan/zoom are unchanged.

**Selection:** clicking furniture selects the item (yellow outline, "Bed · Crew quarters") and its room everywhere; clicking a wall, floor or ceiling selects the room.

**Measured** (see TEST_PLAN): 200 zones → 3,567 parts in 25 instanced meshes; architecture + objects 15 ms in Node; overlays for a selection change ~1 ms; in the browser 35 draw calls, ~75k triangles, render 0.4 ms (Medium) / 1.1 ms (High). No GPU memory growth across rebuilds.

**Limits:** schematic only (no structural, thermal or pressure meaning); furniture sizes are illustrative; rooms are boxes (no curved hull); one storey; route following moves at constant speed and does not model crowding.
