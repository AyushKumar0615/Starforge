# HABITERRA — UI architecture and feature-preservation inventory

This document records the UI audit done before the simplification pass, the workspace structure it
introduced, where every existing feature now lives, and the design tokens the stylesheet is built on.
The rule for the pass was **simplify the UI, not the product**: no feature, engine, panel or setting
was removed. Components were regrouped, restyled and progressively disclosed; domain logic, simulation
engines, persistence formats and the 3D implementation are unchanged.

## 1. Audit of the previous UI

| Area | What was there | Problems found |
| --- | --- | --- |
| Top bar | Brand + subtitle, project name + save state, three workspace buttons (Mission Control, Habitat Editor, Design Intelligence), New, Load demo, Layouts, Save, Run habitat audit | Ten equally weighted buttons; workspace buttons and file actions looked the same; wrapped onto three rows on narrow screens |
| Right column (editor) | One tab bar with six tabs: Audit & routes, Safety, Optimize, Life support, Mission, Design | Design tasks, safety analysis and operations simulations mixed in one strip; tabs wrapped onto two rows; the Design tab duplicated the Design Intelligence button |
| Left column (editor) | Modules, mission scenario (name, crew, days, geometry, dimensions, wall, floor pitch), exterior entrances, zone palette, selected-zone inspector — all expanded | Very long scrolling column; the zone palette and the inspector (the two things used most while editing) were below a long form |
| Stage bar | 2D/3D toggle, undo, redo, storey picker, Floors…, snap, show routes, a five-item legend, zone reachability | Legend and status competed with the editing tools on one wrapped line |
| Mission Control | 3D twin centre, mission status, system health, anomaly insight, recommended actions, monitoring coverage, telemetry, trends, operator log, environment, autonomy, capabilities, resource forecast, scenario comparison | No entry points to the main workflows or recent layouts; the twin could not be given the whole screen |
| Twin header | Coverage overlay, seven mode buttons, module select, inspect, zoom +/−, reset camera, safety overlays, 2D/3D | All controls at the same weight on three wrapped rows |
| Safety panel | Run button, status, category chips, supports, pressure networks, findings with filters, emergency comparison, timed drill | Every section expanded at once; long scroll before the findings |
| Design Intelligence | Requirements, generate, candidate cards, table / Pareto / profile, explanation | The three stages of the workflow were not named |
| Styling | Two palettes (editor and console redefined the variables), many hard-coded colours, 4–6 px radii mixed with 0.6 rem, five type sizes for the same role | Inconsistent spacing, borders inside borders, competing accent colours |

## 2. Workspace structure

Five primary workspaces, chosen from the top navigation (`nav.ws-nav`, `aria-current="page"` marks
the active one). Each workspace shows only the sub-tabs that belong to it; panels of the other
workspaces stay **mounted but hidden**, so a running optimizer search, a candidate generation, the
life-support clock or an open mission is never cancelled or reset by switching workspaces.

| Workspace | Purpose | Centre | Side panels / sub-tabs |
| --- | --- | --- | --- |
| **Mission Control** | Overview, readiness, alerts, quick access | 3D digital twin | Workflows & recent layouts, mission status, system health, anomaly insight, recommended actions, telemetry rows |
| **Habitat Designer** | Edit the habitat | 2D plan (3D available) | Left: Add zone, Habitat, Entrances, Modules. Right: **Properties** (selected zone), **Validation** (audit, volume, routes), **Optimize** |
| **Design Intelligence** | Generate and compare designs | Plan / 3D preview of a candidate | Stepper: 1 Define mission → 2 Generate → 3 Compare |
| **Digital Twin** | The 3D habitat, full width | 3D twin with modes, overlays and camera | Anomaly insight and recommended actions (inspection side panel) |
| **Safety & Simulation** | Analysis and simulations | Plan / 3D with safety overlays | **Safety**, **Life support**, **Mission ops** |

## 3. Feature-preservation checklist

