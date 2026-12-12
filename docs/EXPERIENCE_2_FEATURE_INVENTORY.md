# ORBITAL Experience 2.0 — Feature inventory (Phase 1)

Baseline: commit `02143de` on `main`, working tree clean. 44 test files, 600 Vitest tests, TypeScript
clean and production build passing at that commit (checked at the end of the previous UI pass).

This is the feature-preservation checklist for Experience 2.0. Every row must reach its proposed
location with its workflow still operating. **Verification** names how it will be checked in Phase 7:

- **T** — automated Vitest test (domain test, or server-rendered UI test in `src/App.test.tsx`).
- **B** — exercised in the browser (the project has no DOM test library; see `docs/DECISIONS.md`).
- **T+B** — both.

"Current location" uses the workspace names introduced by the previous pass (top navigation: Mission
Control, Habitat Designer, Design Intelligence, Digital Twin, Safety & Simulation). The proposed
locations refer to the information architecture in [EXPERIENCE_2_PLAN.md](EXPERIENCE_2_PLAN.md) §2.

## A. Shell, persistence and project files

| # | Feature | Implementation | Current location | Data dependencies | What it does | Proposed location | Verify |
| --- | --- | --- | --- | --- | --- | --- | --- |
| A1 | Workspace navigation | `App.tsx` (`WORKSPACES`, `goWorkspace`) | Top bar | `consoleView`, `twinFocus`, `tab` | Switches between five workspaces; panels stay mounted | Grouped sidebar (Mission / Engineering) + command palette | T+B |
| A2 | Current design name and save state | `App.tsx` top bar | Top bar | `project`, `library`, `baseline` | "Not saved" / "Unsaved changes" / "Saved" | Shell header (plus autosave state, see A6) | T+B |
| A3 | Save | `App.tsx` `save` → `storage.ts` `saveLayouts` | Top bar | localStorage `orbital.layouts` | Writes the design into the library | Shell header + palette "Save design" | B |
| A4 | New layout / Load demo | `App.tsx` `replaceScenario`, `scenarioOps.blankScenario`, `domain/sample.demoScenario` | File menu | Discard-changes confirm | Replaces the design (confirms unsaved changes) | File menu + palette | B |
| A5 | Layouts library: open, duplicate, rename, delete, compare two, import JSON, export one/all | `LibraryDialog.tsx`, `transfer.ts` (`exportJson`, `parseImport`, 5 MB limit) | File › Layouts…, top bar button | `library`, localStorage | Library management and JSON transfer | Same dialog, from File menu, Mission Overview "Designs" and palette | T+B |
| A6 | Unreadable-storage backup and warning | `storage.ts` (`BACKUP_KEY`, `kept`) | Notice banner | localStorage | Keeps unreadable entries, warns | Unchanged | T |
| A7 | Notice banner | `App.tsx` `notice` | Under top bar | various | Errors and info messages | Shell notification area (same semantics) | B |
| A8 | Undo / redo (100 steps, per storey/module, labelled) | `undo.ts`, `App.tsx` `step`, `FloorUndo` | Designer toolbar + ⌘Z / ⌘⇧Z / Ctrl+Y | `undoStack`, `redoStack` | Reverts edits, switches to their storey/module | Designer toolbar + history label in status bar + palette | T+B |
| A9 | Escape closes previews | `App.tsx` key handler | Global | `preview`, `designPreview` | Ends optimizer/candidate preview | Unchanged (palette takes ⌘K, not Esc) | B |
| A10 | Recent layouts | `MissionControl` quick strip | Mission Control | `library` sorted by `updatedAt` | Opens recently saved layouts | Mission Overview "Designs" section | T+B |

## B. Habitat Designer (2D editing)

