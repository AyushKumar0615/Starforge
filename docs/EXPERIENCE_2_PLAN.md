# ORBITAL Experience 2.0 — Phase 1 architecture and plan

Companion to [EXPERIENCE_2_FEATURE_INVENTORY.md](EXPERIENCE_2_FEATURE_INVENTORY.md). Baseline: commit
`02143de`, clean tree. Nothing in this document has been implemented yet.

## 1. What the audit found

**Shared model and data flow.**
- One `HabitatScenario` (`project`) in `App.tsx` is the single source of truth.
- Per-module and per-storey views are derived from it (`moduleScenario`, `floorScenario`), and edits are written back (`withModuleScenario`, `withFloorScenario`).
- Engines are pure functions over the scenario:
  - audit: `audit.ts`, `buildingAudit.ts`;
  - egress: `egress.ts`, `buildingEgress.ts`, `moduleEgress.ts`;
  - structure: `structuralSafety.ts`;
  - pressure: `pressureSafety.ts`;
  - resilience: `resilience.ts`;
  - life support: `lifeSupport.ts`;
  - missions: `mission.ts`;
  - readiness: `readiness.ts`;
  - Design Intelligence: `design/*`.
- Heavy work runs in workers that fall back to the page: audit, optimizer, forecast, scenario analysis and design generation.

**Selection already partly synchronised.**
- `selectedId` (a room id) is shared by the 2D canvas, the 3D view (click-to-select, outline, route chain), the route table, findings and mission room tables.
- `moduleId` and the active storey are shared too.
- What is missing:
  - selection of non-room objects: modules, passages, exits, equipment, supports;
  - hover highlighting in 3D;
  - an inspector for anything other than rooms.

**Findings are already structured.**
- Each finding carries title, message, location (module, storey, point), affected rooms and modules, evidence (named measurements) and a recommendation.
- So "what / where / evidence / action" can be shown from existing data.
- "Why it matters / possible impact" exists nowhere and needs a per-rule rationale catalogue (§7).

**Readiness exists without invented numbers.** `readiness()` returns a status (NOT READY / READY WITH WARNINGS / READY), blockers, warnings and ten subsystem states. Mission Overview will show that and nothing aggregated beyond it.

**Reporting.**
- Only the *mission* report exists: `missionReport`, `reportMarkdown`, JSON, and `compareReports`.
- There is no habitat engineering report.

**Main structural risk.**
- `App.tsx` (600 lines) owns all shell state, handlers and layout.
- Adding nine workspaces, a palette and an inspector inline would make it unmaintainable.
- Phase 3 therefore starts by extracting, without behaviour changes.

## 2. Information architecture

A left **sidebar** replaces the top navigation. Nine workspaces would not fit a top bar at 1280 px. The sidebar collapses to an icon rail below 1280 px and becomes a drawer below 768 px.

| Group | Workspace | Contents (inventory rows) |
| --- | --- | --- |
| **Mission** | Mission Overview | Mission definition (B6), readiness and system health (F1–F3), attention list (F4), resources (F10), designs and recent layouts (A5, A10), notes and activity (F8), workflow indicator |
| | Habitat Designer | B1–B15, C1–C8 (Validation and Optimize tabs), contextual inspector |
| | Design Intelligence | H1–H8 (three stages) |
| | Mission Reports | New habitat engineering report + existing mission reports (E10) |
| **Engineering** | Digital Twin | G1–G14, F5–F7, F11, twin context panel |
| | Safety & Structural | D1–D4, C3 evacuation routes |
| | Life Support | E1–E2 |
| | Emergency Simulation | D5–D7 |
| | Mission Simulation | E3–E9, E11, E12 |

Design Intelligence appears once, in the Mission group; its three stages are the "Experience C"
structure. No feature loses its direct entry: each inventory row has exactly one home, plus palette entries.

