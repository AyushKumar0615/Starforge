# M24 — Shared Safety Architecture Design

**Status: design proposal. No application file was changed, no branch was merged, nothing was
committed, pushed or deployed.** This document is the deliverable; it is the plan to be approved
before any code moves.

Every threshold named here is a **prototype assumption chosen by the team**. Nothing in this
document is derived from, or claims compliance with, a NASA, ESA or other flight-safety standard.

---

## 0. The two branches as they stand

| | local `main` | `origin/main` |
|---|---|---|
| Head | `7ea0446` | `08eb306` |
| Commits since merge base `4d5144e` | 1 (M19–M23) | **4** (Mohit Soni, all today) |
| Files changed vs base | 68 | **62** (+3,889 / −312) |
| Divergence | `main...origin/main` = **ahead 1, behind 4** | |

> **`origin/main` moved after the pre-M24 divergence analysis.** That analysis saw two commits
> (`9c97a5f`, `c8a62a2`). There are now four: `ea9c832` "New" and `08eb306` "New mission control"
> landed at 14:58 and 15:21. The newest commit adds a whole mission-control surface plus
> `sim/emergencyDrill.ts`, `sim/crewEvacuation.ts`, `mission/readiness.ts`,
> `mission/scenarioAnalysis.ts`, `mission/controlTelemetry.ts`, `mission/controlDiagnostics.ts` and
> `view3d/drillOverlay.ts`. **Those files overlap our stress test far more than `resilience.ts`
> alone did**, so the agreed three-way split needs one amendment (§1.4). Re-run `git fetch` before
> acting on any file list in this document; Mohit may still be working.

### What each side owns today

**`origin/main` (safety and scenario side)**

| File | Lines | Job |
|---|---|---|
| `domain/resilience.ts` | 172 | Degrade a layout for one emergency, re-audit it, emit `RES-01..03` |
| `sim/pressureSafety.ts` | 104 | Pressure-boundary graph, pressure zones, `PRE-01..03`, breach `pressureLoss` |
| `domain/structuralSafety.ts` | 82 | Floor loading, load eccentricity, supports, junctions — `STR-09..14` |
| `sim/emergencyDrill.ts` | 94 | Interactive, step-by-step drill over one emergency |
| `sim/crewEvacuation.ts` | 89 | Queued evacuation with gates and bottlenecks |
| `mission/readiness.ts` | 92 | Roll findings + readings + mission state into 10 subsystems |
| `mission/scenarioAnalysis.ts` | 34 | 8 fixed mission comparison cases |
| `domain/modules.ts`, `domain/moduleEgress.ts`, `domain/envelope.ts`, `domain/volume.ts`, `optimize/moduleContext.ts` | 377 | Multi-module habitats, cylinders, volume accounting |

**local `main` (repeatability and reporting side)**

| File | Lines | Job |
|---|---|---|
| `mission/stressTest.ts` | 252 | 5 emergency kinds × N rooms, time-stepped, scored, deterministic |
| `thresholds.ts` | 189 | One editable place for every limit, validated, persisted, converted |
| `report/auditReport.ts` + `markdown.ts` + `pdf.ts` | 389 | Markdown and offline PDF reports |
| `testing/perf.ts` | — | Benchmark harness (`[perf]`, `ORBITAL_PERF=1`) |

Rule IDs: local has 22 (`GEO-01` … `STR-08`). Remote adds **17**: `EGR-07`, `EGR-08`, `MOD-01..03`,
`PRE-01..03`, `RES-01..03`, `STR-09..14`. Merged total: 39.

### 1.4 Amendment to the agreed split

The agreed architecture was:

- `resilience.ts` — emergency scenario orchestration, impact comparison, recovery recommendations
- `stressTests.ts` — repeatable stress-test suites, regression testing, aggregate reporting
- existing domain/simulation engines — single source of truth for safety and physics

That split still holds, but the newest remote commit added **three more systems that each do a piece
of one of those two jobs**:

| New remote file | Which agreed box it belongs in | Why |
|---|---|---|
| `sim/emergencyDrill.ts` | `resilience` (interactive mode) | It is `emergencyLayout` + a manual time step. It is orchestration, not an engine. |
| `mission/scenarioAnalysis.ts` | `stressTests` (comparison suite) | 8 fixed cases run headless and compared — that is a suite. |
| `mission/readiness.ts` | **neither — a fourth box: presentation** | It only classifies and rolls up findings others produced. It must not compute. |

So the architecture is **three engines plus one roll-up**, and this document uses that shape:

```
engines (compute)  ->  resilience (orchestrate one event)  ->  readiness (roll up)
                   ->  stressTests (orchestrate many events, score, aggregate)
```

Our local file is `src/mission/stressTest.ts` (singular). The agreed name is `stressTests.ts`.
**Recommendation: keep `stressTest.ts`.** Renaming touches 11 import sites, the perf config and
three docs for no behaviour change, and `git` will show it as a delete + add on a branch that is
already 4 commits behind. Not worth it.

---

## 1. `resilience.ts` vs `stressTest.ts`, side by side

They are **not two implementations of one thing**. They are two halves of one thing, and each half
is missing what the other has.

| | `domain/resilience.ts` (remote) | `mission/stressTest.ts` (local) |
|---|---|---|
| Input | one `Emergency` (module, zone, door index, passage, exit) | one `StressKind` (5 kinds) + room-selection mode |
| Granularity | module / passage / individual door / individual exit | whole room, by zone type |
| Method | **mutate the layout, then re-audit it** | **drive the mission engine forward in time** |
| Time | one window (`a.safety.eventMinutes` = 15 min, `powerHours` = 24 h) | 24 h (fast) or 72 h (slow), sampled every 10 min |
| Output | changed findings, lost routes, alternatives, affected modules, pressure rows | per-room score + status, scenario score, impact, response comparison, recommendations |
| Repeatable | yes, but one event per call, no aggregate | yes, whole suite, aggregate score, stale-key |
| Configurable | `a.safety.*` only (code-level) | fully, through the Thresholds panel |
| Reported | not in any report | Markdown + PDF |
| Scored | `overallStatus` only (pass/caution/fail) | 0–100, weighted, with ratings |

**The complementary gap, stated plainly:**

- `resilience.ts` can express emergencies our stress test cannot: *this* door failed, *that* passage
  closed, *this* module is isolated, *that* exit is unavailable. Our stress test only knows "an
  emergency happened in room X".
- `stressTest.ts` can do things `resilience.ts` cannot: run the whole set, score it, compare a
  response against doing nothing, carry the result into a report, and tell the user when the result
  is stale.

