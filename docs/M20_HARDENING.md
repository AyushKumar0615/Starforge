# ORBITAL M20 (HABITERRA): Stress test hardening

Status: implemented. No new dependency, no backend, no AI scoring. Builds on [M19](M19_STRESS_TEST.md) and reuses the mission engine; no second simulator. Every number is a **prototype assumption**, not a certified limit.

## 1. Fixes

| # | Problem in M19 | M20 change | Where |
|---|---|---|---|
| 1 | When the simulated crew was lost, the engine ended the mission, so room conditions froze and every room scored alike | New optional mission flag `ops.continueAfterLoss` (used only by stress runs): the loss is recorded once (`crewLostAt`) and the simulation continues. The stress test reports the crew-loss time, and room scores follow the physics for the whole window. Missions without the flag still end at crew loss. | `mission.ts` (`stepMission`), `stressTest.ts` |
| 2 | Power and O₂ failures were repaired by the crew's standing order within 3–4 h, so they almost always scored 100 | The **baseline is now unmitigated** (nobody responds, no repairs). The tested response is the crew's repairs plus one action. Power and O₂ failures are simulated for **72 h** (breach, fire, leak: 24 h). Each scenario also reports the worst room's end-of-window O₂, CO₂, pressure and temperature, which systems were load-shed, and the projected hours until each reading becomes unsafe (existing `hoursToUnsafe`, habitat average). | `stressTest.ts` |
| 3 | Only the default room (sleep quarters) was tested | New location mode **Each room type (worst case)**: one room per zone type (the largest; up to 7), each run with and without the response. Each scenario reports its worst location: lowest unmitigated score first, then the lowest score with the response (hardest to mitigate). A per-location table is shown. A single room can still be chosen. | `stressTest.ts` (`representativeRooms`), panel |
| 4 | "Stale" compared layout objects, so a rename or a re-created identical layout flagged the result, while a change of test options did not | `stressKey(layout, options)` covers what a result depends on: crew, habitat, exits, rooms and doors, storeys, site, location mode and room. A result is stale only when one of these changes. | `stressTest.ts`, panel |
| 5 | The panel was not checked on narrow screens | Controls stack below 560 px, wide tables scroll inside their own box, long lines wrap, and numbers stay with their units. Checked at 375 px and 1024 px: no sideways page scroll. | `styles.css`, panel |
| 6 | Evacuation was instantaneous: crew left the moment it was ordered | New optional flag `ops.evacTransit` (on for new room-physics missions and for stress runs). Each person stays exposed in their room until **response time + their route's walking time (egress engine, includes stairs and door delays) + their place in the exit queue** (existing `ASSUMPTIONS.responseTime` and `exitHeadway`). Crew with no route stay where they are, as before. The stress test compares evacuating after 10 min with no response for breach, fire and leak, and reports the lowest crew health, the time until the last person is out, and stranded crew. | `mission.ts` (`applyAction` evacuate, `crewNode`), `MissionPanel.tsx`, `stressTest.ts` |

**Compatibility:** both flags are optional and validated on load. Missions saved before M20 have neither flag, so they replay exactly as before. The evacuation transit is stored in `state.transit` and validated on load.

## 2. Results on the demo layouts (development machine)

- **Single-storey demo, lunar, default room:** habitat resilience 24 / 100 (fragile).
  - Unanswered breach, fire and leak lose the simulated crew after 4.1–6.7 h. The tested responses raise these scenarios to 84–96.
  - Power failure (72 h): every system is load-shed, temperature reaches about 51 °C and the crew is lost after about 41 h (score 24). Repairs restore it (100).
  - O₂ generator failure: O₂ falls to about 17.9 kPa (caution), and about 160 kg of water is dumped.
  - Evacuating after 10 min keeps the lowest crew health at 38–41 % instead of 0 %. The last person is out about 43 s after the order.
- **3-deck demo:**
  - Default room: about 1.4 s.
  - Each room type (7 rooms): about 3.3–3.9 s in the browser and tests.
  - The last person is out about 61 s after the evacuation order.

## 3. Tests
`src/mission/m20.test.ts` (17 tests), with one block per fix:
- **Crew loss:** the engine keeps running after loss, the loss is logged once, and conditions keep changing.
- **Power and O₂:** the 72 h windows, load shedding, the unsafe status, the response improvement, and the O₂ drop with its projection.
- **Locations:** one room per type, the worst-location rule, and the effect of choosing a room.
- **Stale key:** stable under a rename or a re-created identical layout; changes with every input.
- **Evacuation:** arrival time and exit queue, exposure during transit, instantaneous behaviour without the flag, and validation of stored data.
- **Panel and benchmark.**

Two M19 assertions were updated to the new documented behaviour: the per-scenario window in the score formula, and the unmitigated power baseline. The M15 benchmark got an explicit 60 s timeout. It asserts no timing, and it had exceeded the default 5 s timeout during a parallel full run. Stress-test tests now share runs to keep the suite's CPU load down.

## 4. Remaining limitations
- When an unanswered breach, fire or leak spreads through open doors, every connected room becomes unsafe within about 2 h. Room scores are then similar because the conditions really are. The per-location table and the response scores show the differences.
- One response per scenario at a fixed 10-minute delay. No combined or optimised response plans.
- Evacuation transit uses walking times from the egress model (one person, no congestion beyond the exit queue, no smoke slowdown). Stranded crew stay in their room.
- Projections are habitat averages at the end-of-window rate, not a forecast with future actions.
- The model inherits the M15/M18 limits: well-mixed rooms, assumed coefficients, simulated crew health.
