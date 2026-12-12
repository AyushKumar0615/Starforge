# M24 — Architectural Decision Register

Companion to [M24_ARCHITECTURE.md](M24_ARCHITECTURE.md). **Eleven decisions, each stated as a
question with both sides' actual behaviour, the consequences, the risks, a recommendation, and
whether it needs the owner's approval.**

> ## Implementation status — 2026-12-13, after the `origin/main` merge
>
> **The merge happened** (owner-approved). The three engines this register recorded as blocked arrived with
> it and are verified against the contracts in `docs/M24_CONTRACTS.md`:
>
> | Engine | Was | Now |
> | --- | --- | --- |
> | `src/domain/modules.ts` (C-1) | blocked, branch unavailable | present, 10/10 contract tests pass |
> | `src/domain/moduleEgress.ts` (C-2) | blocked | present, contract satisfied |
> | `src/sim/crewEvacuation.ts` (C-3) | blocked | present, contract satisfied |
>
> So **D-08's two remaining scenarios and D-043 are no longer blocked on an unavailable branch.** They are
> unstarted work with their dependencies in the tree. Nothing below claims they are implemented.
>
> The merge forced four new decisions — D-048 to D-051 in [DECISIONS.md](DECISIONS.md) — including moving
> `buildingAudit`, `resilience` and `emergencyDrill` into `src/safety/` (D-050), which changes where the
> MOD-* and RES-* rules live.
>
> The status block below is the pre-merge record, kept for the reasoning; read it with the table above.

> ## Implementation status — 2026-12-12, verified
>
> **The merge is ON HOLD by the owner. `HEAD` is still `7ea0446`; nothing is committed, pushed or deployed.**
> Four decisions have been acted on *in the working tree only*, and they are recorded in
> `docs/DECISIONS.md` as D-044 to D-047. `main...origin/main` = **ahead 1, behind 7**
> (`origin/main` = `02143de`).
>
> | Register | Status | Where |
> |---|---|---|
> | **D-03** | ✅ approved, **not implemented** — needs `crewEvacuation.planEvacuation` from the merge | D-043 |
> | **D-09b** | ✅ **implemented and verified** | D-044 |
> | **D-02** | ⚠️ **partial** — layer + guard test done; 3 file moves need the merge | D-045 |
> | **D-11** | ✅ **implemented**, backward compatibility tested | D-046 |
> | **D-08** | ⚠️ **partial** — 8 of 10 families run; 2 need the module system | D-047 |
> | D-01, D-04, D-05, D-06, D-07a, D-07b, D-09a, D-10 | ⛔ **blocked on the merge**, or on hold (D-07b) | — |
> | **D-043** | ⛔ **approved, not started** — needs `planEvacuation` | D-043 |
>
> **M24 IS PARKED AS PARTIALLY COMPLETE (2026-12-12).** The three engines below are **BLOCKED**, not
> deferred and not quietly dropped:
>
> | Blocked | Needs | Contract |
> |---|---|---|
> | D-047 "module passage closed" and "module isolated" | `src/domain/modules.ts`, `src/domain/moduleEgress.ts`, the module types | C-1, C-2 |
> | D-043 group evacuation | `src/sim/crewEvacuation.ts` (`planEvacuation`) | C-3 |
> | D-02's last three file moves | `resilience.ts`, `emergencyDrill.ts`, `crewEvacuation.ts` | — |
>
> None is stubbed, faked or approximated, and `src/safety/contracts.test.ts` fails if anyone writes a
> replacement under any name. Proposed next milestone, needing none of this:
> [M25_PLAN.md](M25_PLAN.md).
>
> **Mohit's branch is unavailable (2026-12-12).** The independent work is finished: there is no approved M24
> task left that does not need his code. D-02's other three file moves, D-08's last two families and D-043
> all wait on files that are not here, and writing them here would be the replacement engine this milestone
> forbids. What they must supply is specified in **[M24_CONTRACTS.md](M24_CONTRACTS.md)**, and
> `src/safety/contracts.test.ts` checks each contract the moment the file lands — it is skipped until then,
> so the suite reports the blocked work as blocked instead of passing quietly.
>
> Everything below is the original proposal and its evidence, left as written so the reasoning and the
> corrections to it stay readable. Where a decision has since been implemented, the entry's recommendation
> is what was built.

**Nothing had been executed when this register was written.** `HEAD` is `7ea0446` (M19–M23, untouched). No
merge, rebase, reset or cherry-pick was performed for it; the only files it added are this one and
`M24_ARCHITECTURE.md`, both under `docs/`.

Every threshold named here is a **prototype assumption chosen by the team**. Nothing in this
register is derived from, or claims compliance with, a NASA, ESA or any other standard.

`origin/main` was `e30f466` (5 commits) when this register was written. **Re-verified 2026-12-12 against the
live remote** (`git ls-remote`, then `git fetch --dry-run` reporting nothing new):

> **Upstream head: `02143de8900d0e559bbab0ff3d946b06c2a71538`** — "Updated project", Mohit Soni,
> Sat 12 Dec 2026 19:31:05 +0530. `main...origin/main` = **ahead 1, behind 7**.
> **Local head: `7ea0446e5ede0ac0eae1c64ac7fe6c4c815150d8`**, unchanged.

It moved five times earlier in M24 but has been still since. **The remote is reachable; it is Mohit who is
unavailable.** The conflict analysis below was re-run against `02143de` on 2026-12-12 and is current, not
inherited from an earlier check.

**The conflict set has grown from 7 files to 9** (`git merge-tree --write-tree --name-only HEAD origin/main`,
read-only, **re-run 2026-12-12 against `02143de`; the result below is that run's output, not a carried-over
list**):

> `README.md`, `docs/UI_REGRESSION_CHECKLIST.md`, `src/App.tsx`, `src/components/HabitatCanvas.tsx`,
> **`src/components/ResultsPanel.tsx`**, `src/domain/audit.ts`, `src/mission/mission.ts`,
> `src/sim/useLifeSupport.ts`, **`src/styles.css`**

The two in bold are new, and **both are files M24 changed in this working tree** for D-044 — the unscored-
findings note lives in `ResultsPanel.tsx` and its `.unscored` rule in `styles.css`. `domain/audit.ts`
conflicted already and now also carries `unscoredFindings`. Whoever resolves the merge must keep both sides
in those three files, not take one wholesale.

The two newest commits also add a **`src/design/` directory** (generative design: `analysis.ts`,
`evaluate.ts`, `generate.ts`, `objectives.ts`, a worker client and `DesignPanel`/`DesignCharts`), 28 files in
all. That is new scope that no M24 decision covers; it is not part of the safety architecture and needs its
own review.

The fifth commit (`e30f466`, 3D exterior and terrain work) adds
`public/assets/habitat/space-station-habitat-module-v1-lod0.glb` — **873 KB of binary, committed to
the repo**, loaded at runtime by `view3d/habitatExterior.ts` through `GLTFLoader`. It is served from
our own origin, so it breaks no offline or no-external-API rule, and it is not bundled. Two things
still need an answer from Mohit before this is demonstrated: **where the model came from and under
what licence** (the filename suggests a downloaded asset, and a free asset still needs its licence
recorded next to it), and whether 873 KB on every load is acceptable for the demo machine. Neither
is an architectural decision, so neither has a number below — but neither should be discovered on
stage.