That is the integration: **`resilience.emergencyLayout` becomes the way a stress scenario describes
what broke; the stress test stays the thing that runs it, scores it and reports it.**

---

## 2. Calculation → authoritative engine

The rule for every row below: **exactly one engine computes it; everyone else calls that engine.**
"Authoritative" means the engine that owns the physics or geometry, not the one that happens to be
convenient.

| Calculation | Authoritative engine | Who must stop computing it |
|---|---|---|
| Floor area, internal volume, cylinder geometry | `domain/envelope.ts` (`floorArea`, `internalVolume`, `contains`) | `audit.ts` (fixed on remote), `lifeSupport.habitatOf` (fixed on remote) |
| Per-storey gross / occupied / excluded / accessible volume | `domain/volume.ts` (`storeyVolumes`) | `audit.ts` AREA-01, `lifeSupport.habitatOf` |
| Walkable grid, shortest route, narrow cells | `domain/egress.ts` (`buildGrid`, `shortestPaths`) | nothing else may build a grid |
| Per-floor routes and chains | `domain/buildingEgress.ts` (`analyseBuildingEgress`) | — |
| Cross-module routes | `domain/moduleEgress.ts` (`analyseModuleEgress`) | — |
| **Evacuation time for one person** | `domain/egress.ts` → `Route.timeS` | `crewEvacuation.planEvacuation` partly re-derives it (see D-4) |
| **Group evacuation time** | **undecided — three implementations (D-4)** | two of the three must go |
| Exit keep-clear area | `domain/egress.ts` (`exitClearance`) | — |
| Module connectivity graph | `domain/modules.ts` (`moduleGraph`) | — |
| Junction geometry | `domain/modules.ts` (`connectionGeometry`) | — |
| Floor loading, eccentricity, supports | `domain/structuralSafety.ts` | — |
| Air node network, link flow, hatch state | `sim/atmosphere.ts` (`buildNetwork`, `linkFlow`, `nodeValues`) | — |
| Pressure boundaries and pressure zones | `sim/pressureSafety.ts` (`pressureSafety`) | — |
| **Pressure loss from a breach** | `sim/lifeSupport.advance` with `events.breach` | **two callers model it differently (D-1)** |
| Life-support state over time | `sim/lifeSupport.ts` (`step`, `advance`) | — |
| Reading status vs limits | `sim/lifeSupport.ts` (`readings`, `LifeLimits`) | **`resilience` and `emergencyDrill` compare raw values to `a.safety.*` instead (D-2, D-3)** |
| Fire heat / smoke / O₂ burn | `sim/atmosphere.addFireProducts` + `MISSION.fire` | `a.drill.*` holds a **second** fire model (D-5) |
| Load shedding, battery depletion | `sim/lifeSupport.ts` | — |
| Crew health, fatigue, transit, stranding | `mission/mission.ts` | — |
| Audit findings and category scores | `domain/audit.ts` (`audit`, `scoreFindings`, `overallStatus`) | — |
| Multi-storey / multi-module audit | `domain/buildingAudit.ts` (`auditBuilding`) | — |
| **Severity → overall status** | `domain/audit.ts` (`overallStatus`) | **four vocabularies exist (D-7)** |

---

## 3. Duplicate-calculation inventory

Nine duplications. **D-1 … D-5 are two engines computing the same physical quantity from two
different constants** — the ones that will embarrass us in a demo, because two panels will state two
different numbers for the same habitat. D-6 … D-9 are structural.

### D-1 — Breach pressure loss, modelled twice

- `sim/pressureSafety.pressureLoss` (remote): seals module boundaries, runs `advance` for
  `a.safety.eventMinutes` = **15 min**, reports per-room `lossKPa`, flags any room above
  `a.safety.pressureExposureKPa` = **1 kPa**.
- `mission/stressTest` `"breach"` (local): runs the mission engine for
  `STRESS.windowH` = **24 h**, reports per-room `min.pressure`, flags a room when it crosses
  `LifeLimits.pressure.caution` / `.unsafe` (**≈ 90 / 70 kPa**).

Same underlying `advance()`, two windows, two severity rules. A 2 kPa loss is an **error** to one
system and **nominal** to the other.

**Fix:** `pressureLoss` keeps ownership of "what the pressures are". The stress test calls it for
the breach scenario's initial condition instead of starting its own breach, and both read severity
from `LifeLimits`. `pressureExposureKPa` stays, renamed to what it actually is: a **detection**
threshold for "this compartment is connected to the breach", not a safety limit.

### D-2 — Smoke exposure, two limits

- `resilience` fire branch and `emergencyDrill`: `nodeValues(...).tox >= a.safety.smokeExposureMgM3`
  = **1 mg/m³**.
- `stressTest` fire scenario: room status from `LifeLimits.tox.caution` / `.unsafe`, **editable in
  the Thresholds panel**.

**Fix:** delete `a.safety.smokeExposureMgM3`; both read `LifeLimits.tox`. One number, already
editable, already reported.

### D-3 — Power failure, two durations and two "what is down" calculations

- `resilience` `"power"`: `advance(..., a.safety.powerHours * 3600)` = **24 h**, then
  `SYSTEMS.filter(k => !isRunning(end, k))`.
- `stressTest` `"power"`: mission over `STRESS.slowWindowH` = **72 h**, reports
  `impact.shed` (load shedding) and `projectedH` (time to the unsafe limit).

`isRunning` and `shed` are not the same list: a system can be shed but not failed.

**Fix:** one duration (`slowWindowH`, editable) and one list. `unavailableSystems` is
`failed ∪ shed`, computed once in `sim/lifeSupport.ts` as `unavailable(ls)`.

### D-4 — Evacuation timing, three models

| Model | Walking speed | Response delay | Queue |
|---|---|---|---|
| `domain/egress` → `Route.timeS`, EGR-06 | `a.walkingSpeed` = 1.0 m/s | `a.responseTime` = **30 s** | `(crew − 1) × a.exitHeadway` (1 s) |
| `sim/crewEvacuation.planEvacuation` (remote) | `a.drill.walkingMps` = 1 m/s | `a.drill.responseS` = **10 s** | per-gate: `passagePeoplePerS` 0.65, `exitPeoplePerS` 1 |
| `mission` evac transit / `stressTest` evacuation | snapshot of `a.responseTime`/`exitHeadway`/`walkingSpeed` | 30 s | mission's own headway |

`planEvacuation` partly re-derives `Route.timeS`
(`max(d/drill.walkingMps, timeS − d/a.walkingSpeed + d/drill.walkingMps)`) — careful work, but it
exists only because there are two speeds.

