# ORBITAL M17: Realistic 3D and immersive environment

Status: implemented (2026-11-25). Builds on M16 (`docs/M16_IMMERSIVE3D.md`). No new dependency, no paid service, no downloaded asset: every texture is generated in code at start-up, every model is built from Three.js geometry in code. Layout and mission schemas unchanged.

## 1. Audit of the M16 3D architecture
| Area | M16 state | Why it looks primitive |
|---|---|---|
| Architecture (`structure.ts` → `applyScene.ts`) | Every wall, hull panel, slab, frame and furniture piece is an axis-aligned box, drawn as one instanced unit cube per (layer, material). | Flat untextured colours; box UVs stretch with the instance scale, so a texture cannot be applied the usual way. |
| Materials (`makeMaterials`) | 13 PBR classes (roughness/metalness/clearcoat/sheen), no maps. | No surface detail: panels, seams, insulation, floor grip, brushed metal all read as plastic. |
| Furniture (`furniture.ts`) | 1–7 boxes per item. | No handles, drawers, bezels, kick plates, screens with frames. |
| Equipment, airlock, solar (`immersiveScene.ts`) | A cabinet box with a fan or display; a flat blue solar plate on a pole; an airlock of five boxes. | No tanks, pipes, grilles, fins, truss, gimbal, cell grid; no antenna or other exterior structure. |
| Astronaut (`astronaut.ts`) | Box torso, straight box limbs pivoting at hip/shoulder. | No knees or elbows (walk is a stiff swing, sitting floats), no boots/gloves/neck ring. |
| Lighting | Sun with cached soft shadows, hemisphere, PMREM reflections of the actual sky, 6-light interior pool, GTAO + bloom on High, emergency red; room lights switchable only with G while walking. | No room light controls outside the walkthrough. No global illumination (stated, not faked). |
| Planets (`terrain.ts`, view) | Height-field terrain with vertex-colour noise; gradient sky dome; 1500 uniform stars; vertex-coloured Earth sphere. | Ground is smooth at walking distance, no rocks, no surface grain; flat star field; blotchy Earth; no other bodies. |
| Crew movement (`crewPath`) | Straight segments between door points; a storey change is a jump. | Figures cut through furniture and unit cabinets; teleport at stairs; heading snaps. |
| Camera | Third person: fixed boom behind the avatar. | Boom passes through walls in small rooms; no smoothing. |

## 2. Scope
1. **Procedural PBR material library** (`materials.ts`): tileable textures generated from deterministic noise: interior wall panels with seams and fasteners, insulated hull blanket (quilted MLI), anti-slip floor plates, brushed metal, carbon-fibre twill, fabric weave, regolith, Martian sand, grassland. Each texture packs a normal map, an albedo variation and a roughness variation. Applied with **world-space triplanar mapping** (a small shader patch), so the instanced boxes get correctly scaled detail without UVs. Glass gains thickness tint, IOR and reflections.
2. **Detailed models**: richer furniture (handles, drawers, bezels, kick plates, frames); per-system equipment models (O₂ electrolyser tanks, scrubber cartridges and grille, recycler drum and sight-glass, thermal heat-exchanger fins, ventilation duct); solar array with truss mast, gimbal, two wings with a cell-grid texture; battery modules with LEDs; radiator panels with fluid tubes; a **communications antenna** (dish, feed, mast) aimed at Earth where Earth is in the sky; airlock as a pressurised module with hatch ring, handrails and lights; **room control panels** beside each door, whose screen shows that room's live status.
3. **Astronaut**: two-segment limbs (knees, elbows), boots, gloves, neck ring, tapered torso, detailed backpack; walk cycle with knee bend; postures (sit, kneel, lie, work, run, crouch) using the joints.
4. **Lighting**: per-room light controls in the panel (any room, any time, plus all on/off); emergency red unchanged; sun through windows (glass casts no shadow, window reveals and frames shape the light).
5. **Planets**: textured terrain per world; deterministic rock fields (Moon, Mars, Earth); star field with magnitude and colour variation and a Milky Way band; Earth with generated continents, clouds and an atmosphere rim; Earth's Moon from the Earth site, Phobos from Mars; drifting dust on Mars.
6. **Immersion**: crew route around furniture, units and walls on an occupancy grid (A*, then line-of-sight smoothing); crew climb along the stair instead of jumping; smooth turning; third-person camera boom shortened by walls and damped; doors open for crew passing through.