**This register supersedes M24 §11**, which listed five decisions. Four are carried forward (merge
order → D-01; evacuation and EGR-06 → D-03; unscored findings → D-09; the 30 s vs 10 s response
delay → D-03). The fifth — renaming `stressTest.ts` to the agreed `stressTests.ts` — is **withdrawn,
not decided**: it touches 11 import sites, the perf config and three docs, changes no behaviour, and
`git` would show it as a delete plus an add on a branch already four commits behind. If you want the
agreed name, say so and it becomes a one-line step in D-02's file moves, where it costs nothing
extra.

---

## Part A — "It compiles" is not evidence

The instruction was explicit, so this part comes first. I read the new remote code looking for
changes that **type-check, run, and produce plausible wrong answers**. Six findings. One of them is
clean, and that is reported too — the point is the checking, not the fault count.

### A-1 — `emergency.zoneId` vs `emergency.targetZoneId`: the worst case in the merge

Both sides added a field to the **same object** for the **same purpose**, with **different names**,
and both changed the **same consumer line**.

Ours (`src/mission/mission.ts:187-188`):

```ts
const pick = zones.length ? zones[Math.floor(rnd() * zones.length)].id : null; // always drawn, so the system choice below never changes
const zoneId = m.emergency.zoneId && zones.some((z) => z.id === m.emergency.zoneId) ? m.emergency.zoneId : pick; // M19: a chosen room
```

Theirs (`origin/main:src/mission/mission.ts:168-169`):

```ts
const zoneId = zones.find((z) => z.id === m.emergency.targetZoneId)?.id
  ?? (zones.length ? zones[Math.floor(rnd() * zones.length)].id : null);
```

Two distinct defects if this conflict is resolved the obvious way — *keep both type fields, keep one
consumer*:

1. **If the resolution keeps their consumer, the entire stress test silently tests the wrong
   room.** `m.emergency.zoneId` is never read, so every scenario falls back to the seeded random
   draw. `mostOccupiedRoom`, `representativeRooms`, the "each room type" mode, the per-location
   worst case and every recommendation that names a room become meaningless. **It compiles, it runs,
   the scores look plausible, and 27 of our tests would still pass** because they assert shape and
   determinism, not which room was hit.
2. **Their version short-circuits the PRNG draw.** Our comment says why ours does not: *"always
   drawn, so the system choice below never changes"*. Theirs calls `rnd()` only when no target
   matches, so choosing a target **shifts the whole random stream** for everything after it
   (equipment choice, failures). A targeted and an untargeted run are no longer comparable, which is
   exactly the comparison the stress test's response testing is built on.

Resolution: **one field name.** Ours has 15 referencing files (mostly tests); theirs has
**2 outside `mission.ts`** (`domain/resilience.ts`, `mission/scenarioAnalysis.ts`). Rename those two
lines to `zoneId` and keep our consumer, including the always-draw line. See **D-08**.

### A-2 — `addFireProducts`: verified clean

Remote factored our inline fire block out into `sim/atmosphere.addFireProducts`. Compared
line by line against our `mission.ts:290-293`: identical formulas, identical constants
(`MISSION.spatial.fireO2KgPerH`, `MISSION.fire.co2KgPerKgO2`, `MISSION.fire.heatW`,
`MISSION.spatial.sootMgS`), same `Math.min` clamp on available O₂, same thermal-mass divisor. **This
one is a safe refactor.** The determinism test in step 10 would confirm it; I have not run it.

### A-3 — `useLifeSupport`: a silent disconnection

Both sides widened the same import line and the same `habitatOf` `useMemo`. Ours added the `limits`
parameter — that is how the Thresholds panel reaches the life-support panel. Theirs added a
`scenario.modules` dependency and new `Sample` fields. **Dropping our `limits` while resolving
compiles cleanly and silently makes the Thresholds panel a dead control for life support.** Keep all
three changes. See **D-10**.

### A-4 — Stale keys: compiles, runs, lies

`auditInputKey`, `stressKey` and `evaluationKey` each enumerate the fields a result depends on.
**None of them knows `modules`, `moduleConnections` or `coreIsolated`.** After the merge: add a
module, close a passage or isolate the core, and the audit, the stress result and the optimizer cache
all keep the old answer **and do not mark themselves stale**. The optimizer case is a collision, not
just staleness: `optimizationFloor` produces scenarios differing *only* in `optimizationContext`,
which is absent from the key, so **two different modules' floors share one cache entry**. See
**D-11**.

### A-5 — Cylinder floors: a control that does nothing

`floorScenario` (remote `building.ts:42`) correctly forces a cylinder's upper-floor width and length
to the ground habitat's — a cylinder cannot have an elliptical storey, and `envelope.floorArea`
returns `0` for `width !== length`, so this guard prevents a zero-volume habitat. **He handled it.**

But `FloorsDialog.tsx:77-78` still writes `f.width` / `f.length` for every habitat shape, and for a
cylinder those stored values are then ignored by every calculation. The user edits a number, sees it
change, and nothing happens — a dead control under CLAUDE.md #9. `validate.ts:39` enforces
`width === length` for the **top-level** habitat only; the per-floor check at line 135 does not.

**Not fully verified:** I have not traced every consumer of the raw `Floor.width` (some `STR-*` rules
in `buildingAudit.ts` may read it directly and produce findings from values the geometry ignores).
This needs checking after the merge, not assuming. Minor, but it is exactly the class of thing that
compiles.

### A-6 — Score 100 with status UNSAFE

Not a merge artefact — it is the arithmetic of the merged code. Every `STR-09..14`, `PRE-01..03` and
`RES-01..03` finding sets `category: "structure"`, and `ASSUMPTIONS.categoryMax.structure` is `0`.
A pressure-integrity **error** therefore flips the status banner to UNSAFE and costs **zero points**.
See **D-09**.

### Also noted, below the bar for a decision

- `structuralSafety` STR-09 computes mass from the **union** area of rooms (`row.occupied`), while
  its load-centroid calculation sums **per-room** areas. The two disagree when rooms overlap. Rooms
  only overlap in a layout that already has a `GEO-02` error, so the inconsistency is unreachable in
  a valid layout. Worth a comment in the code, not a decision.
- `a.drill.fireO2KgH: 5.4961832061` is a hand-converted copy of a `MISSION.fire` value. The ten
  decimal places are the tell that it was computed once and pasted. See **D-07**.

---

## Part B — The decision register

Coverage of the nine duplicate calculations from M24 §3:

| M24 | Subject | Decision |
|---|---|---|
| D-1 | breach pressure | **D-04** |
| D-2 | smoke exposure | **D-05** |
| D-3 | power outage | **D-06** |
| D-4 | evacuation timing | **D-03** |
| D-5 | fire products | **D-07** |
| D-6 | emergency layout | **D-08** |
| D-7 | status vocabularies | **D-09** |
| D-8 | unscored findings | **D-09** |
| D-9 | stale keys | **D-11** |

---

### D-01 — Merge first, or unify first?