**Fix:** `a.drill.walkingMps` and `a.drill.responseS` are deleted; `planEvacuation` reads
`a.walkingSpeed` and `a.responseTime`. Its gate model is **kept** — it is strictly better than
`(crew − 1) × exitHeadway` — and `exitPeoplePerS` replaces `exitHeadway` as the single queue
constant (`exitHeadway = 1 / exitPeoplePerS`, so the default is unchanged at 1 s/person).
`planEvacuation` becomes the one group-evacuation calculation; EGR-06 and the stress test call it.

### D-5 — Fire products, two models

`MISSION.fire` (mission engine) and `a.drill.{fireHeatW, smokeMgS, fireO2KgH, fireGrowthS}`.
`emergencyDrill` already mixes them: it takes `co2KgPerKgO2` from `MISSION.fire` and everything else
from `a.drill`.

**Fix:** one fire model in `sim/atmosphere.ts`. `a.drill.fireGrowthS` (ramp) and
`extinguishO2KPa` are genuinely new behaviour and stay; the heat/smoke/O₂ rates move into
`MISSION.fire`. The drill's `fireO2KgH: 5.4961832061` is a converted `MISSION.fire` value — the
ten-decimal literal is the tell. Deriving it removes the drift.

### D-6 — Two emergency-layout mechanisms

`resilience.emergencyLayout` degrades the layout (disable exits, fail doors, close passages, isolate
modules). `stressTest` instead passes `emergency: { kind, atHour, zoneId }` into `createMission` and
lets the mission engine degrade things internally.

**Fix:** `emergencyLayout` is the only place a layout is degraded. The mission engine keeps its
internal emergency for *physics onset* (when the breach opens, when the fire starts); the *layout*
consequences come from `emergencyLayout`. This is also the feature win in §6.

### D-7 — Four status vocabularies

| Source | Values |
|---|---|
| `domain/audit.overallStatus` | `safe` \| `caution` \| `unsafe` |
| `sim/lifeSupport.Status` | `nominal` \| `caution` \| `unsafe` |
| `stressTest.RATING_LABEL` | `Resilient` \| `Degraded` \| `Fragile` |
| `mission/readiness` | `NOT READY` \| `READY WITH WARNINGS` \| `READY` \| `AWAITING AUDIT`, and per subsystem `critical` \| `warning` \| `nominal` \| `unknown` |

**Fix:** one 3-value type, four display mappings. See `SafetyStatus` in §4.

### D-8 — Two finding taxonomies, one of them unscored

`Finding.category` (`geometry`…`structure`) is what `scoreFindings` uses.
`Finding.safetyCategory` (`Structural Integrity`…`Life Support`) is new, parallel, and **not
scored**.

**This has a real consequence that needs a decision, not just a refactor.** Every `STR-09..14`,
`PRE-01..03` and `RES-01..03` finding sets `category: "structure"`, and
`ASSUMPTIONS.categoryMax.structure` is **0**. So:

> A pressure-integrity **error** sets `overallStatus` to `unsafe` and costs **0 points**. The audit
> can report score 100 and status UNSAFE at the same time.

That is exactly the "misleading success state" CLAUDE.md #9 forbids. Options:

1. Give `structure` a non-zero `categoryMax` — changes every existing score, breaks saved
   comparisons and three docs.
2. Add scored categories `pressure` and `resilience` — new numbers, same problem for `structure`.
3. **Recommended:** leave the scores alone and make the UI/report state it: when any finding is in
   an unscored category, the score is shown as `100 (unscored findings present)` and the status
   banner wins. Smallest change, no renumbering, no false precision.

### D-9 — Stale-key omissions (a merge-introduced bug, not a duplication)

Three keys list the fields a result depends on, and **none of them knows about modules**:

| Key | Covers | Missing after merge |
|---|---|---|
| `audit.auditInputKey` | `crewSize, missionDurationDays, habitat, exits, zones, building` | `modules`, `moduleConnections`, `coreIsolated` |
| `stressTest.stressKey` | `crewSize, habitat, exits, zones, building` + options | same three |
| `optimize/cache.evaluationKey` | `crewSize, missionDurationDays, habitat, exits, zones, dailyTrips` | same three, **plus `optimizationContext`** |

Consequence: add a module, fail a passage or isolate the core, and the audit, the stress result and
the optimizer cache all **silently keep the old answer** and do not mark themselves stale. The
optimizer one is worse: `optimizationFloor` produces several scenarios that differ only in
`optimizationContext`, so two different modules' floors **collide on the same cache key**.

`equipmentKg`, `crewExcluded`, `additionalDoors`, `supports` and `wallThickness` are already covered,
because they live inside `zones` and `habitat`.

**Fix:** one shared `layoutKey(s)` in `domain/building.ts`; all three keys build on it. ~10 lines.
This is step 2 of the integration sequence and must land before anything is demonstrated.

---

## 4. Shared contracts

New file `src/safety/contracts.ts` — **types and mappings only, no computation**, so nothing can
import it for a calculation.