Every feature found in the audit, where it was and where it is now. In the last column, **✓** means it
was exercised in the browser after the change or is covered by an automated test; **○** means the
component and its wiring are unchanged and reachable, but the interaction itself was not re-run in this
pass (it is listed in `docs/UI_REGRESSION_CHECKLIST.md` for the next manual run).

| Feature | Before | Now | Verified |
| --- | --- | --- | --- |
| 2D habitat editing (drag, resize handle, keyboard move/resize/delete) | Editor centre | Habitat Designer centre (unchanged component) | ✓ drag; ○ resize, keyboard |
| Zone palette (all zone types) | Left column, mid-page | Designer left, first section "Add zone" | ✓ |
| Selected-zone inspector (name, type, doors, extra doors, X/Y/W/L, equipment mass, crew exclusion, optimizer lock, notes, delete) | Left column, bottom | Designer right, **Properties** tab (opens when a zone is clicked on the plan) | ✓ |
| Scenario name, crew, mission days | Left column | Designer left, "Habitat" section | ✓ |
| Geometry: rectangular / cylindrical, width, length, diameter, clear height, wall thickness, floor pitch | Left column | Designer left, "Habitat" section | ○ |
| Exterior entrances (wall, centre, width, height, type, state, emergency exit, add/remove) | Left column | Designer left, "Entrances" section | ✓ |
| Modules: module map, add module, module settings, connections | Left column top | Designer left, "Modules" section | ✓ |
| Multistorey: storey picker, Floors… dialog (storeys, stairs, elevators, ladders, shafts, demo building) | Stage bar | Designer toolbar (unchanged) | ✓ |
| Undo / redo buttons and ⌘Z / ⌘⇧Z / Ctrl+Y, Escape closes previews | Stage bar + global keys | Designer toolbar + global keys (unchanged) | ✓ |
| Snap to grid, show egress routes | Stage bar | Designer toolbar | ✓ |
| Route legend, "n/m zones reach an exit" | Stage bar | Designer status bar (bottom of the canvas) | ✓ |
| 2D / 3D view toggle | Stage bar | Designer toolbar | ✓ |
| Layout audit and score, score breakdown, metrics, findings → highlight on plan | Audit & routes tab | Designer › Validation | ✓ |
| Volume breakdown | Audit & routes tab | Designer › Validation | ✓ |
| Evacuation route table (select a row → select the room) | Audit & routes tab | Designer › Validation | ✓ |
| Neighbouring-zone, noise, exit keep-clear checks (audit rules) | Audit findings | Designer › Validation and Safety › Findings | ✓ |
| Optimizer: presets, find suggestions, preview, apply, reject, alternative layouts, compare, daily trips | Optimize tab | Designer › Optimize (panel unchanged) | ✓ |
| Run habitat audit (background worker) | Top bar | Top bar primary action | ✓ |
| Safety analysis: status, category filters, findings with evidence | Safety tab | Safety & Simulation › Safety, status first, findings open | ✓ |
| Structural safety: floor loading, support points editor | Safety tab | Safety › "Floor loading and supports" (collapsible) | ✓ |
| Pressure integrity: pressure networks and boundaries | Safety tab | Safety › "Pressure networks" (collapsible) | ✓ |
| Emergency resilience comparison (blocked exit, module loss, fire, pressure, power, passage) | Safety tab | Safety › "Emergency comparison" (collapsible, opens when a comparison exists) | ✓ |
| Timed emergency simulation, smoke and atmosphere drill, 3D drill overlay | Safety tab | Safety › Emergency comparison (unchanged) | ✓ |
| Life-support simulation: readings, systems, setpoints, events, O₂ release, clock, history | Life support tab | Safety & Simulation › Life support | ○ |
| Power, water, thermal, ventilation systems | Life support / Mission | Same panels | ○ |
| Missions: create, open, save, duplicate, restart, delete, crew, schedules, wellbeing, logistics, forecast, advisor, experiments, reports | Mission tab | Safety & Simulation › Mission ops | ○ |
| Design Intelligence: requirements, generation (worker, cancel, progress, cache), cards, table, Pareto, profile, explanations, preview, apply, restore, save as new | Design tab | Design Intelligence workspace (stepper headings added) | ✓ generate, preview; ○ apply / restore / save as new |
| Layouts library: open, duplicate, rename, delete, compare, import, export | Layouts dialog | Layouts dialog (unchanged), from the top bar | ○ |
| New layout, Load demo | Top bar buttons | Top bar "File" menu | ✓ |
| Save, save state | Top bar | Top bar | ✓ |
| Notices / warnings banner | Under top bar | Under top bar | ✓ |
| 3D rendering, GLB models and fallback, lunar / orbit surroundings, integrated outpost | 3D view | Unchanged; Digital Twin gives it the full width | ○ |
| Presentation / Engineering modes, Overview / Inspect / Plan presets, walk-through, layers & settings | 3D overlay toolbars | Unchanged | ✓ |
| Seven twin visualization modes | Twin header | Twin header (segmented control) | ✓ |
| Coverage overlay, safety overlays | Twin header | Twin header "Overlays" group | ✓ |
| Module select, inspect module, zoom +/−, reset camera | Twin header | Twin header camera group | ✓ |
| Mission status, readiness audit, run/pause simulation, system health | Mission Control left | Mission Control left | ✓ |
| Anomaly insight, diagnostics, recommended actions | Mission Control right | Mission Control right and Digital Twin side panel | ✓ |
| Monitoring coverage, telemetry, trends, operator notes & log | Mission Control rows | Mission Control rows | ✓ |
| Mission environment, autonomy level, active capabilities | Mission Control row | Mission Control row "System information" | ✓ |
| Resource forecast, scenario comparison (eight scenarios) | Mission Control row | Mission Control row | ✓ |
| Workflows and recent layouts | — (new) | Mission Control left, first panel | ✓ |

