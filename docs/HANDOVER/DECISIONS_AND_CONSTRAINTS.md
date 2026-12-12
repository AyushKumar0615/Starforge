# Decisions and constraints

The full decision log is `docs/DECISIONS.md` (D-001 to D-040; D-035 to D-040 cover M19–M23). This file summarises the rules that bind all further work; §3 is the short version of those M19–M23 decisions.

## 1. Hard constraints (from the project owner, apply to every task)
| Constraint | What it means in practice |
|---|---|
| **Zero budget** | No paid APIs, paid hosting, paid datasets or anything with usage charges. Ask the owner before any action that could cost money. |
| **No backend** | Everything runs in the browser. Persistence is `localStorage` plus JSON and report file downloads. Heavy work goes to Web Workers, each with an in-page fallback. |
| **No AI safety scoring** | Every safety number comes from deterministic, unit-tested TypeScript rules and simulations. There is no chatbot and no AI-generated assessment. |
| **No certification claims** | Every threshold is a labelled, configurable **prototype assumption**. Never write "certified", "compliant", "flight-ready" or "NASA/ESA standard". Reports carry the footer "prototype assessment, not a certification". |
| **Don't fabricate** | No invented test results, benchmarks, user research or capabilities. Report failures with their output. |
| **Git** | **Do not commit, push or deploy without the owner's explicit approval in that conversation.** Never force-push or rewrite history. Commits are authored as the owner (the configured git user, "Ayush Kumar") **with no Claude/AI Co-Authored-By trailer** (owner instruction). |
| **Preserve features** | No unnecessary rewrites or architecture changes. Fix locally, keep existing conventions, keep old saved data loadable. |
| **Deterministic** | The same layout, seed and actions give the same results. Don't add `Math.random()` or wall-clock time to engine results. Seeded PRNGs are in `src/optimize/prng.ts` and the mission engine. |
| **Private data** | Never send the owner's personal details (name, email, project) to outside services. |
| **No demo work yet** | The owner said: do not prepare the final demo until development is complete. |

## 2. Long-standing technical decisions (details in `docs/DECISIONS.md`)
- **Stack:** React 19, TypeScript, Vite 6, plain CSS, Three.js, Vitest. No UI test library; components are tested with `react-dom/server` `renderToString` (D-020).
- **Pure domain core:** the domain core under `src/domain`, `src/optimize`, `src/sim`, `src/mission`, `src/report` and `src/thresholds.ts` has no React. The UI only renders and dispatches actions.
- **One coordinate system:** metres, top-left origin, a 0.5 m grid. The screen↔metres conversion is in one place (`HabitatCanvas`). The 3D view maps metres via `src/view3d/coords.ts`.
- **Single source of truth:** one `HabitatScenario` in `App` state. 2D, 3D, audit, routes, optimizer, missions, stress test and reports all derive from it.
- **Versioned storage:** stored data is versioned. Records that can't be read are never deleted: a copy is kept under `<key>.unreadable-backup` and a warning is shown (D-012).
- **Exactly one exit** on the ground storey (D-013). Multi-storey routes go through stairs and ladders, never lifts or shafts (D-024).
- **Optimizer:** deterministic local search with safety rules as hard limits; single-storey only. It runs in a worker with cancellation and a bounded evaluation cache (D-017–D-019).
- **M18 physics:** added inside the existing zonal engine behind a mission flag; older missions run unchanged (D-034).

## 3. Decisions made in M19–M23 (not yet in `docs/DECISIONS.md`)
| # | Decision | Why |
|---|---|---|
| M19 | The stress test reuses the real mission engine (`createMission`/`advanceMission`) for five emergencies, comparing no response with a tested crew response. Scores are labelled heuristics. | Uses the same engine as missions, so no second physics model is invented. |
| M20 | Each emergency has its own scenario window (24 h or 72 h for slow ones); room modes (automatic, per room type, chosen room); `continueAfterLoss` and `evacTransit` mission flags. | Hardening of M19 findings (see `docs/M20_HARDENING.md`). |
| M21 | Thresholds live in `src/thresholds.ts` and are stored per browser (`orbital.thresholds`, schema 1). The converters `toAssumptions` / `toLifeLimits` / `toStressConfig` **return the original constant objects at defaults**. | Results stay bit-identical until a user edits a value. |
| M21 | A mission snapshots the `limits` and `evacuation` thresholds it was created with. | Reloaded missions reproduce exactly, even if thresholds change later. |
| M22 | The audit report is a pure document model (`src/report/auditReport.ts`), rendered to Markdown and to PDF by a **hand-written PDF 1.4 writer** using the built-in fonts Helvetica and Helvetica-Bold. | Works offline, adds no dependency, gives deterministic bytes. Trade-off: Western European text only, and the PDF isn't tagged. |
| M22 | The report is built from the **audit result, the exact layout JSON it ran on and the threshold snapshot at audit time**, never from the current editor state. | The exported data matches the audit; later edits only mark it stale. |
| M22 | Room score = 100 − (points per error × errors) − (points per warning × warnings), counting only findings that name the room (minimum 0). Risk is Unsafe if the room has any error, Caution if any warning, otherwise Safe. | A transparent summary of audit findings, labelled as derived. |
| M23 | Audit staleness compares `auditInputKey` (crew, mission length, habitat, exits, zones, building), not the whole JSON. | Renaming or saving must not invalidate a valid audit. |
| M23 | Timing assertions are in `[perf]` tests (`perfIt` from `src/testing/perf.ts`). They run only in `npm run test:perf`, one file at a time, using best-of-N or interleaved measurements. | Timing checks failed under parallel CPU load. Functional tests no longer depend on timing. |
| M23 | The optimizer's *stale* key (`layoutKey`) covers the whole building; the evaluation *cache* key (`evaluationKey`) stays single-storey. | The two answer different questions: the cache must not throw away valid single-storey work, while staleness has to notice any change the user could see. |
| M23 | Stress-test results are saved beside layouts (`orbital.results`, schema 1, keyed by layout id plus its `stressKey`); optimizer runs are not saved. | Additive, so old layouts and the export format are untouched. A restorable optimizer run would mean storing megabytes of evaluations, and storing only its report summary would show a report section the panel cannot display. |

## 4. Things a new contributor must not do
- Don't add a backend, a paid service, telemetry, an AI or LLM call, or a new runtime dependency for a few lines of code.
- Don't lower any threshold, test assertion or benchmark limit to make a test pass. Find the cause.
- Don't edit `src/domain/assumptions.ts` defaults casually; the defaults are mirrored in `DEFAULT_THRESHOLDS` and tests rely on bit-identical results at defaults.
- Don't remove the `.unreadable-backup` recovery or the schema versions.
- Don't commit `CLAUDE.md`, `START_HERE_FOR_CLAUDE.md` or `.claude/`; they are deliberately git-ignored.