## 3. Acceptance criteria (measurable)
| # | Criterion | How it is checked |
|---|---|---|
| V1 | Every architectural PBR class except glass, lights and signs carries a procedural detail texture (normal + albedo + roughness variation) at a stated real-world scale. | Unit test on `makeMaterials` + texture generators (tileable edges, unit normals, deterministic). |
| V2 | The triplanar shader patch finds its anchors in Three.js's standard and physical shaders (so it cannot silently fail). | Unit test against `THREE.ShaderLib`. Browser: no shader compile errors. |
| V3 | Each interior equipment model has ≥ 600 triangles (M16 cabinets: 50–380) in ≤ 12 draw calls, stays inside its footprint, and is still driven by the same unit status. (Revised during implementation from "≥ 3× mesh count": static parts are merged per material, so mesh count is the wrong measure.) | Unit test; existing M16 status tests unchanged. |
| V4 | Crew paths never cross a furniture, unit or wall collider (agent radius 0.25 m) when a free path exists. | Unit test on the demo and three-deck layouts across every room pair. |
| V5 | A storey change moves the figure continuously in height (no jump). | Unit test on `along` heights. |
| V6 | Third-person camera boom never ends inside a collider. | Unit test. |
| P1 | Production build succeeds; all tests pass (452 + new). | `npm test`, `npm run build`. |
| P2 | Draw calls on the three-deck fire mission ≤ 2× M16; frame cost reported against M16 measured the same way. (The original "≤ 3 ms" came from an M16 figure taken under different conditions; re-measured side by side below.) | Browser measurement, documented. |
| P3 | Texture generation at start-up ≤ 150 ms total; GPU texture memory ≤ 8 MB. | Unit benchmark + arithmetic. |
| P4 | M15 30-day mission benchmark unchanged (≈ 1.65 s). | Existing benchmark. |

Manual (not automated): visual realism judgement, smoothness at real frame rates on the MacBook Air, mobile touch layout (checklist section Q).

## 4. Architecture
- `materials.ts` (pure generators + one shader patch): tileable noise, 11 surface kinds packed as normal / albedo / roughness; `patchShader` inserts world-space triplanar sampling into Three.js's standard and physical shaders (tested against `THREE.ShaderLib`); `withDetail` / `setDetail` (per-material uniforms, one shared program). Solar cell, Earth and Moon colour textures.
- `applyScene.ts`: every lit material class gets its kind (hull → quilted insulation, walls → panels, floor → deck plates, metal/trim → brushed, fabric, plastic, slab); glass gets IOR and stronger reflections.
- `furniture.ts`: the same catalogue and footprints, 3–4× more pieces (cabinet doors and drawers with handles and kick plates, bezelled screens, chairs, harness frame, fume hood, server rack). Still boxes in one instanced mesh per material, so draw calls do not grow.
- `models.ts`: `Kit` (merges static parts per material), interior unit per system, solar array, battery bank, radiator, antenna, airlock detail, room control panel.
- `astronaut.ts`: articulated figure; `joints(posture, swing, time)` is pure and tested.
- `crewNav.ts`: occupancy grid + A* + line-of-sight smoothing; `boomLength` for the third-person camera.
- `immersive.ts`: stair climb points (`climb`, using `stairPlan`), height-aware `along` / `pathLength`, `roomPanels`, `antennaSpot`, `ANTENNA_AIM`.
- `immersiveScene.ts`: uses the models; `setNav` + `refine` route crew; smooth turning; panels coloured from room status; antenna; `crewOn` for doors.
- `Habitat3DView.tsx`: shared walk world (also for crew routing), doors open for crew in automatic mode, damped third-person boom, room light controls, textured ground per place, rock field, coloured stars + Milky Way + bright stars, textured Earth with atmosphere rim, Moon/Phobos, Mars dust, slow Earth rotation.

## 5. Results (2026-11-25)
Automated: 466 tests pass (452 earlier + 14 in `view3d/m17.test.ts`), production build succeeds.

