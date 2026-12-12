# M24 — Interface contracts for the three engines ORBITAL does not have

**Status: contracts only. None of these three files exists on this branch.** They are on `origin/main` and the
merge is on hold, so this document records exactly what ORBITAL will call and what it assumes, and
`src/safety/contracts.test.ts` checks the contracts the moment the files arrive.

Nothing here is an implementation. No replacement module, egress or evacuation engine has been written, and
the code that would consume these is not wired up — `src/safety/scenarios.ts` imports none of them. See
[DECISIONS.md](DECISIONS.md) D-043 and D-047 and
[M24_DECISION_REGISTER.md](M24_DECISION_REGISTER.md) D-02, D-08 and D-043.

**Every threshold named here is a prototype assumption chosen by the team.** Nothing in this document is
derived from, or claims compliance with, a NASA, ESA or any other standard.

## Contract status

The test file reads this table. Keep the third column accurate — it is the one place that says whether the
engines have landed, and a mismatch between it and the file system fails the suite.

| Engine | Contract | On this branch |
|---|---|---|
| `src/domain/modules.ts` | C-1 — module topology | present (arrived with the origin/main merge, 2026-12-13) |
| `src/domain/moduleEgress.ts` | C-2 — egress across modules | present (arrived with the origin/main merge, 2026-12-13) |
| `src/sim/crewEvacuation.ts` | C-3 — queued group evacuation | present (arrived with the origin/main merge, 2026-12-13) |

---

## C-1 — `src/domain/modules.ts` (module topology)

What the two blocked D-047 scenarios need in order to degrade a layout.

**Types** (on `HabitatScenario` and `HabitatModule`, all optional so `SCHEMA_VERSION` stays 1 per D-046):

```ts
type OperationalState = "open" | "closed" | "locked" | "disabled" | "failed";
type ModuleConnection = { id: string; from: string; to: string; kind: "corridor" | "airlock" | "door"; width: number; height: number; state: OperationalState };
// HabitatScenario gains: modules?, moduleConnections?, coreIsolated?
// HabitatModule gains:   isolated?
```

**Exports ORBITAL expects:** `modulesOf`, `moduleGraph`, `connectionGeometry`, `CORE`, `MAX_MODULES`,
`moduleScenario`, `passageOpenings`.

**What ORBITAL will call:** `modulesOf(s)` to list modules in a fixed order, and nothing else directly. The
scenarios reach the topology through C-2.

**Assumptions ORBITAL makes, which C-1 must not violate:**

1. **Pure and deterministic.** Same scenario in, same result out, no clock and no `Math.random()`. The egress
   scenarios are cached by `stressKey`, so a non-deterministic topology would make saved results wrong.
2. **No mutation of the input.** `scenarios.ts` builds degraded copies with spread and relies on the engines
   leaving the original alone; `scenarios.test.ts` asserts the layout is byte-identical after a run.
3. **A layout with no `modules` behaves exactly as today.** Every single-module layout — which is every
   layout saved before the merge — must produce the same egress result it produces now. This is the D-046
   backward-compatibility rule and `src/m24compat.test.ts` is where it is checked.
4. **`state` is data, not a verb.** Setting a connection's `state` to `"closed"` is how ORBITAL expresses the
   degradation; nothing in C-1 may act on that change by itself.

## C-2 — `src/domain/moduleEgress.ts` (egress across modules)

The engine both blocked scenarios actually read.

```ts
function analyseModuleEgress(s: HabitatScenario, a?: Assumptions, includeChains?: boolean): Map<string, ReturnType<typeof analyseBuildingEgress>>;
```

**The key fact, already verified against `origin/main`:** the value type is the same per-module shape
`safety/scenarios.ts` already consumes from `analyseBuildingEgress` — `{ floors, landingCost, chains,
disconnectedFloors, unreachable, evacuation }`, keyed by module id. So the integration is local:

- the private `measure()` helper in `scenarios.ts` sums `unreachable` and the zone count across modules
  instead of reading one building, and takes the **worst** `evacuation.groupEstimateS`, not the mean;
- "module passage closed" sets the worst connection's `state` to `"closed"`;
- "module isolated" sets the worst module's `isolated` to `true`;
- `add()`, `scoreOf`, `worseThan` and the status rules **do not change**.

**Assumptions:**

1. `evacuation.groupEstimateS` is `null` when any room in that module cannot reach an exit — the same
   convention `analyseBuildingEgress` uses. `scenarios.ts` treats `null` as "worse than any number".
2. Rooms are counted once. A room in two modules' maps would double-count the reachability score.
3. A closed or failed connection removes the passage from the graph; it does not become a wall that rooms
   can route around.
4. `includeChains: false` must still return correct `unreachable` and `evacuation`. ORBITAL asks for chains
   only when it draws them.

## C-3 — `src/sim/crewEvacuation.ts` (queued group evacuation)

What D-043 needs. Approved, not started, because this file does not exist here.

```ts
function planEvacuation(...): { lastOutS: number; perCrew: ... };
```

**The agreed model (D-043):** ORBITAL adopts the queued evacuation — crew leave in order through an exit of
finite width rather than all at once — and **keeps ORBITAL's 30 s response delay**, not the drill's 10 s.

**Measured on the demo layout: this is a +1.0 s change to the EGR-06 estimate, and never a decrease.** No
layout that warns today stops warning. That measurement is the reason the decision was approved; it is
restated here because the signature alone does not show it.

**Assumptions:**

1. **Monotonic in the response delay.** A larger delay never produces a smaller `lastOutS`. If C-3 violates
   this, a layout could pass EGR-06 by making the crew slower, and the decision has to be reopened.
2. Pure and deterministic, for the same reason as C-1.
3. The exit width ORBITAL passes is the `Exit.width` already in the schema, in metres.

---

## What this does not cover

- **No test here calls any of the three engines.** The shape tests activate when the files land; until then
  they are skipped and the suite reports them as blocked. Calling a fake would be testing the fake.
- **Behaviour is documented, not asserted.** The assumptions above are what ORBITAL relies on; most cannot be
  checked by a test that has no implementation to run. They are the review checklist for merge day.
- **The merge itself.** These contracts do not resolve the nine-file conflict set, and three of those files
  are ones M24 changed. See the register.
