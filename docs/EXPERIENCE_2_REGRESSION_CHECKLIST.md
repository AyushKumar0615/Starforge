# ORBITAL Experience 2.0 — Regression checklist (Phase 7)

Checked against the uncommitted Experience 2.0 working tree on top of `02143de`.

## How it was checked

- **Type check:** `npx tsc --noEmit`, clean.
- **Tests:** `npx vitest run` passed 647 of 647 tests in 52 files. The baseline was 600 tests in 44 files.
- **Build:** `npm run build` passes. The only warning is the large-chunk notice, which was already present (`index` about 763 kB, `Habitat3DView` about 965 kB).
- **Browser:** scripted pass in the in-app browser at `http://localhost:5181/`, on the demo layout, at 1440 px.
  - The page was loaded fresh, with no console errors.
  - One `setPointerCapture` error came from a synthetic pointer event sent by the test script. A real mouse drag on the same room works.
  - Local storage was snapshotted first and restored afterwards. That removed the test mission and the saved demo layout.
- **Widths:** all nine workspaces at 1440, 1280, 1024, 768 and 390 px.
  - No page-level horizontal overflow at any width.
  - No element is clipped outside a scroll container. The wide mission rooms table and the alternatives comparison table scroll inside their own `overflow-x: auto` wrappers, as designed.

## Status values

| Status | Meaning |
| --- | --- |
| **Verified** | Present where the plan put it, workflow operates, covered by the method listed. |
| **Verified with notes** | Works; the notes record a limitation, a pre-existing behaviour, or a part not exercised in this pass. |
| **Partial** | The feature works but the *proposed location* is only partly implemented. |
| **Not implemented as proposed** | The feature still works where it was, but the proposed new location/addition was not built. |

Test files are given by name (`App.test.tsx`, `domain/egress.test.ts`, …). "B" means exercised in the browser in this pass, unless the note names an earlier phase.

## A. Shell, persistence and project files

| # | Feature | Location after 2.0 | Verified by | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| A1 | Workspace navigation | Grouped sidebar: Mission (Overview, Designer, Intelligence, Reports) and Engineering (Twin, Safety, Emergency, Life Support, Mission Simulation). Also the command palette. | `App.test.tsx` (sidebar, palette), `shell/shell.test.ts`, B | Verified | All nine items were clicked and each set the matching `data-workspace`. ⌘K opens the palette. |
| A2 | Design name and save state | Shell header pill | `App.test.tsx`, B | Partial | The pill moved through "Not saved", "Saved" and "Unsaved changes" correctly. The proposed autosave state was not built, because autosave does not exist (see "Not present today"). |
| A3 | Save | Header Save button, plus the palette | B | Verified | Saving changed the pill to "Saved" and the button to "Layouts (1)". |
| A4 | New layout / Load demo | File menu, palette | B | Verified | The File menu lists New layout, Load demo and Layouts…. |
| A5 | Layouts library | `LibraryDialog`, opened from the File menu, the header and the palette | `storage.test.ts`, `transfer.test.ts`, B | Partial | The dialog offers Open, Duplicate, Export, Rename, Delete, Import JSON and Export all. Mission Overview has no separate "Designs" section; recent layouts and "All layouts…" sit in its quick strip instead. |
| A6 | Unreadable-storage backup | Unchanged | `storage.test.ts` | Verified | |
| A7 | Notice banner | Under the shell header | B (earlier phases) | Verified with notes | Not triggered in this pass. It is the same component, with the same semantics. |
| A8 | Undo / redo | Designer toolbar, ⌘Z / ⌘⇧Z / Ctrl+Y, palette | `undo.test.ts`, `shell/shell.test.ts`, B | Partial | Add, undo and redo of a zone worked, as did ⌘Z, a keyboard move, and a mouse drag recorded as one step. The button title shows the label ("Undo add Sleep 2"). There is no history label in the status bar. Support-point and habitat-field edits create no undo step, the same as in `02143de`. |
| A9 | Escape closes previews | Global | B | Verified | Escape removed the optimizer ghost preview. |
| A10 | Recent layouts | Mission Overview quick strip | `App.test.tsx`, B | Verified with notes | Recent layouts are listed under "Recent layouts" in the strip, not in a separate "Designs" section. |