```ts
// src/safety/contracts.ts
import type { Assumptions } from "../domain/assumptions";
import type { AuditResult, Finding, HabitatScenario, SafetyCategory } from "../domain/types";
import type { LifeLimits, Status, SystemKey } from "../sim/lifeSupport";
import type { Emergency } from "./resilience";

// ── 1. Status ────────────────────────────────────────────────────────────────
// One three-value scale. Every panel maps it to its own words; nobody invents a fourth scale.
export type SafetyStatus = "nominal" | "caution" | "unsafe";

export const AUDIT_WORD:     Record<SafetyStatus, string> = { nominal: "SAFE",      caution: "CAUTION",  unsafe: "UNSAFE" };
export const RATING_WORD:    Record<SafetyStatus, string> = { nominal: "Resilient", caution: "Degraded", unsafe: "Fragile" };
export const READINESS_WORD: Record<SafetyStatus, string> = { nominal: "READY",     caution: "READY WITH WARNINGS", unsafe: "NOT READY" };

export const worst = (xs: SafetyStatus[]): SafetyStatus =>
  xs.includes("unsafe") ? "unsafe" : xs.includes("caution") ? "caution" : "nominal";
export const statusOf = (f: Pick<Finding, "severity">[]): SafetyStatus =>
  worst(f.map((x) => (x.severity === "error" ? "unsafe" : x.severity === "warning" ? "caution" : "nominal")));
// `AuditResult.overallStatus` keeps its stored values ("safe"|"caution"|"unsafe") for save
// compatibility; these two convert. Nothing else may translate statuses.
export const toStored = (s: SafetyStatus) => (s === "nominal" ? "safe" : s) as AuditResult["overallStatus"];
export const fromStored = (s: AuditResult["overallStatus"]) => (s === "safe" ? "nominal" : s) as SafetyStatus;

// ── 2. Safety limits ─────────────────────────────────────────────────────────
// THE one bundle every safety system takes. A system that needs a limit takes `SafetyLimits`;
// it never reads ASSUMPTIONS or LIMITS_LS directly, so the Thresholds panel always reaches it.
export type SafetyLimits = {
  assumptions: Assumptions; // layout, egress and structural limits (a.safety included)
  life: LifeLimits;         // O₂, CO₂, pressure, temperature, battery, water, contaminants
  windowMinutes: number;    // how long an event is simulated (replaces a.safety.eventMinutes,
                            // a.safety.powerHours and STRESS.windowH/slowWindowH per scenario)
};

// ── 3. Findings ──────────────────────────────────────────────────────────────
// `Finding` is NOT re-declared. Remote's widening (optional safetyCategory, location,
// affectedModuleIds) is additive and backward compatible; it stays in domain/types.ts.
// What is shared is the classification, so three systems cannot disagree on it.
export function categoryOf(f: Finding): SafetyCategory { /* remote's resilience.categoryOf, with a total return */ }
export const UNSCORED: ReadonlySet<string> = new Set(["structure"]); // see D-8 option 3
export const hasUnscoredFindings = (f: Finding[]) => f.some((x) => UNSCORED.has(x.category));

// ── 4. Scenario results ──────────────────────────────────────────────────────
// What a stress suite runs. `emergency` is resilience's own type: one description of what broke,
// used by resilience (one-shot), the drill (interactive) and the stress test (suite).
export type SafetyScenario = {
  id: string;            // stable, so results can be compared across runs
  label: string;         // shown to the user
  emergency: Emergency;  // what broke, at layout level
  onset: "immediate" | { atHour: number };
  response: Response | null; // the one action tested against doing nothing
};
export type Response = { label: string; action: MissionActionRef | null; delayS: number };

// Every safety system returns this shape. Reports, readiness and the UI read only this.
export type ScenarioOutcome = {
  scenarioId: string;
  status: SafetyStatus;
  score: number | null;        // 0–100; null = this system does not score (resilience one-shot)
  findings: Finding[];         // only findings this event CHANGED, not the whole audit
  rooms: RoomOutcome[];
  affectedModuleIds: string[];
  lostRoutes: string[];        // rooms that had a route before and do not now
  alternatives: string[];      // rooms whose route changed but still exists
  unavailableSystems: SystemKey[]; // failed ∪ shed, from sim/lifeSupport.unavailable()
  evacuation: EvacuationOutcome | null;
  pressure: PressureOutcome | null;
  recommendations: string[];
  limits: SafetyLimits;        // echoed back, so a report can state what was compared against
};
export type RoomOutcome = {
  zoneId: string; name: string; floorId: string; moduleId: string;
  status: SafetyStatus; score: number | null;
  unsafeH: number; cautionH: number; worst: string | null;
  min: { pressure: number; o2: number }; max: { co2: number; temp: number; tox: number };
};
// From sim/crewEvacuation.planEvacuation — the single group-evacuation calculation (D-4).
export type EvacuationOutcome = {
  totalS: number | null; stranded: string[]; lastOutS: number | null;
  bottlenecks: { label: string; peakWaitS: number; moduleId: string; floorId: string }[];
};
// From sim/pressureSafety.pressureLoss — the single breach calculation (D-1).
export type PressureOutcome = {
  rooms: { roomId?: string; name: string; moduleId: string; pressureZone: number; pressureKPa: number; lossKPa: number }[];
  isolatedRooms: PressureOutcome["rooms"];
  seconds: number;
};

// ── 5. Suite result ──────────────────────────────────────────────────────────
export type SuiteResult =
  | { ok: false; reason: string }
  | { ok: true; key: string; status: SafetyStatus; score: number;
      scenarios: ScenarioOutcome[]; rooms: RoomOutcome[];
      recommendations: string[]; notes: string[]; limits: SafetyLimits; ms: number };
```

### What this buys, concretely

- `ScenarioOutcome` is the **one shape** the reports, the readiness roll-up and the panels read. Our
  `report/auditReport.ts` currently types against `StressResult`; after this it types against
  `ScenarioOutcome[]`, and a resilience one-shot or a drill becomes reportable **without new report
  code**.
- `SafetyLimits` makes "did the Thresholds panel reach this system?" a **compile-time** question. A
  system that cannot be reached by the panel will not type-check, because it has no other way to get
  a limit.
- `limits` echoed in the result is what lets a report say *what* was compared against — the
  "explain what was checked" requirement in CLAUDE.md #3 — without re-deriving it.

### Not changed

`Finding`, `AuditResult`, `Route` and the localStorage schemas keep their current shapes.
`SCHEMA_VERSION` stays **1**. Remote's `types.ts` changes are additive (new optional fields,
`Habitat.shape` widened to `"rectangle" | "cylinder"`, `DoorState` widened via `OperationalState`),
so layouts saved by the current build still load.

---

## 5. How configurable thresholds flow

Today `src/thresholds.ts` is the single editable source, and it covers **three** groups:
`layout` → `toAssumptions()`, `life` → `toLifeLimits()`, `stress` → `toStressConfig()`.

Remote adds **~30 new constants in three blocks that the panel does not know about**:
`ASSUMPTIONS.safety` (14), `ASSUMPTIONS.drill` (13), `ASSUMPTIONS.control` (6). After a merge those
are **hard-coded**, invisible in the Thresholds dialog and absent from the report's "thresholds in
force" table. For a tool whose whole point is "every limit is a visible, editable prototype
assumption", that is the single biggest regression the merge brings.

### The flow after M24

```
  localStorage "orbital.thresholds" (schema 1)
            |  loadThresholds()  — invalid data -> defaults + .unreadable-backup
            v
      Thresholds  { layout, life, stress, safety, control }
            |
            |  FIELDS[]  — label, unit, range, help, "used by" (drives BOTH the dialog and the report)
            |  validateThresholds()  — ordering rules, grid multiples, consequence warnings
            v
      toSafetyLimits(t): SafetyLimits        <-- ONE converter, replaces three call sites
            |         |                \
            v         v                 v
      domain/audit  sim/lifeSupport   safety/{resilience, stressTest, drill}
      + buildingAudit  + atmosphere     + sim/{pressureSafety, crewEvacuation}
                                        + mission/{mission, readiness}
```

Four changes to `thresholds.ts`, no new mechanism:

