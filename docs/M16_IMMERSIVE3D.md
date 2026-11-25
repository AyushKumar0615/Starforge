# ORBITAL M16: Immersive 3D evolution

Status: implemented (2026-11-25). No new dependency, no paid service, no external asset (every model is built from Three.js primitives in code). Layout and mission schemas unchanged.

## 1. Audit: what the 3D view already had (M8–M15) and what was missing
Already there (kept and reused): architectural model from the 2D data (walls, doors with sliding leaves, windows, hull, slabs, ceilings, structural frame, furniture, stairs/ladders/lifts); view modes (exterior, interior, cutaway, section, transparent, structural); first-person walkthrough with collisions, storey transfers, doors (F), crouch, gait per gravity; third person (T) with a suited avatar; helmet visor and readout; Moon, Mars and orbit surroundings with terrain, sky, sun arc, Earth, stars; environment-map reflections, soft cached shadows, ambient occlusion and bloom on High; alarm/emergency lighting; three interactive furniture items (V); mission markers (fire, failure, breach, leak), crew capsules, M15 room tints and ventilation posts.

Gaps against the M16 brief:
1. **Equipment is not physically represented per system.** One "Life-support unit" stands for O₂ generation *and* CO₂ removal in every storage room; the water recycler, thermal control and the power system (solar arrays, battery, radiators) have no physical presence, and the furniture may not be the room the simulation actually uses (M15 equipment node).
2. **Crew are capsules** with no figure, pose, movement or selectable status.
3. **Emergencies are beacons**: no smoke, flames, venting, sparks or airflow; consequences are only colours.
4. **The helmet reads the whole habitat**, not the room the astronaut stands in (M15 has rooms).
5. **Isolation is a dashboard button**: doors in 3D do not reflect or control it.
6. **Exits are holes in the hull**: no airlock to evacuate into.
7. **No Earth environment** (Moon, Mars, orbit only); camera presets jump.

## 2. Scope (all driven by the same habitat data and the live simulation state)
| Area | M16 feature |
|---|---|
| Habitat | An airlock module at every exterior exit (vestibule, outer hatch, status light), walkable; exterior power system: solar arrays that track the sun and go dark at night or in a power failure, battery bank with a charge gauge, thermal radiators. |
| Equipment | One physical unit per life-support system (O₂ generator, CO₂ scrubber, water recycler, thermal control, ventilation) in the room the simulation places it (M15 network rule, also used by the sandbox), on free wall space beside the furniture; status light, spinning fan when running, sparks when failed, repair progress bar, overheating glow. V on a unit switches or repairs *that* system (mission or sandbox). |
| Interaction | I near a room door isolates/reopens the room (M15 missions); an isolated room's door closes in 3D. The helmet readout shows the room you stand in (M15). |
| Crew | Articulated crew figures (role colours; suits when evacuated) with activity postures (sleep, sit, work, exercise, repair, shelter) that walk between rooms through doors and stairs when the schedule moves them; health ring; click a figure for its status and Follow (third-person camera that tracks it). |
| Environment visuals | Smoke volumes per room from the contaminant level, flames with flicker and embers, breach venting jet and depressurisation haze, airflow particles along ventilation links (direction from pressure difference, density from the modelled flow), failure sparks; power loss dims interior light. |
| Surroundings | Earth (analog test site: blue sky, haze, green-brown ground); Earth also as a mission destination and life-support environment. Smooth camera transitions for presets. |

Out of scope, stated honestly: photorealistic assets (no downloads, no paid models), skeletal animation (figures are jointed primitives), fluid simulation (particles show the zonal model's flows along illustrative paths), physically based atmosphere scattering.

## 3. Architecture
- `src/view3d/immersive.ts` (pure, tested): equipment placement and status, unit commands, exterior power layout, airlocks (parts, colliders, bounds), crew postures and paths, effect parameters (smoke opacity, haze, airflow particles, venting), walk-world extension.
- `src/view3d/immersiveScene.ts` (Three.js glue): builds and updates the objects from the pure specs; one animation loop while a mission or sandbox is shown and animations are on (respects "reduce motion").
- `src/view3d/astronaut.ts`: figure options (colours, helmet) and postures; the M12 avatar call is unchanged.
- `src/sim/atmosphere.ts`: `linkFlow` shared by the step and the visuals (same numbers).
- `src/view3d/immersiveInput.ts` (pure): the layer's live input from the open mission or the sandbox; App routes unit commands (existing `MissionAction`s) to the mission or the sandbox. Life support and missions gain the `earth` environment.

## 4. Acceptance criteria
- Every life-support system has exactly one unit, in the room the simulation uses for it, not overlapping furniture or door clearance; its colour and animation follow the live state; V performs the right command and it is logged by the mission.
- Crew figures stand where `missionMarkers` puts them, take the posture of their activity, and walk through doors (and stairs) when they change room.
- Smoke, haze, flames, venting and airflow appear only when the simulation has the condition, scaled by its values.
- An airlock exists per exit, can be walked into, and evacuated crew stand in it.
- Earth works as surroundings and as a mission destination; existing missions and layouts load unchanged; all previous tests pass.
- Frame cost measured on the three-deck demo with a fire mission.

## 5. Results
See TEST_PLAN "M16": 452 tests pass (+19); layer build ≈ 10 ms, animation ≈ 0.035 ms per frame; browser frame 0.39 → 0.78 ms and draw calls 135 → 241 on the three-deck fire mission.

## 6. Limitations
- Not photorealistic: primitive geometry, no textures, no skinned characters or facial detail, no volumetric smoke or fluid flow (particles follow illustrative paths with the model's numbers).
- Crew walk on straight segments between door points and stair centres (they may cut furniture corners); a storey change is a jump at the stair; walking takes at most 4 s of real time per move, so at high playback speeds figures may still be walking when the schedule moves them again.
- Only the user's own walkthrough is first-person; crew figures cannot be "possessed".
- The airlock is a vestibule only (no depressurisation cycle or EVA outside); evacuated crew stand in it.
- Equipment placement is per layout and fixed (not editable in 2D); a very small equipment room may get a "cramped" unit in its centre.
- 3D objects use the editor's layout (as the M13–M15 markers); if it differs from a mission's snapshot, open the mission's habitat.
- Browser animation was checked in a hidden pane (throttled); smoothness at real frame rates needs the manual checklist.
- Earth's climate and solar factor are illustrative, not a real site.