## B. Habitat Designer

| # | Feature | Location after 2.0 | Verified by | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| B1 | 2D plan canvas | Designer centre | `App.test.tsx`, B | Verified | |
| B2 | Drag, resize, 0.5 m snap | Designer canvas | B | Verified | Dragging Galley down moved it from y 0 to 2.5. |
| B3 | Keyboard editing | Designer canvas | B | Verified with notes | The arrow key moved a room 0.5 m and undo restored it. There is no shortcut-help listing. |
| B4 | Add zone palette | Designer left column › Add zone | `App.test.tsx`, B | Partial | Works; adding Sleep created a room. It is still named "Add zone", not a "Library". |
| B5 | Room inspector | Contextual Inspector › Room | `inspector.test.tsx`, `App.test.tsx`, B | Verified | Every original field is present. It adds engineering facts: Space, Evacuation, Floor loading, Pressure, Findings. |
| B6 | Scenario name, crew, mission days | Designer left › Habitat | `App.test.tsx`, B | Partial | The fields are present. They were not duplicated into a Mission Overview "Mission definition" section. |
| B7 | Hull geometry | Designer left › Habitat | B | Partial | All fields are present. The Inspector's "nothing selected" view lists habitat facts, but the editing fields stay in the left column. |
| B8 | Exterior entrances | Designer left › Entrances; Inspector › Entrance (selected exit) | `inspector.test.tsx`, B | Verified | Every field is present, with add and remove. |
| B9 | Modules and passages | Designer left › Modules; Inspector › Passage | `inspector.test.tsx`, `picking.test.tsx`, B (Phase 5) | Partial | The Passage inspector is implemented, with 2D and 3D selection. There is no separate Inspector › Module view; module facts stay in the Modules panel. |
| B10 | Module selector | Designer left › Modules; Twin "Inspect module" | B | Verified with notes | There is no separate module picker in the toolbar. |
| B11 | Storeys / Floors dialog | Designer toolbar › Floors… | `domain/building.test.ts`, `storeys.test.ts`, B | Partial | The dialog offers add above or below, Load 3-deck demo and Edit. There is no Inspector › Vertical connection view. |
| B12 | Egress routes and reachability | Toolbar toggle; status bar under the canvas | `App.test.tsx`, B | Partial | The status bar shows "7/7 zones reach an exit" and 8 route lines are drawn. The status bar has no validation summary. |
| B13 | 2D / 3D toggle | Designer toolbar | `App.test.tsx`, B | Verified | Selection is shared between 2D and 3D (Phase 5). |
| B14 | Safety overlays on plan | Plan, while Safety or Emergency is active | B | Verified | In Emergency, 7 rooms were highlighted as lost routes, with "no route" markers. |
| B15 | Optimizer ghost preview | Plan | B | Verified | 12 ghost elements while previewing. |

## C. Validation, audit and optimisation

| # | Feature | Location after 2.0 | Verified by | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| C1 | Layout audit in a worker | Header "Run habitat audit"; Designer › Validation | `domain/audit.test.ts`, `auditClient.test.ts`, B | Verified | Result: "UNSAFE, prototype heuristic, not certification, 65/100" with 3 findings. |
| C2 | Finding → highlight / locate | All finding lists; 3D synchronised | `findingExplanation.test.tsx`, `picking.test.tsx`, B | Verified | Selecting a finding marked it active and highlighted 2 rooms. |
| C3 | Evacuation route table | Validation › Evacuation routes; Inspector › Room › Evacuation | `domain/egress.test.ts`, `inspector.test.tsx`, B | Verified | 7 rows. |
| C4 | Volume breakdown | Validation › Volume; Mission Brief | `App.test.tsx`, B | Verified | |
| C5 | Assumptions and disclaimer | Validation; engineering report "Assumptions used" | `engineeringReport.test.ts`, `App.test.tsx`, B | Verified | |
| C6 | Optimizer | Designer › Optimize | `optimize/*.test.ts`, `App.test.tsx`, B | Verified | Find improvements, Preview and Escape worked. |
| C7 | Alternative layouts | Optimize › Alternative layouts | `optimize/alternatives.test.ts`, B | Verified | 7 Preview buttons and Regenerate alternatives. |
| C8 | Optimizer disabled on multistorey | Optimize | Code check (`App.tsx` message) | Verified with notes | The explanation text is unchanged. No dedicated test asserts it; it is server-rendered only for multistorey layouts. |

