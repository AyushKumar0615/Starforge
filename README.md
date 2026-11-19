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

## Important engineering disclaimer

ORBITAL is a hackathon prototype, not a certified spacecraft design, human-factors, fire-safety, or life-support engineering system. All thresholds and scoring weights must be explicitly labelled as prototype assumptions and configurable. Never present a generated score as proof of real-world safety or mission certification.

## Project status

MVP implemented: scenario setup, 2D SVG editor (drag, corner-resize, keyboard move/resize/delete, snap), rule engine (GEO-01/02, AREA-01, REQ-01, CREW-01, MISSION-01, ADJ-01, NOISE-01, EGR-01/02), score breakdown, egress route overlay, localStorage save/open/duplicate/rename/delete, and two-layout comparison. All thresholds live in `src/domain/assumptions.ts`.

```bash
npm test        # domain + persistence unit tests
npm run build   # typecheck + production build
```