| # | Feature | Implementation | Current location | Data dependencies | What it does | Proposed location | Verify |
| --- | --- | --- | --- | --- | --- | --- | --- |
| B1 | 2D plan canvas (SVG) with grid, ticks, hull, exits, keep-clear hatch | `HabitatCanvas.tsx` | Designer centre | floor `view`, `egress` | Renders the active storey | Designer centre (unchanged component) | T+B |
| B2 | Drag to move, corner handle to resize, snap 0.5 m | `HabitatCanvas.tsx` | Designer canvas | `setRect`, `recordRect`, `snap` | Places and sizes rooms | Unchanged | B |
| B3 | Keyboard: Tab to room, arrows move, Shift+arrows resize, Delete removes | `HabitatCanvas.tsx` | Designer canvas | same | Keyboard editing | Unchanged + listed in shortcut help | B |
| B4 | Add zone palette (all `ZONE_TYPES`) | `ScenarioPanel.tsx` | Designer left › Add zone | `addZone`, `LIMITS.zones` | Adds a room in a clear footprint | Designer left "Library" | T+B |
| B5 | Room inspector: name, type, door side/centre/width/emergency state, extra internal doors, X/Y/W/L, equipment mass, crew exclusion, optimizer lock, notes, delete | `ZoneInspector` in `ScenarioPanel.tsx` | Designer › Properties tab | `view`, `selectedId` | Edits the selected room | Contextual Inspector › Room (plus engineering facts, plan §5) | T+B |
| B6 | Scenario name, crew, mission days | `ScenarioPanel.tsx` | Designer left › Habitat | `project` | Mission basics | Mission Overview › Mission definition + Inspector › Habitat | T+B |
| B7 | Geometry: rectangular / cylindrical, width, length, diameter, clear height, wall thickness, floor pitch (with hull-change guards) | `ScenarioPanel.tsx` `setHabitat` | Designer left › Habitat | `contains`, `placeExit`, `openingsOverlap` | Hull definition | Inspector › Habitat (nothing selected) | B |
| B8 | Exterior entrances: wall, centre, width, height, type, state, emergency exit, add/remove | `EntranceEditor.tsx` | Designer left › Entrances | `scenario.exits`, `reservedOpenings` | Openings in the hull | Inspector › Entrance (select an exit) + Habitat list | B |
| B9 | Modules: module map, add module (type), edit module, connect/disconnect, passage type and state | `ModulesPanel.tsx`, `domain/modules.ts` | Designer left › Modules | `project.modules`, `moduleConnections` | Multi-module habitats | Designer left "Modules" + Inspector › Module / Passage | T+B |
| B10 | Module selector (edit module) | `ModulesPanel.tsx`, `chooseModule` | Designer left › Modules | `moduleId` | Chooses the module being edited | Designer toolbar module picker + Inspector › Module | B |
| B11 | Storeys: picker, Floors… dialog (add above/below, rename, compare storeys, consistency checks, vertical connections with utilities, load 3-deck demo) | `FloorsDialog.tsx`, `domain/building.ts` | Designer toolbar | `scenario.building` | Multistorey habitats | Unchanged toolbar entry + Inspector › Vertical connection | T+B |
| B12 | Show egress routes, route legend, "n/m zones reach an exit" | `App.tsx` toolbar + status bar | Designer toolbar / status bar | `egress`, `showRoutes` | Route overlay and reachability | Unchanged; status bar also shows validation summary | T+B |
| B13 | 2D / 3D view toggle inside the designer | `App.tsx` `viewMode` | Designer toolbar | `opened3d` | Same habitat in 3D | Unchanged (selection synchronised) | B |
| B14 | Supports shown on plan; safety concern point; alternate/lost routes; pressure-exposed rooms | `HabitatCanvas.tsx` props from `SafetyPanel` comparison | Plan while Safety tab active | `comparison`, `findingLocation` | Safety overlays in 2D | Shown when Safety / Emergency workspaces are active | B |
| B15 | Optimizer ghost preview on plan | `HabitatCanvas` `preview` | Plan | `preview` | Shows a suggestion before applying | Unchanged | B |

## C. Validation, audit and optimisation

