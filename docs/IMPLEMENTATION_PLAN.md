# 24-Hour Implementation Plan

This is a priority order, not a promise that every stretch feature will fit. Keep a working build after every milestone.

## Phase 0 — Repository reconnaissance (30 min)
- Inspect existing files, package scripts, dependencies, and current app.
- Preserve working code.
- Read [README.md](../README.md), [PROJECT_REQUIREMENTS.md](PROJECT_REQUIREMENTS.md) and this plan.
- Write a short implementation checklist.

## Phase 1 — App foundation (1–2 hours)
- Set up React + TypeScript + Vite if needed.
- Create application shell and responsive mission-control layout.
- Add typed domain models and sample scenario.
- Confirm dev server and production build.

## Phase 2 — Scenario and editor (4–5 hours)
- Scenario form: crew size, mission days, habitat dimensions, exit.
- Grid canvas and habitat boundary.
- Add all seven zone types.
- Select, drag, resize, delete, snap-to-grid.
- Confirm logical units and coordinate transforms.

## Phase 3 — Rule engine (3–4 hours)
- Bounds and overlap rules.
- Area / area-per-person metrics.
- Adjacency and noise heuristics.
- Egress reachability / obstruction.
- Crew- and mission-dependent prototype thresholds.
- Unit tests for normal, boundary, and failure cases.

## Phase 4 — Results and improvement loop (2–3 hours)
- Severity and findings panel.
- Transparent score breakdown.
- Recommendations tied to rule IDs and actual findings.
- Re-run audit after edits.

## Phase 5 — Save and compare (1–2 hours)
- Versioned localStorage repository.
- Save/load/rename/delete.
- Compare two saved layouts.

## Phase 6 — Polish and demo (3–4 hours)
- Empty states, error states, helpful tooltips.
- Sample scenario with intentional violations.
- Responsive check at 1366×768.
- Accessibility and keyboard basics.
- Test complete demo flow.
- Run tests and production build.

## Phase 7 — Optional stretch (remaining time only)
Choose at most one:
- Export PNG/JSON.
- Simple 3D preview.
- Auto-layout suggestions using deterministic optimization.

## Time protection rules
- If editor interactions are not working by the midpoint, stop adding features and finish them.
- If egress graph complexity threatens delivery, implement a clearly labelled grid-based simplified route model.
- Do not add an LLM, login, cloud database, or elaborate 3D before MVP is complete.