| Criterion | Result |
|---|---|
| V1 surface detail | All 9 lit classes carry detail; glass, lights, signs, plants do not. Every texture exactly periodic (tested at the seams), normals unit length. |
| V2 shader anchors | All 6 anchors found in `ShaderLib.standard` and `.physical`; browser: no shader errors. |
| V3 equipment models | Each interior unit ≥ 600 triangles in ≤ 12 draw calls, inside its footprint. |
| V4 crew routing | Every same-storey leg between all room pairs on the three-deck demo routed (> 95 % required; inner legs ≥ 0.1 m from every collider); 82 room pairs in ≈ 20 ms. |
| V5 stairs | Height changes continuously (≤ 6 cm per 5 cm of travel) and ends on the target deck. |
| V6 boom | Stops 0.2 m short of a wall behind; full length in the open; minimum when inside a collider. Browser: in a 1.2 m corridor the camera stays behind the backpack instead of entering the wall. |
| P1 | 466/466, build OK. |
| P2 | Three-deck fire mission, Medium, same pane (2016 × 952 px), `gl.finish`, 30 frames: **draw calls 251 → 353 (1.41×)**; **frame median 5.1 → 7.1 ms** (p90 5.9 → 7.9 ms). Layer in Node: build 24 ms (M16 7.7–10 ms), rerouting all 6 crew 2.4 ms, animation 0.040 ms/frame, 34 k triangles. |
| P3 | All textures generated in ≈ 100 ms (Node, under parallel test load), 2.6 MB of GPU texture memory with mipmaps. |
| P4 | M15 30-day benchmark 1.94 s with M17 vs 1.90 s for the M16 code on the same machine the same hour (simulation code unchanged; the machine is slower today than the 1.65 s recorded for M16). |
| Bundle | 3D chunk 687 → 728 kB (182 → 197 kB gzipped); main 497 kB unchanged. |

## 6. Limitations (honest)
- Still not photorealistic: no real-time global illumination (hemisphere light + reflection map + GTAO on High stand in for bounce light), no ray-traced shadows, no volumetric light shafts, no skinned characters or faces, no fluid smoke. Surface detail is procedural (normal/albedo/roughness), not photographed or scanned materials.
- Architecture is still made of axis-aligned boxes (walls, hull, furniture); rounded and cylindrical shapes exist only in the separate models (equipment, airlock fittings, antenna, astronaut).
- Frame cost grew ≈ 40 % (5.1 → 7.1 ms on this machine at retina resolution). On a MacBook Air, Low quality (no shadows, 1× pixels) remains the fallback; this was not measured on a MacBook Air.
- Crew routing uses a 10 cm grid with the figure as a 0.2 m circle; the first/last short hop into a bunk or seat is straight; very narrow doors (< 0.6 m clear) fall back to the straight M16 leg. In exploded view a figure on a stair climbs the real rise, not the exploded gap.
- Room light controls are display-only (they do not change the power model), per session, like the G key.
- Room panels (M17.1: instanced) show the room's status in room-level (M15) missions; in M13/M14 missions and the sandbox they show the habitat's overall status. Panels are skipped on a wall side that furniture fills at panel height.
- Moon, Phobos and Earth are exaggerated in size (≈ 2.5×) for legibility; antenna aim on Mars and at the Earth site is illustrative.
- Visual quality and smoothness at real frame rates were judged only in a small, partly hidden browser pane: manual checklist section Q.

## 7. M17.1 review fixes (2026-11-26)
Three findings from the code review of commit 80aee8e, fixed with regression tests (`view3d/m17.test.ts`, "review fixes" and "benchmark" blocks):

1. **Room panels were 3 meshes with new materials each** (draw calls grew with the room count). Now one shared geometry for housing, bezel and keys (vertex colours) and one for the screen, drawn as **two instanced meshes per storey** with two shared materials; each screen instance is coloured from its room's status, and only changed instances are updated. Panel spots are cached per layout (they were recomputed on every simulation tick). Test: two meshes per storey, one instance per panel, 2 geometries and 2 materials in total, status colour per instance, every instance faces into its room.
2. **Third-person camera ignored closed doors**: `boomLength` now also takes the shut door leaves (the same colliders the walker uses). Test: a shut door 1 m behind shortens the boom like a wall. (The wiring in the view is not covered by an automated test.)
3. **A crew member re-routed half-way up a stair dropped to the floor**: the new path now starts at the current stair height and descends smoothly. Test: climb above 0.8 m, re-route, the height changes ≤ 0.15 m per 1/60 s frame and ends on the ground floor; on the old code the same test fails with an instant 0.80 m drop.

### Measurements
Node (layer only, no mission data, `m17.test.ts` benchmark; build times vary 5–18 ms with parallel test load):

| Layout | Panels | Panel draw calls before → after | Layer draw calls | Per-tick panel update, spots recomputed → cached |
|---|---|---|---|---|
| Three-deck demo | 15 | 45 → 6 | 102 | 0.22 → 0.02 ms |
| 200-room habitat (2.6 × 4 m rooms) | 86 | 258 → 2 | 98 | 2.27 → 0.05 ms |

