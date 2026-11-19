# ORBITAL — Intelligent Space Habitat Designer

**StarForge 2026 · Software Track · SW-4: Habitat Layout Creator**

ORBITAL is an interactive space-habitat planning tool. Users define a mission, choose a habitat footprint, arrange functional zones, and receive deterministic checks for space allocation, adjacency conflicts, noise separation, and emergency egress.

The goal for the 24-hour StarForge hackathon is a polished, reliable prototype with a clear end-to-end demonstration.

## Core workflow

1. Create a habitat scenario (crew size, mission duration, footprint).
2. Place and resize functional zones: sleep, exercise, hygiene, food, work, medical, and storage.
3. Run the layout auditor.
4. Inspect violations, warnings, score breakdown, and suggested improvements.
5. View an emergency egress route.
6. Save and compare layouts.

## MVP priorities

- Working 2D layout editor with drag, resize, select, and delete.
- Configurable mission inputs.
- Deterministic rule engine with explainable results.
- Visible safe / caution / unsafe status.
- Layout score with a transparent breakdown.
- Emergency exit route visualization.
- Save/load locally and compare two layouts.
- Responsive, presentation-ready interface.

3D rendering, generative AI, authentication, cloud collaboration, and external APIs are stretch goals only. Do not sacrifice core reliability for them.

## Recommended stack

- React + TypeScript + Vite
- Tailwind CSS for styling
- Zustand or React state for editor state (choose one; avoid unnecessary state libraries)
- SVG or HTML/CSS-based 2D editor for the MVP
- Vitest + React Testing Library for tests
- Browser localStorage for persistence

Use free, local-first tools. Do not add paid APIs, subscriptions, hosted services, or usage-based services. Do not incur costs or create external accounts.

## Getting started

```bash
npm install
npm run dev
```

If the project is not scaffolded yet:

```bash
npm create vite@latest . -- --template react-ts
npm install
```

Then add the dependencies actually needed. Keep the dependency list small.

## Documentation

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

## Important engineering disclaimer

ORBITAL is a hackathon prototype, not a certified spacecraft design, human-factors, fire-safety, or life-support engineering system. All thresholds and scoring weights must be explicitly labelled as prototype assumptions and configurable. Never present a generated score as proof of real-world safety or mission certification.

## Project status (implemented MVP)

All MVP acceptance criteria in `docs/PROJECT_REQUIREMENTS.md` §5 are met and were checked in the browser (see `docs/TEST_PLAN.md`, "Last verified run").

| Area | What exists |
|---|---|
| Scenario | Name, crew (integer ≥ 1), mission days, rectangular habitat width/length/clear height, one exit (wall, centre, width). Invalid input shows an inline error and is not applied. |
| Editor | SVG plan in metres, 0.5 m grid with optional snap, drag to move, corner handle to resize, inspector for exact values, keyboard (Tab to zone, arrows move, Shift+arrows resize, Delete removes, Esc deselects). **Undo** (toolbar button, ⌘Z / Ctrl+Z) reverses zone delete, add and move/resize, newest first, and reselects the affected zone; it is disabled when there is nothing to undo, and the shortcut is ignored inside text fields and while the saved-layouts dialog is open. Drag is clamped inside the habitat; typed values are not, and are flagged by GEO-01. New zones are auto-placed where every zone keeps an exit route when possible. |
| Zone types | sleep, exercise, hygiene, food, work, medical, storage — each with colour **and** a text code (SLP, EXR, HYG, FOD, WRK, MED, STO). |
| Audit | Runs on "Run habitat audit"; shows a "layout changed" notice when stale. Status, 0–100 score with per-category breakdown, metrics, findings with evidence and a fix. Clicking a finding highlights the affected zones. |
| Egress | Route overlay from every zone to the exit, recalculated after each completed edit (drag release, key press, typed value) and hidden while a drag is in progress; "NO ROUTE" marker on unreachable zones; hatched exit keep-clear area. |
| Persistence | localStorage key `orbital.layouts`, schema version 1. Save, open, duplicate, rename, delete. Records that fail validation are not loaded but are **kept**: every save writes them back unchanged under `unloadable`, and a banner says how many there are. A completely unreadable store is copied to `orbital.layouts.unreadable-backup` first. |
| Import / export | Export one or all saved layouts as pretty-printed JSON; import validates the file and only ever adds layouts (id clashes get a new id, name clashes an "(imported)" suffix). See [docs/FILE_FORMAT.md](docs/FILE_FORMAT.md). |
| Compare | Tick two saved layouts: score, status, errors, warnings, floor and volume per crew, zones with an exit route, crew and mission. Better values are marked. |

