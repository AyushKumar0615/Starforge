# Decision Log

Record meaningful decisions here so the team and Claude Code stay aligned.

## D-001 — Local-first MVP
**Decision:** No backend or account system for the 24-hour prototype.  
**Reason:** Reduce setup risk and avoid cost; localStorage is sufficient for save/load/compare demo.  
**Revisit when:** Multi-user collaboration or cross-device persistence becomes a real requirement.

## D-002 — 2D before 3D
**Decision:** Implement a 2D editor first.  
**Reason:** The problem statement requires an easy editor, checks, scoring, and save/compare; a robust 2D editor is the highest-value core.  
**Revisit when:** All MVP acceptance criteria pass.

## D-003 — Deterministic rules
**Decision:** Safety and layout checks are deterministic, transparent rules.  
**Reason:** Judges can inspect and reproduce results; generative AI must not invent safety decisions.

## D-004 — Prototype assumptions
**Decision:** Numerical thresholds are configurable and explicitly labelled as assumptions.  
**Reason:** The official problem statement does not provide exact numerical standards.

## D-005 — Plain CSS instead of Tailwind
**Decision:** One `src/styles.css` with CSS variables; no Tailwind, no state library (React state only).
**Reason:** Fewer dependencies and build steps for a 24-hour build; the UI is small enough.

## D-006 — Simplified egress model
**Decision:** A crew member is a 1 m × 1 m square moving on a 0.5 m grid through floor not covered by zones (`src/domain/egress.ts`). A zone is reachable if that square can touch one of its edges. Zones are solid blocks with access from any side; no doors or furniture.
**Reason:** Deterministic, explainable, and fast enough to update live while dragging.

## D-007 — Audit on demand, routes live
**Decision:** Findings and score update when the user presses "Run habitat audit"; the panel shows a "layout changed" notice when results are stale. The egress route overlay updates live.
**Reason:** Matches the demo script (edit → re-run) while keeping route feedback immediate.

## D-008 — Route-preserving zone auto-placement
**Decision:** "Add zone" uses the first grid spot that overlaps nothing and keeps every zone that currently has an exit route still routable; otherwise the first free spot.
**Reason:** First-fit packing walled zones in and produced egress errors the user did not cause.

## D-009 — EGR-03 narrow exit
**Decision:** An exit narrower than `minPassageWidth` is an error.
**Reason:** The route model assumes a 1 m passage, so a narrower exit would otherwise look routable.

## D-010 — Undo as inverse operations
**Decision:** The undo stack (`src/undo.ts`, max 100 entries) stores inverse operations: a deleted zone with its list index, an added zone's id, or a zone's previous rect. It does not store whole-scenario snapshots. One entry is recorded per completed drag gesture or arrow-key step. Form and inspector edits are not recorded.
**Reason:** Undoing one zone edit must never silently revert unrelated edits made later, such as crew size. Snapshots would do that unless every keystroke were recorded.

## D-011 — JSON import/export without overwrite
**Decision:** The export file reuses the storage envelope plus a `format` marker (`src/transfer.ts`). Import validates the whole file before changing anything, and only appends layouts: identical layouts are skipped, id clashes get a new id, and name clashes get a suffix. Validation now has upper limits that the editor inputs share.
**Reason:** A file from anywhere must not be able to destroy saved work or freeze the route search with enormous dimensions.

## D-012 — Never drop stored layouts that fail validation
**Decision:** `loadLayouts` keeps records that fail validation in a `kept` list, and `saveLayouts` writes them back unchanged under `unloadable` on every save. Names and notes are limited to 2,000 characters in both the inputs and validation, and suffixes such as "(copy)" or "(imported)" are clipped to fit.
**Reason:** Before this, a too-long note made a layout invalid on reload, and the next save erased it.

## D-013 — Exactly one exit
**Decision:** Validation requires exactly one exit, whose whole opening lies on one wall (marked `shortcut:` in `validate.ts`).
**Reason:** The editor reads and writes `exits[0]` only. Zero exits crashed the page on open; extra exits were silently dropped on the next edit.

## D-014 — Size limits and route timing
**Decision:** Habitat at most 60 m per side and at most 200 zones, matching the editor. Routes are recalculated after each completed edit, not on every pointer move while dragging; the overlay is hidden during a drag. This supersedes the "updates live" part of D-007.
**Reason:** One route calculation takes about 47 ms at 60 m with 200 zones, and about 160 ms at the old 100 m / 500-zone limits. Running it on every pointer move made dragging stutter.

## D-015 — Evacuation engine: two-pass Dijkstra, doors, indicative times
**Decision:**
- Replace the breadth-first "1 m square" reachability check with Dijkstra on a 0.5 m cell grid, in 8 directions without corner cutting. It runs over wide cells (in a free 1 m block) and then over all free cells.
- Routes start at zone doors. A gap under 1 m becomes a *restricted* route (EGR-04 warning) instead of "no route", which is honest: a person can squeeze through, but it is a bottleneck. Truly closed paths and blocked doors remain EGR-01 errors.
- Doors are optional, for backward compatibility (EGR-05 info).
- Time estimates are simple, labelled formulas (EGR-06 target warning).

**Reason:**
- One Dijkstra from the exit routes every zone exactly; A* per zone would repeat that work up to 200 times.
- Rasterising zones made the engine about 10× faster than the old model at 60 m and 200 zones.
- Doors stop routes from leaving a zone through an arbitrary wall.

**Behaviour change:** layouts whose only connection is a 0.5 m gap used to get EGR-01 (error) and now get EGR-04 (warning).

## D-016 — Optimization metrics reuse the audit and the engine grid
**Decision:**
- `evaluate()` reads violation sizes from audit evidence instead of re-implementing the rules.
- The evacuation engine's grid, Dijkstra and door-cell logic are exported (`buildGrid`, `shortestPaths`, `doorCells`, `startPoint`) and reused for daily walking and space metrics.
- The daily-trip table lives in `assumptions.ts`, with an optional per-layout copy so saved and exported layouts reproduce their results.

**Reason:** one source of truth for rules and walking geometry. The metrics cannot drift from what the audit and route panel show.