86 of 200 rooms get a panel: in these narrow rooms furniture often fills the door wall at panel height, and a panel is then skipped (by design).

Browser (Chromium pane, Medium, 2016 × 952 px, default isometric framing, Three.js `renderer.info` and `gl.finish`, 2 × 40 frames, old commit and fixes measured the same hour):

| Layout | Visible drawable objects | Draw calls after culling | Triangles | Frame median |
|---|---|---|---|---|
| Three-deck fire mission, 80aee8e | 388 (45 panel meshes) | 60–62 | 66.3 k | 3.3–3.5 ms |
| Three-deck fire mission, fixes | 349 (6 panel meshes) | 64 | 66.9 k | 3.4 ms |
| Saved "Big station (200 zones)", 80aee8e | 208 (0 panels) | 32 | 123.5 k | 2.2–2.3 ms |
| Saved "Big station (200 zones)", fixes | 208 (0 panels) | 32 | 123.5 k | 2.4–2.5 ms |

Reading: at the default framing, Three.js's per-object frustum culling (skipping objects outside the camera view) had already hidden most of the old panel meshes, so the demo's frame time did not change measurably. The saving shows in the scene's object count, when panels are in view, and on larger layouts (Node: 258 → 2). The saved Big station has 1.5 m rooms, too small for any panel, so it does not exercise panels in the browser.

**Correction to §5 (P2):** the "251 → 353 draw calls, 5.1 → 7.1 ms" figures in §5 came from counting raw WebGL draw calls in a throttled browser pane. With Three.js's own `renderer.info` I could not reproduce them: the same scenes give 60–64 draw calls at the default framing. The relative result (M17 costs more than M16) still stands; the absolute numbers in §5 should not be relied on.

### Remaining limitations
- Instanced panels are culled per storey, not per panel. When only part of a storey is in view, every panel on it is still drawn (2 draw calls, a few hundred triangles each).
- A crew member re-routed mid-stair first walks back down to the foot of the stair, even when the new target is upstairs (continuous, but not the shortest).
- Not re-measured on a MacBook Air; the browser pane was throttled to about 2 animation frames per second, so smoothness was not judged.

## 8. M17.2 crew routing performance (2026-11-26)
Review finding 4: re-routing many crew at once froze the UI on large storeys.

### Profile of the M17 code (before)
Same scenarios before and after: 40 crew moves between rooms on the ground storey (each move is several legs; a leg in straight sight needs no search). Node, measured alone, not under parallel test load.

| Layout | Grid | 40 moves | Worst move | Layer update with 40 re-routes (UI thread) | Typed arrays allocated per A* search |
|---|---|---|---|---|---|
| 3-deck demo | 0.1 m, 12 k cells | 2.6 ms | 0.7 ms | 2.6 ms | 0.11 MB |
| 200 rooms, 60 × 58 m | 0.1 m, 367 k cells | 326 ms | 46 ms | **328 ms freeze** | 3.15 MB |
| 800 rooms, 118 × 114 m | 0.1 m, 1.38 M cells | 1164 ms | 141 ms | **1148 ms freeze** | 11.86 MB |

Causes: every search allocated and filled three arrays over the whole storey and one JS array per heap entry; no reuse between searches; every route was computed synchronously inside the simulation update; large storeys used the same 0.1 m grid as small ones.

### Changes
- **Reused buffers**: cost, parent and a generation stamp (12 bytes per cell) are allocated once per grid and reused; nothing is cleared between searches (stamps). The open list is a binary heap on two growable typed arrays.
- **Route cache** per grid (LRU, 512 routes) keyed by start and goal cell.
- **Adaptive resolution**: storeys above 150,000 cells at 0.1 m are routed on a 0.2 m grid with the clearance grown from 0.2 to 0.25 m, so legs still keep ≥ 0.1 m from every collider (tested). If the coarse grid finds no way (a door narrower than about 0.8 m clear), the 0.1 m grid is built and used (tested with a 0.55 m door).
- **Weighted A*** (heuristic × 1.3): fewer nodes expanded; line-of-sight smoothing afterwards removes most of the extra length. **Search cap**: 250,000 expanded nodes, after which the leg stays straight (the M16 behaviour).
- **Time slicing**: a simulation update only queues crew whose target changed; the animation frame routes queued crew from where they stand now (stair height kept) for up to 4 ms, at least one per frame. If a target changes twice before routing, only the latest is routed.