**1. The question.** Do we merge `origin/main` into a trial branch now and unify the duplicated
calculations afterwards, or unify on our branch first and merge later?

**2. Existing ORBITAL behaviour.** `main` is 1 ahead, 4 behind. Our M19–M23 work is complete and
verified in isolation: 597 tests (570 unit + 27 `[perf]`) green three consecutive times, production
build clean. None of that verification covers his commits.

**3. Mohit's proposed behaviour.** Not his decision — it is a process question. Relevant fact: he
has pushed four times in just over an hour (14:19, 14:45, 14:58, 15:21) and may still be working.

**4. Technical consequences.** The conflict set has already grown from 6 files to 7 while M24 was
being written. Every hour we hold, `App.tsx` — the hardest conflict, where both sides wire features
into the same component — gets harder. Unifying first means unifying against code we have not
merged, so each unification would be redone after the merge.

*Proof required (compiling is not evidence):* after the merge, the full suite **three consecutive
times**, both sides' test files together, plus a manual browser pass. Expect failures in step 1 —
their 5 new test files have never run next to our 597.

**5. Compatibility and regression risks.** Low if done on a throwaway branch: `7ea0446` stays
reachable whatever happens. The real risk is doing it on `main`.

**6. Recommendation.** **Merge first**, on `git switch -c merge-trial`, never on `main`. Resolve in
the order in M24 §9 (`styles.css` → `README.md` → `audit.ts` → `useLifeSupport.ts` → `mission.ts` →
`HabitatCanvas.tsx` → `App.tsx` last). Rule for every conflict: **keep both sides** — each one is two
people adding different things, not rewriting each other. Then unify, step by step, with the suite
green between steps.

**7. Needs your approval?** **Yes.** It is the go-ahead for the merge itself, and the one thing in
this register I cannot do without you.

---

### D-02 — Does the `domain` layer keep depending on the simulation?

**1. The question.** Remote makes `src/domain/` import `src/sim/` and `src/mission/`. Do we accept
that, or restore a one-directional layering with a new `src/safety/` layer?

**2. Existing ORBITAL behaviour.** Measured on `main`: 132 files, 732 import edges, **zero**
`domain → sim` and **zero** `domain → mission` edges. `domain/` is pure geometry and rules. The only
import cycle in the whole tree is `components/OptimizePanel.tsx ↔ components/AlternativesView.tsx` —
pre-existing, UI only, harmless.

**3. Mohit's proposed behaviour.** Measured on `origin/main`: 143 files, 836 edges, **4**
`domain → sim` edges (`resilience → pressureSafety, atmosphere, lifeSupport`;
`buildingAudit → pressureSafety`) and **1** `domain → mission` (`resilience → mission/mission`), plus
`sim → mission` (`emergencyDrill → mission/mission`). Same single UI cycle; **no new file-level
cycle.**

**4. Technical consequences.** Two:

- `sim/emergencyDrill → domain/resilience → sim/pressureSafety → sim/atmosphere` is a
  **sim → domain → sim round trip**. It resolves today only because `mission/mission.ts` does not
  import `resilience.ts` or `buildingAudit.ts`. One future import from `mission/` or
  `sim/atmosphere.ts` makes it a hard cycle — and in Vite that surfaces as an `undefined export` /
  TDZ error **at runtime, not at build time**. A bad thing to find during a demo.
- `domain/buildingAudit.auditBuilding` is called by the optimizer on **every candidate layout** and
  now transitively pulls in the whole atmosphere and life-support simulation. The *call* is guarded
  (`pressureConfigured`); the *import* is not.

**5. Compatibility and regression risks.** The fix is **4 file moves with no logic rewritten**
(`domain/resilience.ts` → `safety/resilience.ts`; `sim/emergencyDrill.ts` → `safety/drill.ts`; the
4-line aggregation in `domain/buildingAudit.ts` → `safety/safetyAudit.ts`;
`mission/stressTest.ts` → `safety/stressTest.ts`). Compiler-checked, so a missed import fails the
build rather than shipping. Risk: `git` shows moves as delete + add, which makes the *next* merge
from Mohit noisier if he edits those files meanwhile — a real cost, and the reason to do this after
D-01 rather than before.

**Verified, not assumed.** I rebuilt the import graph of `origin/main` with the four moves applied
and classified every edge by layer (`domain` 1, `sim` 2, `mission` 3, `safety` 4, UI 5):

```
UPWARD EDGES AFTER THE D-02 MOVES: 0
```

Every one of the 236 layer-crossing edges then points down. The move set is **sufficient** — not a
hope that it might be. Largest remaining groups: `components → domain` 55, `view3d → domain` 41,
`sim → domain` 23, `safety → domain` 22, `safety → sim` 9, `safety → mission` 4.

**6. Recommendation.** **Restore the layering.** Arrows point down only: `domain` → `domain` alone;
`sim` → `sim`, `domain`; `mission` → `mission`, `sim`, `domain`; `safety` → anything; UI → anything.
Keep it honest with a test (M24 §10.6): no file under `src/domain/` may import `../sim/` or
`../mission/`. Without that test it will drift back within a day.

**7. Needs your approval?** **Yes** — it moves four files and adds a directory, so it changes the
shape of the tree that both of you navigate. Tell Mohit before, not after.

---

### D-03 — Evacuation: one model, and do published EGR-06 numbers change?

> **APPROVED by the owner, 2026-12-12.** Adopt `planEvacuation` as the single group-evacuation
> model, **keep the 30 s response delay**, conservative crew placement for EGR-06. Recorded as
> **D-043** in [DECISIONS.md](DECISIONS.md).
>
> **Not implemented, and cannot be yet.** It is step 5 of the M24 integration sequence and depends on
> the `origin/main` merge, which is **D-01 and still unapproved**. Nothing in `src/` has changed.

**This is the decision with the largest visible effect on existing output.**

**1. The question.** Three evacuation-timing models now exist. Which one is authoritative, and do we
accept that unifying them **changes the EGR-06 evacuation times the tool has been reporting**?

**2. Existing ORBITAL behaviour.** Two of the three are ours:

| Model | Walking speed | Response delay | Queueing |
|---|---|---|---|
| `domain/egress` → `Route.timeS`, audit **EGR-06** | `a.walkingSpeed` 1.0 m/s | `a.responseTime` **30 s** | `(crew − 1) × a.exitHeadway` (1 s), flat |
| mission evac transit / stress-test evacuation (M20) | snapshot of the same three | 30 s | the mission engine's own headway |

EGR-06 warns when the group estimate exceeds `a.evacuationTarget` (120 s). All three constants are
editable in the Thresholds panel today.

**3. Mohit's proposed behaviour.** `sim/crewEvacuation.planEvacuation` — a genuine queueing model:
per-gate service rates (`passagePeoplePerS` 0.65, `exitPeoplePerS` 1), arrivals processed in time
order with stable tie-breaking by crew index, peak wait per gate, named bottlenecks (narrow passage,
narrow module passage, emergency exit), and stranded crew. It uses its **own** constants:
`a.drill.walkingMps` 1 m/s and `a.drill.responseS` **10 s**. It partly re-derives `Route.timeS`
(`max(d / drill.walkingMps, timeS − d / a.walkingSpeed + d / drill.walkingMps)`) — careful work that
exists **only because there are two speeds**.