| # | Feature | Implementation | Current location | Data dependencies | What it does | Proposed location | Verify |
| --- | --- | --- | --- | --- | --- | --- | --- |
| C1 | Layout audit in a worker (score, status, breakdown, metrics, findings; 36 rule IDs: GEO, AREA, ADJ, NOISE, EGR, STR, PRE, MOD, RES) | `domain/audit.ts`, `buildingAudit.ts`, `audit/auditClient.ts` | Top bar "Run habitat audit"; Designer › Validation | `project` | Rule-based screening | Shell action + Designer status bar summary + Validation | T+B |
| C2 | Finding → highlight affected rooms, switch storey/module | `App.tsx` `showFinding` | Validation, Safety | `highlight`, `findingLocation` | Locates a finding | All finding lists + 3D (synchronised, plan §6) | T+B |
| C3 | Evacuation route table (distance, walk, status; row selects room); group estimate | `RouteAnalysis.tsx`, `domain/egress.ts`, `buildingEgress.ts`, `moduleEgress.ts` | Validation › Evacuation routes | `egress` | Route analysis | Safety & Structural › Evacuation + Inspector › Room "Evacuation" | T+B |
| C4 | Volume breakdown (gross, allocated, excluded, accessible, per crew; per storey) | `VolumeBreakdown.tsx`, `domain/volume.ts` | Validation › Volume | `project`, `moduleId` | Volume ledger | Mission Overview (headline) + Validation + Inspector › Module | T+B |
| C5 | Prototype assumptions list, disclaimer | `ResultsPanel.tsx` | Validation | `ASSUMPTIONS` | Transparency | Validation + report "Assumptions" | T |
| C6 | Optimizer: presets, allowed changes, find improvements (worker, cancel, progress), suggestions grouped, preview, apply (one undo step), reject, restore, run again, before/after table, layout metrics/compare, daily trip editor | `OptimizePanel.tsx`, `optimize/*` | Designer › Optimize | `projectSource`, `optimizationFloor` | Step-by-step improvements | Designer › Optimize (unchanged) | T+B |
| C7 | Alternative layouts: generate variant, regenerate, preview, compare with current, open as new layout, remove | `AlternativesView.tsx`, `optimize/alternatives.ts` | Optimize › Alternative layouts | optimizer client | Whole-layout variants | Unchanged | T+B |
| C8 | Optimizer disabled-with-explanation on multistorey layouts | `App.tsx` | Optimize | `multi` | Honest limitation | Unchanged | T |

## D. Safety and engineering analysis

| # | Feature | Implementation | Current location | Data dependencies | What it does | Proposed location | Verify |
| --- | --- | --- | --- | --- | --- | --- | --- |
| D1 | Safety status and counts (critical / warnings / info / rooms reaching exit), category filters | `SafetyPanel.tsx` | Safety & Simulation › Safety | audit `result` | Safety summary | Safety & Structural (top) + Mission Overview status | T+B |
| D2 | Findings list with evidence and recommended action; severity/category filters | `SafetyPanel.tsx` | Safety › Findings | `result.findings` | Explains findings | Safety & Structural › Findings with explainable cards (plan §7) | T+B |
| D3 | Structural integrity: floor loading, support points editor (add/move/remove, mark unspecified) | `SafetyPanel.tsx`, `domain/structuralSafety.ts` (STR-01…14) | Safety › Floor loading | `view.habitat.supports`, equipment mass | Structural screening | Safety & Structural › Structure + Inspector › Module | T+B |
| D4 | Pressure networks: groups, boundaries and states | `SafetyPanel.tsx`, `sim/pressureSafety.ts` (PRE-01…03) | Safety › Pressure networks | `project` | Pressure-compartment screening | Safety & Structural › Pressure + Inspector › Module / Passage | T+B |
| D5 | Emergency comparison: event (blocked exit, module loss, fire, pressure, power, passage, doors), targets, baseline → emergency, routes lost/alternate, inaccessible rooms, affected modules/pressure groups/systems, pressure loss with/without isolation, new findings, recovery | `SafetyPanel.tsx`, `domain/resilience.ts` (RES-01…03) | Safety › Emergency resilience | `compareEmergency` | Resilience analysis | Emergency Simulation workspace | T+B |
| D6 | Timed emergency drill: start/resume/advance/reset, contain room, crew starting rooms, time series, bottlenecks, crew arrival times, show in 3D | `EmergencyDrillPanel.tsx`, `sim/emergencyDrill.ts`, `sim/crewEvacuation.ts`, `sim/atmosphere.ts` | Safety › Emergency resilience | `event` shared with D5 | Smoke/fire/pressure/evacuation simulation | Emergency Simulation workspace (shares event with D5) | T+B |
| D7 | 3D drill overlay and simulation layers (fire, smoke, temperature, pressure loss, lost/alternate routes, structural, isolated modules) | `view3d/drillOverlay.ts`, `Habitat3DView.tsx` | 3D view | `drillOverlay` | Drill in 3D | Emergency Simulation + Digital Twin | B |