## D-017 — Search design details (2.1 M2–M4)
**Decisions:**
- **Repair order:** prefer a move that removes an error, then a two-step "make room, then repair", and only then a move that merely shrinks an error. A partial repair may not add warnings or lengthen evacuation.
- **Pure efficiency moves** must pass the strict evacuation gate: the longest route and the group estimate may not get longer.
- **Rotation** turns about the centre (snapped to 0.5 m), and the door turns with the zone.
- **Swaps:** limited to the 8 nearest zones with a similar footprint (±25 %).
- **Large layouts:** focus capped at 40 zones (errors first, then warnings, then the longest routes).
- **Budget:** default work budget 3 M grid cell-evaluations.

**Reason:** the earlier simpler versions produced confusing detours (zones pushed into the corridor), could not fix the demo overlap, or ran out of time at 200 zones. That made results machine-dependent.

## D-018 — Worker, cancellation and cache policy (2.1 M5)
**Decisions:**
- The optimizer runs in a module Web Worker. **Cancel terminates the worker:** a synchronous search cannot read a cancel message mid-run, and a shared-memory flag (SharedArrayBuffer) would need cross-origin isolation headers. Steps streamed before the cancel are kept; the next run starts a fresh worker (its cache is lost).
- **Worker failures:** if the worker cannot start, crashes, goes silent for 15 s, or cannot receive the layout, the search runs in the page with a budget capped at 500 k cell-evaluations and says so. Optimizer exceptions are reported, not retried.
- **Cache:** scoped to the starting layout and filled until 1 M grid cells, then no more additions. LRU eviction thrashed when a run was larger than the cache (the warm run was no faster). The work budget counts cache hits, so a warm cache never changes results.
- One route analysis per evaluation is shared by `audit()` and `evaluate()`. `Grid` is plain data so results can be copied between threads.

**Reason:** a responsive UI at the 200-zone limit (main thread pauses ≤ 5 ms measured), repeatable results, and a working feature even without workers.

## D-019 — Applying suggestions (2.1 M6)
**Decisions:**
- **Every Preview and every Apply re-validates on the current layout** (`checkRecommendation`: the same hard gate as the search, plus "no new warning" and "still improves something"). Search-time numbers are shown as "when suggested"; after a check, the card shows "re-checked now" values.
- **Staleness is decided by an apply history of layout keys.** A layout the panel produced is not stale, so undoing an applied suggestion makes it pending again. Any other layout (manual edit, another layout opened, trip-table change) is stale and blocks Apply until the next run.
- **An applied suggestion is one undo step,** stored as a snapshot of the zones it changes.
- **Redo was added** using the same snapshot mechanism (redo = the zones' state before the undo).
- **Comparison efficiency** is shown relative to the first column (= 1.00). The raw cost is not exactly 1.00 for the baseline when a term is zero (it uses a floor value), which made the first version misleading.
- **The right-panel tab bar** is rendered once above both panels, so keyboard focus survives a tab switch.

**Reason:** never apply anything unchecked or silently; keep undo and redo reliable; make the comparison honest.

## D-020 — Audit fixes before M7: tabs, helpers, no UI test library
**Decisions:**
- **Both right-hand panels stay mounted.** The inactive one gets `hidden`, so switching tabs never cancels a search, disposes of the worker or drops suggestions. The hidden Optimize panel skips its current-layout metrics (`visible` flag).
- **No DOM test library is added for now** (no jsdom / Testing Library / Playwright). UI behaviour is covered by `docs/UI_REGRESSION_CHECKLIST.md` (manual) plus `src/App.test.tsx`, which renders the real App with the existing `react-dom/server` to check structure.
- **One rounding and one distance helper:** `round()` and `distance()` in `src/domain/geometry.ts`. The copies in egress, metrics, explain and OptimizePanel are removed.
- **`RouteAnalysis` is `React.memo`** and receives the frozen route scenario and a stable select callback, so it does not re-render on drag moves.

**Reason:** the audit found that a tab switch lost user work. The project owner chose not to add dependencies yet.

**Accepted risk:** UI regressions are only caught when someone runs the checklist.

## D-021 — Alternatives (2.1 M7)
**Decisions:**
- **Each alternative is a full search** from the current layout: one per preset; "Generate another" adds a seeded exploration variant. Exploration accepts up to 4 safe, slightly less efficient moves (strict gate, no new or larger error or warning), then converges.
- **At most 4 are shown.** "Generate another" is disabled at 4 until one is removed, so nothing disappears silently.
- **Identical results are flagged** "same as …".
- **Opening re-checks the alternative** (it must still be for the current layout, and pass the safety gate). It opens a NEW unsaved layout (new id, "(… alternative)" name) through the normal unsaved-changes prompt, so the original and saved layouts are never changed.
- **Shared worker:** alternatives and step-by-step suggestions use the same worker and cache, one search at a time.

**Reason:** follows the approved design; never overwrite or apply silently.

## D-022 — 3D view (M8)
**Decisions:**
- The 3D view is a **read-only, derived view**. The 2D layout stays the source of truth, and no data model, engine, optimizer or file format changed.
- **Three.js only** (`three` 0.187.0 + `@types/three`, pinned exactly), not React Three Fiber. The scene is rebuilt from data in one pass by an imperative adapter.
- **A pure scene model** sits between the domain and Three.js, so what 3D shows is unit-tested in Node.
- **Instanced meshes** (about 14 objects for 200 zones); render on demand; lazy-loaded chunk; schematic labelling.
- **The 3D view uses the layout frozen during 2D drags** and the same audit findings as 2D (only when the audit is not stale).

**Reason:** the approved design (docs/3D_DESIGN.md); minimal dependencies; two views that cannot disagree.

## D-023 — Advanced 3D (M8 upgrade)

**Decision:**
- **No schema change.** Wall height, thickness and windows are per-session view settings; furniture is derived from zone type and size. Saved layouts and exports are untouched.
- **No new dependency.** Walkthrough uses the Pointer Lock API directly; ambient occlusion and the environment map come from `three/examples/jsm` (already shipped with `three`).
- **Architecture and overlays are separate builds**, so selection, audit and preview changes never rebuild walls and furniture; modes and layers never rebuild anything.
- **Furniture is deterministic and conservative**: wall-mounted, keeps a door keep-clear area and aisles, skips what does not fit. It is decorative and never feeds any rule.
- **Cutaway is the default mode**, because it shows rooms, furniture and overlays together; Exterior shows the closed hull.
- **Walkthrough is keyboard-complete** (arrows turn) so it works without pointer lock; it is disabled on touch-only devices.

**Reason:** the user's constraints (no schema change unless necessary, explain any dependency, don't break 2D/safety/optimizer); keep 3D cheap to update while editing.