1. **`Thresholds` gains `safety` and `control`.** `drill` is **not** a new group: after D-2…D-5 only
   `fireGrowthS`, `extinguishO2KPa`, `failedDoorExchangeM3s`, `stepS`, `maxMinutes`, `startHour`,
   `passagePeoplePerS` and `temperatureRiseC` survive, and those fold into `safety` (physics) and a
   small non-editable `DRILL_UI` constant (`stepS`, `maxMinutes`, `startHour` — presentation, not
   safety). Net: **~17 new editable fields, not 33.**
2. **`FIELDS` gains one row per new field.** This is not boilerplate — `FIELDS` is what renders the
   dialog *and* what the report prints, so a field without a row is a field the user cannot see.
   Each row needs the honest `help` and `uses` text.
3. **`validateThresholds` gains the new ordering rules**, e.g. `minJunctionWidthM ≤ minPassageWidth`
   (a junction narrower than a person is nonsense), `roomLoadLimitKgM2 ≥ floorLoadLimitKgM2`,
   `crewHealthCritical < crewHealthWarning`, `extinguishO2KPa < life.o2.caution`.
4. **`toAssumptions` spreads the new nested blocks** — and **must keep the identity shortcut**:

   ```ts
   // Today: at defaults this returns the ASSUMPTIONS object itself, and three engines test
   // `a !== ASSUMPTIONS` to decide whether to take a fast path or to include `a` in a cache key.
   // The new nested groups must be inside the same early return, or every result changes and
   // every cache misses.
   if (sameAs(DEFAULT_THRESHOLDS, "layout", "safety")) return ASSUMPTIONS;
   ```

**Rule for new engine code:** a safety system takes `SafetyLimits`. It does not import
`ASSUMPTIONS`, `LIMITS_LS` or `STRESS` except as a **default parameter value**. Remote's
`a: Assumptions = ASSUMPTIONS` convention already satisfies this.

---

## 6. How emergency scenarios feed stress-test suites

This is where the merge pays for itself.

### Today

Our stress test hard-codes `STRESS_KINDS = ["breach","fire","power","o2","contamination"]` and can
only say *which room*. It cannot express "the south exit is unavailable", "the corridor to the lab
is closed" or "the medical module is isolated" — all of which `resilience.Emergency` expresses
exactly.

### Proposed

`resilience.Emergency` becomes the **scenario description language**. The stress test becomes a
**generator and runner over that language**. One new 30-line file, no engine rewrite:

```ts
// src/safety/scenarios.ts — builds SafetyScenario[] from a layout. Pure, deterministic, ordered.
export function standardSuite(s: HabitatScenario, limits: SafetyLimits, mode: StressMode): SafetyScenario[]
```

| Scenario family | `Emergency.kind` | Where the numbers come from | Status |
|---|---|---|---|
| Hull breach, per module | `pressure` | `pressureLoss` + mission physics | ours, re-pointed (D-1) |
| Fire, per representative room | `fire` | mission physics + `addFireProducts` | ours, re-pointed (D-2, D-5) |
| Chemical leak, per room | `fire` variant | mission physics | ours, unchanged |
| Power failure | `power` | `lifeSupport.advance` | ours, re-pointed (D-3) |
| O₂ generator failure | — (equipment, no layout change) | mission failure plan | ours, unchanged |
| **Primary exit blocked** | `primary` | re-audit + `planEvacuation` | **new to us** |
| **Internal doors failed** | `doors` | re-audit + `planEvacuation` | **new to us** |
| **Module passage closed** | `passage` | `moduleEgress` + `pressureSafety` | **new to us** |
| **Module isolated** | `isolation` | `moduleEgress` + `lifeSupport` | **new to us** |
| **Emergency exit unavailable** | `exit` | re-audit + `planEvacuation` | **new to us** |

Runner, per scenario — four steps, each owned by exactly one engine:

```
1. layout'  = resilience.emergencyLayout(layout, scenario.emergency, limits)   <- the ONLY degradation
2. static   = safetyAudit(layout')                                              <- routes, structure, pressure, connectivity
3. physics  = mission over scenario window on layout'  (skipped when the kind has no physics)
4. outcome  = ScenarioOutcome { diff(static vs baseline), rooms from physics, evacuation, pressure }
```

Step 3 is skipped for `primary`, `doors`, `passage`, `exit` — a blocked door does not change the air
— so those five new scenarios cost **one re-audit each**, not a 24-hour simulation. The suite grows
from 5 families to 10 at a **measured +0.16 % runtime** (0.3 ms per re-audit against a 929 ms suite on
the demo scenario; see the register's D-08 — the "+15 %" first written here was wrong by two orders of
magnitude), which matters because the current suite already
runs in a Web Worker with a progress generator.

Scoring: a scenario with no physics has no room-time score. Its `score` comes from the egress and
connectivity findings it changed, on the same 0–100 scale (`100 − errors × deductionError − warnings
× deductionWarning`, clamped) — the formula the audit and `roomRisks` already use. No new scoring
maths.

**Stale keys:** a suite result's key is `layoutKey(s) + limitsKey + suiteId`, built from the shared
`layoutKey` of D-9.

---

## 7. Keeping audit, optimizer, evacuation, life support and reporting compatible

