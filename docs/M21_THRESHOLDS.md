# ORBITAL M21: Editable safety thresholds

Status: implemented. No new dependency, no backend, no AI, no external API.

**Every threshold is a team-chosen prototype assumption.** None has been verified against NASA, ESA or any other standard. The panel says so at the top and labels every field "Assumption". Changing a value never makes a layout certified or safe.

## 1. What the user gets
- **Opening the panel:** a **Thresholds** button in the header opens the panel, and so does **Edit thresholds** in the audit's assumptions list. When any value differs from the default, the button reads "Thresholds · custom".
- **Three groups:**
  - **Layout rules:** volume per crew for three mission lengths, volume error level, sleep and storage area, neighbour distance, noise separation, minimum passage width, exit keep-clear depth, accessible door width, walking speed, response time, exit queue per person, group evacuation target, and points per error or warning.
  - **Life-support limits:** caution and unsafe levels for O₂, CO₂, pressure, temperature (four values), battery, water and contaminants.
  - **Stress test:** both windows, response delay, weight of caution time, weight of room scores, and the resilient and degraded ratings.
- **For each value:** its unit, the current value, the **default**, the **allowed range**, what it means, and **what uses it**. A changed value is marked and can be reset on its own. **Reset all to defaults** resets the draft, and nothing changes until **Save and apply**.
- **Validation:**
  - **Errors block saving:** a non-number; a value outside its range; caution and unsafe levels in the wrong order; temperatures not increasing; a warning costing more points than an error; a passage width that isn't a multiple of the 0.5 m route grid; degraded not below resilient; a response delay that isn't a multiple of 10 min.
  - **Warnings allow saving but explain the consequence**, for example when the habitat's normal O₂ (21.3 kPa), CO₂, pressure or set point would read as caution, or when volume targets fall as missions get longer.
- **Layout:** works on desktop (two columns per row) and on phones (full screen, one column, scrolling list, buttons kept at the bottom).

## 2. Where the values take effect

| Value group | Used by | How |
|---|---|---|
| Layout rules | Audit (in the page and in the background worker), evacuation routes on the plan and in the routes panel, the exit keep-clear drawing, the optimizer (suggestions, re-checks before apply, alternatives, worker and in-page fallback) | Passed as the existing `Assumptions` parameter, which these functions already accepted. Results go stale after a change: the audit marks itself stale, and the optimizer's input key includes an assumptions fingerprint. |
| Life-support limits | Life-support tab (status, forecasts); missions created after the change (readings, room status, recovery rules, alerts and objectives, the advisor); simulated crew harm; mission 3D colours and the helmet read-out | Carried on the habitat object (`Habitat.limits`) and as a parameter of `nodeStatus` and `healthRatePerH`. **Crew harm starts at the configured unsafe limits.** The defaults match the previous harm thresholds exactly (O₂ 16, CO₂ 1.0, pressure 70 kPa). |
| Evacuation timing (response time, exit queue, walking speed) | Route-timed evacuation in missions and the stress test | New missions snapshot it (`Mission.evacuation`). |
| Stress-test settings, plus life-support limits and layout rules | Stress test | `StressOptions.config`, `limits` and `assumptions`. The result key includes them, so the result goes stale when they change. |

**Saved missions keep their own limits.** A mission created after a change stores `limits` and `evacuation` (both validated on load). Missions saved earlier have neither, so they keep the defaults and replay exactly as before, whatever the panel says.

**Determinism:** every calculation is a pure function of the layout, the options and these values. At the defaults the converters return the original constant objects, so all earlier results are bit-identical. The full suite passed unchanged before the new tests were added.

## 3. Storage
The values are stored in browser localStorage under `orbital.thresholds` (schema 1), per browser and not per layout.
- **On load:** only known numeric fields are read. Unreadable JSON, another schema version, missing or invalid fields, or values that fail validation fall back to the defaults, with a notice, and the stored text is kept under `orbital.thresholds.unreadable-backup`.
- **Unavailable storage:** if storage can't be used, the defaults apply and the app says so.

## 4. Files
- **New:**
  - `src/thresholds.ts`: model, field catalogue, validation, converters, persistence.
  - `src/components/ThresholdsDialog.tsx`.
  - `src/thresholds.test.ts`: 21 tests.
  - `docs/M21_THRESHOLDS.md`.
- **Changed:**
  - Engines: `src/sim/lifeSupport.ts` (`LifeLimits`, `Habitat.limits`), `src/sim/atmosphere.ts`, `src/mission/mission.ts` (limit and evacuation snapshots, harm thresholds, route times by assumptions), `src/mission/missionStore.ts`, `src/mission/advisor.ts`, `src/mission/stressTest.ts`.
  - Background workers: `src/audit/auditClient.ts`, `src/optimize/protocol.ts`, `src/optimize/client.ts`.
  - UI: `src/App.tsx`, `src/components/{ResultsPanel,RouteAnalysis,HabitatCanvas,OptimizePanel,AlternativesView,StressTestPanel,MissionPanel}.tsx`, `src/mission/useMission.ts`, `src/sim/useLifeSupport.ts`, `src/view3d/{atmosphereView.ts,Habitat3DView.tsx,immersiveInput.ts,immersiveScene.ts}`, `src/styles.css`.

## 5. Limitations
- **What isn't editable:**
  - Zone conflict pairs and quiet or noisy zone types.
  - The daily-trip table (already editable per layout in the optimizer).
  - Category score maxima, the grid step, and multi-storey stair and ladder costs.
  - Physics coefficients (M15/M18) and harm *rates*; only the levels where harm starts are editable.
- **Shared, not per layout:** thresholds are per browser and are not saved with a layout or in exported JSON. A layout opened on another machine is audited with that machine's thresholds.
- **Results aren't recomputed automatically:** an existing audit or stress-test result is marked stale, not re-run.
- **Saved missions don't change:** a mission saved before a threshold change keeps the values it was created with.
- **Ranges are sanity bounds** for the prototype, not engineering limits.