## E. Life support and missions

| # | Feature | Implementation | Current location | Data dependencies | What it does | Proposed location | Verify |
| --- | --- | --- | --- | --- | --- | --- | --- |
| E1 | Life-support sandbox: run/pause, speed, reset, readings with thresholds and sparklines, resources per hour, time to unsafe, systems on/off, thermal set point, events (breach, power failure), emergency O₂, model assumptions | `LifeSupportPanel.tsx`, `sim/lifeSupport.ts`, `sim/useLifeSupport.ts` | Safety & Simulation › Life support | `project`, `env` | Atmosphere, power, water, thermal, ventilation | Life Support workspace | T+B |
| E2 | Shared environment (surroundings, local time) | `App.tsx` `env`, 3D environment panel | 3D Layers & settings | `env` | Same environment for 3D and sandbox | Unchanged; shown in Life Support header | B |
| E3 | Missions: create (destination, crew, days, emergency, seed, ops options: shifts, resupply, failures, spares, spatial, physics), open, save, duplicate, close, restart, delete, saved list | `MissionPanel.tsx`, `mission/mission.ts`, `missionStore.ts` (`orbital.missions`) | Safety & Simulation › Mission ops | layout snapshot | Mission simulation | Mission Simulation workspace | T+B |
| E4 | Mission run: clock, speed, phase timeline, crew health, objectives, alerts and emergency actions (seal breach, repair, evacuate, isolate, shelter, …), event timeline, trends | `MissionPanel.tsx`, `useMission.ts` | Mission ops | active mission | Operating a mission | Mission Simulation | T+B |
| E5 | Crew roster, roles, shifts, activities, fatigue, wellbeing; consumption per crew | `mission/crew.ts`, `MissionPanel.tsx` | Mission ops | mission state | Crew schedules and wellbeing | Mission Simulation › Crew | T+B |
| E6 | Logistics: supplies, priorities, resupply, reserves | `mission/logistics.ts`, `MissionPanel.tsx` | Mission ops | mission state | Resources and reserves | Mission Simulation › Logistics | T+B |
| E7 | 48 h forecast (worker) and decision support (ranked advice vs doing nothing, apply advice) | `mission/advisor.ts`, `forecastClient.ts`, `forecastWorker.ts` | Mission ops | mission state | Forecasting and advice | Mission Simulation › Forecast & advice | T+B |
| E8 | Room-level spatial model: rooms table (isolate, shelter, vent on/off), airlock hatches with interlock, air flows | `mission/mission.ts` (`roomStates`, `airLinks`, `airFlows`) | Mission ops | spatial mission | Per-room atmosphere | Mission Simulation › Rooms + Inspector › Room readings | T+B |
| E9 | Physics experiments: breach room/hole, airlock, power, disable systems, mark baseline, watched room, equipment output | `MissionPanel.tsx` | Mission ops › Experiments | physics mission | Experiments | Mission Simulation › Experiments | T+B |
| E10 | Mission report: Markdown and JSON download; compare missions | `mission/report.ts` (`missionReport`, `reportMarkdown`, `compareReports`), `MissionPanel.tsx` | Mission ops › Mission report | mission | Mission reporting | Mission Simulation + Mission Reports workspace (unchanged formats) | T+B |
| E11 | Open the mission's habitat; locate a room from mission tables | `MissionPanel.tsx` `onOpenLayout`, `onLocate` | Mission ops | `replaceScenario`, `goToZone` | Cross-navigation | Unchanged | B |
| E12 | Mission scenario comparison (eight cases, worker) | `ControlTools.tsx` `Scenarios`, `mission/scenarioAnalysis.ts` | Mission Control | `project`, `env` | Scenario forecasting | Mission Simulation › Scenarios + Mission Overview link | T+B |

## F. Mission Control console