## D. Safety and engineering analysis

| # | Feature | Location after 2.0 | Verified by | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| D1 | Safety status, counts, filters | Safety & Structural (top); Mission Overview readiness | `domain/safety.test.ts`, B | Verified | Severity and category filters are present. |
| D2 | Findings with evidence and action | Safety & Structural › Findings; explainable cards | `ruleRationale.test.ts`, `findingExplanation.test.tsx`, B | Verified | Each of the 2 findings has "Explain this finding". The rationale covers all 40 emitted rule ids, enforced by the test. |
| D3 | Floor loading and supports editor | Safety & Structural › Floor loading and supports | `domain/safety.test.ts`, `structure.test.ts`, B | Verified with notes | Add support point, Remove and Mark unspecified all work. As before 2.0, support edits are not undoable. There is no Inspector › Support view. |
| D4 | Pressure networks | Safety & Structural › Pressure networks | `domain/advancedHabitat.test.ts`, B | Verified | 2 groups. |
| D5 | Emergency comparison | Emergency Simulation workspace | `split.test.tsx`, `domain/advancedHabitat.test.ts`, B | Verified | 8 events. Result: "Baseline unsafe → Emergency unsafe, 7 routes lost". |
| D6 | Timed drill | Emergency Simulation (shares its event with D5) | `sim/emergencyDrill.test.ts`, B | Verified | Start, Pause, Advance 10 s and Reset all work. |
| D7 | 3D drill overlay | Emergency Simulation; Digital Twin | `sim/emergencyDrill.test.ts`, `split.test.tsx`, B (Phase 4) | Verified with notes | Not inspected visually in this pass. |

## E. Life support and missions

| # | Feature | Location after 2.0 | Verified by | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| E1 | Life-support sandbox | Life Support workspace | `sim/lifeSupport.test.ts`, `App.test.tsx`, B | Verified | Run and Pause work; Reset and Release emergency O₂ are present. |
| E2 | Shared environment | 3D Layers & settings; used by Life Support | B | Verified | Surroundings and local time are present in Layers & settings. |
| E3 | Missions: create, open, save, … | Mission Simulation workspace | `mission/mission.test.ts`, `App.test.tsx`, B | Verified with notes | Create with M14, M15 and M18 options, Restart and Close are present. Save, open, duplicate and delete of saved missions were not clicked; test data was removed by restoring storage. |
| E4 | Mission run | Mission Simulation | `mission/*.test.ts`, `App.test.tsx`, B | Verified | Clock, speed (5 steps), phases, alerts, Evacuate crew and emergency O₂ are present. |
| E5 | Crew and consumption | Mission Simulation | `mission/m14.test.ts`, B | Verified | |
| E6 | Logistics | Mission Simulation | `mission/m14.test.ts`, `m15.test.ts`, B | Verified | |
| E7 | Forecast and decision support | Mission Simulation | `mission/m14.test.ts`, B | Verified | "Evaluate options" simulated 3 options and reported honestly that none improves the 24 h forecast. |
| E8 | Room-level model | Mission Simulation › Rooms | `mission/m15.test.ts`, `m18.test.ts`, B | Partial | The Rooms table is present (37 rows). Room readings were not added to the Inspector. |
| E9 | Experiments | Mission Simulation › Experiments | `mission/m18.test.ts`, `App.test.tsx`, B | Verified | |
| E10 | Mission report | Mission Simulation; listed in Mission Reports | `mission/mission.test.ts`, B | Verified | The Reports workspace listed "Regression test mission · failed" with downloads. |
| E11 | Open habitat / locate room | Mission Simulation | B | Verified | Clicking the "Crew quarters" room button selected that room on the plan. |
| E12 | Mission scenario comparison | Mission Overview › Scenario comparison | `mission/control.test.ts`, B | Verified with notes | The panel is present. The eight-case run was not started in this pass. |