| Consumer | What breaks or is missed | What is needed |
|---|---|---|
| **Audit** | Remote folded `structuralSafety` + `pressureSafety` into `auditBuilding`, so `domain/` now imports `sim/` (§8). Score/status can disagree (D-8). | Move the aggregation to `safety/safetyAudit.ts`; `auditBuilding` goes back to pure geometry. Show "unscored findings present". |
| **Audit staleness** | Module edits do not mark the audit stale (D-9). | Shared `layoutKey`. **Blocking.** |
| **Optimizer** | `evaluationKey` ignores `modules` and `optimizationContext` → **cache collisions between two modules' floors** (D-9). | Shared `layoutKey` + `optimizationContext` in the key. **Blocking.** |
| **Optimizer** | Remote changed `constraints.ts` (+56) and `moves.ts`; our `SUGGESTION_DISCLAIMER` and locked-zone rules must survive. | Check after merge that locked zones are still never moved and the disclaimer still renders. |
| **Evacuation** | Three timing models (D-4); `planEvacuation` is better but uses its own constants. | `planEvacuation` becomes the one model, reading `a.walkingSpeed`/`a.responseTime`. EGR-06 calls it. |
| **Life support** | Remote changed `habitatOf` to use `storeyVolumes` and cylinder hull area. **Verified by inspection: for a rectangular single-module habitat the new values are identical** (`floorArea = w × l`, `internalVolume = w × l × h`, same hull formula), so existing demo and stress numbers do not move. Cylinders and multi-module layouts are new cases with no prior results to preserve. | Re-run the determinism tests after merge to confirm, rather than trusting the reading. |
| **Life support** | `isRunning` vs `shed` give two "unavailable" answers (D-3). | `unavailable(ls): SystemKey[]` in `sim/lifeSupport.ts`. |
| **PDF / Markdown report** | Only knows `StressResult`; no section for structural, pressure, resilience, drill or readiness; thresholds table misses the new fields; `Finding.safetyCategory` and `location` are not rendered. | Type against `ScenarioOutcome[]`; add a safety-category column and a module/floor column; new sections; `FIELDS` rows carry the new thresholds automatically. **Bump `REPORT_VERSION` to 1.1.** |
| **PDF encoding** | — | **No risk.** `toWinAnsi`'s `MAP` already covers `₂`→`2`, `–`, `—`, `≤`, `→`, `•`; unmapped characters degrade to `?` rather than corrupting the file. Remote's new strings use only already-mapped characters. |
| **Readiness** | It classifies findings with its own `subsystemOf`, a **fifth** taxonomy. | `subsystemOf` reads `contracts.categoryOf`; readiness keeps only the subsystem grouping, computes nothing. |
| **Saved data** | — | `SCHEMA_VERSION` stays 1; all new fields optional; `.unreadable-backup` recovery untouched. **No migration.** |
| **Determinism** | Remote uses `new Date(0)` and `seed: 0` consistently; no `Math.random()` in any new engine file. | Keep the existing determinism tests; add them for resilience and the drill (§10). |

---

## 8. Dependency structure

### Observed today (measured, not assumed)

Import graph over both branches, `.test` files excluded:

| Branch | Files | Edges | File-level cycles |
|---|---|---|---|
| local `main` | 132 | 732 | 1 — `components/OptimizePanel.tsx` ↔ `components/AlternativesView.tsx` (**pre-existing, UI only, harmless**) |
| `origin/main` | 143 | 836 | the same 1 |

**No new file-level cycle.** But remote introduces **upward edges that local does not have**:

| Edge | Count | local | remote |
|---|---|---|---|
| `src/domain → src/sim` | 4 | **0** | `resilience → pressureSafety, atmosphere, lifeSupport`; `buildingAudit → pressureSafety` |
| `src/domain → src/mission` | 1 | **0** | `resilience → mission/mission` |
| `src/sim → src/mission` | 1 | 0 | `emergencyDrill → mission/mission` |

That is the real finding: **the `domain` layer — pure geometry and rules, no simulation — now depends
on the simulation and mission engines.** Two concrete consequences:

1. `sim/emergencyDrill → domain/resilience → sim/pressureSafety → sim/atmosphere` is a
   **sim → domain → sim round trip**. It resolves today only because `mission/mission.ts` does not
   import `resilience.ts`. One future import of `resilience` or `buildingAudit` from `mission/` or
   `sim/atmosphere.ts` turns it into a hard cycle — and in Vite that surfaces as a
   `TDZ`/`undefined export` error at runtime, not a build failure, which is a bad thing to discover
   during a demo.
2. `domain/buildingAudit.auditBuilding` — called by the optimizer on **every** candidate layout —
   now transitively pulls in the whole atmosphere and life-support simulation. It is guarded
   (`pressureConfigured`), but the import cost is unconditional.

### Proposed layering

```
                    App.tsx / components / view3d            (UI)
                                  |
   ..............................................................
                                  |
            src/safety/   <-- NEW: the only layer allowed to use every engine
            +-- contracts.ts    types, status mappings, SafetyLimits  (no computation)
            +-- safetyAudit.ts  auditBuilding + structuralSafety + pressureSafety  (moved OUT of domain/)
            +-- resilience.ts   emergencyLayout, compareEmergency     (moved FROM domain/)
            +-- drill.ts        prepare / advance / frame             (moved FROM sim/emergencyDrill.ts)
            +-- scenarios.ts    standardSuite()                       (new, 30 lines)
            +-- stressTest.ts   the suite runner                      (moved FROM mission/)
                       |                |                |
   ..............................................................
                       v                v                v
               src/mission/   ---->   src/sim/   ---->   src/domain/
               mission engine         physics            geometry + rules
               readiness              atmosphere         audit, egress, modules,
               scenarioAnalysis       lifeSupport        structuralSafety, volume,
                                      pressureSafety     envelope, buildingAudit
                                      crewEvacuation
```

**Rule, one line:** arrows point down only. `domain` imports nothing but `domain`. `sim` imports
`sim` and `domain`. `mission` imports `mission`, `sim`, `domain`. `safety` imports anything.
UI imports anything.

### The move set — 4 files, no logic rewritten

| From | To | Why |
|---|---|---|
| `src/domain/resilience.ts` | `src/safety/resilience.ts` | removes `domain → sim` (3 edges) and `domain → mission` (1) |
| `src/sim/emergencyDrill.ts` | `src/safety/drill.ts` | it imports `resilience`; must sit at or above it |
| the 4-line aggregation in `domain/buildingAudit.ts` | `src/safety/safetyAudit.ts` | removes the last `domain → sim` edge; `auditBuilding` is pure again |
| `src/mission/stressTest.ts` | `src/safety/stressTest.ts` | so the suite can call `resilience` and `safetyAudit` |

`sim/pressureSafety.ts`, `sim/crewEvacuation.ts`, `domain/structuralSafety.ts`,
`domain/modules.ts`, `domain/moduleEgress.ts`, `domain/volume.ts`, `domain/envelope.ts` and
`mission/readiness.ts` **stay where they are** — every one of their imports already points down.

Cost: 4 `git mv`s and the import lines that reference them. Nothing inside the moved files changes
in step 1. The result: **zero upward edges, and the pre-existing UI cycle is the only cycle left.**

A one-line check worth keeping as a test (§10.6):

```bash
# no file under src/domain may import from src/sim or src/mission
! grep -rE 'from "\.\./(sim|mission)/' src/domain
```

---

## 9. File-by-file incremental integration plan

Ten steps. **Each step ends with `npm test` green and `npm run build` clean, and is a separate
commit.** Steps 1–3 are mechanical and must land before anything else. Nothing here runs until the
owner approves.

Work on a throwaway branch (`merge-trial`), never on `main`, so `7ea0446` stays reachable.