### Rules and prototype thresholds

Every number below is a **team-chosen prototype assumption** in `src/domain/assumptions.ts`, not a NASA/ESA or flight-safety requirement. They are also listed in the app under "Prototype assumptions".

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
| EGR-01 | error | Zone has no 1 m-wide route to an exit (or no exit exists). |
| EGR-02 | error | Zone intrudes into the 1.5 m keep-clear area in front of an exit. |
| EGR-03 | error | Exit opening narrower than the 1 m passage width. |

**Scoring.** Five categories with fixed maxima: bounds & overlap 25, habitable space 20, neighbour conflicts 15, noise 15, egress 25. Each error costs 15 points and each warning 5 within its category, with a floor of 0. Score = sum of categories. Status is **unsafe** if any error exists, **caution** if any warning exists, otherwise **safe**. The status is a prototype heuristic, never a certification.

### Emergency route model and its limitations

`src/domain/egress.ts` models a crew member as a 1 m × 1 m square moving in 0.5 m steps (no diagonals) across floor not covered by any zone. A breadth-first search starts from every free square that touches the exit opening. A zone is reachable if a reached square shares an edge with it. The drawn route is the shortest such path, from the zone centre to the exit.

Limitations (say these out loud in the demo if asked):
- Zones are solid blocks enterable from **any side**: no doors, internal walls, furniture, or hatches.
- Passage width is checked only on the 0.5 m grid. A 1 m gap that is not aligned to the grid, for example x = 2.25 to 3.25 when snap is off, is treated as blocked, which is the conservative result.
- Route length, travel time, smoke, lighting, crew mobility, and the number of people evacuating at once are **not** modelled. Only "is there a path" is checked.
- Exactly one exit per layout. The rule engine could handle several, but the editor edits one, so validation requires exactly one.
- Size limits: habitat up to 60 m × 60 m, 200 zones, and 2,000 characters for names and notes. The editor enforces the same limits; the zone palette is disabled at 200 zones.
- Rectangular, single-level habitat only. Clear height is used only for volume per crew.
- If an exit is blocked, every zone gets its own EGR-01 error, which drives the egress category to 0.

### Other known limitations

- Undo covers zone delete, add, and move/resize (canvas drag, arrow keys). Edits typed into the inspector or scenario form are not undoable through app undo, and there is no redo. Opening, creating or loading a scenario clears the undo history.
- Only the bottom-right corner resizes on the canvas. Use the inspector for exact positioning.
- Volume per crew uses the whole habitat volume, not volume minus zone equipment.
- Saved layouts live in this browser profile (localStorage). Use **Export all** to back them up or move them to another machine.
- On touch screens the plan blocks page scrolling so zones can be dragged; scroll using the panels around it.

### Code map

```text
src/domain/      pure, unit-tested logic (no React)
  types.ts         data model (metres, top-left origin)
  assumptions.ts   every threshold and weight
  geometry.ts      overlap, gap, bounds
  egress.ts        route model
  audit.ts         all rules, scoring, metrics
  validate.ts      scenario validation for loaded data
  sample.ts        demo scenario (3 intentional issues)
src/storage.ts   versioned localStorage repository
src/scenarioOps.ts  new scenario, exit placement, zone auto-placement
src/transfer.ts  JSON export file format and import validation/merge
src/undo.ts      undo entries (inverse operations) and how they are applied
src/components/  React UI (canvas, panels, saved-layouts dialog)
```

```bash
npm test        # 45 unit tests: geometry, rules, placement, persistence, undo, import/export, performance
npm run build   # typecheck + production build
```
