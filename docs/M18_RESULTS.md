# ORBITAL M18: Results

Measured on the development machine (Apple silicon, Node, Vitest) on 2026-11-26. Not measured on a MacBook Air. Simulated values come from a prototype model (see [M18_PHYSICS.md](M18_PHYSICS.md)).

## 1. Automated tests
- Before M18: 480 tests in 35 files, all passing.
- After M18: 501 tests in 36 files, all passing (20 in `src/sim/m18.test.ts`, 1 server-render test in `src/App.test.tsx`). No existing test was changed.
- Production build (`npm run build`): succeeds (same chunk-size warning as before M18).

## 2. Performance (same harness before and after, best of 3 runs)
Lunar mission, 6 crew, no emergency, from habitat activation. Rows: 3-deck demo for 30 days, a 200-room storey for 2 days, an 800-room storey for 1 day.

| Habitat | Before M18 (M15 engine) | After, M15 mission | After, M18 physics mission | UI tick at 1 h/s (before → M18) |
|---|---|---|---|---|
| 3-deck demo, 30 d | 1493 ms | 1564 ms | 1731 ms (+16 %) | 0.53 → 0.61 ms |
| 200 rooms, 2 d | 403 ms | 443 ms | 477 ms (+18 %) | 2.09 → 2.46 ms |
| 800 rooms, 1 d | 686 ms | 747 ms | 812 ms (+18 %) | 7.16 → 8.72 ms |

Per 10 s step on 800 rooms: 0.079 ms before, 0.094 ms with M18 physics. The in-suite benchmark (one day, each model in the same run) gives M18/M15 ratios of ×1.01–×1.28. The M15-mode rows were measured before a final change that removed one M18-only array allocation from the M15 path. Run-to-run noise on this machine is roughly ±10 %. Crew routing and room panels, re-measured in isolation after M18: 40 crew moves take 23.2 ms on 200 rooms and 89.0 ms on 800 rooms (M17.3: 23.2–23.7 and 88–91 ms). Panels stay at 2 draw calls per storey (86 panels on 200 rooms). In the full parallel suite these timings roughly double from CPU contention.

## 3. Observed behaviour (from the tests and a browser check)
- **Breach (lunar, 3-deck demo, 2 cm² in Hygiene):** the room falls first, the circulation follows, the far storey lags. Isolating the room keeps every other room above 99 kPa. 10 cm² drains faster than 2 cm², and 2 cm² faster than 0.5 cm². On Mars the room stops at 0.6 kPa; at the Earth site there is no loss. In the browser, the room fell 16.9 kPa in 27 simulated minutes, with 691 L/s flowing in through its door.
- **Airlock:** opening the outer hatch empties it to 0 kPa with no loss from the habitat. The interlock refuses (and the UI disables) the second hatch. Opening the inner hatch equalises within 2 minutes; the habitat's gas fills the airlock and nothing is created (moles conserved within 0.02 %).
- **CO₂ scrubber off** (at equilibrium, ≈ 0.27 kPa): CO₂ rises more than 0.05 kPa in 6 h; after restoring, it falls within a day. Its output reads 0 kg/h while off.
- **O₂ generator off:** O₂ falls about 0.16 kPa in 12 h for 4 crew in the 3-deck volume.
- **Ventilation:** with the fans off, every open room link loses exactly its 0.1 m³/s duct flow. A single room's unit removes only its own. Without fans, room temperatures spread more than 1 °C further from the set point in 6 h.
- **Thermal:** the life-support room is the warmest at nominal (still under 27 °C); cold plates carry more than 1 kW. With thermal control off, that room rises more than 3 °C in 3 h, and within 2 days equipment fails from overheating.
- **Power cut:** the battery empties within about 12 h and every system is shed. A shed O₂ generator produces nothing. After a 3-day cut in lunar daylight the crew are lost (simulated): the battery cannot run thermal control.
- **Recovery:** sealing a 2 cm² breach after an hour and repressurising brings every room above 95 kPa. The N₂ reserve (15 kg per crew) is used up, so larger breaches cannot be fully recovered without resupply.
- **3D layers (browser, devtools scene inspection):** switching all layers off removed the airflow particles, 7 haze volumes, the breach beacon, the venting jet and 8 vent/hatch posts. Switching them back on restored all of them. The room tint (8 rooms including the airlock) follows its own picker. No console errors.

## 4. Known limitations
- The model treats each room as well mixed: no flow field, stratification, humidity or jet momentum. The circulation node lumps a storey's corridors.
- Doors are not pushed shut by a pressure difference, and nothing models a person's exposure to a decompression jet or the crew's decompression physiology.
- Mars inflow and composition are not modelled. Only the excess above 0.6 kPa vents.
- Airlocks hold no crew in the simulation (evacuation still uses the M15 rule). A vented airlock keeps its thermal mass temperature (no expansion cooling).
- Fan power is not reduced when individual units are switched off.
- Coefficients are assumptions (see M18_PHYSICS §3). The scrubber's equilibrium of ≈ 0.27 kPa CO₂ comes from the M12 calibration.
- The habitat-average rates ("unsafe … in X h") still come from lumped totals, as in M15.
- The "Seal breach now" experiment patch is instantaneous by design. It is labelled and logged as an experiment.
