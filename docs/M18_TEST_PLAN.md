# ORBITAL M18: Test plan

## 1. Automated (`npm test`)
`src/sim/m18.test.ts`:

| Requirement | Test |
|---|---|
| Compatibility | The M18 network adds airlocks after all rooms (same indices); an M15 mission keeps the M15 network and writes no M18 output |
| Pressure propagation | Breach: breached room < circulation < far storey < 101.3 kPa after 30 min; isolation spares the rest (> 99 kPa) |
| Orifice physics | Choked flux matches √(γRT)·(2/(γ+1))³; subsonic is lower; zero at or below the outside pressure |
| Hull breach scenarios | Hole size ordering; Mars floor at 0.6 kPa; no loss at the Earth site; scripted breach uses the default hole |
| Airlock equalisation | Outer hatch vents to 0 kPa with the habitat sealed; interlock; inner hatch equalises in 2 min with gas conserved; an emptied airlock never makes the habitat status unsafe |
| O₂ and CO₂ | Scrubber off → CO₂ rises, output 0; restored → CO₂ falls; O₂ generator off → O₂ falls, output 0 |
| Airflow between rooms | Fans off removes exactly the duct flow on each open link; one room's unit off affects only its link; observable drift in that room |
| Thermal | Equipment room warmest; cold plates > 1 kW; thermal off heats it > 3 °C in 3 h; no fans → wider temperature spread |
| Equipment failure propagation | Thermal off → overheat failure logged; power cut → battery empties, systems shed, shed equipment produces nothing |
| Recovery | Seal + repressurise → all rooms > 95 kPa |
| Pause/resume and determinism | One run = 37 chunks = save, reload and continue (identical room state) |
| Invalid data | Bad hatch state or `ops.physics` type rejected on load |
| Missing equipment | No exits → no airlocks; no storage/work room → equipment in the circulation; unknown exit ignored |
| No contradictions | Habitat pressure reading = worst habitable room; totals = sum over living nodes; shut pressure hatch has zero flow |
| 3D input | Breach kPa = the room's pressure; airlock flows present; marker → layer mapping |
| Large habitats | One simulated day on 3-deck, 200 and 800 rooms; M18 ≤ 1.6 × M15 + 50 ms; 800 rooms < 0.25 ms per step |

`src/App.test.tsx` (server render): a physics mission shows Experiments (ventilation, scrubber, thermal, power, breach, airlock hatches, baseline), the Vent off badge and Vent on button, the watched room's airflow and the equipment output.

The existing suite (M10–M17, 480 tests) must pass unchanged, including the M17 crew routing and room-panel benchmarks.

## 2. Manual checks (not automatable here)
Add to each release check ([UI_REGRESSION_CHECKLIST.md](UI_REGRESSION_CHECKLIST.md), section R):

1. **New mission:** Room physics (M18) is ticked by default when Room-level atmosphere is ticked. When unticked, the mission runs the M15 model and the Experiments panel hides breach sizes and airlocks.
2. **Experiments, one by one, at 10 min/s:** each button changes the watched room's numbers in the expected direction. The "Change since …" row resets on each new experiment. The log names the experiment.
3. **Airlock cycle:** open outer → the airlock reads 0 kPa (Moon). Open inner is disabled with an interlock tooltip. Close outer → open inner → the airlock pressure matches the cabin within a few simulated minutes.
4. **3D Layers:** each checkbox hides only its own visuals. The Rooms picker still tints rooms and the airlock. Airflow particles reverse when the pressure difference reverses (breach).
5. **Equipment line:** "no power (shed)" appears after a long power cut, and the O₂ and CO₂ outputs go to 0 for shed or off equipment.
6. **MacBook Air:** the three-deck physics mission at 1 day/s stays responsive. The 3D view with all layers on is as smooth as M17 (Medium quality).
7. **Mobile / narrow screens:** the Experiments controls wrap and remain usable. The Layers dropdown in the 3D strip fits and its checkboxes are tappable.
8. **Old saves:** an M15 mission saved before M18 opens and continues, with no airlock row and no M18 output.
