<p align="center"><img src="public/favicon.svg" width="72" alt="HABITERRA logo"></p>

# HABITERRA

**Designing Humanity Beyond Earth.** Intelligent Space Habitat Design & Engineering Platform.

**StarForge 2026 · Software Track · SW-4: Habitat Layout Creator · Team Vincitore**

> 📄 **StarForge Round 1 presentation** (submitted under the project's former name, ORBITAL): [ORBITAL_StarForge_2026_Round1.pdf](presentation/ORBITAL_StarForge_2026_Round1.pdf) · editable source: [PPTX](presentation/ORBITAL_StarForge_2026_Round1.pptx) · [presentation notes](presentation/PRESENTATION_NOTES.md)

HABITERRA is an interactive space-habitat planning tool. Users define a mission, choose a habitat footprint, arrange functional zones, and receive deterministic checks for space allocation, adjacency conflicts, noise separation, and emergency egress.

The goal for the 24-hour StarForge hackathon is a polished, reliable prototype with a clear end-to-end demonstration.

**Contents:** [Overview](#habiterra-overview) · [Screenshots](#screenshots) · [Key features](#key-features) · [Technology stack](#technology-stack) · [Architecture](#system-architecture) · [Run locally](#run-locally) · [Limitations and future scope](#known-limitations-and-future-scope) · [Detailed reference](#detailed-reference) · [Naming history](#naming-history)

## HABITERRA overview

HABITERRA is a browser-based design and simulation tool for space-habitat layouts. One layout model feeds three views: a 2D plan editor, an evacuation route model and an interactive 3D habitat with a life-support and mission simulation. Everything runs in the browser, with no server, accounts or paid services.

**Objectives**
- Let a designer set up a mission (crew size, mission length, habitat size and exit) and place the seven required zone types.
- Check every layout automatically and explain each result: the measured value, the threshold it was compared with, and a suggested fix.
- Show how people would leave the habitat in an emergency, and where the routes get narrow.
- Make layout consequences visible over time: crew activity, life support, emergencies and recovery in a simulated mission.
- Stay honest: every threshold is a labelled, configurable prototype assumption, never a certification.

## Screenshots

Real screenshots of the running application (local development build).

![2D editor with evacuation routes and the layout audit](docs/images/editor-audit.jpg)
*2D editor: the built-in demo layout has deliberate faults (an overlap, a blocked exit and a noise conflict), so the audit reports 65 / 100, UNSAFE, with a fix for each finding.*

| 3D view generated from the same plan | Hull-breach experiment in a running mission |
|---|---|
| ![3D section of the three-deck demo on the lunar surface](docs/images/3d-section-lunar.jpg) | ![3D view of a hull-breach experiment with crew figures](docs/images/3d-breach-experiment.jpg) |
| Section view of the three-deck demo on the lunar surface. | Room-level physics mission: breached room, crew figures and live pressure readings. |

## Key features

| Area | What HABITERRA does | Where |
|---|---|---|
| **2D habitat editor** | SVG plan in metres with a 0.5 m grid: add, move, resize and delete the 7 zone types (sleep, exercise, hygiene, food, work, medical, storage); doors; keyboard control; undo/redo; multi-storey buildings with stairs, ladders, lifts and shafts. | `src/components/HabitatCanvas.tsx`, `src/domain/building.ts` |
| **Layout audit and score** | 23 rule checks (bounds, overlap, volume per crew, required zones, sleep and storage scaled by crew size and mission length, neighbour conflicts, noise, egress, accessibility, multi-storey consistency); 0–100 score over 5 weighted categories; safe / caution / unsafe status. | `src/domain/audit.ts`, `src/domain/assumptions.ts` |
| **Evacuation analysis** | Dijkstra's shortest path on a 0.5 m grid from each zone's door to the exit (across storeys via stairs and ladders); walking times, bottlenecks, an indicative group estimate. | `src/domain/egress.ts`, `src/domain/buildingEgress.ts` |
| **Layout optimizer** | Deterministic local search proposes moves, door changes, rotations and swaps; safety rules are hard limits; preview before apply. | `src/optimize/` |
| **Interactive 3D habitat** | Three.js model built from the plan: view modes, walkthrough with collision, procedural materials, equipment, airlocks, lunar / Mars / orbit / Earth-site surroundings. | `src/view3d/` |
| **Crew simulation** | Individual crew members with roles, a daily schedule, health and fatigue; activity drives O₂ use, CO₂ and heat; crew figures walk between rooms in 3D. | `src/mission/crew.ts`, `src/view3d/immersiveScene.ts` |
| **Life-support systems** | O₂ generator, CO₂ scrubber, ventilation, thermal control, water recycler, solar power and battery with load shedding; room-level atmosphere (O₂, CO₂, pressure, temperature, contaminants) with airflow between rooms; room physics (breach orifice flow, airlocks, equipment heat). | `src/sim/lifeSupport.ts`, `src/sim/atmosphere.ts` |
| **Emergency management** | Hull breach, power failure, oxygen depletion, equipment malfunction, fire and chemical leak, with repairs, room isolation, sheltering, evacuation, a 48 h forecast, an advisor and controlled experiments. | `src/mission/mission.ts`, `src/mission/advisor.ts` |
| **Design Intelligence** | From mission requirements, generates alternative habitat designs (hull size, exits, room arrangement), evaluates each one with the same audit, egress, structural, pressure, resilience and life-support engines, finds the Pareto frontier, explains every recommendation and previews candidates read-only in 2D and 3D before an explicitly confirmed apply. | `src/design/`, `src/components/DesignPanel.tsx` |
| **Habitat stress test** | One click: five emergencies on the current layout (no response vs a tested crew response, plus evacuation), in the most-occupied room, one room of each type or a chosen room; resilience scores per room and for the habitat, resource impact, projections and recommendations backed by the simulated comparison. | `src/mission/stressTest.ts`, `src/components/StressTestPanel.tsx` |
| **Save and compare** | Versioned local layout library, JSON import/export, side-by-side comparison of two layouts; saved missions and mission reports. | `src/storage.ts`, `src/transfer.ts`, `src/mission/missionStore.ts` |

The full, feature-by-feature status is in [Project status](#project-status-implemented-mvp).

## Technology stack

Verified against `package.json` and the source.

| Layer | Technology | Use in HABITERRA |
|---|---|---|
| UI | React 19 (`react`, `react-dom`) | Components and application state (no state library) |
| Language | TypeScript ~5.7 | Typed domain model; pure functions for rules and engines |
| Build | Vite 6 with `@vitejs/plugin-react` | Dev server and production build |
| 2D | SVG | Plan editor with exact metre ↔ pixel mapping |
| 3D | Three.js 0.187 | 3D habitat, loaded only when the 3D view is first opened (`React.lazy`) |
| Styling | Plain CSS | `src/styles.css` |
| Concurrency | Web Workers | Large audits (`src/audit/auditWorker.ts`), optimizer (`src/optimize/worker.ts`), Design Intelligence generation (`src/design/worker.ts`), live mission forecast (`src/mission/forecastWorker.ts`) |
| Persistence | Browser localStorage | Layouts (`orbital.layouts`), missions (`orbital.missions`), thresholds (`orbital.thresholds`) and saved stress-test results (`orbital.results`), (key names kept from the ORBITAL era for compatibility), each versioned and validated on load |
| Tests | Vitest 3 | 801 tests in 63 files, two passes: 774 functional (`npm run test:unit`) and 27 timing benchmarks (`npm run test:perf`) over domain logic, simulation, optimizer, Design Intelligence, 3D logic and server-rendered UI |

Runtime dependencies: `react`, `react-dom` and `three`. No backend, no external APIs, no paid services.

## System architecture

```mermaid
flowchart TB
  subgraph UI["Presentation · React 19"]
    SP["Scenario panel"]
    ED["2D plan editor (SVG)"]
    AR["Audit and routes"]
    OP["Optimizer panel"]
    DI["Design Intelligence workspace"]
    LS["Life-support and mission panels"]
    V3["3D view (Three.js)"]
  end
  ST["Application state · layout model, undo and redo"]
  subgraph CORE["Domain core · pure TypeScript, unit-tested"]
    GEO["Geometry"]
    AUD["Rule engine and assumptions"]
    EGR["Egress engine (grid Dijkstra)"]
    BLD["Multi-storey building"]
    OPT["Optimizer (local search)"]
    DES["Design Intelligence: generation, unified evaluation, Pareto"]
    SIM["Life support and zonal atmosphere"]
    MIS["Mission engine, crew, advisor"]
  end
  subgraph WK["Web Workers"]
    W1["Audit worker"]
    W2["Optimizer worker"]
    W3["Forecast worker"]
    W4["Design worker"]
  end
  DB[("localStorage · versioned schema")]
  IO["JSON import and export"]

  UI -->|"edits and actions"| ST
  ST -->|"re-analysis after each completed edit"| CORE
  CORE -->|"findings, routes, simulation state"| UI
  CORE <--> WK
  ST <--> DB
  ST <--> IO
```

- **One source of truth:** the layout in application state. Every view, including the 3D scene, renders from it and from the analysis results.
- **Pure domain core:** rules, routing, optimizer and simulation have no UI code, so they are unit-tested and can run in Web Workers. Each worker has an in-page fallback.
- **Deterministic:** the same layout, seed and actions give the same results.
- Details: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), [docs/DECISIONS.md](docs/DECISIONS.md).

## Run locally

Requirements: Node.js 18, 20 or 22+ (Vite 6 requirement; developed with Node 22) and npm.

```bash
npm install
```

```bash
npm run dev
```

Open the address Vite prints (by default http://localhost:5173). Use **Load demo** for a single-storey layout with deliberate issues, or **Floors… → Load 3-deck demo** for a multi-storey habitat.

```bash
npm test
```

```bash
npm run build
```

```bash
npm run preview
```

`npm run build` type-checks and writes the production build to `dist/`; `npm run preview` serves that build locally.

## Habitat geometry and safety

A layout can combine rectangular and cylindrical modules. Use **Modules** to add a module, move it, and configure passages. Use **Floors…** for storeys and vertical connections. The entrance editor supports several exterior openings, and rooms can have multiple doors. The module overview and 3D **Walk exit route** show a selected room's full path to an available exit.

The **Volume breakdown** under **Habitat Designer › Validation** uses L × W × H or πr²H from internal dimensions. Storey volumes are summed, connecting passages are excluded from the module ledger, and equipment compartments marked unavailable and isolated modules are excluded from crew-accessible space.

Open **Safety**, then **Run safety analysis** to review and locate findings. Configure support points on the current floor and assign equipment mass in the room inspector. The structural screen estimates mass per occupied floor area, room concentration, centroid offset, support coverage, and junction width and span. Existing geometry, connectivity and evacuation rules remain in the layout audit. The new findings affect safety status and contribute zero points to the existing layout score.

The pressure view groups compartments connected by open doors or modelled ventilation and lists boundary states. Closed room doors may still exchange air through ducts or leakage. Airlock hatch positions for the safety baseline are editable under **Exterior entrances**. A failed module junction retains the atmospheric model's leakage path. The simulated isolation comparison seals controllable junctions at the selected module and closes its inner hatches.

**Emergency comparison** runs against a temporary layout or simulation state. Compare a blocked primary exit, failed room doors, a closed passage, module isolation, unavailable exits, a module breach, room fire, or power failure. Review inaccessible rooms, changed routes, affected modules and pressure groups, unavailable systems, and recovery guidance.

Default structural heuristics are 25 kg/m² occupied-area allowance, 150 kg/m² average floor screen, 300 kg/m² room screen, 0.35 normalized centroid offset, 3 m support reach, 6 m nearest-neighbour spacing, 0.5 m maximum sample spacing, 1.2 m junction width and 6 m junction span. The comparison uses a 15-minute breach or fire, a 1 kPa pressure-loss display threshold, a 1 mg/m³ smoke threshold and a 24-hour power failure. These values are configurable in [assumptions.ts](src/domain/assumptions.ts). Structural limits and atmospheric and life-support coefficients are prototype assumptions. The screen does not model materials, load transfer, stress, fracture, crowd movement, or real fire spread.

## Timed emergency drills

In **Safety**, choose an emergency condition and target under **Emergency comparison**, then start the **Timed emergency simulation** below it. Set a duration and select starting rooms to distribute the crew among them. Pause, resume, reset, or advance one step. Inspect a room for its first smoke-exposure time, current temperature, and containment state. Close its doors and dampers to reduce airflow on subsequent steps. A failed boundary retains its configured leakage.

The drill advances the existing atmosphere and life-support solver for both the emergency and an intact baseline. The fire source shares the mission model's combustion code and ramps to its configured output. Charts compare smoke, temperature, oxygen and CO₂ partial pressures, total pressure, battery energy, available systems, and evacuation progress. For a short power drill, set a low starting battery charge to observe load shedding. The drill starts at prototype local noon and uses the orbital environment.

Evacuation assigns an arrival time to each crew member using the existing room routes, a walking speed, and first-come queues at shared narrow passages and exits. Crew with unavailable routes are reported as stranded. The drill computes routes at launch. Live containment changes airflow, and the evacuation plan remains fixed for that run. This is a compartment model with a fixed fire origin and a queue model for crowding. It does not predict flame spread, stratification, toxic dose, or real evacuation performance.

Choose **Show simulation in 3D**, then open **Simulation layers**. Toggle fire origin, smoke, temperature rise, pressure loss, lost routes, alternate routes, structural locations, and isolated modules. The colours come from the current drill frame and selected layout. Turn off all layers for the normal view.

Phase 3 defaults in [assumptions.ts](src/domain/assumptions.ts) use a 10 s step, up to 120 minutes, a 90 s linear fire ramp to 20 kW and 50 mg/s smoke, 0.08 m³/s failed-door exchange, 1 m/s crew speed, 10 s response delay, 0.65 people/s narrow-passage throughput, and 1 person/s exit throughput. Temperature transfer uses the existing atmospheric coefficients. These are configurable prototype assumptions.

## Workspaces

The interface has nine workspaces in a left sidebar, grouped as **Mission** and **Engineering**
(Experience 2.0, [docs/EXPERIENCE_2_PLAN.md](docs/EXPERIENCE_2_PLAN.md)). Every feature of earlier versions
is still available; [docs/EXPERIENCE_2_FEATURE_INVENTORY.md](docs/EXPERIENCE_2_FEATURE_INVENTORY.md) maps where each one lives, and
[docs/EXPERIENCE_2_REGRESSION_CHECKLIST.md](docs/EXPERIENCE_2_REGRESSION_CHECKLIST.md) records how each was verified.

| Group | Workspace | What it is for | Panels |
| --- | --- | --- | --- |
| Mission | **Mission Overview** | Readiness, alerts, quick access to workflows and recent layouts | Mission brief, 3D twin, mission status, system health, anomaly insight, telemetry, forecasts, scenarios, operator log |
| | **Habitat Designer** | Editing the habitat on the 2D plan (3D available) | Left: Add zone, Habitat, Entrances, Modules. Right: **Properties** (contextual inspector: room, entrance, passage or habitat), **Validation** (audit, routes, volume), **Optimize** |
| | **Mission Reports** | Exporting results | Habitat engineering report (Markdown, printable HTML / PDF via the browser) and saved missions' reports (Markdown, JSON) |
| | **Design Intelligence** | Generating and comparing designs | 1 Define mission → 2 Generate designs → 3 Compare & choose |
| Engineering | **Digital Twin** | The 3D habitat at full width | Seven visualization modes, safety and coverage overlays, module inspection, camera |
| | **Safety & Structural** | Safety analysis | Findings, floor loading and supports, pressure networks |
| | **Emergency Simulation** | Emergencies | Emergency comparison and timed drill, sharing one emergency setup |
| | **Life Support** | Atmosphere, power, water and thermal sandbox | Readings, systems, events, resources, time to unsafe limits |
| | **Mission Simulation** | Missions | Create and run missions: crew, logistics, rooms, experiments, forecasts, advice, reports |

- **Workflow indicator.** Under the top bar, nine stages from *Define mission* to *Save & export*. Each stage shows done, needs attention or not started, read from the application state (for example, *Evaluate constraints* is done only when a current audit has no errors). Every stage is a link; none is locked.
- **Search and commands (⌘K / Ctrl+K).** Finds rooms on any storey or module, modules and audit findings, and runs existing actions: go to a workspace, save, open layouts, export JSON, undo/redo, add a room, run the audit, 2D/3D, twin modes, run or pause simulations. A command that cannot run says why.
- **Contextual inspector.** Properties shows engineering facts for the selection: for a room, its footprint and volume, evacuation route, estimated floor load against the STR-10 limit, pressure group and the audit findings that affect it. With nothing selected it shows the habitat or module, its entrances and passages (each selectable, and entrances are also selectable on the plan). Values come from the engines; missing data is left out, not filled in.
- **2D and 3D selection stay in sync.** In 3D, clicking an entrance or a passage between modules opens it in the inspector, and clicking another module makes it the edited module and frames it. Hovering shows what a click would select. On the 2D plan, passage openings to other modules are drawn on the wall and can be selected like entrances. A selected entrance or passage is highlighted in both views. With modules, the "Inspect" camera preset is labelled "Focus module".
- **Explainable findings.** Every finding in Validation and Safety has an "Explain this finding" section: where it applies, the rule and its threshold (read from `ASSUMPTIONS`), the evidence with units, why it matters and possible impact (`src/domain/ruleRationale.ts`, labelled as ORBITAL prototype rationale, not a standard), and the suggested action. A test fails if an engine emits a rule without an entry.
- **No lost work.** Switching workspaces never cancels work: optimizer searches, candidate generation, life-support runs, emergency drills and missions keep running.
- **File menu.** Holds New layout, Load demo and Layouts… (open, compare, import and export).
- **Responsive sidebar.** Below 1360 px it becomes an icon rail; below 768 px, a drawer opened from the menu button.

## Mission Control Centre

HABITERRA opens in the **Habitat Designer** (3D view). The other workspaces are one click away in the top navigation (see [Workspaces](#workspaces)). All workspaces share one Three.js stage and the same editable habitat. The digital twin shows the local lunar environment by default, with mode tabs for overview, air systems, power, thermal, structure, environment, and emergencies. Use the module selector, camera controls and overlay switches to inspect the layout.

The **readiness** model in [readiness.ts](src/mission/readiness.ts) combines the latest valid layout audit, existing life-support statuses, equipment state, the active matching mission's roster and logistics, and any current timed drill. Critical evidence yields **NOT READY**. Warnings yield **READY WITH WARNINGS**. **READY** requires a completed audit with no active blockers or warnings. Missing information appears as unobserved, unmodelled or awaiting audit. A mission snapshot that differs from the editor layout is available in Mission operations, while the console uses the sandbox for the edited habitat.

System health and anomaly details link to the originating audit rule or simulation measurement. Diagnostics state a cause when the existing evidence directly supports it. The ranking uses severity and evidence identifiers, with no probability estimates. Recommended actions navigate to existing screens or diagnostics. Equipment commands from the twin require confirmation.

The monitoring map measures the share of rooms with a spatial mission or drill reading. It does not infer sensor accuracy. Telemetry priority labels reflect existing critical and warning states, and active streams older than two wall-clock seconds are marked stale. Rates, historical samples and playback come from HABITERRA's local models. Missing historical values are left blank. The trend selector includes pressure, airlock pressure when available, oxygen, CO₂, temperature, battery energy in kWh, water, system availability and drill evacuation counts. Operator notes are stored separately in this browser, scoped to the current layout or mission.

**Run mission scenarios** evaluates eight cases in a worker using the mission engine, with identical initial reserves, a common six-hour operations horizon and explicit equipment failures. The fire case issues an evacuation order after 60 simulated seconds. The resource panel uses existing life-support rates, mission logistics and the current mission outlook when available. Battery endurance assumes no generation and current power demand. The default reserve margin is three days and can be adjusted in the console.

Readiness and monitoring defaults live in [assumptions.ts](src/domain/assumptions.ts). Crew health and fatigue are simulated percentages, the scenario horizon is in simulation hours, the reserve margin is in days and telemetry age uses wall-clock seconds. Network bandwidth, real sensors, radio delay, environmental dose and statistical uncertainty are unmodelled. Playback scrubs recorded chart samples. It does not rewind the editable habitat. HABITERRA is a prototype and is not certified for aerospace, structural, medical or life-support operations.

## Design Intelligence

Open it with **Design Intelligence** in the top navigation. Full design: [docs/DESIGN_INTELLIGENCE.md](docs/DESIGN_INTELLIGENCE.md).

1. **Mission requirements.** Each field is labelled as a *Requirement* (crew size, mission duration, destination, available footprint and clear height), a *Hard constraint* (minimum volume per crew member, required functional zones, maximum group evacuation time, optional power and water limits, optional noise/neighbour separation), a *Project assumption* (defaults read from `src/domain/assumptions.ts`, e.g. 20 m³ per crew member for a 180-day mission, 120 s evacuation target, 150 kg/m² floor-load screening limit) or a *Preference* (design priority). Geometry (rectangle or cylinder) and module count (one pressurised module) come from the current design and are not varied.
2. **Candidate generation (deterministic, in a Web Worker, cancellable).** A pool of variants combines supported transformations of the current design — hull size (full available footprint, the *smallest feasible* footprint found by probing sizes upward, and the size half-way between), exits (as is, or a secondary emergency exit opposite the primary one), starting arrangement (current rooms scaled with the hull, or a double-loaded corridor packing) — and each variant is arranged by the existing optimizer (`optimize()`) with its unchanged safety gate. Four strategies then pick from the pool: **A Safety**, **B Volume**, **C Resource**, **D Balanced**. A strategy never takes a layout another already took; if its first choice was taken, the card says so. Same layout, requirements and seed → identical candidates (work-budget limited, no wall-clock cutoff).
3. **Unified evaluation.** The current design and every candidate go through one function, `evaluateDesign()`, which only calls existing engines: `evaluateFull()` (audit, egress, layout metrics), `auditBuilding()` (+ `structuralSafety()`, `pressureSafety()`), `compareEmergency()` (primary exit blocked) and one simulated day of the life-support model at the destination. No safety rule is implemented twice.
4. **Hard constraints vs objectives.** A candidate failing any hard constraint is labelled *infeasible*, lists exactly which constraints failed, is excluded from the Pareto frontier, cannot dominate a feasible design and is never recommended, whatever its score. An unverifiable constraint (e.g. no evacuation estimate because a room has no route) counts as not satisfied.
5. **Objectives** (raw value, unit, direction, source): layout safety score (/100 ↑), group evacuation (s ↓), longest route (m ↓), routes kept with primary exit blocked (% ↑), floor-load utilisation (% ↓), pressure-boundary findings (↓), volume per crew (m³ ↑), wasted floor share (% ↓), nominal electrical load (kW ↓), daily energy (kWh ↓), net daily water (kg ↓), lowest battery charge over a day (% ↑, the mission resource outlook), daily walking (m ↓), comfort margin shortfall (m ↓). Raw values are never mixed across units; missing values stay "n/a" and are never treated as zero.
6. **Normalization and weights.** For scores, each objective is min–max normalized over the candidates plus the current design (1 = best, 0 = worst; no spread → all 1). The priority weights (Safety-first, Volume efficiency, Resource efficiency, Balanced — listed in the panel and in `PRIORITY_WEIGHTS`) are renormalized over the objectives that have data.
7. **Pareto frontier.** Dominance over the objectives you select: at least as good on every comparable objective and strictly better (beyond the source's precision) on one. Equal designs are reported as equivalent. The scatter plot has selectable axes and states that it is a 2-objective projection of an N-objective frontier; a parallel-coordinates profile shows all selected objectives.
8. **Explanations** are generated from the measurements: how the candidate was generated, why it is on or off the frontier, best/worst values with the range, every satisfied and failed constraint, trade-offs against the recommended candidate (or the current design), the largest score contributions, and the project assumptions behind the objectives on which it differs.
9. **Selection.** *Preview* shows the candidate read-only in the existing 2D plan and 3D digital twin (same GLB models, modes, camera presets and safety overlays, driven by the candidate's own findings); editing and undo are paused and the current design is untouched. *Apply to current design…* asks for confirmation listing what changes; *Restore original design…* undoes it; *Save as new layout* stores the candidate in the layout library without touching the current design. Nothing is saved until you press Save.

**Limitations.** Single-floor, single-module projects only (multi-storey and modular projects show an explanation instead of wrong results). Room sizes, types and counts are never changed, so requirements such as sleep area per crew depend on the rooms you drew. Water use depends almost only on crew size, so it rarely separates candidates. The resource model is the existing lumped life-support model with its prototype coefficients. The generator searches a small, documented design space; it does not prove global optimality.

## Known limitations and future scope

**Limitations**
- A hackathon prototype: thresholds and scores are team-chosen assumptions, not NASA/ESA requirements, and nothing is certified.
- Hull footprints are rectangular or cylindrical. Connections require aligned ground-floor junctions, and calculated spans use a sampled support grid.
- Evacuation times are indicative (one walking speed and a simple group formula), not a crowd simulation.
- The atmosphere model treats each room as one well-mixed volume (no flow field, humidity or stratification).
- The optimizer supports standalone single-storey layouts and an individual floor in a modular project. Modular candidates are checked against the full evacuation network.
- Optimizer runs are not saved with a layout (stress-test results are); the reasoning is in [docs/M23_INTEGRATION.md](docs/M23_INTEGRATION.md) §8.
- Data stays in the browser (localStorage); use export to back it up. Thresholds are per browser.
- There are no automated UI interaction tests; see the [manual checklist](docs/UI_REGRESSION_CHECKLIST.md).
- The PDF report covers Western European text only and is not tagged for screen readers (the Markdown export is the accessible alternative); only the built-in Chromium preview has been tested, not Safari, Firefox or real phones. Full list: [docs/M23_INTEGRATION.md](docs/M23_INTEGRATION.md) §7.

**Future scope (proposed, not implemented)**
- A multi-storey optimizer (the search is single-storey today).
- Tagged, multi-script PDF export (an embedded font subset instead of the base-14 fonts).
- Advisor-planned breach responses and humidity in the atmosphere model, as noted in [docs/M18_RESULTS.md](docs/M18_RESULTS.md).

## Detailed reference

The sections below are the project's running reference, kept from earlier versions of this README.

### Core workflow

1. Create a habitat scenario (crew size, mission duration, footprint).
2. Place and resize functional zones: sleep, exercise, hygiene, food, work, medical, and storage.
3. Run the layout auditor.
4. Inspect violations, warnings, score breakdown, and suggested improvements.
5. View evacuation routes with distances, travel-time estimates, doors and bottlenecks.
6. Save and compare layouts.

### MVP priorities

- Working 2D layout editor with drag, resize, select, and delete.
- Configurable mission inputs.
- Deterministic rule engine with explainable results.
- Visible safe / caution / unsafe status.
- Layout score with a transparent breakdown.
- Emergency exit route visualization.
- Save/load locally and compare two layouts.
- Responsive, presentation-ready interface.

3D rendering, generative AI, authentication, cloud collaboration, and external APIs are stretch goals only. Do not sacrifice core reliability for them.

### Originally recommended stack (planning note)

> **As built:** React 19, TypeScript, Vite 6, plain CSS (`src/styles.css`), React state, an SVG 2D editor, Three.js for 3D and Vitest. Tailwind CSS, Zustand and React Testing Library were not adopted. See [Technology stack](#technology-stack).


- React + TypeScript + Vite
- Tailwind CSS for styling
- Zustand or React state for editor state (choose one; avoid unnecessary state libraries)
- SVG or HTML/CSS-based 2D editor for the MVP
- Vitest + React Testing Library for tests
- Browser localStorage for persistence

Use free, local-first tools. Do not add paid APIs, subscriptions, hosted services, or usage-based services. Do not incur costs or create external accounts.

### Original setup notes

See [Run locally](#run-locally) for the current instructions.

```bash
npm install
npm run dev
```

If the project is not scaffolded yet (historical; the project is scaffolded):

```bash
npm create vite@latest . -- --template react-ts
npm install
```

Then add the dependencies actually needed. Keep the dependency list small.

### Documentation

- [Problem statement](docs/PROBLEM_STATEMENT.md)
- [Product requirements](docs/PROJECT_REQUIREMENTS.md)
- [Architecture](docs/ARCHITECTURE.md)
- [Implementation plan](docs/IMPLEMENTATION_PLAN.md)
- [Design specification](docs/DESIGN_SPEC.md)
- [Rule engine](docs/RULE_ENGINE.md)
- [Data model](docs/DATA_MODEL.md)
- [Test plan](docs/TEST_PLAN.md)
- [Demo script](docs/DEMO_SCRIPT.md)
- [Decision log](docs/DECISIONS.md)
- [Layout file format and import/export](docs/FILE_FORMAT.md)
- [Phase 1 QA report](docs/QA_REPORT_PHASE1.md)
- [2.1 optimization design](docs/OPTIMIZATION_DESIGN.md)
- [Manual UI regression checklist](docs/UI_REGRESSION_CHECKLIST.md)
- [3D architecture and M8](docs/3D_DESIGN.md)
- [Multi-storey architecture (M9)](docs/MULTI_STOREY.md)
- [3D simulation step (M10)](docs/M10_SIMULATION.md)
- [Immersive simulation (M11)](docs/M11_IMMERSIVE.md)
- [Habitat simulation (M12)](docs/M12_SIMULATION.md)
- [Persistent missions (M13)](docs/M13_MISSIONS.md)
- [Mission operations and decision support (M14)](docs/M14_OPERATIONS.md)
- [Spatial life support and predictive operations (M15)](docs/M15_SPATIAL.md)
- [Immersive 3D evolution (M16)](docs/M16_IMMERSIVE3D.md)
- [Realistic 3D and immersive environment (M17)](docs/M17_REALISTIC3D.md)
- [Physics and environmental intelligence (M18)](docs/M18_PHYSICS.md) · [results](docs/M18_RESULTS.md) · [test plan](docs/M18_TEST_PLAN.md)
- [Design Intelligence (D1 + D2)](docs/DESIGN_INTELLIGENCE.md)
- [UI architecture and feature-preservation inventory](docs/UI_ARCHITECTURE.md)
- [Habitat stress test (M19)](docs/M19_STRESS_TEST.md) · [hardening (M20)](docs/M20_HARDENING.md)
- [Editable safety thresholds (M21)](docs/M21_THRESHOLDS.md)
- [Audit report export (M22)](docs/M22_REPORTS.md)
- [Integration and reliability hardening (M23)](docs/M23_INTEGRATION.md)

### Important engineering disclaimer

HABITERRA is a hackathon prototype, not a certified spacecraft design, human-factors, fire-safety, or life-support engineering system. All thresholds and scoring weights must be explicitly labelled as prototype assumptions and configurable. Never present a generated score as proof of real-world safety or mission certification.

### Implemented editor and simulation

All MVP acceptance criteria in `docs/PROJECT_REQUIREMENTS.md` §5 are met and were checked in the browser (see `docs/TEST_PLAN.md`, "Last verified run").

| Area | What exists |
|---|---|
| Scenario | Name, crew (integer ≥ 1), mission days, rectangular width/length or cylindrical diameter, clear height, and multiple independently configured entrances. Invalid input shows an inline error and is not applied. |
| Editor | SVG plan in metres, 0.5 m grid with optional snap, drag to move, corner handle to resize, inspector for exact values, keyboard (Tab to zone, arrows move, Shift+arrows resize, Delete removes, Esc deselects). **Undo / Redo** (toolbar buttons; ⌘Z / Ctrl+Z, and ⌘⇧Z / Ctrl+Shift+Z / Ctrl+Y) cover zone delete, add, move/resize and applied optimizer suggestions (one step each, even a swap of two zones), newest first, and reselect the affected zone. Each is disabled when there is nothing to undo or redo. The shortcuts are ignored inside text fields and while the saved-layouts dialog is open. Escape closes an optimizer preview. Drag is clamped inside the habitat; typed values are not, and are flagged by GEO-01. New zones are auto-placed where every zone keeps an exit route when possible. |
| Zone types | sleep, exercise, hygiene, food, work, medical, storage — each with colour **and** a text code (SLP, EXR, HYG, FOD, WRK, MED, STO). |
| Audit | Runs on "Run habitat audit"; shows a "layout changed" notice when stale. Status, 0–100 score with per-category breakdown, metrics, findings with evidence and a fix. Clicking a finding highlights the affected zones. |
| Evacuation engine (2.0) | Shortest walkable path (Dijkstra on a 0.5 m grid, 8 directions, no corner cutting) from each zone's **door** to the exit, with distance in metres. Routes are drawn blue when clear and amber-dotted when they need a passage narrower than 1 m. Bottleneck cells are hatched amber, doors are white bars, blocked doors are red. An **Evacuation routes** panel lists each zone's distance, walking time and status, plus the longest walk and an indicative group estimate. Recalculated after each completed edit, never during a drag. Full model: [docs/RULE_ENGINE.md](docs/RULE_ENGINE.md#evacuation-engine-orbital-20-phase-1). |
| Optimizer (2.1) | **Habitat Designer › Optimize**, next to *Validation*.
- **Setup:** choose a goal (safety-first, efficient daily walking, compact, balanced) and which changes are allowed (move, door, rotate 90°, swap). *Find improvements* runs in a background worker with a progress bar and Cancel.
- **Suggestions** are grouped as safety repairs, door suggestions and improvements. Each card says what changes, why (rule and assumption), before/after numbers, and what could get worse.
- **Preview** draws the proposal on the plan without changing it. **Apply** re-checks the suggestion on the *current* layout and applies it as one undo step. **Reject** hides it.
- Nothing is applied without a click. If you change the layout by hand, the suggestions become stale and cannot be applied until you run again.
- A comparison table and thumbnails show original / current / all-applied, with each metric labelled *measured* (geometry) or *estimate* (depends on assumed values).
- Zones can be **locked**, and the **daily-trip table** is editable; both are saved with the layout.
- Results are suggested improvements, not optimal or certified layouts. Design: [docs/OPTIMIZATION_DESIGN.md](docs/OPTIMIZATION_DESIGN.md). |
| 3D view (M8) | **2D plan / 3D view** toggle above the plan. The 3D model is generated from the 2D layout (2D stays the editor and source of truth): floor slab, hull with windows and a real exit opening, roof, full-height room walls with real door openings, frames and lintels, ceilings and lights, and deterministic furniture per room type. Six modes (Exterior, Interior, Cutaway, Section, Transparent, Structural), 13 layer toggles, display-only wall height/thickness, quality Low/Medium/High (shadows, ambient occlusion). First-person **walkthrough** with wall collision, and **Walk exit route** along a room's evacuation route. Routes, bottlenecks, audit violations and optimizer previews are drawn on top. Click a room or a piece of furniture to select it everywhere. Camera presets (keys 1–5). Schematic only: no 3D element affects any check. Three.js loads only when 3D is first opened. Design: [docs/3D_DESIGN.md](docs/3D_DESIGN.md). |
| Multi-storey (M9) | **Floors…** next to Undo: add storeys above or below (up to 10), rename them, set elevation, clear height and size, compare two storeys, and add stairs, elevators, emergency ladders and utility shafts (electrical, water, ventilation, communications). Every storey is edited in the same 2D editor (storey selector). Evacuation runs across storeys: upper rooms route to stairs and ladders, then down to the ground-floor exit (elevators and shafts are not escape routes). The audit covers every storey plus consistency checks of floor elevations, footprints and connections (not structural calculations). The 3D view stacks storeys with stairs, lifts, ladders and shafts, with isolate, exploded view, an elevation ruler and cross-storey route following. Older single-floor layouts need no migration. The optimizer stays single-storey. Design: [docs/MULTI_STOREY.md](docs/MULTI_STOREY.md). |
| 3D simulation (M10) | Sliding doors (automatic, all open, all closed; F toggles one while walking), an illustrative structural frame (hull ribs, ring beams, floor beams), lighting presets (Day, Night with helmet lamp, Emergency with red lighting and green routes) and surroundings (Orbit, Lunar surface, Mars surface). The walkthrough now changes storey by stair, ladder or lift (E up, Q down) following the real geometry, with smooth movement and a HUD showing storey, plan position, heading and the distance to the exit along the evacuation model. Large buildings stay responsive: shared materials, per-storey reuse of overlays and evacuation results, automatic furniture detail. Presentation only: nothing here changes a check. Details: [docs/M10_SIMULATION.md](docs/M10_SIMULATION.md). |
| Immersive simulation (M11) | **Door width and emergency state** (normal, self-closing, locked) in the inspector, used by the evacuation model and audit (locked = no route, narrow door = restricted, ACC-01 accessibility warning). Large audits run in a **background worker** (no page freeze). Stairs with **landings and switchbacks**; E/Q follows them. Faster collision (spatial index), crouch, gait by gravity. **Simulation modes**: power failure and a timed **fire drill**; room light switches; a sun slider; real interior lights near the camera, bloom on High, cached shadows. Details: [docs/M11_IMMERSIVE.md](docs/M11_IMMERSIVE.md). |
| Habitat simulation (M12) | **Life support** tab: a transparent, deterministic model of oxygen, CO₂, cabin pressure, temperature, water, power (solar, battery, load shedding) and ventilation, with crew switches, hull breach, power failure and emergency O₂ release, trends, net rates and time to unsafe limits (prototype assumptions, not a certified model). In 3D: life-support units, technical racks and emergency kits are interactive (V) with live status lights, unsafe conditions switch on alarm lighting, a helmet readout and visor, a third-person astronaut (T), terrain with craters or dunes, sky, sun and Earth, and sky reflections. Details: [docs/M12_SIMULATION.md](docs/M12_SIMULATION.md). |
| Missions (M13) | **Mission** tab: create, save, load and duplicate missions (destination, crew, stay, seed, emergency scenario) on a snapshot of the current habitat. Timeline launch → transit → landing → operations; the life-support model runs during operations with pause/resume/restart and speeds up to 1 day/s, saved in the browser and **reproducible** (same seed and actions = same result). Emergencies: hull breach, power failure, oxygen depletion, equipment malfunction, fire and evacuation, each with recovery actions and objectives. Mission control shows simulated crew health (labelled), objectives, alerts, reserves and shortage predictions, trends over the whole mission and an event timeline; the 3D view shows mission events (fire, failed equipment, breach) and the mission status. Details: [docs/M13_MISSIONS.md](docs/M13_MISSIONS.md). |
| Mission operations (M14) | New missions can use the **crew operations model**: individual simulated crew members (role, health, fatigue, activity, room) on a daily schedule (one shift or two groups 2 h apart) whose activity drives O₂ use, CO₂ and heat; repairs take crew time and spare kits (improvised at 3× without); food and scheduled resupply; seeded random equipment failures and fire damage to equipment; a standing order for crew to start repairs themselves. **Decision support**: a 48 h forecast and an advisor that simulates every available action 24 h ahead with the same engine and ranks them by stated rules (a forecast, not a safety decision). **Mission reports** (Markdown/JSON download) and **comparison** of two saved missions. Crew shown in their rooms in 3D; Locate selects a crew member's room. M13 missions run unchanged. Details: [docs/M14_OPERATIONS.md](docs/M14_OPERATIONS.md). |
| Spatial life support (M15) | New missions can use the **room-level atmosphere** (zonal model): O₂, CO₂, pressure, temperature and airborne contaminants per room and per storey's circulation space, exchanged through ventilation ducts (fans), open doors and stairwells, with pressure-driven flow; equipment acts in its room and crew breathe where they are. Room-specific **breach, fire and chemical leak**; **isolate** a room or hatch (contains a leak, starves a fire), **shelter** in a room, evacuation only from rooms with a route; equipment fails when its room overheats. **Logistics**: per-crew consumption, priorities (water, power shedding, rationing) and projected shortages with resupply. **Live forecast** in a worker while the mission runs, never foreseeing random failures or a drill; the advisor adds room actions and explains expected consequences. 3D shows room conditions and ventilation links. M13/M14 missions run unchanged. Details: [docs/M15_SPATIAL.md](docs/M15_SPATIAL.md). |
| Immersive 3D (M16) | The 3D view shows the live simulation physically: **one equipment unit per life-support system** in the room the simulation uses (status light, spinning fan, sparks when failed, repair progress, overheating), an **exterior power system** (solar arrays tracking the sun, battery gauge, radiator), a walkable **airlock** at every exit; **crew figures** in role colours with activity postures that walk between rooms through doors and stairs (spacesuits in the airlock when evacuated), click for status and **Follow**; **smoke, haze, flames, breach venting and airflow particles** scaled by the model's values; V at a unit switches or repairs that system, I at a door isolates the room, the helmet reads the room you stand in. **Earth analog site** surroundings and destination; eased camera presets. Built from primitives, no downloaded assets. Details: [docs/M16_IMMERSIVE3D.md](docs/M16_IMMERSIVE3D.md). |
| Realistic 3D (M17) | **Procedural PBR surfaces** generated in code (wall panels, quilted hull insulation, deck plates, brushed metal, carbon fibre, fabric, regolith, sand, grass) applied with world-space triplanar mapping; **detailed furniture**, per-system **equipment models**, solar arrays with cell texture, battery rack, radiator, **communications antenna**, airlock fittings and **room control panels** showing each room's live status; an **articulated astronaut** (knees, elbows, boots, gloves); **crew route around furniture** and climb stairs; damped third-person camera that stops at walls; **room light controls**; textured terrain with boulders, coloured stars and Milky Way, textured Earth with atmosphere, Moon and Phobos, Martian dust. No downloaded assets, no new dependency. Details: [docs/M17_REALISTIC3D.md](docs/M17_REALISTIC3D.md). |
| Physics (M18) | New room-level missions use **room physics** (prototype model): hull breaches vent through a hole of chosen size by **orifice flow** towards the outside pressure (Moon/orbit vacuum, Mars 0.6 kPa, none at an Earth site); **airlocks** with inner and outer hatches, interlock and pressure equalisation; **equipment heats its own room** (cold plates while thermal control runs); thermal control reaches rooms through the **ventilation ducts**; per-room **ventilation units**. **Experiments** panel: disable/restore ventilation, scrubber, thermal control and power, simulate or seal a breach, cycle an airlock, and watch a room change against a baseline, with the equipment's actual output. 3D **Layers** switch airflow, vents and hatches, breach and leak, smoke and low pressure, and equipment faults; airlocks are tinted too. M13–M15 missions run unchanged. Details: [docs/M18_PHYSICS.md](docs/M18_PHYSICS.md). |
| Stress test (M19) | **Audit & routes → Habitat stress test**: one click runs a hull breach, fire, power failure, O₂ generator failure and chemical leak on the current layout with the mission engine (room-level physics) for 24 simulated hours each, then again with one tested crew response. Shows a habitat resilience score, per-scenario severity, affected rooms (highlighted on the plan), resource impact and recommendations backed by the simulated comparison; per-room scores and the scenario that hurt each room most. Deterministic; prototype assumptions in `src/mission/stressTest.ts`. Details: [docs/M19_STRESS_TEST.md](docs/M19_STRESS_TEST.md). |
| Stress test hardening (M20) | Unmitigated baselines with crew repairs moved into the tested response; power and O₂ failures simulated for 72 h with end conditions, load shedding and projected time to unsafe; the simulation continues after a simulated crew loss (time reported) so room scores follow the physics; **each room type** location mode with a per-location table; results go stale only when something they depend on changes; mobile layout. **Evacuation** in new room-physics missions now takes each person's route time (response, walking, exit queue) during which they stay exposed. Older missions run unchanged. Details: [docs/M20_HARDENING.md](docs/M20_HARDENING.md). |
| Editable thresholds (M21) | **Thresholds** button: view and edit layout rules (volume, sleep and storage area, neighbour and noise distances, passage and exit clearances, walking speed, response time, evacuation target, points per finding), life-support limits (O₂, CO₂, pressure, temperature, battery, water, contaminants) and stress-test settings, with units, defaults, allowed ranges, explanations and what each affects. Invalid combinations cannot be saved; warnings explain consequences. Changes apply to the audit (and its worker), routes, optimizer, life support, new missions (which keep a snapshot) and the stress test; earlier results are marked stale. Saved per browser; defaults reproduce earlier results exactly; older missions keep the defaults. Every value is a labelled prototype assumption. Details: [docs/M21_THRESHOLDS.md](docs/M21_THRESHOLDS.md). |
| Audit report (M22) | **Export PDF / Export Markdown** on the audit card: a report (format 1.0) with audit date, report version, mission and habitat configuration, overall and category scores, a per-room score and risk table, hazards grouped by rule and every finding with evidence and recommended action, evacuation routes and the group estimate, optimizer suggestions with their applied/rejected state, stress-test results, and every threshold used (default or changed). Built from the audit result, the exact audited layout and the thresholds snapshot; later changes mark it stale. PDF written in the browser with built-in fonts (no library, no network). Details: [docs/M22_REPORTS.md](docs/M22_REPORTS.md). |
| Integration hardening (M23) | Cross-system sweep (every emergency × site × mission model, every threshold at its limits, odd layouts) and browser checks of change propagation, storage recovery and layout. Fixed: ACC-01 printed "undefined" for default-width doors; renaming or saving made a valid audit stale; one of two start-up storage warnings was lost. Less work per render on large habitats; the PDF report now draws a plan of every storey coloured by risk. Details: [docs/M23_INTEGRATION.md](docs/M23_INTEGRATION.md). |
| Doors | Each zone has an optional door (side + position along that side) set in the inspector. New zones get a door automatically; zones from older layouts have none and are treated as open on every side (EGR-05). |
| Persistence | localStorage key `orbital.layouts`, schema version 1. Save, open, duplicate, rename, delete. Records that fail validation are not loaded but are **kept**: every save writes them back unchanged under `unloadable`, and a banner says how many there are. A completely unreadable store is copied to `orbital.layouts.unreadable-backup` first. |
| Import / export | Export one or all saved layouts as pretty-printed JSON; import validates the file and only ever adds layouts (id clashes get a new id, name clashes an "(imported)" suffix). See [docs/FILE_FORMAT.md](docs/FILE_FORMAT.md). |
| Compare | Tick two saved layouts: score, status, errors, warnings, floor and volume per crew, zones with an exit route, crew and mission. Better values are marked. |

#### Rules and prototype thresholds

Every number below is a **team-chosen prototype assumption** in `src/domain/assumptions.ts`, not a NASA/ESA or flight-safety requirement. They are also listed in the app under "Prototype assumptions". Since M21 most of them can be changed in the app (**Thresholds**); the values below are the defaults.

| Rule | Severity | Check |
|---|---|---|
| GEO-01 | error | Zone extends outside the habitat boundary. |
| GEO-02 | error | Two zones overlap with positive area (touching edges is fine). |
| AREA-01 | warning / error | Habitat volume ÷ crew below target: 10 m³ (≤ 30 days), 20 m³ (≤ 180 days), 25 m³ (longer). Below 75 % of target is an error. |
| REQ-01 | warning | One or more of the seven zone types is missing. |
| CREW-01 | warning | Total sleep area < crew × 2.5 m². |
| MISSION-01 | warning | Total storage area < crew × days × 0.01 m². |
| ADJ-01 | warning | Conflict pair closer than 1.0 m edge-to-edge: food–hygiene, food–medical. |
| NOISE-01 | warning | Exercise closer than 2.0 m to sleep, work or medical. |
| EGR-01 | error | No route: the zone's door is blocked (faces a wall or another zone), no walkable path reaches the exit, or no exit exists. The reason is stated. |
| EGR-02 | error | Zone intrudes into the 1.5 m keep-clear area in front of an exit. |
| EGR-03 | error | Exit opening narrower than the 1 m passage width. |
| EGR-04 | warning | The zone's only route passes floor narrower than 1 m (a bottleneck); location given and hatched on the plan. |
| EGR-05 | info | Zones without a door; their routes assume access from any side. No score effect. |
| EGR-06 | warning | Indicative group evacuation estimate above 120 s: 30 s response + longest walk at 1.0 m/s + (crew − 1) × 1 s exit queue. |

**Scoring.** Five categories with fixed maxima: bounds & overlap 25, habitable space 20, neighbour conflicts 15, noise 15, egress 25. Each error costs 15 points and each warning 5 within its category, with a floor of 0. Score = sum of categories. Status is **unsafe** if any error exists, **caution** if any warning exists, otherwise **safe**. The status is a prototype heuristic, never a certification.

#### Evacuation model and its limitations

`src/domain/egress.ts` rasterises zones onto a 0.5 m grid. A free cell is **wide** if it lies inside a free 1 m × 1 m block; other free cells are **narrow**. Dijkstra's shortest-path search runs once from the exit cells over the wide cells, then over all free cells. One search from the exit gives every zone's shortest path at once; A* would need a separate search per zone. Each zone's route starts at the free cells just outside its door. If a route exists only in the second search, it is **restricted** (EGR-04). Distances are in metres along the grid path, plus the short legs from the door and to the exit wall. Details and every assumption: [docs/RULE_ENGINE.md](docs/RULE_ENGINE.md#evacuation-engine-orbital-20-phase-1).

Limitations (say these out loud in the demo if asked):
- **Times are indicative, not certified.** "Walk" is one person alone at 1.0 m/s (a theoretical minimum). The group estimate is a simple formula (response + longest walk + exit queue). It is not a crowd-flow simulation, and it ignores where crew are, congestion inside corridors, smoke, darkness, injuries, microgravity, suits and mobility aids.
- **Grid resolution 0.5 m.** Widths are measured in whole cells, so a 0.75 m gap counts as 0.5 m (narrow) and a gap not aligned to the grid can look narrower than it is. The result is conservative. Habitat sizes that are not a multiple of 0.5 m lose the last partial strip.
- **Doors** are 1 m openings on one side of a zone. The route starts at the door, not at the far corner of the zone, and walking inside the zone is not counted. Zones without a door may be left from any side.
- **Zones are solid blocks:** no internal walls, furniture, hatches or multiple floors.
- Door changes in the inspector are not undoable with Cmd+Z (canvas delete, add, move and resize are).
- Multiple entrances may be marked as emergency exits. Routing uses available openings and the traversable module and storey connections.
- **Every narrow cell on a route counts as a bottleneck.** The engine does not model how many people share a corridor.
- If the exit itself is blocked, every zone gets its own EGR-01 error, which drives the egress category to 0.
- Size limits: habitat up to 60 m × 60 m, 200 zones, and 2,000 characters for names and notes. The editor enforces the same limits; the zone palette is disabled at 200 zones.
- Rectangular habitat footprint only. Clear height is used only for volume per crew. (Single-level was a 2.0 limit; multi-storey routing via stairs and ladders was added in M9.)

#### Other known limitations

- **No automated UI interaction tests.** Vitest covers the domain logic, and server-render tests in `src/App.test.tsx` check the app structure. Clicks, keys, preview/apply, undo/redo, tab switching and mobile layout must be checked by hand with [docs/UI_REGRESSION_CHECKLIST.md](docs/UI_REGRESSION_CHECKLIST.md) before UI changes are committed (decision D-020).

- Undo/redo covers zone delete, add, move/resize (canvas drag, arrow keys) and applied optimizer suggestions. Edits typed into the inspector or scenario form (including door, lock and trip-table changes) are not undoable through app undo. Opening, creating or loading a scenario clears both histories. A new edit clears redo.
- Only the bottom-right corner resizes on the canvas. Use the inspector for exact positioning.
- Volume per crew uses the whole habitat volume, not volume minus zone equipment.
- Saved layouts live in this browser profile (localStorage). Use **Export all** to back them up or move them to another machine.
- On touch screens the plan blocks page scrolling so zones can be dragged; scroll using the panels around it.

#### Code map

```text
src/domain/      pure, unit-tested logic (no React)
src/audit/       background audit worker and client (M11)
src/sim/         life-support model, runner hook (M12)
src/mission/     mission engine, storage, runner hook (M13); crew, advisor, report (M14); logistics, live forecast worker (M15)
src/sim/atmosphere.ts  room-level (zonal) atmosphere model (M15)
src/view3d/immersive*.ts  immersive 3D layer: pure descriptions, live input, Three.js objects (M16)
src/view3d/materials.ts   procedural PBR textures and the triplanar shader patch (M17)
src/view3d/models.ts      detailed equipment, exterior, airlock and panel models (M17)
src/view3d/crewNav.ts     crew routing (adaptive grid, A* with reused buffers and a route cache) and third-person camera boom (M17)
  types.ts         data model (metres, top-left origin)
  assumptions.ts   every threshold and weight
  geometry.ts      overlap, gap, bounds
  egress.ts        evacuation engine: grid, doors, Dijkstra, bottlenecks, time estimates
  audit.ts         all rules, scoring, metrics
  validate.ts      scenario validation for loaded data
  sample.ts        demo scenario (3 intentional issues)
src/storage.ts   versioned localStorage repository
src/scenarioOps.ts  new scenario, exit placement, zone auto-placement
src/optimize/     optimizer (built as ORBITAL 2.1) (UI: `src/components/OptimizePanel.tsx`): metrics (evaluate, cost), moves (move/door/rotate/swap),
                 constraints (hard safety gate), search (deterministic, budgeted), explain (recommendations),
                 cache (evaluation cache), protocol/worker/client (Web Worker with cancel + fallback),
                 apply (fresh re-validation before preview/apply, stale detection)
src/design/       Design Intelligence (UI: `src/components/DesignPanel.tsx`, `DesignCharts.tsx`): requirements, transform (envelope, secondary exit,
                 corridor packing), evaluate (unified evaluation + hard constraints), objectives (raw objectives, normalization,
                 weights), pareto, generate (pool + strategies), analysis (recommendation, explanations), protocol/worker/client
src/transfer.ts  JSON export file format and import validation/merge
src/undo.ts      undo entries (inverse operations) and how they are applied
src/view3d/      3D view (M8/M9): coords, cameraPresets, structure + furniture (architecture, pure), storeys (multi-storey assembly, connections), doors, navigation, environment (M10), stairs, simulation (M11), equipment, terrain, astronaut (M12), sceneModel (overlays, pure), modes, walker (pure), applyScene (Three.js), Habitat3DView
src/components/  React UI (canvas, panels, route analysis, OptimizePanel + PlanThumb, saved-layouts dialog)
```

```bash
npm test          # both passes below (no UI interaction tests: see docs/UI_REGRESSION_CHECKLIST.md)
npm run test:unit # 774 functional tests: geometry, rules, evacuation engine, placement, persistence, undo, import/export, reports
npm run test:perf # 27 timing benchmarks, one file at a time (timing checks are unreliable under parallel load)
npm run build     # typecheck + production build
```

## Naming history

HABITERRA was called **ORBITAL** until December 2026. Some names from that time are kept on purpose:

- **Saved data:** the browser storage keys `orbital.layouts`, `orbital.layouts.unreadable-backup` and `orbital.missions`, and the export file format id `"format": "orbital-layouts"`. Renaming them would hide layouts and missions that people already saved, and stop older exported files from importing. New exports are named `habiterra-….json` but keep the same format id.
- **Historical records:** milestone documents M1–M18 (`docs/M*.md`, `docs/3D_DESIGN.md`, `docs/MULTI_STOREY.md`, `docs/OPTIMIZATION_DESIGN.md`, `docs/QA_REPORT_PHASE1.md`), dated test-plan entries, the decision log, and source comments that name a release ("ORBITAL 2.0", "ORBITAL 2.1", "ORBITAL M8") describe work done under the old name and are left as written.
- **Round 1 presentation:** the deck in `presentation/` was submitted as ORBITAL and is kept unchanged.
