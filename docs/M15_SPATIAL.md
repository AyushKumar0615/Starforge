# ORBITAL M15: Spatial life support and predictive operations

Status: implemented (2026-11-25). No new dependency, no paid service. Layout schema unchanged; the mission store keeps schema 1 (every new field is optional).

## 1. Audit of M14 (architectural opportunities)
M14 (commit 387018e) gave the mission a crew, a schedule, logistics and decision support on top of the M12 lumped life-support model. What limits it most:

1. **One well-mixed atmosphere.** O₂, CO₂, pressure and temperature are single numbers for the whole habitat. A breach, a fire or a scrubber far from the crew changes every room at once, doors and hatches do nothing, and isolating a room is impossible. Crew location only matters through a heuristic (smoke "full on the burning storey, a third elsewhere").
2. **No contaminants.** Smoke is a harm rate, not something that spreads, is filtered or is contained.
3. **The forecast is clairvoyant.** `forecast` runs the engine with the seeded reliability plan, so it "predicts" random failures it could not know. The advisor inherits this.
4. **The forecast only runs while paused**, on the main thread.
5. **Logistics are shallow.** Consumption is per crew average (only O₂/CO₂/heat follow activity); there are no allocation priorities (water for drinking vs electrolysis, power shedding order, rationing) and no shortage projection that accounts for resupply.
6. **Evacuation ignores routes.** Everyone always reaches the exit, even from a room behind a locked door.
7. **Cascades are limited** to fire damaging equipment in its room.
8. **3D shows markers, not conditions.**

Architectural opportunity: the M12 `step` has one gas-and-heat section; making it replaceable lets a zonal (room network) model plug in under the same power, water, equipment, mission, forecast, advisor, report and 3D code. If the habitat-level readings report the **worst room**, then status, alerts, unsafe hours, trends, objectives, forecasts and the advisor all become spatially aware without rewriting them.

