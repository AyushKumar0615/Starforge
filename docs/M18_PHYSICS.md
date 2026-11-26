# ORBITAL M18: Physics and environmental intelligence

Status: implemented (2026-11-26). No new dependency, no paid service. Layout schema unchanged; the mission store keeps schema 1 (every new field is optional). Results: [M18_RESULTS.md](M18_RESULTS.md). Tests: [M18_TEST_PLAN.md](M18_TEST_PLAN.md).

**Everything below is a prototype model with assumed coefficients.** It is not a certified life-support or decompression model and must not be used for real crew safety.

## 1. Audit (what existed before M18)

| Area | Existing system (reused) | Gap found |
|---|---|---|
| Per-room atmosphere | M15 zonal model, `src/sim/atmosphere.ts`: one node per room plus a circulation node per storey; O₂, CO₂, N₂ (mol), temperature, contaminants; links through doors, stairs and air shafts; exact pairwise exchange (fans, natural mixing, pressure-driven bulk flow). | None structural. This is the M18 engine; no second engine was created. |
| Pressure loss | Hull breach removes a fixed 5 %/h of the habitat's gas (scaled to the breached room). | The loss rate does not depend on hole size, room pressure or the outside pressure (Mars and an Earth site lose air like the Moon). |
| Airlocks | 3D only (M16 `airlocks()` vestibule model, walkable). | Not in the simulation: no volume, no pressure, no hatches. |
| Thermal | Crew, equipment and hull heat per node; thermal control "ducted" to every node by volume share. | All equipment heat spread evenly over the habitat; thermal control reached every room even with the fans off. |
| Ventilation | One fans system: duct exchange on every room link. | No per-room ventilation unit. |
| Equipment | O₂ generator and scrubber act in their room; failures, load shedding, overheat cascade (45 °C for 30 min). | The dashboard showed on/off/failed/shed, not what the equipment actually produced. |
| 3D | Room tint by metric (M15), airflow particles, breach venting jet, smoke and low-pressure haze (M16), equipment lights, fans and sparks. | No way to switch individual layers; airlocks never tinted. |
| Dashboard | Mission panel: systems, rooms table (isolate, shelter), alerts and repairs. | No experiment controls; no before/after comparison of a room. |

Duplicated or disconnected logic found: the habitat totals (`s.n`, `s.tempC`) are derived from the room nodes in one place (`zonal.gas`) and read by power, water, forecast and the lumped "habitat average" rates, so no duplication was introduced there. The lumped M12 sandbox (Life support tab) remains a separate, simpler model by design (D-028); M18 does not touch it.

## 2. Versioning (compatibility)

The model is chosen by saved data, like M14/M15 (D-029): a mission created with `ops.physics === true` (and `ops.spatial`) runs M18; any other mission runs exactly as before. Airlock nodes are appended after every room and hall, so room indices are identical in both networks. New fields (`air.locks`, `air.ventOff`, `air.breachCm2`, `ls.out`) are optional and validated on load. The new-mission form enables Room physics by default (it can be unticked).

## 3. Model (units: kPa, °C, mol, m³, m³/s, W, kg)

All coefficients live in `PHYS` (and the existing `ATMOS`, `LS`) in `src/sim/atmosphere.ts` / `lifeSupport.ts`.

### 3.1 Hull breach: orifice flow
Mass fraction leaving the breached node per second:

- choked (outside/inside ≤ 0.528): `Cd·A·√(γRT)·(2/(γ+1))^((γ+1)/(2(γ−1))) / V`
- subsonic: `Cd·A·√(2γ/(γ−1)·RT·(r^(2/γ) − r^((γ+1)/γ))) / V`, r = outside/inside
- zero at or below the outside pressure.

Applied as an exponential decay of the excess above the outside pressure over the 10 s step (stable for any hole). Air, γ = 1.4, R = 287 J/(kg·K), discharge coefficient Cd = 0.6 (sharp-edged hole). Outside pressure: Moon and orbit 0 kPa, Mars 0.6 kPa (illustrative mean surface value), Earth analog site 101.3 kPa (no loss). Default scripted hole 2 cm²; experiments offer 0.5, 2 and 10 cm². Inflow of the outside atmosphere (Mars CO₂) is not modelled.