| # | Feature | Implementation | Current location | Data dependencies | What it does | Proposed location | Verify |
| --- | --- | --- | --- | --- | --- | --- | --- |
| F1 | Readiness (NOT READY / READY WITH WARNINGS / READY), risk level, mission status facts | `MissionControl.tsx`, `mission/readiness.ts` | Mission Control left | audit, readings, mission, drill | Readiness without invented percentages | Mission Overview headline | T+B |
| F2 | Run readiness audit, run/pause simulation | `MissionControl.tsx` | Mission Control left | handlers | Actions | Mission Overview + palette | B |
| F3 | System health overview (ten subsystems) linking to details | `MissionControl.tsx` | Mission Control left | `readiness().subsystems` | Subsystem status | Mission Overview "Systems" list | T+B |
| F4 | Anomaly insight and diagnostics, recommended actions, more findings | `MissionControl.tsx`, `mission/controlDiagnostics.ts` | Mission Control right; Digital Twin side panel | readiness findings | Explains the top issue | Mission Overview "Attention" + Digital Twin context panel | T+B |
| F5 | Monitoring coverage map | `MissionControl.tsx` `CoverageMap`, `monitoringCoverage` | Mission Control row | drill/mission rooms | Data availability | Digital Twin › Coverage overlay panel + Mission Simulation | T+B |
| F6 | Telemetry & sensing (channels, priorities, staleness) | `mission/controlTelemetry.ts` | Mission Control row | readings | Stream status | Digital Twin › Telemetry drawer | T |
| F7 | Trend analysis with playback | `ControlTools.tsx` `Trends` | Mission Control row | history / drill frames | Time series | Mission Simulation / Life Support trends + Digital Twin playback | B |
| F8 | Operator notes & log (add, delete with confirm; per layout/mission) | `ControlTools.tsx` `OperatorLog` | Mission Control row | localStorage per scope | Notes | Mission Overview "Activity & notes" | T+B |
| F9 | Mission environment, autonomy level, active capabilities | `MissionControl.tsx` footer | Mission Control row | readings | Context | Mission Overview "Configuration" (autonomy/capabilities in About drawer) | T |
| F10 | Resource forecast with reserve margin | `MissionControl.tsx` extra | Mission Control row | ls, mission outlook | Resource endurance | Mission Overview "Resources" + Life Support | T+B |
| F11 | Twin callouts (air, power, thermal, pressure) | `App.tsx` `twinLabels` | Over the 3D view | readings | Live labels | Digital Twin | B |

## G. Digital twin (3D)

| # | Feature | Implementation | Current location | Data dependencies | What it does | Proposed location | Verify |
| --- | --- | --- | --- | --- | --- | --- | --- |
| G1 | Lazy-loaded Three.js view (separate chunk), resource disposal | `view3d/Habitat3DView.tsx` | Designer 3D, Digital Twin, Mission Control | `project`, `building` | 3D habitat | Unchanged | T+B |
| G2 | GLB exterior (`space-station-habitat-module-v1-lod0.glb`, Meshopt/KTX2) with procedural fallback on failure | `view3d/habitatExterior.ts` | 3D | `public/assets/habitat` | Exterior model | Unchanged | B (+ forced-failure check) |
| G3 | Lunar / orbit surroundings, terrain, outpost (solar arrays, batteries, radiators, antenna), local time | `environment.ts`, `terrain.ts`, `outpost.ts`, `models.ts` | 3D | `env` | Environment | Unchanged | B |
| G4 | Seven twin visualization modes (Overview, Life support, Power, Thermal, Structural, Environment, Emergency) | `MissionControl.tsx` `TWIN_MODES`, `TwinHeader` | Digital Twin header | `twinMode` | Engineering views | Digital Twin compact mode selector | T+B |
| G5 | Presentation / Engineering modes | `Habitat3DView.tsx` | 3D toolbar | `presentationChoice` | Scene style | Unchanged | B |
| G6 | Six view modes (Exterior, Interior, Cutaway, Section, Transparent, Structural), section plane | `view3d/modes.ts` | 3D toolbar (Engineering) | — | Cut and inspect | Digital Twin compact toolbar | T+B |
| G7 | Camera presets (Plan, Isometric, Front, Side, Fit, Cinematic, Inspect), zoom ±, reset | `view3d/cameraPresets.ts`, `TwinHeader` | 3D toolbar, twin header | — | Camera | Digital Twin camera toolbar | T+B |
| G8 | Click room in 3D selects it (shared `selectedId`, outline, route chain) | `Habitat3DView.tsx` `onSelect` | 3D | `selectedId` | Selection | Extended to modules/passages/equipment + hover (plan §6) | B |
| G9 | Furniture item selection with outline | `Habitat3DView.tsx` `item` | 3D | local state | Inspect furniture | Inspector › Equipment | B |
| G10 | Storey levels, exploded view, wall height/thickness (display), doors, furniture, lighting, room lights, quality, layers | `Habitat3DView.tsx`, `storeys.ts`, `structure.ts` | 3D Layers & settings | — | Display controls | Unchanged (compact "Layers" panel) | B |
| G11 | Walk through, walk exit route, follow, walking speed, first-person helmet readout and visor | `walker.ts`, `navigation.ts`, `crewNav.ts` | 3D bottom toolbar | `building.chains` | Immersive walk | Unchanged | T+B |
| G12 | Immersive equipment, crew figures, effects; V/I commands with confirmation | `immersive*.ts`, `equipment.ts`, `astronaut.ts` | 3D | mission/sandbox | Interactive twin | Unchanged + Inspector › Equipment | T+B |
| G13 | Safety overlay legend, coverage overlay, safety overlays toggle, engineering request | `Habitat3DView.tsx`, `TwinHeader` | 3D / twin header | findings, coverage | Overlays | Digital Twin overlay selector | B |
| G14 | Module selector, Inspect module | `TwinHeader` | Twin header | `moduleId` | Module focus | Digital Twin + Inspector › Module | B |