## D-024 — Multi-storey architecture (M9)

**Decision:**
- **Additive schema, no version bump.** One optional `building` field; the ground floor stays the top-level habitat/exits/zones. Every pre-M9 layout is unchanged and needs no migration; tests assert identical audit and evacuation results.
- **Floor views.** Every single-floor tool edits a storey through `floorScenario` / `withFloorScenario`, so the 2D editor, inspector, undo and audit code did not need a multi-floor rewrite. Undo steps carry their storey.
- **Evacuation extends the engine.** Stairs and ladders become extra destinations (portals) with a remaining distance computed over a landing graph; elevators and shafts are obstacles. Vertical travel is an equivalent walking distance (2 m per m for stairs, 4 m per m for ladders), a prototype assumption.
- **Structural checks are consistency checks.** New category "structure" with max score 0: findings are listed and can make the status unsafe, but the 100-point score is unchanged, and every message says it is not an engineering calculation.
- **Optimizer stays single-storey.** Disabled with an explanation on multi-storey layouts rather than producing suggestions that ignore stairs and other storeys.
- **3D per-storey groups with a cache**, so explode, isolate and visibility never rebuild, and an edit rebuilds only its storey.
- **10 storeys maximum**, documented and tested at 10 × 200 rooms.

**Reason:** the user's requirements (backward compatibility, extend not replace the engine, no certification claims, no new dependencies) and keeping per-floor editing as fast as single-floor editing.

## D-025 — 3D simulation step (M10)

**Decision:**
- **Presentation only.** Doors, lighting, surroundings, structural frame and navigation never change a rule, route, score or saved layout; no schema change, no new dependency.
- **Stairs by guided transfer (E/Q).** Free walking on stacked flights sharing one footprint is ambiguous on middle storeys; the transfer follows the real flight geometry and always ends at a free spot. Stairwells are solid in walk mode.
- **Sliding doors** in the existing openings, automatic by default and open in the overview so the plan stays readable.
- **Performance by reuse, not by new rendering tech:** shared materials, per-storey overlay reuse, per-storey evacuation cache, furniture detail threshold (12,000 boxes).
- **Engineering link in the walkthrough:** the HUD reads the exit distance straight from the evacuation model.

**Reason:** the user's direction (engineering-grade simulation, backward compatibility, no unnecessary dependencies) and the M8/M9 audit findings (D-023/D-024 left rebuild and memory hot spots).

## D-026 — Immersive simulation and door states (M11)

**Decision:**
- **Door width and state in the safety engine** as optional `Door` fields (backward compatible, validated, preserved by the optimizer). Locked = no route (error); self-closing = +3 s; narrow door = restricted route; < 0.9 m = ACC-01 warning. Thresholds are prototype assumptions.
- **Walkthrough door toggles stay visual**: the evacuation model uses the configured state, so a walk never changes the audit.
- **Audits over 300 rooms in a Web Worker** with main-thread fallback and newest-wins; small layouts stay synchronous so behaviour and tests are unchanged.
- **Stairs keep guided transfers** (ambiguity of stacked flights), now along a planned walking line with landings and switchbacks.
- **Rendering by reuse**: cached shadow maps, a fixed pool of 6 interior lights (constant light count, no shader recompiles), bloom only on High.
- **Simulation modes are scripted states**, not physics; the fire-drill result is labelled as a walk time, not a certified test.

**Reason:** the M11 priorities and the M10 audit (doors absent from evacuation, audit freezes, per-frame shadow cost, linear collision).

## D-027 — Life-support simulation and environment (M12)

**Decision:**
- **A transparent lumped model, not decorative gauges.** Every displayed value comes from a deterministic mass/energy balance whose coefficients are labelled prototype assumptions; tests check each behaviour against hand calculations (consumption, production, electrolysis water, recycler, leak, load shedding, thermal control, forecasts).
- **One shared environment** (place, time) in the App drives both the 3D view and the simulation; while running, the simulation clock drives the time of day.
- **Reuse over new assets**: existing furniture became interactive equipment and status lights; existing lighting presets and scripted modes provide alarm and power-failure behaviour.
- **Simulation never touches safety results or saved layouts**; it is a session.
- **Reflection map from the actual sky** instead of a generic room, regenerated only on change.

**Reason:** the M12 priorities and the project rule against fake metrics and invented standards.

## D-028 — Persistent missions (M13)

**Decision:**
- **Pure mission engine around the M12 model**, plain-data state, whole fixed steps with carried remainder: identical results regardless of speed, chunking or save/resume (tested).
- **Separate storage key** (`orbital.missions`, schema 1) with validation and keep-invalid policy; layouts untouched.
- **Layout snapshot per mission**, so a mission is reproducible even after the layout changes.
- **Crew health is an exposure score**, harmed only by unsafe conditions, clearly labelled "simulated"; no medical claims.
- **Emergencies are deterministic and seeded**, each with real recovery actions and a timed objective.
- **Sizing fix**: battery and thermal capacity scale with the habitat, because M13 long-run tests exposed nightly battery depletion and daytime overheating for multi-storey habitats.

**Reason:** the M13 brief (persistence, reproducibility, emergencies, mission control) and the project rule against fake functionality.

## D-029 — Mission operations and decision support (M14)

