# ORBITAL M11: Immersive habitat simulation

Status: implemented (2026-11-24). No new dependency. One backward-compatible schema addition (optional door width and state). Everything else is 3D presentation and walkthrough behaviour.

## 1. Audit of M10 (before implementation)

| # | M10 limitation | M11 outcome |
|---|---|---|
| 1 | Stairs were plain straight flights, no landings. | Stair planner: switchback (≥ 1.8 m wide) or straight with a mid-landing (≥ 2 m long); geometry and walking line share one plan. |
| 2 | Stairs used by guided transfer only. | Kept (stacked flights share one footprint, so free walking stays ambiguous), but the transfer now follows the flights *and landings* (turns at a switchback). |
| 3 | Doors had no effect on evacuation. | Door clear width and emergency state are part of the layout and of the evacuation model (see §2). |
| 4 | 10 × 200-room audit froze the page 0.4–1.3 s. | Audits above 300 rooms run in a Web Worker with fallback; measured below. |
| 5 | No real interior light sources. | Pool of 6 point lights at the ceiling panels nearest the camera; bloom on High. |
| 6 | Shadow map re-rendered every frame. | Shadows cached; re-rendered only when geometry, doors, lighting, sun or storey placement change. |
| 7 | Linear collision scan (~2,100 colliders per large storey). | 2 m grid spatial index; identical positions, ~40× fewer tests. |
| 8 | Walkthrough never verified at real frame rate. | Still not verified by a person: see checklist sections H–K. |

## 2. Door states and accessibility in evacuation (safety engine)

`Door` gains two optional fields (absent = exactly the previous behaviour; tests compare):
- `width` (0.5–3 m): clear opening. Sets the opening in 2D, 3D and the engine. A door narrower than the passage model (1 m) makes that room's route **restricted** (EGR-04, new message). Narrower than the accessible width (0.9 m, assumption) adds **ACC-01** (warning).
- `state`: `normal` | `self-closing` (route time + 3 s, assumption) | `locked` (no evacuation route: new reason `door-locked`, EGR-01 error "Door of X is locked", DOOR LOCKED on the plan, red door leaf in 3D that never opens).
- Edited in the inspector ("Door clear width", "Door in an emergency"). Validated on load/import. The optimizer keeps a door's width and state when it moves or rotates it.
- Group evacuation estimate uses route times (door delays included).

## 3. Background audit
`src/audit/auditClient.ts` + `auditWorker.ts`: layouts with more than 300 rooms are audited in a Web Worker (same pure `auditBuilding`); smaller ones stay synchronous. Newest request wins; crash, no Worker support or a 30 s watchdog fall back to the main thread with a notice. The top-bar button shows "Auditing…".

## 4. Stairs, movement and navigation
- `stairs.ts`: switchback / landing / straight plans; steps (≤ 0.18 m risers), landing slabs, stringers, posts.
- Transfers (E up, Q down) follow the plan's walking line, landings and turns included.
- Collision index (`ColliderIndex`), gait by gravity (Orbit = 1 g, Mars 0.38 g, Moon 0.17 g: slower, bouncier stride; illustrative), crouch (C: eye 1.1 m, half speed).

## 5. Interactions and environment simulation
- **Simulation modes** (Layers & settings → Environment): Normal; Power failure (emergency lighting, lifts out of service, doors held open); Fire drill (emergency lighting, lifts out of service, timed walk to the exit compared with the model's estimate from the starting spot, clearly labelled "not a certified evacuation test").
- **Room lights**: G toggles the lights of the room you stand in (panel goes dark, leaves the light pool).
- **Sun**: local-time slider moves the sun on a simple daily arc (06:00 east, noon overhead, night below the horizon) in Day lighting. Illustrative, not an ephemeris.

## 6. Rendering and performance
Light pool, bloom (High, lazy-loaded), cached shadow maps, 1× pixels while orbiting buildings above 20,000 parts.

## 7. Benchmarks (real measurements)

| Benchmark | Where | Result |
|---|---|---|
| 10 × 200-room audit, main thread | Chromium (dev build) | 331 ms blocking |
| Same audit through the real Web Worker | Chromium | result after 473 ms; longest main-thread pause 69 ms (clone + timers; pane hidden) |
| Same audit, main thread vs client dispatch | Node (fake worker) | 471–1,266 ms blocking vs 1.7–1.8 ms before control returns |
| Render, 3-deck demo, shadows every frame vs cached | Chromium, gl.finish timing | 1.6 ms → 0.8 ms per render |
| Collision, 200-room storey (2,130 colliders), 10,000 steps | Node | linear 127–254 ms, indexed 3–6 ms |
| Building evacuation, 10 × 200, cold vs one storey edited | Node | 69–279 ms → 19–77 ms (M10 cache, unchanged) |

Browser numbers come from a hidden browser pane (no frame rate); Node numbers vary with parallel test load (ranges across runs).

## 8. Limitations
- Stairs are still taken by guided transfer, not stepped on freely.
- Door states are design inputs, not dynamic: the evacuation model uses the configured state; doors opened/closed in the walkthrough do not change it.
- Light pool lights don't cast shadows; only the 6 nearest panels are real lights.
- Fire drill measures your own walk; there is no smoke, crowd or fire model.
- Gait, sun and lighting are illustrative presets.
- Audit worker: the first run downloads a 30 kB worker chunk; very large layouts still pay structured-clone time.