Splitting the current Safety panel: emergency comparison (D5) and the drill (D6) share the selected
emergency `event`. The split lifts `event` (and the comparison inputs) into a small hook,
`useEmergencySetup`, used by both workspaces. No engine changes.

## 3. Shell and state extraction (Phase 3, behaviour-neutral first)

- **`src/shell/useWorkspace.ts`:** the workspace and sub-tab state, the last-used tab, and `goWorkspace`. This replaces the `consoleView` / `twinFocus` / `tab` derivation.
- **`src/shell/useSelection.ts`:** see §5.
- **`src/shell/commands.ts`:** a typed command registry (§8) built from existing handlers.
- **`src/shell/Sidebar.tsx`, `ShellHeader.tsx`, `WorkflowBar.tsx`, `CommandPalette.tsx`:** presentational pieces.
- **`src/workspaces/*`:** one file per workspace, each composing existing panels. Panels stay mounted and hidden where they hold running state: the optimizer, Design Intelligence, life support, missions and the drill.
- **`App.tsx`** keeps the scenario and the edit, undo and persist handlers, and passes them down.

## 4. Workflow indicator: derivation rules

Each stage's status comes from real state only. It is **not** a gate: every stage is clickable at any time.

| Stage | Done when | Needs attention when | Navigates to |
| --- | --- | --- | --- |
| 1 Define mission | crew ≥ 1 and duration ≥ 1 (always true for a valid scenario; shown as "set" with the values) | — | Mission Overview |
| 2 Configure habitat | `scenarioProblems(project)` is empty | it is not | Designer, nothing selected |
| 3 Design layout | at least one room on every storey | an empty storey | Designer |
| 4 Evaluate constraints | a fresh audit exists (`result` and not `stale`) | the audit has errors, or is stale | Safety & Structural |
| 5 Generate alternatives | a Design Intelligence result exists for the current fingerprint | the result is stale | Design Intelligence |
| 6 Compare designs | a candidate was previewed or applied in this session | — | Design Intelligence stage 3 |
| 7 Simulate | an emergency comparison, a drill run, or a mission for this layout exists | an outcome is failed or unsafe | Emergency / Mission Simulation |
| 8 Review readiness | `readiness().status` is available | NOT READY / READY WITH WARNINGS | Mission Overview |
| 9 Save & export | the design is saved (not dirty) | unsaved changes | File / Mission Reports |

Stage 6 needs one small piece of new session state ("a candidate was previewed or applied"), kept in the Design Intelligence hook. It is not persisted and is not presented as a result.

## 5. Selection model and contextual inspector

```ts
type Selection =
  | { kind: "room"; id: string }
  | { kind: "module"; id: string }
  | { kind: "passage"; id: string }          // module connection or vertical connection
  | { kind: "exit"; id: string; moduleId: string }
  | { kind: "equipment"; id: string; zoneId?: string }
  | { kind: "support"; index: number; moduleId: string; floorId: string }
  | null;
```

- **One source of truth.** `useSelection` holds `Selection`. `selectedId` stays as a derived value (`selection?.kind === "room" ? id : null`), so the canvas, route table, 3D view and mission tables keep their current props unchanged.
- **Inspector views.** Each kind gets a small component under `src/components/inspector/`. Every displayed number comes from an existing engine call:
  - **Room:** the existing `ZoneInspector` fields; area and allocated volume (`volume.ts`); route distance, walk time and status (the egress result already computed in `App`); findings filtered by `affectedZoneIds`; nearby equipment (existing furniture/equipment placement); room readings only when a spatial mission is open (`roomStates`).
  - **Module:** dimensions and volume (`volume.ts`); connected modules (`moduleConnections`); floor load and support status (`structuralSafety`); pressure group and boundaries (`pressureSafety`); module findings (`affectedModuleIds`).
  - **Passage:** type, state, endpoints; pressure boundary state; routes crossing it, where the egress result exposes them.
  - **Exit:** the existing `EntranceEditor` fields for that opening, plus the rooms whose route uses it.
  - **Equipment:** unit kind and system (immersive model); live output only when the sandbox or a mission provides it. Commands keep their confirmations.
  - **Support:** coordinates (editable as today) and the supporting floor's load.