**Decision:**
- **Versioned by presence of `ops`**: a mission created with operations settings uses the M14 model; every M13 mission (no `ops`) runs the M13 code path unchanged (all M13 tests unchanged). New state fields are optional; the store schema stays 1.
- **Crew metabolism through one optional multiplier** (`Habitat.metabolic`) on the M12 model, normalised so a schedule day equals the M12 daily averages; default 1 keeps M12/M13 identical.
- **Random failures precomputed at creation** from the seed (exponential, per-system MTBF), so reproducibility needs no random state in the step.
- **Decision support re-runs the same engine** (no separate model, no AI); ranking rules are explicit and shown in the UI; greedy plan of up to 3 actions; a generator lets the UI yield between simulations instead of adding a worker.
- **Standing order (auto-repair)**: added after a 30-day benchmark showed that unattended random failures are fatal, which made fast playback unusable without it; it can be switched off so every repair is a mission-control decision.
- **Shelter limit (12 h)** so evacuation is a trade-off rather than an always-safe choice for the advisor.

**Reason:** the M14 brief (realistic operations, planning and decision support, scheduling, emergencies, analytics, 3D integration, reproducibility) and the project rules against fake functionality and AI safety decisions.

## D-030 — Spatial life support and predictive operations (M15)

**Decision:**
- **Zonal (room network) model, not CFD**: one well-mixed node per room plus one circulation node per storey; links through each room's door/ducts and through vertical connections. Exchange per link is solved exactly (pairwise exponential relaxation), so it is stable at the existing 10 s step and conserves every gas. Fast enough to run inside forecasts and the advisor.
- **Plugs into the M12 step through one optional hook** (`Habitat.zonal`) that replaces only the gas-and-heat section and writes habitat totals back; power, water, equipment and every reader keep working. Without the hook the code path is unchanged.
- **Habitat readings report the worst habitable room** (isolated rooms excluded, listed separately): status, alerts, unsafe hours, trends, objectives, forecasts and the advisor became room-aware without being rewritten.
- **Versioned by `ops.spatial`** (as D-029): M13 and M14 missions replay identically; new state fields are optional; store schema stays 1.
- **Forecasts know only what mission control knows**: future planned failures and a drill that has not started are removed; failure risk is shown as a probability. (M14's forecast foresaw both.)
- **Live forecast in a Web Worker** (one request at a time, refreshed every 2 s while running, main-thread fallback), reusing the M11 worker pattern; the advisor stays an on-demand generator.
- **Isolation candidates only for hazard rooms** (fire, breach, leak) in the advisor: isolating rooms that only received smoke traps it there and multiplied the options (58 → 16 in the fire drill).
- **Single generic contaminant** (smoke or chemical) with prototype limits, rather than species-specific toxicology.

**Reason:** the M15 brief (spatial life support, logistics, live prediction, room-level emergencies, 3D integration) with zero budget, determinism and backward compatibility; and the project rules against invented standards (all coefficients labelled assumptions, Huggett's rule is the one physical constant used).

## D-031 — Immersive 3D evolution (M16)

**Decision:**
- **One immersive layer driven by the same data, not a separate 3D demo**: a pure module describes every new object from the layout and the live simulation state (mission M13–M15 or the M12 sandbox); a thin Three.js layer draws it inside the existing storey groups, so view modes, storey visibility, exploded views and the section plane apply unchanged.
- **Equipment placed by the simulation's own rule** (the M15 room-network equipment room, also used for the sandbox), on free wall space computed against the furniture and door keep-clear areas; units are solid in the walkthrough. The M12 furniture interactions stay.
- **Primitives only, no downloaded or paid assets**: jointed figures with postures rather than skinned models; particles instead of fluid simulation, on illustrative paths with the model's flow, direction and magnitudes.
- **Commands go through the existing actions** (`MissionAction`): V at a unit, I at a door and the unit button are the same crew actions as the dashboard, logged by the mission; the sandbox maps them to its own controls.
- **Animation is optional and bounded**: one loop at ≈ 30 frames/s only while the view is shown and animations are on ("reduce motion" turns it off); moving figures cast no shadows so cached shadow maps stay valid; objects rebuild only when their inputs change.
- **Airlocks walkable by extending the walk world**, not the architecture: the M10 structure (and its tests) are unchanged; vacuum around the airlock is fenced.
- **Earth as an analog test site** (environment, surroundings and destination) with illustrative climate and solar factor.

**Reason:** the M16 brief (immersive 3D reflecting the actual simulation, interaction, crew, environments) with the project rules: same habitat data for 2D and 3D, no fake functionality, no paid assets or services, previous milestones preserved.


## D-032 — Realistic 3D and immersive environment (M17)

**Decision:**
- **Procedural textures, not downloaded assets**: all surface detail is generated in code from deterministic tileable noise (no files to license, download or host; nothing paid). One packed texture per surface kind (normal, albedo, roughness).
- **World-space triplanar mapping via a small, tested shader patch** on Three.js's own materials, because the architecture is instanced unit boxes whose UVs stretch; the patch is verified against `THREE.ShaderLib` so a Three.js upgrade that moves an anchor fails a test instead of silently dropping detail.
- **Detail without draw-call growth**: furniture gains pieces inside the same instanced meshes; separate models merge static parts per material (`Kit`); figures merge per moving part.
- **Crew routing is visual only** (occupancy grid + A*), separate from the evacuation engine and every check.
- **No real-time GI claim**: bounce light stays approximated (hemisphere + reflection map + GTAO on High) and is documented as such.

**Reason:** the M17 brief (realistic models, materials, lighting, planets, immersion) within the project rules: zero budget, no new dependencies, previous milestones and saved data unchanged, measurable acceptance criteria.


## D-033 — Crew routing performance (M17.2)

**Decision:** route crew figures on a coarser 0.2 m grid with a larger clearance on large storeys, falling back to the 0.1 m grid when a door is too narrow; reuse search buffers per grid; cache routes; use a weighted heuristic and a search cap; compute routes in the animation frame under a 4 ms budget instead of in the simulation update.

**Reason:** the M17 routing froze the UI for 0.3–1.2 s when 40 crew changed rooms on 200–800-room storeys. Crew routing is visual only, so a slightly less direct route is acceptable; clearance from obstacles and door passability are kept and tested.

## D-034 — Physics inside the existing zonal engine (M18)

**Decision:** extend the M15 room network (`atmosphere.ts`) with orifice-flow breaches, airlock nodes with hatches, equipment heat in its room with cold plates, duct-dependent thermal control and per-room ventilation units, selected by a saved `ops.physics` flag; airlock nodes are appended after the rooms; experiments are ordinary mission actions; 3D layers only filter the existing mission inputs.

**Reason:** the brief asks for physical consequences without a duplicate engine or breaking saved missions. Appending nodes keeps room indices, the flag keeps M13–M15 replays identical, and routing every experiment through `applyAction` makes the dashboard, forecast, advisor, saves and 3D see one state. Coefficients remain prototype assumptions.

## D-035 — The stress test reuses the mission engine (M19/M20)

**Decision:** run five emergencies through the real mission engine (`createMission` / `advanceMission`), each with no response and with a scripted crew response, plus an evacuation for room-based emergencies; give each emergency its own window (24 h, or 72 h for power and O₂); offer automatic, per-room-type and chosen-room modes; add the `continueAfterLoss` and `evacTransit` mission flags; label every score a heuristic.

**Reason:** a second physics model would be a second source of truth, and a numbers-only "resilience score" would be exactly the AI-style assessment this project refuses. Reusing the engine makes every stress figure traceable to the same simulation the Mission tab shows.

## D-036 — Editable thresholds, converted back to the original constants at defaults (M21)

**Decision:** keep the editable thresholds in `src/thresholds.ts` (schema 1, stored per browser under `orbital.thresholds`) and derive engine inputs with `toAssumptions` / `toLifeLimits` / `toStressConfig`, which **return the original constant objects when every value is at its default**. Missions snapshot the `limits` and `evacuation` they were created with.

**Reason:** results must stay bit-identical until a user actually edits a value, so the existing tests and benchmarks keep measuring the same thing, and identity comparisons (`assumptions !== ASSUMPTIONS`) can decide cheaply whether to pass thresholds to a worker. Snapshotting lets a reloaded mission reproduce exactly even after the thresholds change.

## D-037 — A hand-written PDF writer for the audit report (M22)

**Decision:** build the report as a pure document model (`src/report/auditReport.ts`) and render it to Markdown and to PDF 1.4 with a hand-written writer using the base-14 fonts Helvetica and Helvetica-Bold; build it from the audit result, the exact layout JSON that audit ran on and the threshold snapshot at audit time, never from the current editor state.

**Reason:** zero budget and no backend rule out a PDF service, and a PDF library would be a large dependency for one feature. The writer is deterministic and offline. The trade-off is accepted and documented: Western European text only, and no tagging (the Markdown export is the accessible alternative). Building from the audited snapshot means the exported numbers always match the audit; later edits only mark it stale.

## D-038 — Timing assertions in a separate, sequential pass (M23)

**Decision:** move every timing assertion into `[perf]` tests (`perfIt` from `src/testing/perf.ts`) that run only under `npm run test:perf`, one file at a time, measured best-of-N after a warm-up; `npm run test:unit` holds the functional tests and no timing assertions; `npm test` runs both.

**Reason:** timing checks in the parallel suite measured the machine, not the code — the M18 800-room benchmark failed at 0.31 ms per step in the full suite and passed at 0.18 ms alone. Lowering the limits would have hidden a real property. Sequential measurement makes the figures reproducible (within about 1 % of running each file alone) without weakening any limit; two were in fact tightened.

**Follow-up:** Vitest's default 5 s **per-test timeout** turned out to be a timing assertion of the same kind, left behind in the functional pass: heavy deterministic simulations (1–5 s of CPU) failed it whenever the 42 parallel files saturated the machine, including on the third of three consecutive `npm test` runs with nothing else on the machine. `vite.config.ts` therefore sets `testTimeout: 30_000`, roughly three times the worst figure measured under ten competing processes and still short enough to catch a hang. No assertion or benchmark limit was changed. One test file was fixed rather than given more time (`src/results.test.ts` was running a full stress test per case).

## D-039 — The optimizer's stale key covers the other storeys and connections; the cache key does not (M23)

**Decision:** `layoutKey` (used by `isStale` and by the Optimize panel's apply history) is `evaluationKey` plus the serialised storeys and connections, so adding or editing a storey or a connection marks a run stale. `evaluationKey`, the evaluation cache key, stays scoped to one storey.

**Reason:** the two keys answer different questions. The cache asks "is this exactly the single-storey evaluation I already did?", and widening it would needlessly discard valid cached work. Staleness asks "could anything the user sees have changed since this run?", and the answer has to include the rest of the building.

**Scope, after checking in the browser:** the symptom originally recorded for this bug (B1 — "adding a storey leaves the suggestions looking current") does not occur, because `App.tsx` replaces the Optimize panel with a "single-storey layouts only" notice for any multi-storey layout. The key is still widened so `isStale` is correct for every caller, but **floor names are excluded**: the optimizer only runs on single-storey layouts, where the one reachable change is renaming the ground storey (`building.groundName`), and a rename must not invalidate a valid run — the same rule the audit key follows via `auditInputKey`. The real user-visible fix that came out of this was in `OptimizePanel`, which built its apply-history key with the default assumptions and compared it against one built with the active assumptions, so any custom threshold made the panel stale the moment a suggestion was applied.

## D-040 — Stress-test results are saved beside layouts; optimizer runs are not (M23)

**Decision:** store stress-test results in their own key (`src/results.ts`, `orbital.results`, schema 1), keyed by layout id and carrying the `stressKey` they were computed for; write on layout save, restore on open, drop results for deleted layouts, keep unreadable data under `orbital.results.unreadable-backup`, and never let a storage failure block saving the layout. Do not store optimizer runs.

**Reason:** an additive key leaves the layout format, the JSON export and layout comparison untouched, so layouts saved earlier load unchanged. The optimizer is different in kind: a restorable run means storing the whole `SearchResult` with its evaluations (megabytes), while storing only the report summary would put a section in the report that the panel cannot show — a misleading state. Suggestions are re-validated against the current layout before every preview and apply anyway, so re-running is both cheap and honest.

## D-041 — Panels that hold state keep a fixed position in the tree (M23)

**Decision:** `ResultsPanel` renders one `<aside>` and puts the "no audit yet" / "audit done" choice *inside*
it, so `routes`, `stress` and the disclaimer always sit at the same index among its children. The audit body
lives in an `AuditBody` component in the same file. A test compares the index of the `stress` child in both
states, not the rendered HTML.

**Reason:** React keeps a child only while it stays in the same position; a child that moves is destroyed and
rebuilt. The old panel returned a different `<aside>` per state, which moved `stress` from index 3 to index 7,
so running the audit rebuilt `StressTestPanel` and discarded the result it was holding — about 30 seconds of
simulation lost with no message, and the audit report's stress section empty at exactly the moment a user
would export it. This is the same rule the Optimize panel already follows (it is hidden, never unmounted, so
a tab switch cannot cancel a running search); this decision records it so it is not re-learned a third time.
The HTML around `stress` is identical in both states, so only a positional test can catch a regression.

## D-042 — A save is refused when another tab wrote first (M23)

**Decision:** `saveLayouts` re-reads the stored record and compares its `savedAt` stamp with the one this tab
last read or wrote (module state in `src/storage.ts`). If they differ it returns `CONFLICT` and writes
nothing; the app shows the message and the save does not happen. Merging is not attempted.

**Reason:** each tab holds the library copy it read when it opened, and a save writes that whole copy back, so
the second tab to save silently erased everything the first had saved since — unrecoverable data loss from an
ordinary action (two tabs open during a demo). Refusing is honest and costs five lines; merging two divergent
libraries would need conflict rules nobody has asked for, and guessing wrong also loses work. The stamp lives
in module state because a tab has one `localStorage` and this file is its only writer.

**Not covered:** `orbital.missions`, `orbital.results` and `orbital.thresholds` have the same weakness. They
were left alone deliberately — each store has a different shape, and saved layouts are what a user would
actually lose.

## D-043 — One group-evacuation model, keeping the 30 s response delay (M24)

**Status: approved 2026-12-12, NOT yet implemented.** It is step 5 of the M24 integration sequence and
depends on merging `origin/main`, which has not happened. The behaviour described below is the agreed target,
not what the code does today. See [M24_DECISION_REGISTER.md](M24_DECISION_REGISTER.md) D-03.

**Decision:** the queued model (`sim/crewEvacuation.planEvacuation`, from `origin/main`) becomes the single
group-evacuation calculation. EGR-06 and the stress test both call it; the flat
`responseTime + longestWalk + (crew − 1) × exitHeadway` formula in `egress.ts` goes. Three constants are
unified on the existing editable ones: the response delay stays **30 s** (`a.responseTime`, not the drill's
10 s), the walking speed stays `a.walkingSpeed`, and `a.exitHeadway` (s/person) becomes `exitPeoplePerS`
(people/s) — reciprocals, so the default exit term is unchanged. The drill may pass a per-run response
override so it keeps its faster start. EGR-06 assumes the **conservative crew placement**: all crew in the
longest-route room.

**Reason:** the queued model finds and names bottlenecks — a narrow corridor halfway along a route, a narrow
module passage, the exit — which a flat per-person term structurally cannot. Measured on the demo scenario
(crew 4, longest route 10.31 m): ours 43.31 s, the queued model with these constants **44.3 s**, a +1.0 s
change. The 30 s choice is what keeps that small: adopting the drill's 10 s would have given 22.0 s, a
−21.3 s change that would make every layout now estimating 120–140 s **stop warning** — a safety screen
switching itself off. Conservative placement makes the new estimate `30 + L + crew × 1` against the old
`30 + L + (crew − 1) × 1`, exactly one headway more plus any bottleneck delay, so it is provably never lower
and **no layout that warns today can stop warning**.

**Both numbers are prototype assumptions.** Neither 30 s nor 1 person/s comes from NASA, ESA or any
standard, and both stay editable in the Thresholds panel.

**Consequences to handle when it is implemented:** stored results in `orbital.results` produced under the old
formula will not match a fresh run even by 1 s, so they must be shown with a note rather than silently
re-rendered; `Mission.evacuation` snapshots taken before the change need `exitPeoplePerS = 1 / exitHeadway`
on read; the `FIELDS` row and the report's thresholds table change with the constant; and the existing tests
that assert specific evacuation seconds need new expected values — legitimate here, because the calculation
changed by decision, and nowhere else.

**Not covered:** whether a crew member can be assigned to a specific room in the audit UI. EGR-06 keeps one
fixed placement assumption; per-crew assignment stays a stress-test and drill input only.

## D-044 — A full score with an UNSAFE status is stated, not scored away (M24)

**Status: implemented 2026-12-12.** See [M24_DECISION_REGISTER.md](M24_DECISION_REGISTER.md) D-09b.

**Decision:** `ASSUMPTIONS.categoryMax.structure` stays **0**, the existing scoring calculation is untouched,
and the contradiction is made visible instead. Every surface that shows a score now also shows the findings
that carry no points: the results panel (a note under the score card, and a line under the breakdown naming
the missing category), the layout comparison (an "Of those, unscored" row), and the report's summary (a
qualified score, a "Reported but not scored" row, and a note listing the rule IDs). `unscoredFindings` and
`unscoredCategories` in `domain/audit.ts` are the single definition, driven by `categoryMax`, not by category
name. Report format goes to **1.1**; no section was renumbered.

**Reason:** this is our defect and it has been live since M9, not something the merge introduces. Seven of
our eight `STR` rules are `severity: "error"` in the unscored `structure` category, so a layout with two
structural errors can read `UNSAFE` at `100/100`. CLAUDE.md #9 forbids a misleading success state. Rescoring
was the obvious alternative and was rejected: giving `structure` a weight changes every saved score and every
comparison a user has already made, to fix a presentation problem. The status rule was already correct — any
error means UNSAFE regardless of score — so only the presentation was wrong.

**Nothing is hidden, removed or downgraded.** The findings keep their severity and their recommendation and
stay in the findings list and in report section 4. The per-room score in the report already counted them
(it deducts per finding naming the room, in any category), so the room table needed no change.

**Tests:** `domain/audit.test.ts` pins the full-score-and-UNSAFE case on a real audit, that the findings are
the same objects with the same severity, that `scoreBreakdown` is byte-identical with and without them, that
the helper follows `categoryMax` rather than the name, and that the status never reads safe while an error
exists. `report/report.test.ts` pins the summary, both hazard tables, Markdown and PDF.

**Not covered:** after the merge, 21 of 39 rule IDs land in the unscored category (13 of them new, including
pressure and resilience errors). Whether that many unscored rules is the right design is a separate question
for the merge, not something this change decides.

## D-045 — `src/safety/` is the layer that drives the engines (M24)

**Status: partially implemented 2026-12-12.** See [M24_DECISION_REGISTER.md](M24_DECISION_REGISTER.md) D-02.

**Decision:** the engine layers are `domain` → `sim` → `mission` → `safety`, and imports may only go
downward. `safety/` holds anything that orchestrates a scenario across the engines. `mission/stressTest.ts`
moved to `safety/stressTest.ts` (no logic changed; 9 import sites updated), and
`safety/layering.test.ts` enforces the rule over the shipped files.

**Reason:** an upward import is not a build error in Vite. It becomes a cycle that surfaces at runtime as an
undefined export or a TDZ error, usually somewhere no test looks. The guard is the point of the decision; the
directory is just where the dependency-free place to put orchestration is.

**Only part of this is done, and the rest is not independent work.** The other three files the decision
moves — `resilience.ts`, `emergencyDrill.ts` and `crewEvacuation.ts` — are on `origin/main` and do not exist
here. There is nothing to move until the merge, and writing them here would be the replacement engine the
milestone forbids. Measured on the merged tree, this move set leaves **0 upward edges of 236 crossing
edges**; the test will hold them to it.

**Test files are exempt, deliberately.** The rule keeps cycles out of the bundle and no test is in it. The
milestone test files are named by milestone, not by layer, so `sim/m18.test.ts` drives the mission engine.

## D-046 — `SCHEMA_VERSION` stays 1, and a new scenario field cannot arrive unkeyed (M24)

**Status: implemented 2026-12-12.** See [M24_DECISION_REGISTER.md](M24_DECISION_REGISTER.md) D-11.

**Decision:** all four stored schemas stay at version **1** when the module fields arrive, because every new
field is optional and an older build reads a newer file correctly by ignoring them. Bumping would be a
one-way door: old builds would reject the file outright. Separately, `src/staleKeys.test.ts` classifies every
field of `HabitatScenario` against the three stale-key functions (`auditInputKey`, `stressKey`,
`evaluationKey`), so adding a field to the type is a **compile error** until someone decides which keys it
belongs in, and a change case then proves it reaches them.

**Reason:** a field that changes the layout but is missing from a stale-key function makes a saved result
silently wrong — it keeps the old numbers and is never marked stale. Nothing catches that: not the compiler,
not any behavioural test. This is the defect to prevent when `modules`, `moduleConnections` and
`coreIsolated` land, and a compile error is the only guard that cannot be forgotten.

**The keys were not refactored.** A shared `layoutKey` was considered and dropped for now: the three keys
have deliberately different field sets (the optimizer's omits `building` per D-039, the stress test's omits
`missionDurationDays` because it runs a fixed window), and `orbital.results` stores the `stressKey` string,
so changing its format would mark every saved stress result stale on upgrade. With no new fields on this
branch there is nothing to gain for that cost.

**Not covered:** the optimizer's `evaluationKey` still omits `building` (D-039). The test records this as a
deliberate omission with its reason rather than changing it.

## D-047 — Emergencies that change the way out are measured, not simulated (M24)

**Status: implemented 2026-12-12 for the three families this branch can express.** See
[M24_DECISION_REGISTER.md](M24_DECISION_REGISTER.md) D-08 and `src/safety/scenarios.ts`.

**Decision:** the stress test gains a second set of emergencies that degrade the *route out* rather than the
air: the emergency exit unusable, every internal door failing shut, and a vertical connection blocked. Each
is one degraded layout measured with `analyseBuildingEgress` — the model the audit already uses — so there is
no window, no physics and no second copy of any calculation. Measured at **0.5 ms for the whole set** on the
three-storey demo, against a 929 ms simulated suite.

**They are reported beside the habitat score, never folded into it.** A habitability score over a 24 h window
and a share-of-rooms-still-reachable are different quantities; averaging them would also make every result
saved before M24 incomparable with a fresh run. The panel and report show both, and say which is which. This
follows D-044: when two true numbers disagree, state both rather than blend them.

**Scoring is the share of rooms that still reach an exit**, not the audit's 100 − deductions scale. That
choice is measured, not assumed: removing the only exit replaces seven per-room route errors with one "no
exit defined" error, so the audit score does not move at all (65 before, 65 after) while every room is in
fact cut off. Reachability is what the degradation changes, and the egress engine already computes it.

**The habitat's egress rating is the worst scenario, not the mean.** "All doors fail shut" is total by
construction for any layout where every room is behind a door, so averaging it in would flatten the
scenarios that do tell layouts apart.

**Only three of Mohit's five new families are buildable here.** "Module passage closed" and "module isolated"
need `modules` and `moduleConnections`, which are on `origin/main` and do not exist on this branch. They are
not stubbed, faked or approximated — they are absent, and the suite reports the families it can express
rather than empty rows. With the five simulated families this branch now runs **8 of the 10**.

**One exit, one scenario.** The editor allows exactly one exit (`validate.ts`), so "primary exit blocked" and
"emergency exit unavailable" are the same measurement here and are reported once. The code picks the worst
exit per layout, so it stays correct if a layout ever holds more than one.

**Exactly what the last two families need** (all from `origin/main`, none of it on this branch):

| Scenario | Types | Engines |
|---|---|---|
| Module passage closed | `ModuleConnection` (`{ id, from, to, kind, width, height, state }`), `OperationalState` (`"open" \| "closed" \| "locked" \| "disabled" \| "failed"`), `HabitatScenario.moduleConnections?` | `domain/modules.ts` (`modulesOf`, `moduleGraph`, `connectionGeometry`, `CORE`), `domain/moduleEgress.ts` (`analyseModuleEgress`) |
| Module isolated | the same, plus `HabitatModule.isolated?` and `HabitatScenario.coreIsolated?` | the same |

`analyseModuleEgress(s, a, includeChains)` returns `Map<moduleId, ReturnType<analyseBuildingEgress>>` — per
module, the shape `scenarios.ts` already reads. So the integration is small and local: the private
`measure()` helper sums `unreachable` and zone counts across modules instead of reading one building, and
each degradation is one line (set the worst connection's `state` to `"closed"`, or the worst module's
`isolated` to `true`). The `add()` helper, the scoring and the status rules do not change, and no
calculation is duplicated.

**Four defects were found in this file after it was written, and fixed 2026-12-12.** All four produced a row
that read as a measurement and was not one, which is the failure this decision exists to avoid:

| Defect | What it produced | Fix |
|---|---|---|
| Every vertical connection was offered as blockable | A deck whose only links were a lift and a service riser reported *"The Cargo lift (elevator) is blocked … the other 1 vertical connection(s) still work"* at status **nominal**, with 7 of 17 rooms reaching an exit. Blocking a lift cannot change an evacuation. | Filter candidates with the egress engine's own rule — `ESCAPE_KINDS` plus `servedFloors(s, c).length >= 2`, the same line `analyseBuildingEgress` uses. A layout with no escape route now gets no row. |
| Doors already saved locked counted as doors that "fail shut" | With every door locked the row still appeared, claiming all 17 had failed, while the degradation was a no-op. | Count only openable doors; omit the scenario when none remain. |
| A scenario could read **nominal** while rooms could not reach an exit | A saved layout with every door locked showed **0 / 100 — Resilient**, because no room was *newly* stranded. | A room that cannot reach an exit keeps the status off nominal. It stays `caution`, not `unsafe`: the emergency is still not blamed for a failure it did not cause. **A nominal scenario now always scores 100**, and the test holds that invariant. |
| `egressSummary` ranked on score alone | A `caution` scenario hid behind an equal-scoring `nominal` one, so the panel showed the better status — the exact defect D-044 exists to prevent. | Rank by status severity first, then by score. The summary may never report a status better than the worst one it was given. |

The test that covered the summary re-used the implementation's own comparison, so it passed with the fourth
defect in place. It now asserts the property instead. `EgressScenarioResult` also gained
`baselineReachable`, so a reader can tell a shortfall this emergency caused from one it inherited; the panel
and the PDF both show it.

**Not covered:** a layout whose rooms have no door set is left alone by the door scenario. The egress model
treats such a room as leavable from any side, and choosing a side to lock would be inventing the result.

## D-048 — The `origin/main` merge keeps both sides, and the design system wins the stylesheet (M24)

`origin/main` replaced the 496-line `src/styles.css` with a 9-line entry importing seven layer files
(`docs/DESIGN_SYSTEM.md`). Taking it wholesale would have dropped 30 selectors that style panels only this
branch has: the stress-test panel (M19/M20), the thresholds dialog (M21), the report export controls (M22)
and the unscored-findings note (M24, D-044). Taking ours would have left their new panels unstyled.

**Decision.** The layered entry is the stylesheet. The 30 orphaned rules were carried into
`src/styles/components.css` and `src/styles/responsive.css` — their own layers, not an eighth file — with
colours and font sizes mapped onto `tokens.css`, so `designSystem.test.tsx` still passes unchanged. Two
rules were dropped on purpose: a 32px `.score-num` override at ≤560px, because the design system's base is
34px and the override changed nothing visible.

**Watch out.** The first attempt extracted the rules by splitting on braces and left an orphaned `*/`
ahead of `.thresholds`, which swallowed the selector and silently invalidated the rule: the dialog opened
as a row of collapsed columns. Nothing failed — no test covers dialog layout, and the CSS still parsed.
Strip comments before splitting CSS, and open the dialog in a browser afterwards.

## D-049 — `emergency.zoneId` keeps its name; the other branch's callers were changed (M24)

Both branches added a field to `Mission.emergency` for the same purpose under different names: `zoneId`
here (M19), `targetZoneId` on `origin/main`. Saved missions in `orbital.missions` already carry `zoneId`,
and `missionStore` does not validate that field, so renaming it would have made every saved mission
silently fall back to the seeded random room and replay differently. `zoneId` wins;
`domain/resilience.ts` and `mission/scenarioAnalysis.ts` were updated.

The draw also stays unconditional. `origin/main` wrote `zones.find(... targetZoneId)?.id ?? zones[rnd()]`,
which skips `rnd()` when a room is named, so the PRNG advances a different number of times and every later
draw in the mission depends on whether a room was chosen. Two runs of the same seed would diverge.

## D-050 — `buildingAudit`, `resilience` and `emergencyDrill` moved to `src/safety/` (M24)

`origin/main` gave these three imports from layers above them: `domain/buildingAudit.ts` →
`sim/pressureSafety`, `domain/resilience.ts` → `mission/mission` and three `sim/` modules, and
`sim/emergencyDrill.ts` → `mission/mission`. `safety/layering.test.ts` (D-02) caught all six.

They moved to `src/safety/`, which is what D-02 says that directory is for: "anything that reaches into sim
or mission to drive a scenario belongs here, not in domain". The three form one cluster — `resilience`
imports `buildingAudit`, `emergencyDrill` imports both — so they moved together and now import each other
within one layer. `ruleRationale.test.ts` scans `safety/` too, since the MOD-* and RES-* rules live there.

The alternative, inverting the dependency so callers pass pressure findings into `auditBuilding`, was
rejected: `auditBuilding` has ten callers, and an audit that loses its pressure findings whenever a caller
forgets the argument is worse than an audit in a different directory.

## D-051 — The stress test requires an exit; the shared validator no longer does (M24)

`origin/main` relaxed `scenarioProblems` from "exactly one exit" to "up to 32", because a module reached
only by passages legitimately has none. That is right for the validator and wrong for the stress test:
every scenario it runs ends in an evacuation, so without an exit all five would simply strand the whole
crew and report it as a result rather than as bad input. The requirement moved to `stressProblems`, where
it is about this run rather than about whether the layout is well formed.