## F. Mission Control console (now Mission Overview and Digital Twin)

| # | Feature | Location after 2.0 | Verified by | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| F1 | Readiness | Mission Overview headline | `mission/control.test.ts`, B | Verified | It showed NOT READY. No percentages are invented. |
| F2 | Run audit / run simulation | Mission Overview, palette | `appCommands` (shell tests), B | Verified | |
| F3 | System health (ten subsystems) | Mission Overview | `mission/control.test.ts`, B | Partial | 10 rows link to the detail views. It is the existing list, not a renamed "Systems" section. |
| F4 | Anomaly insight, recommended actions | Mission Overview; Digital Twin side panel | `mission/control.test.ts`, B | Partial | Present in both places. Not renamed to "Attention". |
| F5 | Monitoring coverage | Digital Twin coverage overlay; Mission Overview | B | Verified | The overlay toggles a coverage panel. |
| F6 | Telemetry and sensing | Mission Overview | `mission/control.test.ts` | Not implemented as proposed | Still on Mission Overview. No Digital Twin telemetry drawer was built. |
| F7 | Trend analysis and playback | Mission Overview; Mission Simulation trends | B | Verified with notes | Panels are present. Playback was not exercised in this pass. |
| F8 | Operator notes and log | Mission Overview | `App.test.tsx`, B | Verified with notes | The notes input is present. Not renamed to "Activity & notes". |
| F9 | Environment, autonomy, capabilities | Mission Overview | `mission/control.test.ts`, B | Partial | Present as before. No "Configuration" section or About drawer. |
| F10 | Resource forecast with reserve margin | Mission Overview; Life Support | B | Partial | The reserve-margin input is present. Not renamed to "Resources". |
| F11 | Twin callouts | Digital Twin | B | Verified | Air, power, thermal and pressure callouts are shown. |

## G. Digital twin (3D)

| # | Feature | Location after 2.0 | Verified by | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| G1 | Lazy 3D view, disposal | Designer 3D, Digital Twin | `App.test.tsx` (not loaded until opened), `view3d/*.test.ts`, B | Verified | |
| G2 | GLB exterior with fallback | 3D | B | Verified with notes | The GLB loaded (HTTP 200). The fallback path (`catch → null`) is unchanged, but a forced failure was not exercised in Phase 7 and no test covers it. |
| G3 | Surroundings, terrain, outpost, local time | 3D | `view3d/m10.test.ts`, `m12.test.ts`, B | Verified | |
| G4 | Seven twin modes | Digital Twin mode bar | `App.test.tsx`, B | Verified | All 7 were selected in turn. |
| G5 | Presentation / Engineering | 3D toolbar | B | Verified | |
| G6 | Six view modes | 3D toolbar (Engineering) | `view3d/sceneModel.test.ts`, B | Verified with notes | In the Designer's 3D view all 6 are shown. On Digital Twin the bar is hidden by a CSS rule (`.mc-workspace .view3d-top > .view3d-bar…`) that already existed in `02143de`; that workspace uses its mode bar instead. |
| G7 | Camera presets, zoom, reset | 3D toolbar; twin header | `view3d/coords.test.ts`, B | Verified | Overview, Inspect, Plan, Isometric, Front, Side, Fit, plus −, + and Reset camera. |
| G8 | Click to select in 3D | 3D | `picking.test.tsx`, B (Phase 5) | Verified | Extended to exits, passages and modules, with hover. |
| G9 | Furniture selection | 3D | B (earlier phases) | Verified with notes | Not re-clicked in this pass. There is no Inspector › Equipment view. |
| G10 | Storeys, layers, display settings | 3D Layers & settings | `storeys.test.ts`, B | Verified | 40 controls, including layers, quality, doors and walking speed. |
| G11 | Walk through, walk exit route | 3D bottom toolbar | `walker.test.ts`, `immersive.test.ts`, B | Verified | The helmet visor appears, and leaving walk mode works. |
| G12 | Immersive equipment, crew, V/I commands | 3D | `immersive.test.ts`, `m17.test.ts` | Verified with notes | Tests only in this pass. There is no Inspector › Equipment view. |
| G13 | Safety and coverage overlays | Digital Twin overlay bar | B | Verified | |
| G14 | Module selector, Inspect module | Twin header | B | Verified | |