- **Not shown.** Fields that do not apply to a kind are not rendered. Values the model does not provide are not shown at all — no placeholders implying data.

## 6. Synchronised 2D ↔ 3D

- **Already works:** room selection in either direction; finding → room highlight; module choice.
- **To add (Phase 5):**
  - 3D picking of modules, exits and passages (tag their meshes as rooms are tagged today), dispatched to `useSelection`;
  - throttled pointer-move raycasting for hover outlines, reusing the existing picker and outline helpers;
  - highlighting of passages and exits in 2D;
  - "Focus module" (camera to the module bounds, reusing `cameraPreset("fit")` with the module's corners);
  - findings with only a `location` (no room) shown as a point marker in both views.
- **Cleanup:** every new listener and material is disposed in the existing cleanup paths.

## 7. Explainable findings

- **Card layout.** A finding card shows:
  - **What:** title and message.
  - **Where:** module, storey, rooms, with a Locate button.
  - **Evidence:** the `evidence` entries, labelled, with units where the rule's assumption names them.
  - **Rule:** the rule id and its threshold from `ASSUMPTIONS`.
  - **Why it matters / possible impact:** from `src/domain/ruleRationale.ts`.
  - **Suggested action:** the existing `recommendation`.
- **Rationale catalogue.** One entry per rule id (36 today), written from each rule's implementation and the assumption it tests.
  - It is labelled in the UI as "Rule rationale (ORBITAL prototype)", not as a standard.
  - A test asserts that every rule id emitted by the engines has an entry, so a new rule cannot ship without one.
  - Where no entry exists, the card omits the section; it does not guess.

## 8. Command palette

- **Opening it:** ⌘K / Ctrl+K, ignored while typing in inputs.
- **Commands:** a registry of `{ id, title, group, keywords, run, enabled }` built from existing handlers only.
  - Navigation: workspaces.
  - Search: rooms (all modules and storeys, using `goToZone`), modules, findings (`showFinding`).
  - Actions: Run audit; Save; New, Load demo, Layouts; Undo/Redo; 3D view modes and camera presets.
  - Simulations: start/pause life support; run emergency comparison (with the current setup); run mission scenarios; generate designs (Design Intelligence); export the habitat report and the mission report.
- **Disabled commands** show why, e.g. "No open mission".
- **Keyboard and accessibility:** ↑/↓, Enter, Esc. Focus is trapped while open and restored on close. Built with the `combobox` / `listbox` ARIA pattern.

## 9. Mission Reports

- **New habitat engineering report:** `src/report/engineeringReport.ts`. It is a pure function over existing results: audit, volume, structural, pressure, resilience comparison (if run), drill summary (if run), life-support snapshot, Design Intelligence candidates and Pareto (if generated), and assumptions.
- **Value labels.** Each value is tagged *Input*, *Simulated*, *Estimated* or *Assumed*. The header carries the existing "prototype, not certified" wording.
- **Formats:** Markdown (like the mission report), and a printable HTML view the browser can save as PDF. No PDF library is added.
- **Images:** the 2D plan is the serialised existing SVG. A 3D snapshot is included only if `renderer.domElement.toDataURL()` works without changing renderer settings; otherwise the section says the image is unavailable (see risk R4).
- **Existing mission reports:** Markdown and JSON are unchanged and also listed in this workspace.

## 10. Global usability

- **Autosave.** A separate draft key `orbital.draft`, written debounced after edits. On load, if a draft is newer than the library copy, a banner offers "Restore unsaved draft". The library and its Save / "Unsaved changes" semantics are unchanged.
- **Undo history.** The history label (from `undoLabel`) is shown in the status bar.
- **Tooltips.** A glossary (`src/shell/glossary.ts`) for technical terms: keep-clear, pressure group, EGR, Pareto, feasible…
- **Searchable lists.** Layouts, findings and rooms (also covered by the palette).
- **Dialogs.** All use native `<dialog>`: Esc closes them, focus is restored, and they fit the viewport.

## 11. Phases (each ends with a report: files, features verified, tests, known issues)

| Phase | Scope | Main files |
| --- | --- | --- |
| 2 Design system | Refine existing tokens; table, tooltip, modal and sidebar components; responsive foundations | `styles.css` (split into `styles/tokens.css`, `components.css`, `workspaces.css`) |
| 3 Shell | Extract `useWorkspace`; sidebar; header; workflow bar; command palette | `src/shell/*`, `App.tsx` |
| 4 Workspaces | Mission Overview; split Safety into Safety & Structural and Emergency Simulation; Life Support; Mission Simulation; inspector (all kinds) | `src/workspaces/*`, `src/components/inspector/*`, `useEmergencySetup` |
| 5 Digital Twin | Selection model; 3D picking of modules, exits and passages; hover; focus module; compact toolbars | `Habitat3DView.tsx` (additive), `sceneModel.ts` tags |
| 6 Explainability & reports | Rationale catalogue + test; finding cards; engineering report (Markdown + print) | `domain/ruleRationale.ts`, `report/*`, `workspaces/Reports.tsx` |
| 7 Regression | Full tests; tsc; build; five widths; `EXPERIENCE_2_REGRESSION_CHECKLIST.md` with a status per inventory row | docs, tests |

## 12. Risks

| # | Risk | Mitigation |
| --- | --- | --- |
| R1 | Restructuring `App.tsx` breaks subtle behaviour: preview clearing, undo per storey, stale audits | Extract with no logic changes first; keep the existing SSR tests green at each step; add hook-level tests |
| R2 | Splitting `SafetyPanel` loses the shared emergency setup between comparison and drill | Lift into `useEmergencySetup`; a test asserts both views receive the same event |
| R3 | 3D picking of new object kinds conflicts with existing click handling (furniture, walk mode, immersive V/I commands) | Additive picker order: room, furniture, others; disabled in walk mode as today; browser-verified |
| R4 | 3D snapshot needs `preserveDrawingBuffer`, which costs performance | Capture once right after a render call in the same frame; if that fails, omit the image rather than change renderer settings |
| R5 | Rule rationale text could read as authoritative standards | Labelled as ORBITAL prototype rationale; written from code; coverage test |
| R6 | Autosave conflicts with the discard-confirmation flow | Separate draft key; the library is untouched; restore only by explicit choice |
| R7 | Mounted-but-hidden workspaces grow memory and render cost as the count rises from 5 to 9 | Lazy-mount on first visit, then keep mounted (same rule as the 3D view today); `memo` on heavy panels |
| R8 | SSR tests assert markup that will move | Update assertions per phase with the same intent: panels mounted, features present |
| R9 | Scope: Phases 4–6 are large | Each phase ends in a green, working state; nothing is removed until its replacement is verified |

## 13. Decisions taken by default (can be changed before Phase 2)

1. **Navigation:** left grouped sidebar (Mission / Engineering) collapsing to a rail and then a drawer.
2. **Autosave:** separate draft key with an explicit restore offer; the saved library only changes on Save.
3. **Rule rationale:** authored from the rule implementations, labelled as prototype rationale, with a coverage test.
4. **Engineering report:** Markdown + printable HTML, no new dependency; the 3D snapshot is best-effort.
5. **Design Intelligence** lives in the Mission group only; its three stages are the Design Intelligence experience.

## 14. Progress

- **Phase 1 (audit and plan):** this document and the feature inventory.
- **Phase 2 (design system):** done. Stylesheet split into token, base, control, component, shell, workspace and responsive layers. One-off values mapped to tokens. Primitives added in `src/ui/`: modal hook, dialog header, table wrap, status pill, glossary term with tooltip, empty state, key hint. Sidebar styles prepared. Reduced-motion support added. See [DESIGN_SYSTEM.md](DESIGN_SYSTEM.md). No behaviour or navigation changed.
- **Phase 3 (shell):** done.
  - **Workspace model** moved out of `App.tsx` into `src/shell/workspaces.ts` (`useWorkspaceState`, `workspaceOf`).
  - **Seven workspaces in a grouped sidebar** (`Sidebar.tsx`). Life Support and Mission Simulation, formerly tabs of "Safety & Simulation", are now workspaces of their own. *Emergency Simulation* (split out of Safety) is Phase 4; *Mission Reports* is Phase 6. Neither is shown until it exists.
  - **Workflow indicator** (`workflow.ts`, `WorkflowBar.tsx`). Its inputs are reported by the panels that own them: `DesignPanel.onStatus` and `MissionControl.onReadiness`. Readiness counts as current only for the design it was assessed on.
  - **Command palette** (`commands.ts`, `appCommands.ts`, `CommandPalette.tsx`). It calls existing handlers only.
  - **Navigation markers.** They show the reason: critical audit findings on Safety, sandbox status on Life Support, open mission status on Mission Simulation.
  - **Not done in Phase 3.** `App.tsx` is 655 lines: the workflow inputs and command context added about 55, while the workspace logic left. Extracting the scenario, edit and undo handlers into hooks is planned with the Phase 4 workspace split.
- **Phase 4 (workspaces and inspector):** done.
  - **Emergency Simulation** is its own workspace (`EmergencyPanel.tsx`). The comparison and the timed drill moved unchanged from the Safety panel and share one setup hook (`safety/useEmergencySetup.ts`). The workspace mounts on its first visit and then stays mounted, so a running drill survives switching workspaces. Comparison overlays on the plan and in 3D now show in this workspace.
  - **Safety & Structural** keeps findings, floor loading and supports, and pressure networks. It links to Emergency Simulation.
  - **Shared finding item.** The finding list item is shared between the two panels (`safety/FindingItem.tsx`).
  - **Contextual inspector** (`inspector/Inspector.tsx`), in the designer's Properties tab:
    - **Room:** the existing fields, plus footprint, volume, storey, evacuation route (or why there is none), estimated floor load, pressure group and findings.
    - **Nothing selected:** hull, storeys, rooms, volume, floor load, supports, pressure group, entrances, passages and module findings.
    - **Entrance:** its recorded fields and keep-clear depth. Entrances can now be selected on the 2D plan with a click, or with Tab then Enter.
    - **Passage:** type, opening, state and pressure-boundary state.
  - **Exit findings.** The audit does not record which opening EGR-02 and EGR-03 refer to. With one opening they are listed under it; with several they are listed for the module, with that limitation stated.
  - **No duplicated calculations.**
    - The structural and pressure results are computed once in `App` (only while Properties or Safety is shown) and passed to both panels.
    - The room load uses `roomLoadKgM2`, now exported from `structuralSafety.ts` and used by rule STR-10 itself.
  - **Mission Overview:** new Mission brief panel showing design, environment, crew and duration, modules, storeys, rooms, and crew-accessible volume.
  - **Shell status** (workflow stages and navigation markers) moved to `shell/useShellStatus.ts`.
  - **Deferred to Phase 5:** equipment and support-point selection, which needs 3D picking, and per-room live readings from a spatial mission. `App.tsx` is 663 lines.
- **Phase 5 (Digital Twin selection):** done.
  - **3D picking.** Entrance doors and signs carry their entrance id (`Part.exitId`, used by both hull shapes). Other modules and passage meshes are tagged too. One picker, `pickAt`, serves both clicks and hover.
    - An entrance opens in the inspector.
    - A passage opens in the inspector, whether clicked between modules or at its end on this module's wall.
    - Another module becomes the edited module, and the camera frames it.
    - Rooms, furniture and vertical connections behave as before.
  - **Hover.** Fine pointers only, one raycast at most every 50 ms. Hover shows a pointer cursor and an accent outline with a faint fill. The selected entrance or passage gets an amber outline. Outlines are drawn over the geometry and disposed in the effect's cleanup.
  - **2D plan.** Passage openings to other modules are drawn on the ground-floor wall (`passageOpenings`, the same geometry the audit uses). They can be selected with a click or with Tab then Enter.
  - **Focus module.** With modules present, the existing "Inspect" preset is labelled "Focus module".
  - **Not done:**
    - Equipment and support-point selection. Furniture in 3D is illustrative (`furniture.ts`), so it is not presented as equipment.
    - Point markers for findings that only have a location.
- **Phase 6 (explainability and reports):** done.
  - **Rule rationale catalogue** (`domain/ruleRationale.ts`). It has one entry for each of the 40 rule ids the engines emit. Each entry gives the rule's name, what it checks, its threshold (computed from `ASSUMPTIONS`), why it matters and its possible impact.
    - The text was written from each rule's implementation.
    - `ruleRationale.test.ts` scans the engine sources and fails if a rule has no entry, or if an entry has no rule.
    - Evidence units are read only from the key's suffix: `KgM2`, `M`, `S`, and so on.
  - **Finding explanation** (`components/findings/FindingExplanation.tsx`), a collapsible section on every finding in Validation and in Safety/Emergency. It shows where the finding applies, the rule, what it checks, the threshold, labelled evidence, why it matters, possible impact, the suggested action and the source label. A rule without an entry shows no rationale. In the Safety list, the evidence moved into this section.
  - **Engineering report** (`report/engineeringReport.ts`), a pure function. Every value is tagged Input, Estimated, Simulated or Assumed.
    - **Sections:** inputs, volume, audit (with explained findings), structural screening, pressure, and assumptions.
    - **Only when run for this design:** the emergency comparison, the timed drill and the life-support sandbox.
    - **Missing or stale results** are stated, never filled in.
    - **Formats:** Markdown and printable HTML. The 2D plan comes from `report/planSnapshot.ts`, the on-screen SVG with computed paint inlined. There is no 3D snapshot.
  - **Mission Reports workspace** (`ReportsPanel.tsx`, Mission group). It shows what the report will include and links to where missing parts can be run. It offers Download Markdown, Download HTML, and Print / Save as PDF (a browser print window), and lists each saved mission's existing Markdown/JSON report.
- **Phase 7 (regression):** done.
  - **Automated checks:** tsc is clean; Vitest passes 647 of 647 tests in 52 files (baseline: 600 tests in 44 files); the build passes, with only the large-chunk warning that was already there.
  - **Browser pass:** every inventory row was exercised in the browser, or by tests where the row says so. That covers all nine workspaces, plus editing, undo, the library, audit, optimizer, safety, emergency comparison and drill, life support, a mission created and run with its options, decision support, locate, DI generate/preview/apply/restore, and the twin modes, layers and walk-through.
  - **Widths:** all nine workspaces at 1440, 1280, 1024, 768 and 390 px. No page overflow and no clipped content; wide tables scroll inside their wrappers.
  - **Result:** no regressions. [EXPERIENCE_2_REGRESSION_CHECKLIST.md](EXPERIENCE_2_REGRESSION_CHECKLIST.md) gives a status for every inventory row.
  - **Not built as proposed:** draft autosave; status-bar history and validation summary; shortcut help; Inspector views for module, equipment, supports and vertical connection; room readings in the Inspector; the renamed Mission Overview sections; the Digital Twin telemetry drawer; a palette command to export reports; markers for findings that only have a location.
  - **Pre-existing limitations, not regressions:**
    - Undo covers zone edits only, so habitat-field and support-point edits are not undoable.
    - The GLB fallback has no automated test.
