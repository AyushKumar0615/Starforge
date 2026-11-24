# ORBITAL M12: Advanced habitat simulation

Status: implemented (2026-11-24). No new dependency, no schema change. Everything here is a simulation or presentation layer; the 2D editor, safety engine, evacuation analysis, optimizer and saved layouts are unchanged.

## 1. Inspection and reuse
- Furniture already contained a *Life-support unit*, *Technical rack* and *Emergency kit*, each with its own light part: these became the interactive equipment and status lights (no new geometry).
- The 3D view already owned surroundings and time of day: they moved to the App as one shared environment so the 3D view and the simulation always agree.
- The right column's tab bar gained a third tab; storeys (M9) give the pressurised volume; the M10/M11 lighting presets and scripted modes are reused for alarm and power-failure behaviour.

## 2. Life-support model (`src/sim/lifeSupport.ts`, pure)
A deterministic **lumped** model of one well-mixed pressurised volume (all storeys), stepped every 10 simulated seconds:
- **Gases** as moles of O₂, CO₂ and N₂, partial pressures by the ideal gas law (p = nRT/V).
- **Crew** use O₂, make CO₂, use water, give off heat.
- **O₂ generator** (electrolysis) restores O₂ up to its capacity and uses 1.125 kg water per kg O₂ (stoichiometry). **CO₂ scrubber** removes CO₂ in proportion to its partial pressure up to capacity, halved without **ventilation**. **Water recycler** returns 85 % of crew water use.
- **Power**: solar generation × daylight (same sun arc as the 3D view; Mars 0.43×), battery, and **load shedding** in a fixed order (recycler, thermal, fans, O₂ generator, scrubber) when the battery is empty, restored with hysteresis.
- **Heat**: crew + equipment heat, hull conduction to the outside (lunar day/night swing, cold Mars, constant orbit sink), proportional **thermal control** (settles slightly off its set point).
- **Events**: hull breach (each gas leaks 5 %/h), power failure (no generation), **emergency O₂ release** from a reserve until the O₂ target is reached.
- **Readings** with caution/unsafe thresholds, net **rates per hour**, and **hours to an unsafe limit** at current rates (none for a quantity an active controller is holding).
- Every coefficient is a labelled **prototype assumption** for plausible orders of magnitude. It is **not** a certified life-support model, not NASA/ESA data, and must not be used for real crew safety. Not modelled: rooms/storeys as separate zones, humidity, trace contaminants, radiation, crew activity levels.

Tuning made during M12 (recorded because the first values were physically implausible, found by the tests): heater power had been counted twice; hull conductance 0.5 → 0.05 W/m²K (multilayer insulation), solar array 1.6× → 3× nominal load, battery 10 → 20 kWh per crew (so a 12-hour night is covered), thermal gain 2,000 → 5,000 W/K.

## 3. Dashboard (Life support tab)
Clock (day, time), place, crew and volume; Run/Pause, speed (real time, 1 min/s, 10 min/s, 1 h/s), Reset; readings with thresholds, status and trend lines (last 240 samples); net rates; time to unsafe limits; system switches with **Load-shed** badges; thermal set point; hull breach, power failure and emergency O₂ release; the model and its assumptions. The tab title shows "!" when anything is not nominal. A different habitat (crew, size, storeys) restarts the simulation with a note.

## 4. 3D integration
- **Equipment (V while walking)**: Life-support unit switches O₂ generator + scrubber; Technical rack switches ventilation; Emergency kit releases emergency O₂. Their status lights show the simulation (green / amber / grey / red; blinking red while releasing).
- **Alarm lighting**: an unsafe life-support status switches the habitat to emergency lighting; a simulated power failure acts like the power-failure mode (lifts out of service).
- **Helmet**: live readout (O₂, CO₂, pressure, temperature, battery, CAUTION/ALARM) and a visor frame (H). **Third person** (T): a suited astronaut with backpack and gold visor whose limbs swing with the stride.
- **Environment**: terrain from a deterministic heightmap (flat pad under the habitat; rolling ground, craters with rims on the Moon, dunes on Mars; none in orbit), a sky dome (black lunar sky, dusty Mars sky that darkens at night), a visible sun disc on the daily arc, Earth in the lunar sky or filling the view below in orbit.
- **Reflections**: the environment map is generated from the current sky, sun and two soft interior light panels (replacing the generic room environment), so glass and metal reflect the actual surroundings. Hull panels have a clearcoat; fabrics have sheen.

## 5. Performance
- The model costs nothing per room: 30 simulated days (259,200 steps) run in 57–128 ms in Node; the dashboard ticks 4× per second.
- Equipment lights are recoloured only when a status colour changes; the environment map is regenerated only when place, time or lighting change.
- Browser (3-deck demo, hidden pane): 0.6 ms per render (exterior, terrain, sky, physical materials), 1.0 ms (cutaway); 79 draw calls.

## 6. Limitations
- One lumped atmosphere: a breach or a CO₂ build-up is not localised to a room or storey.
- Equipment interaction needs the astronaut to walk to the furniture (a storage room has the life-support unit, work rooms the technical rack).
- Terrain, sky, Earth and sun positions are illustrative, not ephemerides or real sites.
- The life-support state is not saved with the layout (a run is a session).

> M13 update: battery capacity is now 24 h of nominal load and thermal capacity scales with volume (20 W/m³, at least 6 kW); see docs/M13_MISSIONS.md §2.