## H. Design Intelligence

| # | Feature | Location after 2.0 | Verified by | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| H1 | Requirements with source badges | DI stage 1 | `design/engine.test.ts`, `App.test.tsx`, B | Verified | All four source kinds are shown. Stage 1 is collapsed after generation. |
| H2 | Seeded generation in a worker | DI stage 2 | `design/client.test.ts`, `engine.test.ts`, B | Verified | |
| H3 | Unified evaluation | DI | `design/engine.test.ts` | Verified | |
| H4 | Objectives and recommendation | DI stage 3 | `design/objectives.test.ts` | Verified | |
| H5 | Pareto and profile charts | DI stage 3 › Detailed comparison | `design/pareto.test.ts`, B | Verified | |
| H6 | Candidate cards, comparison, explanations | DI stage 3 | `design/engine.test.ts`, B | Verified | |
| H7 | Read-only preview | 2D and 3D, with a banner | `App.test.tsx`, B | Verified | The banner shows and Undo is disabled during preview. |
| H8 | Apply, restore, save as new | DI | B | Verified | The Apply confirmation lists the changes. Restore returned the pill to "Saved". "Save as new layout" is present but was not clicked. |

## I. Documentation-level capabilities

| # | Feature | Location after 2.0 | Verified by | Status | Notes |
| --- | --- | --- | --- | --- | --- |
| I1 | Assumptions in one file | `domain/assumptions.ts`; report "Assumptions used" | `engineeringReport.test.ts` | Verified | |
| I2 | Prototype disclaimers | Panels; report header | `engineeringReport.test.ts`, `App.test.tsx`, B | Verified | The audit card reads "Prototype heuristic, not certification". Crew health reads "not a medical model". |

## Not present before 2.0 (additions)

| Addition | Status | Notes |
| --- | --- | --- |
| Command palette (⌘K / Ctrl+K) | Verified | `shell/shell.test.ts`, B. It has no "export report" command; reports are exported from the Reports workspace. |
| Workflow indicator from state | Verified | `App.test.tsx`: nine stages, none locked. |
| Mission Overview workspace | Partial | Brief, readiness, systems, attention, notes and resources are present. The plan's renamed "Designs / Attention / Systems / Resources / Configuration" sections were not built as such. |
| Habitat engineering report | Verified | `engineeringReport.test.ts`, B (Phase 6). Markdown, HTML and print. The Print and download buttons were not clicked in a browser. |
| Inspector views | Partial | Room, Entrance, Passage and the habitat summary are built. Module, equipment, supports and vertical connection are not. |
| 3D hover, and picking modules, passages and exits | Verified | `picking.test.tsx`, B (Phase 5). Clicking at a module's very edge can land on the ground. |
| Per-rule rationale | Verified | `ruleRationale.test.ts` checks the rationale against every rule id the engines emit. |
| Draft autosave | Not implemented | Saving is still explicit only. |
| Markers for location-only findings | Not implemented | Findings that name no room have no 3D or plan marker. |

## Summary

- 87 inventory rows: 57 Verified, 15 Verified with notes, 14 Partial, 1 Not implemented as proposed (F6).
- 9 additions: 5 Verified, 2 Partial, 2 Not implemented.
- No regressions were found, and no feature from the baseline was lost.
- Every "Partial" and "Not implemented" status refers to a *new location or addition* proposed in the plan that was not built. In every one of those cases, the feature itself still works where it was before.