### 3.2 Airlocks
One node per exterior exit: volume `max(2, exit width + 1) × 2.2 × 2.4 m` (the same dimensions as the 3D module; one shared `AIRLOCK` constant). Inner hatch: a link to the ground-floor room whose wall holds the exit, else the ground circulation; when open it exchanges air like an open door (natural mixing plus pressure-driven bulk flow), when shut it is sealed (no leak, unlike room doors). Outer hatch: an orifice of 0.8 m² to the outside. Interlock: a hatch cannot open while the other is open. Airlocks are not living space: they are excluded from the habitat volume, the habitat totals, the worst-room readings, alerts and advisor shelter decisions; they are listed in the rooms table and tinted in 3D.

### 3.3 Heat
- Running equipment (O₂ generator 1.5 kW, scrubber 0.8 kW, recycler 0.6 kW in the life-support room; fans 0.4 kW in the work room) heats its own room. While thermal control runs, cold plates remove 80 % of that heat straight into the coolant loop (counted in thermal control's load and power).
- Base load and lighting are spread by volume (as in M15).
- Air-side thermal control reaches a room through its ventilation duct: with the fans off it acts only in its own room; a room whose ventilation unit is off gets none.
- Temperature changes pressure through the ideal gas law (no separate correction).

### 3.4 Ventilation units
Each room link (and each air shaft) has its own unit: switching it off removes that link's fan exchange (0.1 m³/s) and ducted thermal control; natural mixing through an open door continues.

### 3.5 Equipment output
Each step records what the equipment actually did: O₂ generated (kg/h), CO₂ removed (kg/h), cold-plate heat (W). The Experiments panel shows these with each system's state (running, off, no power (shed), failed).

### 3.6 Cascades (existing mechanisms, now connected)
Power cut → no generation → battery empties → load shedding (recycler, thermal, fans, O₂ generator, scrubber) → those systems stop producing → CO₂ rises, O₂ falls, temperature drifts. Thermal control off → equipment room heats (no cold plates) → above 45 °C for 30 min → equipment fails (M15 overheat cascade). Fans off → no ducted thermal control or exchange → rooms drift apart.

## 4. Visualisation (3D)
Same mission state as the dashboard (`roomStates`, `airFlows`, `airLinks`, `missionImmersive`). New **Layers** control in the mission strip: Airflow (particles, direction from the pressure difference), Vents & hatches (posts: green ducted, blue natural only or unit off, red isolated), Breach & leak (beacon and venting jet), Smoke & low pressure (haze volumes), Equipment faults (beacons). The room tint keeps its metric picker (Status, O₂, CO₂, Pressure, Temperature, Contaminants, Off) and now covers airlocks. Turning a layer off hides it only; the simulation is unchanged.

## 5. Experiments (dashboard)
Mission → Experiments (room-level missions; breach sizes and airlocks need Room physics): disable or restore ventilation, CO₂ scrubber, thermal control; cut or restore power generation; simulate a hull breach in a chosen room with a chosen hole; seal it immediately (an experiment patch, logged as such; the crew repair remains available); open and close each airlock's hatches. A watched room shows its pressure, O₂, CO₂ and temperature, the change since the experiment started (or a baseline you mark), and the air flowing through its openings. Every control is a logged mission action, so forecasts, the advisor, 3D and saved missions see the same state. Per-room ventilation buttons are in the Rooms table.

## 6. Engineering
- Deterministic: fixed 10 s step; the same actions give the same state in one run, in chunks, or across save and reload (tested).
- Stable: every exchange and outflow is an exact exponential relaxation (no overshoot at any step size).
- Performance: the additions are O(rooms) per step; no per-frame simulation work in 3D (layers filter existing inputs).
- Robustness: no exits → no airlocks; no life-support room → equipment in the ground circulation (as M15); unknown refs and exits are ignored; invalid stored M18 fields are rejected on load.