## 4. Design tokens

All tokens live at the top of `src/styles.css`. The console used to redefine the colour variables;
there is now one palette for the whole application.

| Group | Tokens |
| --- | --- |
| Surfaces | `--bg`, `--surface`, `--surface-2`, `--surface-3`, `--line`, `--line-strong` |
| Text | `--text`, `--muted`, `--faint` |
| Meaning | `--accent` (interactive / selected), `--safe` (passed), `--caution` (warning), `--unsafe` (critical) and their `-bg` tints |
| Type | `--font`, `--mono`, `--fs-xs` 11 px, `--fs-sm` 12 px, `--fs-md` 13 px, `--fs-lg` 15 px |
| Spacing | `--sp-1` 4 px, `--sp-2` 8 px, `--sp-3` 12 px, `--sp-4` 16 px, `--sp-5` 24 px |
| Shape | `--radius-sm` 4 px, `--radius` 6 px, `--radius-lg` 10 px |
| Elevation | `--shadow-1` (menus, overlays), `--shadow-2` (dialogs) |
| Controls | `--control-h` 30 px, `--control-h-sm` 24 px |

Components built on them: `.btn` (default, `.primary`, `.ghost`, `.danger`, `.small`), `.field`
inputs, `.panel`, `.tabs` / `.tab`, `.ws-nav` (workspace navigation), `.menu` (top-bar File menu),
`.disclosure` (collapsible sections), `.status-bar`, `.status-badge`, `.library` (dialogs).

## 5. Responsive behaviour

| Width | Behaviour |
| --- | --- |
| ≥ 1280 px | Full layout: three columns in the designer, twin with side panels |
| 1100–1279 px | Brand subtitle hidden, navigation labels shortened, side columns narrower |
| 768–1099 px | Single column: the canvas or 3D view first, panels stacked below; navigation on its own scrollable row |
| < 768 px | Compact top bar; File menu holds New / Load demo / Layouts; dialogs fill the viewport; tables scroll inside their container |