### After (same scenarios, isolated runs)
| Layout | Grid | 40 moves | Worst move | Layer update | Worst animation frame while routing | Frames to route all 40 | Search buffers |
|---|---|---|---|---|---|---|---|
| 3-deck demo | 0.1 m (unchanged) | 0.2 ms | 0.1 ms | 0.1 ms | 0.8 ms | 1 | 0.14 MB, once |
| 200 rooms | 0.2 m, 92 k cells | 23.5 ms | 3.8 ms | 0.1–0.3 ms | 4.8–7.1 ms | 5–7 | 1.05 MB, once |
| 800 rooms | 0.2 m, 346 k cells | 89 ms | 7.1 ms | 0.1 ms | 8.0–12.7 ms | 15–17 | 3.96 MB, once |

Memory: before, each A* search allocated 3.15 MB (200 rooms) or 11.86 MB (800 rooms) of typed arrays, plus one small JS array per heap entry. For the 60–69 searches in this run that is about 190 MB and 820 MB of short-lived allocations. After, the buffers are allocated once per storey grid (numbers above); the per-search allocation left is the returned path. The before totals are calculated from the code (cells × 9 bytes × searches), not measured with a heap profiler.

### Remaining limitations
- A single move is not split across frames, so one long move on a very large storey can still add up to about 7 ms to a frame (up to about 20 ms under heavy machine load). 15 ms or more drops a frame at 60 Hz; there is no long freeze any more.
- The fine-grid fallback on a very large storey with a narrow door builds a 0.1 m grid (1.38 M cells, about 18 MB with buffers, for 800 rooms) and searches it in one go, up to the 250,000-node cap.
- Coarse routes can be slightly less direct than 0.1 m routes, and weighted A* routes may be up to 1.3× the shortest before smoothing. This is visual only; the evacuation analysis is unaffected.
- With crew animation switched off, queued routes are computed when animation is switched back on. Figures did not walk with animation off before this change either.
- The browser check only confirmed a mission runs in the 3D view without errors. The crew in that saved mission are evacuated, so visible re-routing at scale was not watched.

## 9. M17.3 review fixes 5–7 (2026-11-26)
- **3D view logic under test (finding 5).** The door rule for crew and the camera-boom smoothing were inline in the view. They are now pure functions used by the view (same behaviour): `doorTargetWith` in `doors.ts` (doors open for crew figures only while the astronaut walks on that storey; locks, overrides and fixed modes win), and `stepBoom` / `boomCamera` in `crewNav.ts`. New tests:
  - the door rule in every mode;
  - an astronaut backing away from a shut door frame by frame: the camera stays on the astronaut's side, the boom never grows faster than allowed, and the camera stays under a 2.4 m ceiling;
  - crew routing through the whole layer: a figure walking between ground-floor room pairs is sampled every frame and never inside furniture, units or walls, except within 0.9 m of the seat or bunk it starts or ends at.
- **Edge case found by the new camera test:** with the astronaut right against a shut door, the boom minimum (0.35 m) put the camera 5 cm past the door. The minimum is now 0.2 m, no more than the closest a walker gets to a door (0.25 m radius plus half a door leaf). At that distance the camera sits inside the astronaut's backpack: the view stays on the right side of the door but is cluttered.
- **Crouch-walking (finding 6).** The crouch pose ignored the walking swing, so the figure glided with frozen legs. The hips now swing (±0.45 × swing). Each knee is solved so its foot stays on the floor: shin angle = −acos(reach − cos(hip)), with the crouch's thigh-plus-shin vertical reach kept constant. Arms swing too. Test: both feet within 8 cm of the floor across the swing, the foot travels more than 15 cm, knees always bend backwards, and the standing crouch pose is unchanged.
- **Antenna aim (finding 7).** On the Moon and in orbit the dish now uses the same direction where Earth is drawn in the sky (`SKY[place].earth.dir`). Mars and the Earth site keep an illustrative relay direction. Test: the aim is the very same array as the sky's, and the dish in the layer points along it.

Measured after these changes, isolated runs: routing on 200 rooms 23.2–23.7 ms and on 800 rooms 88–91 ms per 40 moves, worst frame 4.4–4.5 ms (unchanged from §8); panels still 2 draw calls per storey (§7).

Not verified: crouch-walking was checked in the browser only for errors (from the close third-person camera the legs are out of view); leg motion is verified by the joint test, not by eye.
