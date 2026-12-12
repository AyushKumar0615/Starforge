# ORBITAL M19: Habitat stress test

Status: implemented; **hardened in [M20](M20_HARDENING.md)** (unmitigated baselines, 72 h power and O₂ windows, continuation after crew loss, several emergency rooms, content-based stale results, route-timed evacuation). Sections below describe M19; where they differ, M20 applies. No new dependency, no backend, no AI scoring. Layout and mission schemas are unchanged; the only engine change is an optional emergency room on missions.

**Everything here is a prototype model with assumed coefficients, not a certified safety assessment.**

## 1. What it does
**Audit & routes → Habitat stress test → Run stress test** evaluates the current layout (as of the last completed edit) under five emergencies:

| Scenario | Mission engine scenario | Tested crew response (after 10 min) |
|---|---|---|
| Hull breach | `breach` (M18 orifice flow, 2 cm² hole) | Isolate the breached room |
| Fire | `fire` (room fire, smoke, O₂ use) | Activate fire suppression |
| Power failure | `power` (no generation, battery only) | Power priority: protect temperature |
| Oxygen generator failure | `o2` (generator fails, contaminated water dumped) | Release emergency O₂ |
| Chemical leak | `contamination` (contaminants into the room) | Isolate the room |

Each scenario runs twice for 24 simulated hours: once with no action beyond the crew's standing order to start repairs, and once with the tested response. The comparison is the evidence behind each recommendation.

## 2. How it reuses existing systems
- **Engine:** `createMission` / `advanceMission` / `applyAction` / `roomStates` in `src/mission/mission.ts`, with the M15 room-level atmosphere and M18 physics (`ops.spatial` and `ops.physics`). No second simulator.
- **Limits:** room status (nominal / caution / unsafe) uses the life-support limits already shown in the mission dashboard (`LIMITS_LS`).
- **Evacuation:** `analyseBuildingEgress` flags rooms with no route to the exit.
- **Engine change (backward compatible):** `Mission.emergency.zoneId?` names the room an emergency happens in. Without it, the seeded choice is unchanged, and the random draw still happens, so other seeded picks don't shift.

## 3. Where the emergency happens
By default it is the **most-occupied room in the crew schedule** (`crew.ts`): the sleep quarters, about 10 h a day. Ties go to the largest room. Any room can be chosen instead. The site (Moon, Mars, orbit, Earth analog) follows the 3D surroundings and can be changed; at an Earth site a breach does not depressurise.

## 4. Scores (assumptions in `STRESS`, `src/mission/stressTest.ts`)
- **Room score** = 100 × (1 − (unsafe hours + 0.25 × caution hours) ÷ 24).
- **Scenario score** = 0.6 × mean room score + 0.4 × lowest simulated crew health.
- **Habitat resilience** = mean of the five scenario scores. Rating: 80 or more is *resilient*, 50 or more is *degraded*, below 50 is *fragile*.
- **Per room:** the mean over scenarios and the scenario that hurt it most.
- **Resource impact per scenario (over 24 h):** battery %, water, O₂ and N₂ reserve, spare kits, lowest crew health, time to recovery, crew lost.

## 5. Recommendations (deterministic templates)
- **Tested response:** the response is reported with its simulated effect on the score and on the number of rooms that reach unsafe, or stated as not improving the scenario.
- **Spread of the hazard:** other rooms that became unsafe through shared air.
- **Crew loss:** marked as a priority.
- **Power:** battery drawdown, when it is large.
- **Recovery:** recovered or not within the window.
- **Habitat level:** the weakest rooms (unsafe in at least half of the scenarios), the response with the biggest gain, and rooms with no evacuation route (EGR-01).

## 6. Behaviour and robustness
- **Deterministic:** fixed seed, random failures off, fixed step. The same layout and options give the same result (tested).
- **Responsive:** runs in about 30 ms slices with a progress bar and Cancel. Results are marked stale after any edit. Affected rooms can be highlighted on the plan, and each room selected.
- **Invalid layouts:** an invalid layout (validator errors, such as no exit or crew of 0) and an empty layout return a reason instead of running. Audit findings such as overlaps do not block the test.
- **Performance (development machine):**
  - Single-storey demo: about 0.6 s.
  - Three-deck demo (17 rooms): about 0.9 s.
  - 100-room storey: about 1.9 s.
  - Each run covers 10 simulated runs of 24 h.

## 7. Limitations
- The response is tested only in the chosen room. Other rooms are not each tested as the emergency room.
- One response per scenario at a fixed delay. No combined or optimised response plan.
- If the simulated crew is lost, the engine stops the mission, so the rest of the window keeps the last room conditions. Rooms in that run then score alike.
- With the crew's standing order, power and O₂ failures are usually repaired within 3–4 h, so these scenarios rarely make a room unsafe. Their resource impact is still reported.
- The model inherits the M15/M18 limits: well-mixed rooms, assumed coefficients, simulated crew health.