## 2. Scope
| Area | M15 feature |
|---|---|
| Spatial life support | Zonal model: one node per room plus one circulation node ("hall") per storey; links through each room's door and through vertical connections (shafts only with the air utility). O₂, CO₂, N₂ (moles), temperature and airborne contaminants per node. Exchange per link from fan-driven ventilation, natural mixing, and pressure-driven flow through open doors; closed (isolated) doors and hatches only leak. Equipment acts where it stands: O₂ generator and CO₂ scrubber/filter in their equipment room, crew breathing in the room each person is in, thermal control ducted to every node. |
| Emergencies | Room-specific hull breach (gas lost from that room), fire (consumes that room's O₂ by Huggett's rule, heats it, emits smoke; goes out when that room's O₂ is too low), new **contamination** scenario (chemical leak in a room until repaired). Isolate/reopen any room or vertical hatch. Shelter the crew in a chosen room. Evacuation only for crew whose room has an egress route. Cascade: equipment rooms above 45 °C for 30 min fail their equipment. |
| Logistics | Per-crew consumption of food, water and O₂ by activity (normalised to the daily averages); allocation priorities (water: oxygen first / drinking first; power: protect air / protect temperature; food ration 100 % / 75 %); inventory projection with the resupply schedule and expected spares demand; first shortage date per resource. |
| Live prediction | Forecast in a Web Worker, refreshed every 2 s while running (main-thread fallback); the reliability plan is hidden from every forecast (failure risk is reported as a probability); fatigue peaks; resource shortages within the horizon; worst room. |
| Advisor | Same ranking rules, run on the hidden-plan forecast, with room-level candidates (isolate, reopen, shelter, allocation) and explained consequences (end-of-horizon changes, alternatives considered). |
| 3D | Room atmosphere overlay coloured by a chosen metric (status, O₂, CO₂, pressure, temperature, contaminants); ventilation links (door and hatch markers, open/isolated); breach/leak markers in their room; crew capsules in their actual room. |

## 3. Architecture
- `src/sim/atmosphere.ts` (new, pure): `buildNetwork(layout)` (cached per layout object), `initialAir`, the zonal gas/heat step (`zonalFor(net)` returns the hook used by `lifeSupport.step`), `nodeReadings`, `worstRoom`.
- `src/sim/lifeSupport.ts`: `Habitat.zonal?` replaces the lumped gas-and-heat section; `Habitat.crewAt?` places crew metabolism; `Habitat.waterScale?` per-activity water use; `readings` reports the worst room (plus a contaminants reading) when zonal. Without `zonal` (every M12/M13/M14 path) the code path is unchanged.
- `src/mission/mission.ts`: `Ops.spatial` selects M15. Spatial emergencies, isolation, shelter, route-aware evacuation, allocation, per-crew consumption, overheat cascade.
- `src/mission/logistics.ts` (new, pure): inventory projection and shortages.
- `src/mission/advisor.ts`: hidden plan, failure risk, fatigue and shortage predictions, room candidates, consequences.
- `src/mission/forecastClient.ts` + `forecastWorker.ts` (new): latest-wins background forecast, main-thread fallback.
- UI: `MissionPanel` (rooms table, logistics and priorities, live forecast, consequences); `Habitat3DView` (room overlay, ventilation links).

Versioning: like M14 (D-029), the model is chosen by saved data — `ops.spatial === true` → M15; `ops` without it → M14; no `ops` → M13. Old missions replay bit-identically.

## 4. Phases
1. Zonal engine and hook. 2. Mission integration (emergencies, isolation, shelter, evacuation, cascade). 3. Logistics and priorities. 4. Hidden-plan forecast, worker, advisor. 5. Dashboard and 3D. 6. Tests, benchmarks, browser checks, docs.

## 5. Acceptance criteria
- M13 and M14 missions give identical results (all 399 existing tests pass unchanged, except where a test asserted the clairvoyant forecast).
- Zonal model: mass of every gas is conserved by exchange; with all doors open and fans on, a nominal habitat stays nominal and near-uniform; a single-room habitat matches the lumped model closely.
- Fans off → CO₂ builds where the crew sleeps, not in the scrubber room. Isolating a breached room keeps the other rooms pressurised; isolating a burning room starves the fire; contamination stays mostly in an isolated room.
- Crew health follows each person's room; crew behind a locked door cannot evacuate.
- Same seed + same actions → same result across chunking and save → reload.
- Forecast never uses future planned failures; the advisor recommends isolation or suppression for a fire, sealing/isolation for a breach, repair/isolation for contamination.
- Logistics projection matches a direct engine run for food within 1 %.
- Benchmarks reported against M14.

## 6. Implementation notes and results
See TEST_PLAN "M15" for measured numbers (30-day mission ≈ 3.4× the M14 model; 48 h forecast ≈ 32 ms in a worker; advisor ≈ 0.9 s for 15 forecasts). Also implemented after the first browser check: a drill that has not started is hidden from forecasts, and the advisor only offers to isolate hazard rooms. Coefficients (prototype assumptions, `ATMOS` in atmosphere.ts): fan exchange 0.1 m³/s per open link, natural 0.01 m³/s, closed door/hatch leak 0.0005 m³/s, pressure-driven flow up to 1 m³/s per open door at 2 kPa difference, heat exchange carried by the air plus 40 W/K partition conduction, contaminant deposition 0.5 /h, filter flow 0.1 m³/s through the scrubber room with fans on; fire O₂ use from 20 kW at 13.1 MJ per kg O₂ (Huggett's rule), soot 50 mg/s; chemical leak 15 mg/s; contaminant limits caution 1, unsafe 20 mg/m³ (prototype, not an exposure standard); equipment overheat 45 °C for 30 min.

## 7. Limitations
- Zonal ("well-mixed room") model: no flow field, no stratification, no humidity; the hall node lumps all circulation space of a storey; hull heat loss is split by volume.
- One generic contaminant species (smoke or chemical), with prototype limits.
- Evacuation checks that a route exists from each person's room, not its conditions along the way or its congestion; transit time is not simulated.
- Fire does not spread between rooms (it heats and smokes them; equipment may fail from heat).
- Priorities are presets, not an optimiser. The advisor is still greedy over actions available now.
- The background forecast lags the running mission by up to ~2 s of real time (shown with its time stamp).
- Performance: the 30-day mission costs ≈ 3.4× the M14 model on the three-deck demo and grows with the number of rooms; the advisor takes ≈ 1 s (≈ 4 s in the browser pane) for a fire.
- Habitat-average rates ("unsafe … in X h at the current rate") still come from the lumped totals; the live forecast is the room-aware prediction.
- 3D overlays use the editor's layout (like M13 markers); if it differs from the mission snapshot, open the mission's habitat.
