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
