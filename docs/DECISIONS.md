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