| # | Step | Files | Risk | Done when |
|---|---|---|---|---|
| **0** | `git fetch`, re-check divergence, re-simulate the merge (`git merge-tree --write-tree --name-only main origin/main`, which writes no ref, index or file). **`origin/main` moved twice while this document was being written — from 2 commits to 4, and the conflict set from 6 files to 7.** | — | — | the file lists in this document are confirmed current |
| **1** | **Merge, keep both sides.** See the conflict table below. Rule: every conflict is two people *adding* different things, not rewriting each other. | 7 conflicted files | **High** (`App.tsx`) | `npm test` + `npm run build` green. Their 5 new test files and our 597 run together. Expect failures here — that is the point of step 1. |
| **2** | **`layoutKey` (D-9).** Add to `domain/building.ts`; rebuild `auditInputKey`, `stressKey`, `evaluationKey` on it; add `optimizationContext` to `evaluationKey`. | `building.ts`, `audit.ts`, `stressTest.ts`, `optimize/cache.ts` | Low | 3 new tests: a module edit marks the audit stale, marks the stress result stale, and two modules' floors get different cache keys |
| **3** | **`src/safety/` and the 4 moves (§8).** Pure file moves + import updates, **no logic change**. | 4 moved files + their importers | Low (mechanical, compiler-checked) | the `grep` guard passes; `npm test` unchanged |
| **4** | **`contracts.ts`: `SafetyStatus` + mappings (D-7).** Add the type and the four display maps; convert `readiness`, `stressTest.rating` and the panels to use them. `AuditResult.overallStatus` keeps its stored values. | `safety/contracts.ts`, `readiness.ts`, `stressTest.ts`, `ResultsPanel.tsx`, `SafetyPanel.tsx`, `StressTestPanel.tsx` | Low | one status vocabulary in the engines; no saved-data change |
| **5** | **Unify the physical limits (D-1…D-5).** In order, each with its agreement test from §10: smoke (D-2) → power (D-3) → evacuation (D-4) → fire (D-5) → breach (D-1). D-4 changes `planEvacuation`'s constants, so EGR-06 numbers move — **that is the one place where existing output legitimately changes**, and it must be stated in `DECISIONS.md`. | `assumptions.ts`, `lifeSupport.ts`, `atmosphere.ts`, `crewEvacuation.ts`, `pressureSafety.ts`, `resilience.ts`, `drill.ts`, `stressTest.ts` | **High** — this is where numbers move | §10.2 agreement tests pass; `docs/ASSUMPTIONS.md` records each deleted constant and what replaced it |
| **6** | **`SafetyLimits` + thresholds (§5).** `Thresholds` gains `safety` and `control`; ~17 `FIELDS` rows; new validation rules; `toSafetyLimits()`; keep the `ASSUMPTIONS` identity shortcut. | `thresholds.ts`, `ThresholdsDialog.tsx` | Medium | at defaults every result is **bit-identical** to step 5; changing one new threshold visibly changes both an audit finding and a stress result |
| **7** | **`ScenarioOutcome` (§4).** Make `resilience.compareEmergency`, `drill.drillFrame` and `stressTest` return it. | `safety/*`, the three panels | Medium | one result shape; no behaviour change |
| **8** | **`scenarios.ts` + the 5 new scenario families (§6).** | `safety/scenarios.ts`, `stressTest.ts` | Medium | the suite reports 10 families; the 5 new ones add < 20 % runtime (measured with `ORBITAL_PERF=1`) |
| **9** | **Reporting (§7).** `ScenarioOutcome[]` in the report input; safety-category and module columns; structural / pressure / resilience / readiness sections; `REPORT_VERSION` → **1.1**. | `report/*` | Low | a report for a multi-module layout renders to Markdown and PDF with no `?` glyphs and no empty sections |
| **10** | **Docs and verification.** `DECISIONS.md` (D-043…), `ASSUMPTIONS.md`, `TEST_PLAN.md`, `UI_REGRESSION_CHECKLIST.md`, `ARCHITECTURE.md`, handover files, test counts. Full suite ×3, `ORBITAL_PERF=1` benchmarks, browser checklist at 1366×768. | `docs/*` | Low | the checklist passes in the browser without developer tools |

### Step 1 conflicts (re-simulated against `08eb306` with `git merge-tree`, read-only)

Resolve in this order — easiest first, so the hard one is the only thing left to think about.

| Order | File | What collides | How |
|---|---|---|---|
| 1 | `src/styles.css` | both appended at line 439; ours +53 lines, theirs +145 | keep both blocks, ours after theirs |
| 2 | `README.md` | both edited the commands and acceptance sections | by hand; keep their feature list **and** our `test:unit` / `test:perf` commands |
| 3 | `src/domain/audit.ts` | ours is the ACC-01 body fix + an appended `auditInputKey`; theirs inserts `contains`, `storeyVolumes`, `EGR-07` nearby | take both |
| 4 | `src/sim/useLifeSupport.ts` | **both widened the same import line and the same `habitatOf` `useMemo`**: ours adds the `limits` parameter (the Thresholds panel), theirs adds a `scenario.modules` dependency and new `Sample` fields | keep all three. **Dropping our `limits` silently disconnects the Thresholds panel from the life-support panel, with no error.** |
| 5 | `src/mission/mission.ts` | both widened the same `Mission` type block (ours +11 lines, theirs +2) | mechanical |
| 6 | `src/components/HabitatCanvas.tsx` | both added props to the same `Props` block and the same destructuring line; ours also has the `setPointerCapture` guard | mechanical; keep the guard |
| 7 | `src/App.tsx` | theirs +146 lines wiring in `ModulesPanel`, `SafetyPanel`, `VolumeBreakdown`, `EntranceEditor`, mission control; ours wires in thresholds, results persistence and the stress panel — same imports, same state block, same render | **do this last** |

Auto-merges cleanly, including the file that was the original worry: `src/view3d/Habitat3DView.tsx`.
**No conflict anywhere in `src/view3d/`** — remote changed 7 other files there (`structure.ts`,
`applyScene.ts`, `storeys.ts`, `doors.ts`, `immersive.ts`, `simulation.ts`, `walker.ts`) and we
changed none of them. Also clean: `OptimizePanel.tsx`, `MissionPanel.tsx`, `assumptions.ts`,
`atmosphere.ts`, `lifeSupport.ts`.

**Stop points.** After step 1 the app must run. After step 2 nothing may show a stale result as
fresh. After step 6 defaults must reproduce step 5 exactly. If any of those fails, fix it before
moving on — do not carry it forward.

**What this plan deliberately does not do:** rename `stressTest.ts` to `stressTests.ts`, add a
plugin or registry layer for scenarios, abstract the three systems behind a common interface beyond
`ScenarioOutcome`, or renumber any rule ID. None of those changes behaviour, and each one makes the
merge harder to review.