## H. Design Intelligence

| # | Feature | Implementation | Current location | Data dependencies | What it does | Proposed location | Verify |
| --- | --- | --- | --- | --- | --- | --- | --- |
| H1 | Requirements with source badges (requirement / hard constraint / assumption / preference), validation | `DesignPanel.tsx`, `design/requirements.ts` | Design Intelligence › 1 | `project` | Mission requirements | DI Stage 1 | T+B |
| H2 | Deterministic seeded generation in a worker with progress, cancel, fingerprint cache, in-page fallback | `design/generate.ts`, `client.ts`, `worker.ts`, `protocol.ts` | DI › 2 | requirements | Candidates A–D | DI Stage 2 | T+B |
| H3 | Unified evaluation reusing audit, structural, pressure, resilience, life-support engines; hard constraints | `design/evaluate.ts` | DI | engines | Feasibility | DI Stage 2/3 | T |
| H4 | Objectives, normalization, priority weights, recommendation | `design/objectives.ts`, `analysis.ts` | DI › 3 | evaluations | Scoring | DI Stage 3 | T |
| H5 | Pareto analysis and chart (selectable axes), profile chart | `design/pareto.ts`, `DesignCharts.tsx` | DI › 3 | evaluations | Trade-offs | DI Stage 3 › Detailed comparison | T+B |
| H6 | Candidate cards, comparison table with constraint rows, explanations (strengths, weaknesses, constraints, trade-offs, contributions) | `DesignPanel.tsx`, `analysis.ts` | DI › 3 | analysis | Explainability | DI Stage 3 (side-by-side) | T+B |
| H7 | Read-only preview in 2D/3D with banner; editing and undo paused | `App.tsx` `designPreview` | DI | `designPreview` | Preview without mutation | Unchanged | T+B |
| H8 | Apply (confirm listing changes), restore original (confirm), save as new layout | `App.tsx` `applyDesign`, `restoreDesign`, `saveDesignAsNew` | DI | `designOriginal`, `library` | Selection and application | Unchanged + palette | B |

## I. Documentation-level capabilities

| # | Feature | Implementation | Current location | What it does | Proposed location | Verify |
| --- | --- | --- | --- | --- | --- | --- |
| I1 | Assumptions are configurable in one file | `domain/assumptions.ts` | Code | Single source of thresholds | Unchanged; report "Assumptions" lists them | T |
| I2 | Prototype disclaimers (not certified, not medical) | Several panels | Panels | Honesty about the model | Kept everywhere + report header | T |

## Not present today (new in Experience 2.0)

These have **no existing implementation**; they are additions, not moved features:

- Command palette (⌘K / Ctrl+K).
- Workflow indicator derived from application state.
- Mission Overview as a dedicated workspace (today: parts of Mission Control).
- Habitat engineering report (today only the *mission* report exists, E10).
- Inspector views for module, passage, entrance, equipment and supports (today only the room inspector).
- 3D hover highlighting; selecting modules/passages/exits in 3D.
- Per-rule "why it matters / possible impact" text (findings today carry message, location, evidence and recommendation, but no rationale).
- Draft autosave (today saving is explicit only).
