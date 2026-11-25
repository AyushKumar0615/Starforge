# ORBITAL M13: Persistent mission simulation

Status: implemented (2026-11-24). No new dependency. Layout schema unchanged; missions are stored under their own key. The 2D editor, safety engine, evacuation analysis, optimizer, M12 life-support sandbox and all 3D interactions keep working as before.

## 1. Inspection
- The M12 `LsState` is plain JSON data and `step` is pure: missions persist it directly and reuse the same model.
- Layouts persist under `orbital.layouts` (schema 1, invalid records kept): missions copy that policy under `orbital.missions`.
- The 3D view already took a `life` prop (status, readings, state) and equipment callbacks: an open mission simply supplies them.

## 2. Mission model (`src/mission/mission.ts`, pure)
- **Definition**: name, destination (lunar surface, Mars surface, low orbit), crew, stay in days, emergency scenario and when it happens (hours into operations), seed, and a **snapshot of the layout** (the mission is self-contained; later layout edits do not change it).
- **Timeline**: launch (6 h) → transit (Moon 3 d, Mars 180 d, orbit 6 h) → landing/docking (3 h) → habitat operations (stay) → complete. The habitat's life support runs only during operations; earlier phases are skipped in jumps (nothing is consumed there). Prototype durations.
- **Reproducibility**: mission time advances only in whole 10 s steps (the remainder is carried), so results do not depend on playback speed, chunking, or saving and resuming; scripted events are seeded. Tests prove identical states for different chunkings and for save → reload → continue.
- **Emergency scenarios** with recovery actions:

| Scenario | What happens | Recovery |
|---|---|---|
| Hull breach | 5 %/h gas loss | Seal (2 h), then repressurise from the N₂ reserve (refused while open) |
| Power failure | no generation | Repair power (3 h) |
| Oxygen depletion | O₂ generator failed, 80 % of water dumped | Emergency O₂ release, repair generator (4 h) |
| Equipment malfunction | a seeded system fails (cannot run even if switched on) | Repair (2–4 h) |
| Fire and evacuation | a seeded room burns: 20 kW heat, 2 kg O₂/h burnt, CO₂ produced; goes out below 15 kPa O₂ | Suppression (2 min), evacuate (time from the evacuation model), return when out |

- **Crew health**: a **simulated exposure score** (0–100 %, not a medical model). Only unsafe conditions harm (low O₂, high CO₂, low pressure, unsafe temperature, no water, smoke); caution conditions neither harm nor recover; all-nominal recovers 1 %/h; evacuated crew is sheltered. 0 % = crew lost, mission failed.
- **Objectives**: survive; health never below 50 %; no unsafe reading for 90 % of operations; end with water for 3 days and battery above 20 %; recover from the scenario within 24 h. Evaluated live and at the end; all pending objectives fail if the crew is lost.
- **Event log** (phases, alerts on status changes, events, crew actions, objectives, health thresholds) and **history** (every 30 min, thinned to keep the whole mission in ≤ 1,500 samples).
- **Reserves and predictions**: water days at the current net use (shortage flagged before the end), emergency O₂ hours, N₂ reserve, hours to unsafe limits (from M12).
- **3D markers**: fire (room), failed equipment (the room type that holds it), breach (a seeded hull point).

### Model changes found by M13 tests (M12 coefficients)
A three-deck habitat overheated on lunar days and drained its battery every night, because the M12 battery was sized per crew member and thermal control was a fixed 6 kW while loads scale with floor area. Now: battery = 24 h of nominal load; thermal capacity 20 W/m³ (at least 6 kW). Single-floor M12 behaviour is unchanged apart from the larger battery.

## 3. Persistence (`src/mission/missionStore.ts`)
`orbital.missions`, schema 1: definitions + full state (life support, crew health, reserves, repairs, fire, log, history, objectives). Validated on load (`missionProblems`, including the layout snapshot through the layout validator); invalid records are kept unchanged; unreadable data is backed up. Saved on pause, on close, when switching or creating missions, and with Save.

## 4. Mission control (Mission tab)
New-mission form (uses the current layout); saved missions (open, duplicate, delete). Active mission: status, clock and timeline bar, Run/Pause, speed (1 min/s … 1 day/s), Save, Restart, Close; a note when the editor layout differs from the snapshot (with "Open the mission's habitat"); crew health; objectives; alerts and contextual emergency actions; resources, reserves and predictions; system switches with Failed/Load-shed; trend charts over the whole mission; event timeline.

## 5. 3D integration
While a mission is open, the 3D view uses the mission's destination, local time, life support (alarm lighting, equipment lights, helmet readout) and shows a status strip (phase, clock, simulated crew health, active events) and markers: an orange fire beacon with a flickering light, red beacons over failed equipment rooms and on the hull at a breach. Walking: V on failed equipment starts its repair; V on the emergency kit in the burning room uses the extinguisher; the helmet shows the mission line.

## 6. Limitations
(M14 addresses the crew-aggregate, repair and reporting limitations for new missions; see [M14_OPERATIONS.md](M14_OPERATIONS.md).)
- One lumped atmosphere; fire and breach are not localised in the gas model (only the markers are).
- Crew is one aggregate (no individual crew members, tasks or fatigue).
- Repairs take fixed times and always succeed; no spare parts or crew time.
- Transit phases are not simulated (no spacecraft life support).
- Lunar day/night uses a 24 h cycle (a real lunar night lasts ~14 Earth days).
- Markers refer to the mission's layout snapshot; if the editor shows a different layout, open the mission's habitat.
- localStorage size limits apply (very large layouts × many missions may fail to save; the error is shown).
