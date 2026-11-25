# ORBITAL M14: Mission operations and decision support

Status: implemented (2026-11-25). No new dependency, no paid service. Layout schema unchanged; the mission store keeps schema 1 (new fields are optional).

## 1. Audit of M13 (what limits it most)
M13 (commit 17dcc18) is a sound base: a pure, deterministic engine on the M12 life-support model, whole 10 s steps, a self-contained layout snapshot and validated storage. Its most valuable remaining limitations, in order:

1. **The crew is one aggregate.** No individuals, no daily routine, no location in the habitat, no fatigue. Metabolic load is a flat daily average, so a schedule cannot matter.
2. **Repairs cost nothing.** Fixed times, always succeed, no crew time, no spare parts. There is no operational trade-off in fixing things.
3. **Only one scripted emergency.** Equipment never fails on its own and nothing cascades (a fire next to equipment does not damage it).
4. **Consumables are life-support only.** No food, no spares, no resupply: long missions cannot be planned.
5. **No decision support.** The dashboard shows current rates and a linear time-to-unsafe, but the user cannot ask "what happens over the next day?" or "which action helps most?", even though the engine is pure and can answer exactly that.
6. **No reporting.** After a mission there is no summary, no export and no way to compare two runs.
7. **3D shows events but not people.** Crew location is invisible.

Out of scope (kept honest): localised gas model per room, transit spacecraft life support, real medical modelling, AI-generated safety decisions (decision support here is a deterministic simulation forecast, ranked by stated rules).

## 2. Scope
| Area | M14 feature |
|---|---|
| Crew and scheduling | Individual simulated crew members (role, health, fatigue, current activity, location zone); daily schedule (sleep, hygiene, meals, work, exercise, personal time) as one shift or two groups 2 h apart; activity-dependent O₂ use, CO₂ and heat (normalised so the daily total equals the M12 per-crew average) |
| Operations and resources | Repairs take crew time (an assigned crew member; engineers faster; fatigue slows work; evacuation pauses work); spare kits consumed per repair (none left → improvised repair at 3× the time); food stock; scheduled resupply (food, water, spares, N₂) |
| Emergencies | Seeded random equipment failures from a per-system MTBF (precomputed at creation, so reproducible); cascade: an unsuppressed fire damages equipment in the burning room |
| Decision support | Forecast: the real engine run ahead 48 h from the current state (first unsafe reading, lowest crew health, unsafe hours, projected values); Advisor: every action available now is simulated 24 h ahead and ranked by explicit rules; a greedy plan of up to 3 actions; each recommendation shows its forecast numbers against doing nothing |
| Analytics | Mission report (outcome, objectives, time in each status, peaks, consumption totals, energy, crew-hours by activity, repairs, response times) with Markdown/JSON download; comparison of any two saved missions |
| 3D | Crew members shown in their current room (coloured by simulated health); Locate a crew member's room from the dashboard |

## 3. Architecture
- `src/mission/crew.ts` (pure): roster, schedule, activity at a time, location zone, metabolic factor.
- `src/mission/mission.ts`: the engine. A mission with `ops` uses M14 operations; **a mission without `ops` (every M13 mission) runs exactly as before** (the M13 tests still run unchanged against it). New state fields are optional.
- `src/sim/lifeSupport.ts`: optional `Habitat.metabolic` multiplier on O₂ use, CO₂ and crew heat (default 1, so M12/M13 are unchanged).
- `src/mission/advisor.ts` (pure): `forecast`, `candidates`, `evaluate`, `advise` (a generator, so the UI can yield between candidates and stay responsive).
- `src/mission/report.ts` (pure): `missionReport`, `reportMarkdown`, `compareReports`.
- `missionStore.ts`: validates the new optional fields; M13 records load unchanged.
- UI: `MissionPanel` (crew, schedule, supplies, forecast, advisor, report, compare); `Habitat3DView` (crew markers).

## 4. Implementation phases
1. Crew, schedule and metabolic load. 2. Crew-time repairs, spares, food, resupply. 3. Random failures and fire cascade. 4. Forecast and advisor. 5. Report and comparison. 6. Dashboard and 3D. 7. Tests, benchmarks, browser checks, docs.

## 5. Acceptance criteria
- M13 missions (no `ops`) give bit-identical results to M13; all 377 existing tests pass unchanged.
- M14 missions are reproducible across playback chunking and save → reload → continue.
- Daily O₂/CO₂ totals over a full schedule day equal the M12 per-crew averages (±1 %); staggered shifts lower the peak metabolic load.
- A repair needs an available crew member; it uses a spare; without spares it takes 3×; fatigue and role change its duration; evacuation pauses it.
- Random failures are seeded and occur at their planned times; an unsuppressed fire in an equipment room fails that equipment.
- The forecast equals running the mission itself forward (same engine); the advisor's top action for a fire / breach / failure is the expected recovery action and is better than doing nothing by its stated metrics.
- Reports and comparisons are computed from saved state only; downloads are local files.
- 3D shows one marker per crew member in a room of the right type.
- Benchmarks reported against M13 (30-day mission, forecast, advisor).

## 6. Implementation notes and results
- **Crew** (`crew.ts`): roles cycle Commander, Engineer, Medical officer, Scientist; only the role's repair skill matters (engineer 1.0, others 0.7). Activity factors: sleep 0.7, hygiene/meals/personal 1.0, work 1.1, repair 1.6, exercise 2.5 (prototype assumptions), normalised by the schedule mean. Fatigue 0–100: sleep −8/h, light +2/h, work +3/h, repair/exercise +5/h; above 50 it slows work, down to half at 100. Rooms by activity (sleep/personal → sleep, meals → food, …; repairs in the room that holds the equipment).
- **Crew health** per member: shared exposure (M13 rules) plus smoke (full on the burning storey, a third elsewhere), no food (0.5 %/h) and sheltering beyond 12 h (5 %/h). The mission's crew health is the mean; objectives, alerts and "lowest" use the worst member; any member at 0 % fails the mission.
- **Supplies**: food 1.8 kg/crew-day, stocked for the stay (or the resupply interval) plus 10 days; resupply delivers food for the interval, tops water up to 14 days, 2 spare kits and 5 kg N₂ per crew.
- **Failures**: per-system MTBF 120 days; fire damage after 30 min of burning.
- **Standing order**: optional; uses the same repair action and rules.
- **Advisor wording**: secondary time-based reasons (caution hours, battery) are stated only when both runs cover the same span (a run that loses the crew stops early).
- **Benchmarks, tests and browser checks**: see TEST_PLAN "M14".

## 7. Limitations
- One lumped atmosphere (as M13): crew location matters only for smoke and for the 3D view.
- The schedule is a fixed template (no per-person edits, no EVA, no medical events).
- Fatigue and health are simulated scores, not physiological models; roles change only repair speed.
- The advisor evaluates actions available now (greedy, up to 3); it cannot plan a later action (e.g. repressurise after a seal finishes) until that action becomes available. Re-evaluate after the situation changes.
- The forecast runs only while paused; at 1 day/s nothing is forecast.
- Caution hours in forecasts are sampled every 10 min.
- Food, water and spares never fail or spoil; resupply always arrives.
- M13 missions keep the M13 model (no crew; reports use history-based peaks).

M15 ([M15_SPATIAL.md](M15_SPATIAL.md)) addresses the lumped atmosphere, the paused-only and clairvoyant forecast (now hidden plan, live in a worker), logistics priorities and room-level emergencies; M14 missions (no `ops.spatial`) keep this model.