**4. Technical consequences.** His model is **strictly better** than ours: a flat
`(crew − 1) × exitHeadway` cannot find a bottleneck, name it, or show a queue forming at a narrow
corridor halfway along the route. Adopting it means:

- `exitHeadway` (s/person) is replaced by `exitPeoplePerS` (people/s). They are reciprocals, so at
  the defaults (`1 s` ↔ `1 person/s`) **the exit term is unchanged**.
- `a.drill.walkingMps` and `a.drill.responseS` are deleted; `planEvacuation` reads `a.walkingSpeed`
  and `a.responseTime`.
- **The response delay must be one number: 30 s or 10 s.** This is where essentially all of the
  movement lives — see the measurement below.
- EGR-06 and the stress test both call `planEvacuation`. Three numbers that are three different
  numbers today become one.

**Measured, not estimated.** Run against the demo scenario (crew 4, 7 rooms, 1 exit, longest route
10.31 m) using the existing `analyseEgress`, with his queue arithmetic replicated on the same route
times:

| Model | Constants | Estimate | vs today |
|---|---|---|---|
| **Ours today (EGR-06)** | 30 s, 1 s/person flat | **43.31 s** | — |
| His gates, conservative placement (all crew in the worst room) | 30 s, 1 person/s | **44.3 s** | **+1.0 s** |
| His gates, one crew per room (worst rooms first) | 30 s, 1 person/s | 42.0 s | −1.3 s |
| His gates, **his** response delay | **10 s**, 1 person/s | 22.0 s | **−21.3 s** |
| His gates + a 0.65 person/s passage bottleneck | 30 s | 46.5 s | +3.2 s (ours cannot model this at all) |

So: **swapping the queue model moves the number by about a second. Swapping the response constant
moves it by twenty.** The risk in this decision is almost entirely the `30 s` vs `10 s` choice, not
the model.

Two further facts that came out of the measurement:

- **With equal walking speeds his model consumes our route times unchanged.** His
  `duration = max(d / drill.walkingMps, timeS − d / a.walkingSpeed + d / drill.walkingMps)` reduces
  to `max(d, timeS)`, and `timeS = d / 1 + doorDelay ≥ d`, so `duration === route.timeS` exactly.
  The two systems already agree on the walk; they differ only on the response delay and the queue.
- **With the conservative placement the new estimate is provably never lower than the old one.**
  Ours is `30 + L + (crew − 1) × 1`; his, with all crew in the longest-route room, is
  `30 + L + crew × 1` — exactly one headway more — plus any bottleneck delay, which is ≥ 0. So
  **no layout that warns today can stop warning.** A layout within 1 s of the 120 s target may
  newly warn, which is the right direction for a safety screen.

**A sub-decision this surfaced.** His model takes `assignments: string[]` — one room per crew
member. **EGR-06 has never needed to know where the crew are**, and the audit has no such input. So
adopting his model forces a crew-placement assumption into the audit that does not exist today.
"One per room" gives a lower (optimistic) number; "all in the longest-route room" gives the
conservative one and the monotonicity property above. This has to be chosen explicitly and labelled
as the prototype assumption it is.

*Proof required (compiling is not evidence):* M24 §10.2 test 4 — one room, one exit, four crew;
`planEvacuation(...).crew.map(c => c.finishS)` must equal the mission engine's transit completion
times, and the audit's EGR-06 estimate must equal `max(finishS)`. Today those are three different
numbers; equality is the acceptance criterion. Plus a fixture table of before/after EGR-06 times
for the demo scenario and the saved library layouts, recorded in the commit, so the change is
documented rather than discovered.

**5. Compatibility and regression risks.** Lower than first assessed, now that it is measured —
**provided the response delay stays at 30 s.** At 10 s it is the highest in the register, because
every layout currently estimating between 120 s and ~140 s would **silently stop warning**: a safety
screen quietly switching off, which is worse than a number moving.

- Saved layouts are unaffected — no stored field changes. But **saved audit results and saved
  reports will no longer match a fresh run** of the same layout, even for a 1 s difference. Our
  `orbital.results` store keeps simulation results; a stored result produced before this change and
  re-displayed after it shows a different evacuation time with no indication why.
- Any screenshot, slide or document quoting an EGR-06 number becomes stale. The Round 1 deck and
  `docs/` both quote evacuation figures.
- `a.exitHeadway` appears in `FIELDS`, in the report's thresholds table, and in `Mission.evacuation`
  snapshots taken at mission creation (M21). Replacing it needs a compatibility read for old
  snapshots: `exitPeoplePerS = 1 / exitHeadway` when only the old field is present.
- Several existing tests assert specific evacuation seconds and will need their expected values
  updated. **That is legitimate here and only here** — the calculation genuinely changed and the
  change was decided deliberately. It must not be used as cover for updating any other failing
  assertion.

**6. Recommendation.** Three parts:

1. **Adopt `planEvacuation` as the single group-evacuation model.** It finds and names bottlenecks,
   which ours structurally cannot, and it reuses our route times unchanged.
2. **Keep 30 s as the response delay.** It is the documented, editable, user-facing one; 10 s appears
   only inside his drill. Let the drill pass a per-run override so it keeps its faster start.
3. **Use the conservative crew placement** (all crew in the longest-route room) for EGR-06, so the
   estimate is provably never lower than today's and no existing warning disappears.

Record it as a numbered decision in `DECISIONS.md` with the before/after table above, and show any
stored result produced under the old model with a note rather than silently re-rendering it.

**7. Needs your approval?** **Yes, explicitly** — but the scope of what you are approving is now
narrower than it looked. Parts 1 and 3 together move the demo number by **+1.0 s** and cannot remove
a warning. Part 2 is the real decision: keeping 30 s is a ~1 s change, adopting 10 s is a ~21 s
change that would switch warnings off. It still should not happen on my judgement, because it alters
a number the tool has published.

---

### D-04 — Breach pressure: which model, which severity rule?

**1. The question.** Two engines model a hull breach with two windows and two severity rules. Which
owns "what the pressures are", and which owns "is that dangerous"?

**2. Existing ORBITAL behaviour.** `mission/stressTest` `"breach"` runs the mission engine for
`STRESS.windowH` = **24 h**, samples every 10 min, records each room's `min.pressure`, and rates a
room from `LifeLimits.pressure.caution` / `.unsafe` (≈ **90 / 70 kPa**) — both editable.