---

## 10. Tests proving both systems use the same calculations

Two kinds, and the distinction matters: **structural proofs** (there is only one number, by
construction — no test can drift) and **agreement tests** (two systems are asked the same question
and must give the same answer). Prefer the first; use the second where two code paths genuinely
remain.

### 10.1 Structural proofs (preferred — no test needed)

After step 5, these constants **do not exist twice**, so nothing can disagree:

| Deleted | Replaced by |
|---|---|
| `a.safety.smokeExposureMgM3` | `life.tox.caution` / `.unsafe` |
| `a.drill.walkingMps` | `a.walkingSpeed` |
| `a.drill.responseS` | `a.responseTime` |
| `a.drill.{fireHeatW, smokeMgS, fireO2KgH}` | `MISSION.fire` |
| `a.safety.powerHours` | the scenario window |
| `a.exitHeadway` | `1 / a.drill.exitPeoplePerS` |

One test guards the whole table: a snapshot of `Object.keys(ASSUMPTIONS.safety)` and
`ASSUMPTIONS.drill`, so re-adding a deleted constant fails loudly and a reviewer has to look.

### 10.2 Agreement tests (the ones that prove it)

Each one asks two systems the same physical question on **one** fixture and asserts equality. These
are the acceptance criteria for step 5.

1. **Breach pressure (D-1).** One module, one breach, same duration, same destination:
   `pressureLoss(s, moduleId, limits).rooms[i].pressureKPa` **equals**
   `runSuite(s, [breachScenario], limits)` → `rooms[i].min.pressure`, to 0.1 kPa. Both call
   `lifeSupport.advance` on the same network, so equality is the *definition* of "one engine". If
   this fails, one of them is building its own network.
2. **Smoke exposure (D-2).** Same fire, same minute: the set of rooms `resilience` marks exposed
   **equals** the set the suite marks `tox`-unsafe. Run with a non-default `life.tox.unsafe` so the
   test also proves the threshold reaches both.
3. **Unavailable systems (D-3).** After a power failure of the same duration,
   `unavailable(ls)` from `resilience` **equals** the suite's `unavailableSystems`, as sorted arrays.
4. **Group evacuation (D-4).** 1 room, 1 exit, 4 crew: `planEvacuation(...).crew.map(c => c.finishS)`
   **equals** the mission engine's transit completion times, and the audit's EGR-06 estimate
   **equals** `max(finishS)`. Three numbers that are three different numbers today.
5. **Score ↔ status (D-7, D-8).** Over a fixture set (demo, demo + overlap, demo with a locked door,
   a 2-module layout): `overallStatus(findings)` and `worst(rooms.map(r => r.status))` never point
   in opposite directions, and whenever `hasUnscoredFindings` is true the report says so.

### 10.3 Threshold-propagation tests

For each new `FIELDS` row: set it away from its default, and assert the output of **every** system
its `uses` text claims changes, actually changes. This makes the `uses` column — printed in the
report and shown in the dialog — a tested claim instead of a comment. `FIELDS` is already a data
table, so this is one loop, not one test per field.

### 10.4 Default-identity test

With default thresholds, `toSafetyLimits(DEFAULT_THRESHOLDS).assumptions === ASSUMPTIONS`
(**identity**, not deep equality). This is what preserves the engines' fast paths and cache keys, and
it is the regression that step 6 is most likely to break.

### 10.5 Determinism tests

Run `compareEmergency`, `prepareDrill` + N × `advanceDrill`, and the suite twice on one fixture and
assert deep equality; assert no result field holds a wall-clock time. We have this for the suite;
extend it to the other two. Plus a grep test: no `Math.random()` and no bare `new Date()` under
`src/safety/`, `src/domain/`, `src/sim/`.

### 10.6 Layering test

The §8 guard as a test: no file under `src/domain/` imports from `src/sim/` or `src/mission/`; no
file under `src/sim/` imports from `src/mission/` except `drill`'s former home (which has moved).
~10 lines over `import.meta.glob` or `fs.readdir`. It is the only thing that will stop the layering
from drifting back.

### 10.7 Regression tests to keep green, unchanged

- The 597 existing tests (570 unit + 27 `[perf]`), and remote's `advancedHabitat.test.ts`,
  `safety.test.ts`, `emergencyDrill.test.ts`, `control.test.ts`.
- **Saved-data compatibility:** a layout saved by the current build loads in the merged build with
  no findings lost; `SCHEMA_VERSION` still 1; `.unreadable-backup` recovery still works; the
  cross-tab save guard (D-042) still refuses a conflicting write.
- **Report byte-stability:** the same report model still produces identical PDF bytes.
- Full suite **three consecutive times**, as in M23, to catch order-dependence between their tests
  and ours.
- `ORBITAL_PERF=1 npm run test:perf` after steps 8 and 10, compared against the M23 numbers.

### What these tests cannot prove

They prove the two systems **agree with each other** and that each number has **one source**. They
prove nothing about whether any threshold is physically right. Every limit remains a prototype
assumption chosen by the team, and no test in this plan changes that.

---

## 11. Decisions this document needs from the owner

| # | Decision | Recommendation |
|---|---|---|
| 1 | D-8: unscored structural/pressure/resilience findings (score 100 + status UNSAFE) | Option 3 — leave the scores, state it in the UI and report |
| 2 | D-4: `planEvacuation`'s gate model replaces EGR-06's `(crew − 1) × exitHeadway`, so **published EGR-06 numbers change** | Accept, and record it in `DECISIONS.md` |
| 3 | `stressTest.ts` vs the agreed name `stressTests.ts` | Keep `stressTest.ts` |
| 4 | `a.drill.responseS` = 10 s vs `a.responseTime` = 30 s — one must win | Keep 30 s (it is the editable, documented one) and let the drill override it per run |
| 5 | Order: merge first (step 1) then unify, or unify on a branch first | Merge first. `origin/main` is moving; the longer we hold, the worse step 1 gets |

---

## 12. Deliverables map

| Asked for | Where it is |
|---|---|
| `M24_ARCHITECTURE.md` | this file |
| Shared interface / type proposal | §4 (`src/safety/contracts.ts`) |
| Dependency diagram | §8 (measured graph + proposed layering + move set) |
| Duplicate-calculation inventory | §3 (D-1 … D-9), mapped to engines in §2 |
| Integration sequence | §9 (10 steps, each independently verifiable) |
| Regression test plan | §10 |

**Nothing in this plan has been executed.** `HEAD` is `7ea0446`, the working tree is clean apart
from this document, and no branch has been merged.