**3. Mohit's proposed behaviour.** `sim/pressureSafety.pressureLoss` seals module boundaries, runs
`lifeSupport.advance` for `a.safety.eventMinutes` = **15 min**, reports per-room `lossKPa`, and flags
any room above `a.safety.pressureExposureKPa` = **1 kPa**. It also reports the counterfactual
(`isolated`: the same breach with the module's junctions sealed), which we have nothing equivalent
to.

**4. Technical consequences.** Both call the same `lifeSupport.advance`, so the physics is already
shared — **only the window and the severity rule differ**. Today a 2 kPa loss is an **error** to his
system and **nominal** to ours, on the same habitat, in two panels. The fix is to recognise that
`pressureExposureKPa` is **not a safety limit**: it is a *detection* threshold answering "is this
compartment connected to the breach?". Renaming it says so and ends the contradiction. Severity then
comes only from `LifeLimits.pressure`.

*Proof required:* M24 §10.2 test 1 — one module, one breach, same duration, same destination:
`pressureLoss(...).rooms[i].pressureKPa` must equal the suite's `rooms[i].min.pressure` to 0.1 kPa.
If it does not, one of them is building its own network and the "shared engine" claim is false.

**5. Compatibility and regression risks.** Low. No stored field changes. His 15-minute window stays
for the one-shot and the drill (it is the right window for "what happens in the first quarter hour");
the suite keeps its editable 24 h. Risk is cosmetic: `pressureExposureKPa` is renamed, so if it ever
reaches the Thresholds panel the label must say "detection", not "limit".

**6. Recommendation.** `pressureLoss` owns the pressures, including his isolation counterfactual,
which is a genuine gain. `LifeLimits.pressure` is the only severity rule. Rename
`pressureExposureKPa` → `breachDetectionKPa` and comment it as a detection threshold.

**7. Needs your approval?** **No** — engine-internal, no visible number changes, covered by a test.
Reported for the record.

---

### D-05 — Smoke exposure: 1 mg/m³, or the editable contaminant limits?

**1. The question.** Two limits decide when smoke is dangerous. Which survives?

**2. Existing ORBITAL behaviour.** `LifeLimits.tox.caution` / `.unsafe` — in the Thresholds panel
("Contaminants caution/unsafe above", mg/m³), used by `lifeSupport.readings`, the mission engine's
crew-harm model, and the stress test's room status. Printed in every report.

**3. Mohit's proposed behaviour.** `a.safety.smokeExposureMgM3 = 1`, compared directly against
`nodeValues(...).tox` in `resilience` (RES-02) and again in `emergencyDrill` (`exposedAt`, and the
room `exposed` flag in `drillFrame`). Not editable, not reported.

**4. Technical consequences.** The same physical quantity (`tox`, mg/m³) read from the same air
network against two numbers. One panel can call a room smoke-exposed while the other calls it
nominal, with no way for the user to see why. Deleting `smokeExposureMgM3` and reading `LifeLimits`
makes the drill and resilience respond to the Thresholds panel for free.

*Proof required:* M24 §10.2 test 2 — same fire, same simulated minute: the set of rooms
`resilience` marks exposed must equal the set the suite marks `tox`-unsafe. Run it with a
**non-default** `life.tox.unsafe`, so the test proves the threshold reaches both systems rather than
that two hard-coded numbers happen to agree.

**5. Compatibility and regression risks.** Low, with one honest caveat: `tox.unsafe` defaults
higher than 1 mg/m³, so **his drill will mark fewer rooms exposed than it does today**. That is a
behaviour change in his feature, decided by our editable limit. He should agree to it rather than
discover it. No stored field changes.

**6. Recommendation.** Delete `a.safety.smokeExposureMgM3`. Both read `LifeLimits.tox`. Tell Mohit
the drill's exposure count will drop at the default limit, and that he can set it lower in the panel.

**7. Needs your approval?** **No**, but it needs **Mohit's agreement** — it changes what his drill
shows. Flagged for you to pass on.

---

### D-06 — Power failure: 24 h or 72 h, and what counts as "unavailable"?

**1. The question.** Two durations and two definitions of "this system is down".

**2. Existing ORBITAL behaviour.** `mission/stressTest` `"power"` runs **72 h**
(`STRESS.slowWindowH`, editable — power and O₂ failures act over days), and reports
`impact.shed` (systems switched off by load shedding) plus `projectedH` (hours from the end of the
window to each unsafe limit at the then-current rate).

**3. Mohit's proposed behaviour.** `resilience` `"power"` runs
`a.safety.powerHours * 3600` = **24 h** and reports `SYSTEMS.filter(k => !isRunning(end, k))`.

**4. Technical consequences.** `isRunning` and `shed` are **not the same list** — a system can be
load-shed without having failed, and failed without having been shed. So two panels can give two
different answers to "what is still working after the power goes?", both correct about their own
definition and neither saying which it means. One function, `unavailable(ls) = failed ∪ shed`, in
`sim/lifeSupport.ts`, settles it. The duration becomes a property of the scenario, not a global.

*Proof required:* M24 §10.2 test 3 — after a power failure of the same duration, `unavailable(ls)`
from `resilience` must equal the suite's `unavailableSystems` as sorted arrays.

**5. Compatibility and regression risks.** Low. No stored field changes. His 24 h figure disappears
from the one-shot (it becomes the scenario window), so his panel's "after 24 hours" wording needs
updating with it — a dead label otherwise.

**6. Recommendation.** One duration per scenario (editable, defaulting to our 72 h for the suite and
his 24 h for the one-shot), and `unavailable(ls)` as the single list.

**7. Needs your approval?** **No** — engine-internal, test-covered.

---

### D-07 — Fire: one model or two?

**1. The question.** Two fire models exist. Do we keep one?

**2. Existing ORBITAL behaviour.** `MISSION.fire` plus `MISSION.spatial`
(`fireO2KgPerH`, `sootMgS`, `heatW`, `co2KgPerKgO2`, `extinguishBelowKPa`, `suppressS`), used by the
mission engine and therefore by the stress test.

**3. Mohit's proposed behaviour.** `a.drill.{fireGrowthS: 90, fireHeatW: 20000, smokeMgS: 50,
fireO2KgH: 5.4961832061, extinguishO2KPa: 15}` — a second set, used by the drill. His
`emergencyDrill` already mixes the two: it takes `co2KgPerKgO2` from `MISSION.fire` and everything
else from `a.drill`.

**4. Technical consequences.** Checked value by value against ours, and **four of his five fire
constants are exact duplicates at identical values**:

| His `a.drill` | Our constant | Value |
|---|---|---|
| `fireHeatW: 20000` | `MISSION.fire.heatW: 20_000` | identical |
| `smokeMgS: 50` | `MISSION.spatial.sootMgS: 50` | identical |
| `fireO2KgH: 5.4961832061` | `MISSION.spatial.fireO2KgPerH = (20_000 / 13.1e6) * 3600` | identical — his is ours evaluated once and pasted, which is what the ten decimal places are telling us |
| `extinguishO2KPa: 15` | `MISSION.fire.extinguishBelowKPa: 15` | identical |
| `fireGrowthS: 90` | — | **genuinely new** |

**Correction:** an earlier version of this entry called `extinguishO2KPa` new behaviour we do not
have. It is not — we have had the same threshold at the same value since M15. **Only `fireGrowthS`
is new.** So D-07a is a pure de-duplication with **zero numeric change**, and D-07b is one new
optional behaviour.

**And the direction of `fireGrowthS` is not determined analytically**, which is another earlier
overstatement of mine. The ramp (`scale = min(1, t / 90)`) delivers about half the products over the
first 90 s — a deficit of ~45 s of full-power output, which is 0.05 % of a 24 h window and would
look negligible. But the fire self-extinguishes when room O₂ falls below 15 kPa, so a slower start
means O₂ falls slower, the fire may **burn longer**, and total smoke could end up **higher**. Calling
it "optimistic" was unjustified; it has to be measured on the merged engine, not argued.

*Proof required:* A-2 established by inspection that `addFireProducts` is arithmetically identical
to our inline block. That is reading, not running. The determinism test must confirm the stress
test's fire numbers are **unchanged** after the refactor and before `fireGrowthS` is introduced, so
the two effects are not confounded. Introduce the ramp as a separate commit with its own
before/after numbers.

**5. Compatibility and regression risks.** Medium, and the ordering matters. The refactor alone must
change nothing. Adding `fireGrowthS` **will** change every stress-test fire score (a ramped fire is
less severe in the first minutes) — a deliberate improvement, but it must land separately and be
recorded, or it will look like the refactor broke something.

**6. Recommendation.** One fire model in `sim/atmosphere.ts` + `MISSION.fire`. Move `fireGrowthS`
and `extinguishO2KPa` in as **a separate commit after** the identity-preserving refactor. Derive
`fireO2KgH` rather than restating it.

**7. Needs your approval?** **No** for the refactor. **Yes** for adopting `fireGrowthS`, because it
changes published stress-test fire scores. Treat it as a smaller sibling of D-03.

---

### D-08 — Who degrades the layout, and what is the emergency called?

**1. The question.** Two mechanisms express "something broke". Which one is the scenario language,
and which field name survives — `zoneId` or `targetZoneId`?

**2. Existing ORBITAL behaviour.** `stressTest` passes `emergency: { kind, atHour, zoneId }` into
`createMission` and lets the mission engine degrade things internally. It can say only *which room*.
Five kinds: `breach`, `fire`, `power`, `o2`, `contamination`.

**3. Mohit's proposed behaviour.** `resilience.emergencyLayout` **mutates the layout** — disables
exits, marks individual doors failed, closes a named passage, isolates a module — then re-audits it.
Eight kinds including `primary`, `doors`, `passage`, `isolation`, `exit`. His field is
`targetZoneId`.

**4. Technical consequences.** The two are complementary, not competing, and this is where the merge
pays for itself: his `Emergency` can say *this* door failed, *that* passage closed, *this* module is
isolated — things our stress test cannot express at all. Our suite can score, aggregate, detect
staleness and put results in a PDF — things his cannot. Making `Emergency` the scenario description
and the suite the runner takes us from 5 scenario families to 10, and the five new ones need no
time-stepped physics (a blocked door does not change the air), so they cost **one re-audit each**.

**Measured — and my earlier estimate was wrong by two orders of magnitude.** M24 §6 and the first
version of this entry said "roughly +15 % suite runtime". Measured on the demo scenario:

| | |
|---|---|
| `auditBuilding(demo)` | **0.3 ms** (mean of 20) |
| `runStressTest(demo, auto)` — the whole present suite | **929 ms** |
| 5 new re-audit-only families ≈ 5 × 0.3 ms | **1 ms** |
| **Cost of doubling the scenario families** | **+0.16 %** |

A re-audit is three orders of magnitude cheaper than a time-stepped run, so the five new families are
effectively free. Caveat: 0.3 ms is the **single-module** figure, and on a multi-module layout
`auditBuilding` also runs `structuralSafety` and, when configured, `pressureSafety`. Even at 10× it
stays under 2 %.

On the field name, see **A-1**: it is the most dangerous single line in the merge. Theirs wins on
clarity (`targetZoneId` says more), ours wins on blast radius (15 files vs 2) and on the PRNG
behaviour, which is correct in ours and subtly wrong in theirs.

*Proof required:* a test that asserts the stress test runs in the **chosen** room — assert the
reported `target.zoneId` *and* that a room-based scenario's worst-affected room is the chosen one for
a layout where one room is obviously more vulnerable. Our existing tests assert shape and
determinism, and would have passed through this bug. Plus a determinism test that a targeted and an
untargeted run differ **only** in the targeted room, proving the PRNG stream did not shift.

**5. Compatibility and regression risks.** Medium. `emergency` is part of `Mission`, and missions are
created at runtime rather than stored, so no saved data is at risk. The risk is entirely in the
resolution of one conflict hunk, and it is invisible to the compiler and to our current tests.

**6. Recommendation.** `emergencyLayout` becomes the **only** place a layout is degraded; the mission
engine keeps its internal emergency for *physics onset* (when the breach opens, when the fire
starts). Keep the field name **`zoneId`** with our consumer and its always-draw line; rename his two
call sites. Build `safety/scenarios.ts` (~30 lines) to generate `SafetyScenario[]`.

**7. Needs your approval?** **Yes** — it expands what the stress test reports from 5 families to 10,
which changes the demo, and it is a decision Mohit has a stake in since it is his type that becomes
the shared language.

---

### D-09 — One status scale, and the score-100-with-UNSAFE contradiction

**1. The question.** (a) Four status vocabularies now exist — do we reduce them to one? (b) Do we
accept that a pressure or structural error sets the status to UNSAFE while costing zero points?

**2. Existing ORBITAL behaviour.** Three of the four are ours:
`audit.overallStatus` → `safe | caution | unsafe`; `lifeSupport.Status` →
`nominal | caution | unsafe`; `stressTest.RATING_LABEL` → `Resilient | Degraded | Fragile`.
Scoring: `scoreFindings` deducts per finding within its `Category`, capped by
`ASSUMPTIONS.categoryMax`, where `structure` is deliberately **0** — M9's multi-storey findings were
added as findings, not points, so that single-floor scores did not move.

**3. Mohit's proposed behaviour.** `mission/readiness` adds a fourth:
`NOT READY | READY WITH WARNINGS | READY | AWAITING AUDIT`, plus per-subsystem
`critical | warning | nominal | unknown`. It also introduces `Finding.safetyCategory` — a second,
**unscored**, parallel taxonomy (`Structural Integrity`, `Pressure Integrity`, `Emergency
Evacuation`, `Module Connectivity`, `Life Support`) — and all 12 of his new findings declare
`category: "structure"`.

**4. Technical consequences.** (a) Four scales means four mappings in the UI and no way to combine
results; one three-value `SafetyStatus` with four display maps fixes it without touching stored
values. (b) The contradiction is real and reachable: **the audit can report a full score and status
UNSAFE at the same time.** That is a misleading success state, which CLAUDE.md #9 forbids outright.

**Correction: this defect is ours, and it exists today.** Earlier versions of this entry and of M24
§3 (D-8) described it as something the merge introduces. It does not. Measured on `main` at
`7ea0446`:

- `STR-01..08` are emitted from one helper in `domain/building.ts` with `category: "structure"`, and
  **seven of the eight are `severity: "error"`** (only `STR-02` is a warning). `categoryMax.structure`
  has been `0` since M9.
- Demonstrated on the demo scenario with a colliding upper storey: `STR-01` *(Upper deck collides
  with Ground floor, error)* and `STR-08` *(Upper deck has no stair or ladder, error)* both appear,
  the status is `UNSAFE`, and the score breakdown shows **`structure` is not listed at all** — the
  two errors cost **0 points**. The score came out 65/100 purely from the demo's three intentional
  issues; removing the bad storey leaves the same 65 with a different status.
- After the merge: **21 of the 39 rule IDs** land in the unscored `structure` category — our
  `STR-01..08` plus his `STR-09..14`, `PRE-01..03`, `RES-01..03` and `MOD-03`. **13 of the 21 are
  new.** His `MOD-01` and `MOD-02` correctly use `category: "egress"` and are scored.

So the merge does not create this; it takes it from 8 unscored rules to 21, and adds pressure and
resilience **errors** to the set. **That changes the timing: this is the one remaining decision that
is not blocked on the merge, and it could be fixed on our branch first.**

Three options:

| | Option | Cost |
|---|---|---|
| i | give `structure` a non-zero `categoryMax` | **every existing score changes**; saved comparisons, three docs and the deck all become wrong |
| ii | add scored `pressure` and `resilience` categories | new numbers to justify, and `structure` is still 0 |
| iii | leave the scores; make the output state it | wording and one helper |

*Proof required:* M24 §10.2 test 5 — over a fixture set (demo; demo + overlap; demo with a locked
door; a 2-module layout), `overallStatus(findings)` and `worst(rooms.map(r => r.status))` must never
point in opposite directions, and whenever `hasUnscoredFindings` is true the report must say so.
A test that only checks the number would pass today.

**5. Compatibility and regression risks.** (a) Low — `AuditResult.overallStatus` keeps its stored
`"safe" | "caution" | "unsafe"` values, with two conversion helpers, so saved results still load.
(b) Option (i) is the regression risk: it would invalidate every saved audit score and every
comparison in the library, and silently change what the deck claims. Option (iii) has none.

**6. Recommendation.** (a) One `SafetyStatus`, four display maps, stored values untouched.
(b) **Option (iii):** keep the scores as they are, and wherever a score is shown alongside unscored
findings, show it as `100 (unscored findings present)` with the status banner taking precedence.
Smallest change, no renumbering, no false precision, and it is honest about what the score covers.

**7. Needs your approval?** **Yes for (b).** Whether the score should fall when a pressure error is
found is a judgement about what the number means to a judge or a user, not an implementation detail.
**No for (a)** — internal.

---

### D-10 — Do the ~30 new limits reach the Thresholds panel?

**1. The question.** Remote adds about 30 hard-coded constants. Do they go through
`src/thresholds.ts` like every other limit, or stay in code?

**2. Existing ORBITAL behaviour.** `src/thresholds.ts` is the single editable source: three groups
(`layout`, `life`, `stress`), a `FIELDS` catalogue that drives **both** the dialog and the report's
"thresholds in force" table, `validateThresholds` with ordering rules and consequence warnings,
persistence in `orbital.thresholds` (schema 1) with `.unreadable-backup` recovery, and three
converters. **It returns the `ASSUMPTIONS` object itself when the layout group is at its defaults** —
an identity, which three engines test (`a !== ASSUMPTIONS`) to pick a fast path or to decide whether
to include `a` in a cache key.

**3. Mohit's proposed behaviour.** `ASSUMPTIONS.safety` (14 values), `ASSUMPTIONS.drill` (13) and
`ASSUMPTIONS.control` (6) — all hard-coded, none in `FIELDS`, none in the dialog, none in any report.

**4. Technical consequences.** For a tool whose stated premise is that **every limit is a visible,
editable prototype assumption**, 30 invisible limits is the single biggest regression the merge
brings. It is also a correctness question, not just a UX one: a report that lists the thresholds it
compared against would be silently incomplete, which breaks the "explain what was checked"
requirement (CLAUDE.md #3). After D-04 … D-07 delete the duplicates, the real count is **~17 new
editable fields, not 30** — and `stepS`, `maxMinutes`, `startHour` are presentation, not safety, so
they stay as a small non-editable constant.

Four changes, no new mechanism: `Thresholds` gains `safety` and `control`; ~17 `FIELDS` rows with
honest `help` and `uses` text; new ordering rules (`minJunctionWidthM ≤ minPassageWidth` — a junction
narrower than a person is nonsense; `roomLoadLimitKgM2 ≥ floorLoadLimitKgM2`;
`crewHealthCritical < crewHealthWarning`; `extinguishO2KPa < life.o2.caution`); and `toAssumptions`
spreads the new blocks **inside the existing identity shortcut**.

Then one shared `SafetyLimits` bundle: a safety system **takes** its limits and never imports
`ASSUMPTIONS` / `LIMITS_LS` / `STRESS` except as a default parameter value. That makes "did the panel
reach this system?" a **compile-time** question.

*Proof required:* two tests. (1) `toSafetyLimits(DEFAULT_THRESHOLDS).assumptions === ASSUMPTIONS` —
**identity**, not deep equality. This is what preserves the engines' fast paths and cache keys, and
it is the thing this step is most likely to break. (2) For every `FIELDS` row, set it away from its
default and assert the output of **every** system its `uses` text claims actually changes — making
the `uses` column, which is printed in the report, a tested claim instead of a comment.
Plus **A-3**: keep `useLifeSupport`'s `limits` parameter through the merge, or life support silently
stops responding to the panel.

**5. Compatibility and regression risks.** Medium but well-bounded. `orbital.thresholds` stays at
schema 1 and `loadThresholds` already rebuilds from `FIELDS`, taking only known fields — so a store
written by the current build loads in the merged build and the new fields take their defaults, with
no migration. The risk is the identity shortcut: break it and every cached evaluation misses and
every "unchanged at defaults" guarantee goes with it.

**6. Recommendation.** **All ~17 go through `thresholds.ts`.** Introduce `SafetyLimits` so new
engines cannot bypass the panel by construction. Keep the identity shortcut and test it.

**7. Needs your approval?** **No** — it restores an existing project constraint rather than changing
one. Reported because it is ~17 new dialog rows, which is visible work and visible UI.

---

### D-11 — Do saved layouts, missions and reports survive?

**1. The question.** What breaks for a user who saved work with the current build and opens it in
the merged one — and what do we have to fix for that answer to be "nothing"?

**2. Existing ORBITAL behaviour.** Four versioned localStorage stores, all schema 1
(`orbital.layouts`, `orbital.missions`, `orbital.thresholds`, `orbital.results`), each with
`.unreadable-backup` recovery for data it cannot read, plus the M23 cross-tab guard that refuses a
save when another tab wrote first. Reports are `REPORT_VERSION 1.0`, Markdown and offline PDF,
byte-stable for a given model.

**3. Mohit's proposed behaviour.** `types.ts` changes are **additive**: new optional fields
(`modules`, `moduleConnections`, `coreIsolated`, `equipmentKg`, `crewExcluded`, `additionalDoors`,
`supports`, `wallThickness`, `floorPitch`, door `height`/`id`, exit `kind`/`hatches`/`state`),
`Habitat.shape` widened to `"rectangle" | "cylinder"`, `DoorState` widened via `OperationalState`.
`SCHEMA_VERSION` stays **1** and `storage.ts` is untouched. He extended `validate.ts` (+84) to cover
the new fields.

**4. Technical consequences.** Loading **forward** (old data, new build) is safe: every new field is
optional and `validate.ts` accepts its absence. Loading **backward** (new data, old build) is not,
because `SCHEMA_VERSION` did not change — a layout with `modules` opens in the current build, which
ignores them, and the next save drops them. That is an acceptable one-way door for a hackathon
prototype, but it should be a decision rather than an accident.

Three things do need fixing, and they are the reason this is a decision and not a note:

- **The stale keys (A-4).** One shared `layoutKey(s)` in `domain/building.ts`; `auditInputKey`,
  `stressKey` and `evaluationKey` all build on it, and `evaluationKey` also includes
  `optimizationContext`. ~10 lines. Without it the merged app shows stale results as fresh and the
  optimizer serves one module's cached evaluation for another's floor.
- **Report coverage.** `report/auditReport.ts` types against `StressResult` and has no section for
  structural, pressure, resilience, drill or readiness results; `Finding.safetyCategory` and
  `location` are not rendered; the thresholds table misses the new fields (D-10 fixes that one for
  free, since `FIELDS` drives it). `REPORT_VERSION` must go to **1.1**.
- **Stored results under a changed model (D-03).** A result in `orbital.results` produced before the
  evacuation change, re-displayed after it, shows a number a fresh run would not reproduce.

**PDF encoding: no risk.** `toWinAnsi`'s `MAP` already covers `₂`→`2`, `–`, `—`, `≤`, `≥`, `→`, `•`,
and anything unmapped degrades to `?` rather than corrupting the file. His new strings use only
already-mapped characters — checked.

*Proof required:* a layout saved by the current build must load in the merged build with **no
findings lost**; `SCHEMA_VERSION` still 1; `.unreadable-backup` recovery still works; the cross-tab
guard still refuses a conflicting write; the same report model still produces **identical PDF
bytes**; and a multi-module layout renders to Markdown and PDF with no `?` glyphs and no empty
sections. None of this is provable by compiling.

**5. Compatibility and regression risks.** Low for layouts, **medium for stored results** because of
D-03, and **high for the stale keys** if they are not fixed before anything is demonstrated — a
judge changing a module and seeing an unchanged audit is the worst possible failure mode for a tool
whose whole claim is that it checks things.

**6. Recommendation.** Keep `SCHEMA_VERSION` at 1 and accept the one-way door, stated in
`DECISIONS.md`. Fix the stale keys as **step 2 of the merge, before anything else** — it is 10 lines
and it is blocking. Bump `REPORT_VERSION` to 1.1 and add the missing sections. For stored results
produced under the old evacuation model, show the stored value with a note rather than silently
re-rendering it.

**7. Needs your approval?** **Yes, for the one-way door** — accepting that a layout saved in the
merged build loses its modules if opened in an older build is a user-facing trade-off.
**No** for the stale-key fix; that is a bug, and I would rather fix it than discuss it.

---

## Part C — What needs your approval

| # | Decision | Approval | Why |
|---|---|---|---|
| **D-01** | Merge first, on a trial branch | **Required** | the go-ahead for the merge itself |
| **D-03** | One evacuation model, 30 s kept; EGR-06 +1.0 s measured | ✅ **APPROVED 2026-12-12** | recorded as D-043; blocked on D-01 |
| **D-09b** | ✅ **IMPLEMENTED 2026-12-12** (D-044). Full score + UNSAFE: state it rather than rescore. **Defect is ours and exists today** — 7 of our 8 `STR` rules are unscored errors; 21 of 39 rules unscored after the merge | **Required** | a judgement about what the score means; **the only one not blocked on D-01** |
| **D-11** | ✅ **IMPLEMENTED 2026-12-12** (D-046), backward compatibility tested in `src/m24compat.test.ts`. `SCHEMA_VERSION` stays 1 (one-way door) | **Required** | user-facing trade-off |
| **D-02** | ⚠️ **PARTLY IMPLEMENTED 2026-12-12** (D-045): layer created, `stressTest.ts` moved, guard test added; the other 3 files are on `origin/main`. `src/safety/` layer, 4 file moves. **Verified: 0 upward edges remain** | **Required** | changes the shape of the tree; tell Mohit first |
| **D-08** | ⚠️ **PARTLY IMPLEMENTED 2026-12-12** (D-047): 3 of the 5 new families built on existing engines (8 of 10 total); module passage and module isolation need the merge. Measured at 0.5 ms for the set. 5 → 10 families. **Measured cost +0.16 %**, not the +15 % first claimed | **Required** | changes the demo; Mohit has a stake |
| **D-07b** | Adopt `fireGrowthS` — the **only** genuinely new fire constant; direction unmeasured | **Required** | changes fire scores; smaller sibling of D-03 |
| D-05 | Smoke limit → editable `LifeLimits.tox` | Mohit's agreement | reduces what **his** drill reports |
| D-04 | `pressureLoss` owns pressures; rename the detection threshold | No | engine-internal, test-covered |
| D-06 | One power duration; `unavailable(ls)` | No | engine-internal, test-covered |
| D-07a | Single fire model (de-duplication) | No | **4 of his 5 constants are exact duplicates at identical values** — zero numeric change |
| D-09a | One `SafetyStatus` | No | internal; stored values untouched |
| D-10 | ~17 new limits go through `thresholds.ts` | No | restores an existing project constraint |
| D-11 | Shared `layoutKey` stale-key fix | No | a bug; blocking |

---

## Part D — What I have not verified

Stated plainly, because the instruction was not to assume correctness from compilation — and that
cuts both ways.

1. **I have not compiled or run the merged tree.** Every statement about the merge is from reading
   the code and from `git merge-tree --write-tree` (read-only: it writes one object, no ref, no
   index, no working-tree file). "This will work" means "I read it and it should".
2. **I have not verified that Mohit's new physics and structural numbers are right.** I traced where
   each value comes from and whether two systems disagree. Whether `floorLoadLimitKgM2 = 150`,
   `loadEccentricityRatio = 0.35` or `maxSupportReachM = 3` is a sensible screening limit is not
   something I can establish, and none of them should be described as anything but a team guess.
3. **His 14 new files have never been compiled against our branch.** I checked every signature his
   new code calls across the merge base (`advanceMission`, `applyAction`, `createMission`, `netOf`,
   `opsStart`, `atmosphere.nodeValues`, `lifeSupport.advance`, `isRunning`) and all are identical, so
   a correct merge *should* compile. That is an inference.
4. **Our 597-test green run proves nothing about the merged tree.** It covered our tree without his
   commits. His 5 new test files have never run beside ours, and test interaction is exactly what
   the M23 three-consecutive-runs practice exists to catch.
5. **A-5 is incomplete.** I confirmed `floorScenario` guards cylinder floors and that
   `FloorsDialog` still writes the ignored values, but I did not trace every consumer of the raw
   `Floor.width`. Needs checking after the merge.
6. **`origin/main` moved three times while M24 was being written** — 2 commits, then 4, then 5, and
   the conflict set from 6 files to 7. Everything above is true of **`e30f466`** and of nothing
   later. I have not read the fifth commit's 3D changes beyond confirming they do not conflict and
   do not touch the safety engines.
7. **I have not verified the provenance or licence of the new 873 KB `.glb` model**, only where it
   sits and how it loads.
