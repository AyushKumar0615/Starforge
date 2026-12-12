# Manual UI Regression Checklist

**Why this exists:** the React UI has **no automated interaction tests**. By decision (2026-11-19) no DOM test library is added for now: no jsdom, no Testing Library, no Playwright. Vitest covers the domain logic (rules, engine, optimizer, apply/undo logic, storage, file format). Two server-render tests in `src/App.test.tsx` check the app's structure: both right-hand panels are mounted, and the route table is memoized. Everything a person does with mouse, keyboard or touch must be checked by hand with this list **before every commit that touches `src/App.tsx`, `src/components/` or `src/styles.css`**.

**How to use it:** run `npm run dev` and open the app in Chrome (and Safari/Firefox before a demo). Tick each item, and note the browser, the screen size and anything that failed.

**Setup files:**
- the built-in demo (**Load demo**)
- a 200-zone layout: **Layouts → Import JSON…** → `docs/fixtures/big200.json` (or create it with the snippet at the end of this file)

## A. Optimization

1. **Run:** open **Optimize**. *Find improvements* is enabled, with goal *Balanced* and all four changes ticked.
2. **Results:** click *Find improvements* on the demo. The progress bar moves; the result says "7 suggestions found. Nothing has been changed yet."
3. **Nothing applied yet:** the plan has **not** changed. Medical bay is still at x 1, y 4.
4. **Grouping and status:** suggestions are grouped as *Safety repairs (3)* and *Improvements (4)*. The status line says *Complete*, and the disclaimer is visible.
5. **Card contents:** each card shows **What** (title), **Why**, *Based on* assumptions, and a *Before / after* section listing both improvements and things that could get worse.
6. **Cancel:** on the 200-zone layout, start a run and press **Cancel**. It stops within about a second, and any suggestions found so far remain.
7. **No changes allowed:** untick all allowed changes. *Find improvements* is disabled.
8. **Locked zone:** lock Medical bay (inspector → *Locked*). The plan shows 🔒. Run again: no suggestion mentions Medical bay, and a note says some errors could not be fixed (mentions unlocking).

## B. Tab switching (regression for the bug fixed on 2026-11-19)

1. **Results survive a switch:** run on the demo, switch to **Audit & routes**, then back to **Optimize**. The same suggestions, statuses and messages are still there.
2. **A running search survives a switch:** on the 200-zone layout, start a run and switch to Audit while the progress bar is moving. Switch back after 1–2 s: progress has advanced, and it finishes with suggestions.
3. **No duplicate searches:** returning to Optimize does **not** start a new search; the progress count does not reset. Only *Find improvements* starts one.
4. **Keyboard:** focus the *Audit & routes* tab and press **→**. The Optimize tab is selected **and keeps focus**. **←** goes back. **Tab** moves into the panel's first control (Goal).
5. **Preview cleared:** switching tabs closes any open preview.

## C. Preview, apply, reject

1. **Preview:** *Preview* on suggestion 1 draws a dashed **PROPOSED** outline, an arrow and the new routes. The button says *Hide preview*.
2. **Escape:** with focus outside text fields, Escape closes the preview.
3. **Not valid out of order:** *Preview* suggestion 3 first. The outline is red, **NOT VALID NOW** is shown, the card shows the reason (new overlap), and its *Apply* is disabled.
4. **Apply:** apply 1, then 2, then 3. Each card shows **Applied**, and the plan changes only after each click. The message says "Applied: …".
5. **Reject:** *Reject* dims a card and shows *Restore*; *Restore* brings it back.
6. **Stale:** move any zone by hand (drag or arrow key). The stale banner appears, all *Apply* buttons are disabled, and *Run again* is offered.
7. **Comparison:** the *Compare layouts* table shows Original / Current / All applied, each metric labelled *measured* or *estimate*. *Efficiency cost* is 1.00 for the first column.

## D. Undo and redo

1. **Undo an apply:** after applying a suggestion, the Undo tooltip reads "Undo apply: …". ⌘Z / Ctrl+Z restores the plan **and** that card returns to pending, not stale.
2. **Redo:** ⌘⇧Z / Ctrl+Shift+Z / Ctrl+Y re-applies it, and the card shows *Applied* again.
3. **Undo a manual edit:** after a manual edit, undo removes the stale banner and the earlier statuses come back.
4. **A new edit clears redo:** after an undo, any new edit disables Redo.
5. **Text fields:** inside a text field, ⌘Z / Ctrl+Z does **not** trigger app undo.
6. **Swaps:** an applied **swap** is one undo step (both zones move back together).

## E. Save, load, files

1. **Persistence:** lock a zone and edit a daily-trip number (Optimize → *Daily trip assumptions*). The daily-walking estimate changes. Save, reload the page, and open the layout: the lock and the trip number are kept.
2. **Export / import:** export the layout and import it again. Locks and trips are kept, and a duplicate name becomes "(imported)".
3. **Discard prompt:** after applying suggestions, *Load demo* asks to discard unsaved changes.

## F. Mobile and responsive (375 × 812, and 768 × 1024)

1. **No sideways scroll:** no horizontal scrolling. The plan is at the top; then the scenario panel, the tab bar and the active panel.
2. **Cards:** recommendation cards and their buttons are readable and tappable.
3. **Preview on mobile:** *Preview* scrolls the plan into view.
4. **Comparison table:** fits the width (it may wrap, but must not overflow).

## G. General

1. **Console:** no errors in the browser console during A–F.
2. **Page height at 1366 × 768:** the page itself does not scroll (only the panels do). In the console, `document.documentElement.scrollHeight === innerHeight` should be true.

## Record of runs

| Date | Who | Browser / size | Result |
|---|---|---|---|
| 2026-11-19 | Claude (browser automation: real clicks and keys plus scripted checks; **not a human tester**) | Chromium, 1366×768 and 375×812 | A1–A8, B1–B5, C1–C7, D1–D3, D6, E1, F1–F3 and G1–G2 passed during M6 and the review fixes. A **human run has not been done yet.** |
| 2026-11-19 | Project owner (**human**, guided) | Chrome, desktop | **Passed:** A1 (run, 7 suggestions, nothing applied), A6-equivalent B2 (200-zone run survives a tab switch, 9 suggestions), B1, B4 (keyboard tabs), C1–C6 (out-of-order preview not valid, valid preview, Escape, apply 1–3 in order, reject/restore, stale banner), D1–D6 (undo/redo with statuses, swap as one undo step, a new edit clears redo, text-field undo). **Not yet run:** A8 / E1–E3 (locks, trips, save/reload, import; round 4 was interrupted), F1–F4 (mobile), G1–G2, drag accuracy. No bugs found in the rounds that were run. |

## Snippet: 200-zone test layout

Paste in the browser console on the app page, then use **Layouts → Import JSON…** with the downloaded file:

```js
const types = ["sleep","hygiene","food","work","storage","exercise","medical"], T = new Date().toISOString();
const zones = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
const s = { id: "big200", name: "Big station (200 zones)", crewSize: 40, missionDurationDays: 365, habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], zones, createdAt: T, updatedAt: T };
const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([JSON.stringify({ format: "orbital-layouts", schemaVersion: 1, scenarios: [s] })])); a.download = "big200.json"; a.click();
```

## H. 3D view (M8)

1. **Open 3D:** **3D view** shows the habitat in Isometric. The note "Schematic 3D…" is visible. The console has no errors.
2. **Plan preset:** **Plan** (or key 1 with the 3D view focused) matches the 2D orientation: the exit is on the same wall, and rooms are in the same places.
3. **Camera:** drag orbits; right-drag or two fingers pan; scroll or pinch zooms. The camera never goes below the floor. Each preset button frames the whole habitat.
4. **Selection:** clicking a room in 3D selects it (label in 3D, inspector on the left). Switching to 2D keeps the selection, and back again.
5. **Audit:** after **Run habitat audit**, rooms with errors are red, and the overlap and exit-obstruction volumes are red.
6. **Blocked door:** a blocked door (for example Galley's door set to north) shows a red door strip and a red marker.
7. **Preview:** an optimizer **Preview** shows ghost volumes and an arrow in 3D; Escape clears it.
8. **200 zones:** with `docs/fixtures/big200.json`, orbiting is smooth.
9. **Mobile:** at 375 px the 3D view fits, the preset buttons are tappable, and touch orbit/zoom works.
10. **Modes:** each of Exterior, Interior, Cutaway, Section, Transparent, Structural looks as its tooltip says. In Cutaway, orbiting removes the hull walls on the camera side. In Section, the slider moves the cut.
11. **Layers & settings:** each layer checkbox hides/shows its part; choosing another mode resets them. Wall height and thickness sliders change the walls; furniture never pokes through the ceiling.
12. **Furniture:** every room has type-appropriate furniture that does not block its door. Clicking an item shows "Item · Room" and selects the room in 2D.
13. **Walkthrough:** **Walk through** starts inside the exit. Click the view to look with the mouse; WASD moves, arrows turn, Shift is faster. Walls stop you; doorways let you through. Esc returns to the previous camera.
14. **Exit route:** select a room, then **Walk exit route** follows its route to the exit and stops with "Reached the exit."
15. **Quality:** High adds soft contact shadows (ambient occlusion) with no console errors; Low removes shadows.
16. **Sync:** move a room in 2D, switch to 3D: walls, door and furniture follow. Optimizer Preview ghosts still appear.

## I. Multi-storey (M9)

1. **Old layouts:** open a layout saved before M9. It shows "+ Floors…", no storey selector, and behaves exactly as before (audit score, routes, 3D, Optimize tab).
2. **Demo:** Floors… → Load 3-deck demo. The selector lists Lab deck (+5.6 m), Habitation deck (+2.8 m), Ground deck (+0 m). The Floors dialog shows "No floor or connection issues found."
3. **Storey editing:** switch to the Lab deck. Its rooms, a LADDER and a STAIR footprint are shown; routes lead to them; the Scenario panel explains that there is no exterior exit. Add a room: it avoids the footprints.
4. **Undo across storeys:** after adding a room on the Lab deck, switch to the Ground deck and press Undo. The view returns to the Lab deck and the room is gone.
5. **Floors dialog:** add a floor above (elevation = top + clear height + 0.4 m), rename it, change its elevation to collide with the storey below (STR-01 appears), fix it, then remove it (asks first).
6. **Connections:** add a stair from Ground deck to Habitation deck over a room (STR-05 appears and the room's finding shows after an audit); move it to free floor (OK). Add a utility shaft with water and power.
7. **Compare:** tick two storeys: plans side by side and the metrics table.
8. **Audit:** findings start with the storey name; clicking one on another storey switches to it. Structural findings show under their own rules and do not change the score.
9. **Elevator-only storey:** delete the stair and the ladder: STR-08 for both upper decks, their rooms unreachable, the 2D legend shows 0/5.
10. **3D:** all storeys stacked; Layers & settings → Storeys: only the edited storey, up to the edited storey, hide one storey, exploded view. The elevation buttons move the camera and switch the edited storey.
11. **3D connections:** stairs with steps, glass lift with a car on the ground, orange ladder between the upper decks, riser with four coloured conduits. Clicking one shows its name, utilities and storeys.
12. **Cross-storey route:** select the Clinic (Lab deck). Its route is drawn down to the exit; Walk exit route follows it down the stairs to "Reached the exit."
13. **Optimize tab:** on a multi-storey layout it explains it is single-storey only; on a single-floor layout it works as before.
14. **Save, reload, export, import** the 3-deck demo: everything is restored, including connections and storey names.
15. **Mobile 375 px:** storey selector, Floors dialog (cards), 3D elevation buttons and toolbars fit without overlap.

## J. 3D simulation (M10)

1. **Doors:** in Cutaway, Layers & settings → Doors: All closed (leaves slide shut), All open, Automatic (open in the overview). While walking in Automatic, a door opens as you approach and closes behind you; F closes/opens the nearest door; a closed door stops you.
2. **Structure:** ribs on the hull between windows, a ring beam at the top of each storey, floor beams under upper slabs (visible from the storey below in Cutaway), none crossing a stair opening.
3. **Lighting:** Day / Night / Emergency. Night: interiors lit by panels; walking turns on the helmet lamp (L toggles). Emergency: red panels, green exit sign and routes.
4. **Surroundings:** Orbit (grid, stars), Lunar surface (grey ground, black sky, stars), Mars surface (rust ground, dusty sky). The building sits on the ground with no gap or overlap.
5. **Walk + HUD:** Walk through shows storey, x/y matching the 2D plan coordinates, heading, and "exit N m along the evacuation route"; the number shrinks as you walk towards the exit.
6. **Stairs (3-deck demo):** walk to the corridor beside the Main stair; the hint shows "E: Main stair up". Press E: the camera climbs the flight to the Habitation deck; the storey selector follows. Q returns down.
7. **Ladder and lift:** on the Habitation deck at the Escape ladder press E (slow climb to the Lab deck). At the Cargo lift press Q (ride down, ~2 s door time).
8. **Solid shafts:** you cannot walk into a stairwell, lift, ladder or utility shaft footprint.
9. **Exploded view while walking:** storeys rejoin while walking and separate again after Esc.
10. **Large building:** with a 10-storey × 200-room layout, Furniture "Automatic" shows furniture only on the edited storey; orbiting stays smooth; selecting a room is quick.
11. **No effect on checks:** changing doors, lighting or surroundings never changes the audit, routes or score.

## K. Immersive simulation (M11)

1. **Door width/state (2D):** select a room, set "Door clear width" to 0.8 m → the door gap narrows, the route turns narrow, the audit shows EGR-04 and ACC-01. Set "Door in an emergency" to Locked → DOOR LOCKED, "Door locked" in the route table, EGR-01 error; Self-closing → its route time grows by 3 s. Normal restores everything.
2. **Old layouts:** a layout saved before M11 opens with identical routes and score.
3. **Background audit:** with a layout over 300 rooms (e.g. 2 × 200), "Run habitat audit" shows "Auditing…", the page stays responsive (you can orbit or scroll), and the result appears.
4. **Stairs:** a stair at least 2 m long shows a mid-landing; one at least 1.8 m wide shows a switchback. E/Q follows the flights, pausing direction at the landing.
5. **Movement:** C crouches (lower view, slower); on Lunar or Mars surroundings the stride is slower and bouncier; you never pass through walls, furniture, shafts or closed doors; sliding along walls is smooth.
6. **Locked doors in 3D:** a locked room door is red and never opens (F says "Door locked").
7. **Room lights:** G inside a room turns its lights off/on.
8. **Power failure:** emergency lighting, doors held open, lift says "Lift out of service".
9. **Fire drill:** walk from an upper deck to the exit by stairs; on reaching the exit a message gives your time and the model's estimate.
10. **Sun:** in Day lighting the Local time slider moves the sun and shadows; night hours darken the outside.
11. **Rendering:** Night shows lit rooms near the camera; High adds a soft glow on light panels and exit signs; orbiting a very large building stays smooth.

## L. Habitat simulation (M12)

1. **Dashboard:** Life support tab → everything Nominal; Run at 1 h/s: the clock advances, trend lines draw, battery rises by day and falls at night.
2. **Systems:** switch the O₂ generator off → O₂ falls and a time-to-unsafe appears; switch the scrubber off → CO₂ rises; ventilation off → Caution; thermal off → temperature drifts upwards (well-insulated cabin).
3. **Events:** Hull breach → pressure and O₂ fall, Caution then Unsafe; "Release emergency O₂" raises O₂ and the reserve falls; Power failure at night → battery drains, then systems show "Load-shed" in order; turning power back restores them.
4. **Alarm:** with an Unsafe status the 3D view uses emergency lighting and the tab shows "!".
5. **Equipment (walkthrough):** walk to a Life-support unit (storage room): the hint shows "V: switch life support off"; V toggles it, the dashboard follows and the unit's light turns amber/grey; Technical rack (work room) toggles ventilation (light blue/grey); Emergency kit releases emergency O₂ (light blinks red).
6. **Helmet:** readout values match the dashboard; H hides the visor; T shows the astronaut from behind with swinging limbs; T again returns to first person.
7. **Environment:** Lunar surface → craters, black sky, Earth high in the sky, sun disc on its arc with the time slider; Mars → dunes, dusty sky darkening at night; Orbit → no ground, Earth below. Glass and hull reflect the sky.
8. **Shared environment:** changing place or time in 3D updates the dashboard header; running the simulation moves the 3D sun.
9. **No effect on safety:** audit, routes and score are identical before and after running the simulation.

## M. Persistent missions (M13)

1. **Create:** Mission tab → name, destination, crew, stay, seed, scenario → Create mission. It appears with Launch at T+0d 00:00.
2. **Timeline:** Run at 6 h/s or 1 day/s: phases advance (Transit, Landing / docking, Habitat operations); "Habitat not yet occupied" until operations; trends appear after.
3. **Save/reload:** Pause (auto-save), reload the page, Open: same clock, log, objectives and readings. Layouts in "Layouts" are unchanged.
4. **Reproducible:** Duplicate a mission before its emergency, run both to the same clock time with the same actions: identical readings and log.
5. **Hull breach:** pressure falls; "Repressurise" refused until "Seal hull breach" finishes (2 h); then pressure returns above 90 kPa and the recovery objective is met.
6. **Power failure / O₂ depletion / malfunction:** the matching repair buttons appear; repairs finish after their hours; failed systems show "Failed" and cannot be switched on.
7. **Fire:** a room catches fire (orange beacon and light in 3D); "Activate fire suppression" and "Evacuate crew (~N s)"; the crew cannot return while it burns; afterwards "Crew back inside" and recovery met. In the walkthrough, V on the emergency kit in that room uses the extinguisher.
8. **Crew health:** falls only in unsafe conditions (bar turns amber/red), log notes 70 % and 30 %; at 0 % the mission fails and every pending objective fails.
9. **End:** at the end of the stay the mission completes and objectives are evaluated (survive, health, nominal time, reserves, recovery).
10. **3D:** with a mission open, the 3D view uses its destination and time, shows the status strip and markers, alarm lighting on unsafe readings, and the helmet shows the mission line.
11. **Snapshot note:** with a different layout in the editor, the panel says so; "Open the mission's habitat" loads the snapshot.
12. **Mobile:** the Mission tab fits at 375 px; tabs wrap; buttons remain usable.

## N. Mission operations (M14)

1. **Create:** the form has "Crew operations model (M14)" ticked: schedule, resupply, spares, random failures, standing order. Unticked creates an M13-model mission.
2. **Crew:** an M14 mission lists each crew member (role, group B), activity, room, health, fatigue; activities follow the schedule (06:00 hygiene … 15:00 exercise … 22:00 sleep; group B 2 h later). Locate selects the room in the editor and 3D.
3. **3D:** capsules for crew members stand in their rooms (green/amber/red by simulated health); evacuated crew stand at the exit. Event labels in the strip do not list crew.
4. **Repairs:** a repair names the crew member and crew-hours, uses a spare kit (improvised 3× without), pauses while evacuated; with the standing order, free crew start repairs themselves.
5. **Supplies:** food days, spare kits, resupply deliveries in the log; shortage warning before the end.
6. **Failures:** with random failures on, failures appear over long runs ("Equipment failure (reliability)"); a long unsuppressed fire in a storage or work room damages equipment there.
7. **Forecast:** pausing shows the 48 h forecast (first unsafe reading, lowest health, values at the end); running hides it.
8. **Advisor:** "Evaluate options" lists ranked steps with reasons vs doing nothing; Apply runs the first and keeps the rest; changing anything marks the result as stale. Nominal: "No available action improves…".
9. **Report:** both downloads save a file locally; the Markdown is labelled as a simulated prototype.
10. **Compare:** with two or more saved missions, choose A and B; the better value of each row is bold.
11. **Old missions:** missions saved by M13 open and run as before (no crew table).
12. **Mobile:** the Mission tab with an M14 mission fits at 375 px.

## O. Spatial life support (M15)

1. **Create:** "Room-level atmosphere (M15)" is ticked under the operations model; "Chemical leak" is selectable only with it. Unticked creates an M14 mission.
2. **Rooms table:** every room and each storey's circulation with O₂, CO₂, pressure, temperature, contaminants, crew count and status; Isolate/Reopen and Shelter work and are logged; hatch buttons for stairs/shafts.
3. **Fans off:** CO₂ rises in occupied rooms more than in Storage (the scrubber room) over several hours.
4. **Breach:** the log names the room; isolating it keeps the other rooms pressurised and the habitat status nominal; the sealed room shows "Isolated".
5. **Fire:** smoke spreads through open rooms; isolating the burning room makes the fire go out for lack of O₂; a long fire in an equipment room logs "Overheating: … failed".
6. **Leak:** "Stop chemical leak" button; isolation contains it; recovery after repair and cleaning.
7. **Evacuation:** with a room's door set to locked, crew in it at evacuation are listed as having no route and stay inside.
8. **Logistics:** stocks, daily use and "to the end" / "SHORTAGE at …"; priorities (water, power, ration) change the log and the projection; per-crew consumption table.
9. **Live forecast:** while running, the forecast refreshes about every 2 s ("live, from T+…"); it does not show a drill before it starts or random failures (only the risk %).
10. **Advisor:** room actions (isolate, shelter, priorities) appear when relevant; each step shows "Expected: …"; "Other first steps considered" lists the alternatives.
11. **3D:** the mission strip has a "Rooms" selector (status, O₂, CO₂, pressure, temperature, contaminants, off); room floors are tinted; door posts are green (ducted), blue (open, no fans) or red (isolated); breach and leak markers in their room; check legibility under emergency lighting and frame rate on a large building.
12. **Mobile:** the Mission tab with an M15 mission at 375 px: no page overflow; the rooms table scrolls horizontally.

## P. Immersive 3D (M16)

1. **Equipment:** with any layout, the 3D view shows an O₂ generator, CO₂ scrubber, water recycler and thermal unit in the first storage room and a ventilation unit in the first work room (or in the circulation if there is none), against free walls; outside: two solar arrays, a battery and a radiator.
2. **Status:** switching a system off on the Life support or Mission tab turns its unit grey and stops its fan; a failure shows red with sparks; a repair shows a blue progress bar; at night the solar arrays go idle; a power failure turns them red.
3. **Interaction:** click a unit: label with its room, state and a button (switch / repair) that acts on the simulation (logged in a mission). In the walkthrough, V at a unit does the same; I at a door isolates/reopens the room in a room-level mission and the door closes.
4. **Crew:** figures in role colours stand where the crew table says, in their activity posture (sleep lying, meals seated, exercise running, repair kneeling); when the schedule moves them they walk through doors (and stairs); click shows status; Follow keeps the camera on them; presets stop following.
5. **Evacuation:** figures walk out through the exit into the airlock and appear in spacesuits; the airlock light turns green.
6. **Effects:** fire: flames, flickering light, embers, smoke filling rooms in proportion to the contaminant level; breach: venting jet at the nearest hull and haze in rooms as pressure drops; airflow particles at doors (amber when pressure-driven), none through isolated doors.
7. **Helmet:** in a room-level mission the readout shows the room you stand in (name, O₂, CO₂, P, T, contaminants).
8. **Airlock:** walk out through the exit into the airlock; the outer hatch and the vacuum beside it stop you.
9. **Earth:** Surroundings "Earth analog site": blue sky that darkens at night, haze, grassland; a mission can go to Earth.
10. **Animation setting:** "Animated crew, equipment and effects" off stops all animation; with the OS "reduce motion" it starts off; presets move smoothly only with animations on.
11. **Performance:** large buildings (5–10 storeys × 200 rooms) stay responsive with a mission open.


## Q. Realistic 3D (M17)

1. **Surfaces:** walls show 1.2 × 0.6 m panels with seams and fasteners; the hull shows a quilted insulation blanket; floors show deck plates; metal looks brushed; no shimmering or moiré at grazing angles on Medium and High.
2. **Furniture:** cabinets have doors/drawers with handles and kick plates; screens have bezels; beds have mattress, blanket, pillow and drawers; nothing pokes through walls or doors.
3. **Equipment:** each unit is recognisable (O₂ vessels, scrubber cartridges behind glass, recycler drum and sight glass, thermal fins, ventilation grille and fan); status light, fan, sparks and repair bar behave as in section P.
4. **Exterior:** solar arrays (cell grid, truss, gimbal) tilt with the sun; battery rack, radiator, antenna (aimed at Earth from the Moon); airlock with ribs, hatch ring and hand wheel, handrails and light strips.
5. **Room panels:** a panel beside each door; green / amber / red with the room's status in a room-level mission, purple when isolated.
6. **Astronaut:** knees and elbows bend while walking, sitting puts feet on the floor, kneeling puts one knee down, lying on bunks; third person: in small rooms the camera never goes through a wall and moves smoothly; with a door closed behind you (F) the camera stays on your side of it (M17.1).
7. **Crew movement:** figures walk around furniture and units (not through them), turn smoothly, climb stairs step by step; doors open for them while you walk in automatic door mode; at high playback speed a figure re-routed on a stair never drops to the floor (M17.1).
8. **Room lights:** Layers & settings → Room lights: each room on the edited storey switches; All on / All off; emergency red still overrides.
9. **Planets:** Moon: regolith ground with grain, craters and boulders, Earth in the sky; Mars: sand ripples, red boulders, drifting dust, Phobos; Earth site: grass, a few rocks, the Moon; orbit: textured Earth below with a blue rim, coloured stars and a Milky Way band.
10. **Performance:** on the MacBook Air, Medium stays smooth with the three-deck fire mission; if not, Low is usable.
11. **Mobile:** the 3D panel (with the room light list) fits a phone screen and scrolls.

## R. Physics and experiments (M18)

1. New mission: "Room physics (M18)" is ticked by default under Room-level atmosphere; unticked → M15 model (no airlock row, no breach size or airlock controls).
2. Experiments at 10 min/s: ventilation, scrubber, thermal and power buttons each change the watched room in the expected direction; "Change since …" resets on each experiment; the log names it.
3. Breach: choose room and hole, Simulate hull breach → the watched room's pressure falls, air flows in through its door; Seal breach now stops it; Repressurise recovers (limited by the N₂ reserve).
4. Airlock: Open outer → airlock 0 kPa (Moon); Open inner is disabled (interlock tooltip); Close outer → Open inner → pressures equalise.
5. Rooms table: Vent off / Vent on per room with a "Vent off" badge; airlock row shows hatch states.
6. 3D: Layers dropdown in the mission strip; each checkbox hides only its own visuals; the airlock is tinted by the Rooms picker.
7. MacBook Air: three-deck physics mission at 1 day/s stays responsive; 3D with all layers on as smooth as M17 on Medium.
8. Narrow screens / mobile: experiment controls wrap; the Layers dropdown fits and is tappable.
9. An M15 mission saved before M18 opens and continues unchanged.

## S. Design Intelligence (D1 + D2)

1. Top navigation **Design Intelligence** opens the workspace with the 3D view; no preview banner.
2. Requirements show source badges (Requirement, Hard constraint, Project assumption, Preference); invalid values (crew 0, width 1 m) list problems and disable Generate.
3. **Generate candidate designs** shows progress and finishes with 4 candidates on the demo; **Cancel** during a run stops it and keeps previous results; pressing Generate again with unchanged inputs reports the cached result.
4. Cards show strategy, feasibility, Pareto status, key metrics and one strength/weakness; the recommendation banner names a feasible candidate (★). Raise the minimum volume per crew to 500 m³ and generate: every card is infeasible, the banner says none is recommended.
5. Changing the priority changes the recommendation/scores without regenerating; changing any requirement shows the "changed after generation" warning and disables Apply.
6. Comparison: table rows match card values; constraint rows show ✓/✕/—; Pareto tab axes can be changed and every design is plotted inside the axes; Profile shows one line per design with gaps for n/a.
7. **Preview** (Candidate C on the demo): banner "Previewing…", the 2D plan and 3D view show the 11 × 7.5 m corridor layout; dragging a room or ⌘Z shows the read-only notice; Esc, Exit preview or another tab end the preview and the original design returns. Presentation/Engineering modes, camera presets and safety overlays still work during preview.
8. **Apply to current design…** shows a confirmation listing the changes; Cancel keeps everything; OK applies (save state "Unsaved changes"/"Not saved"), and **Restore original design…** brings the previous design back after confirmation.
9. **Save as new layout** adds "(Design X · …)" to Layouts; the current design and its save state are unchanged.
10. Open **Load demo → Floors… → three-deck demo**: the Design tab explains that multi-storey projects are not supported.

## T. Workspaces and UI simplification

Run at 1440, 1280, 1024, 768 and 390 px wide. No horizontal page scroll at any width.

1. The top navigation shows Mission Control, Habitat Designer, Design Intelligence, Digital Twin and Safety & Simulation; the active one is underlined (`aria-current="page"`). Below 1220 px the labels shorten; below 900 px the navigation moves to its own scrollable row.
2. **Mission Control:** the Workflows strip opens each workspace; after **Save**, the layout appears under Recent layouts (the open one is disabled) and **All layouts…** opens the Layouts dialog.
3. **Habitat Designer:** sub-tabs are Properties, Validation, Optimize only. Clicking a room on the plan (or adding one from Add zone) opens **Properties** with every field: name, type, doors, extra doors, X/Y/W/L, equipment mass, crew exclusion, optimizer lock, notes, delete. In Optimize, clicking a room keeps the Optimize tab.
4. Drag, corner-resize, keyboard move/resize/delete, ↶/↷ and ⌘Z / ⌘⇧Z / Ctrl+Y all work; Escape closes previews.
5. The left column opens with Add zone and Habitat expanded; Entrances and Modules expand on click and contain the entrance editor and the module map / add module.
6. **Validation:** the audit status and findings come first; clicking a finding highlights its rooms; Evacuation routes is open (row click selects the room); Score breakdown and Volume breakdown expand on click.
7. The status bar under the canvas shows the route legend and "n/m zones reach an exit" (updates on drop).
8. **Design Intelligence:** no editing column; the stepper shows 1 → 2 → 3 progress; generate, preview (banner), apply/restore and save-as-new as in section S. Leaving the workspace ends the preview.
9. **Digital Twin:** 3D at full width with Anomaly insight / Recommended actions beside it. The seven modes switch from the segmented control; Safety and Coverage overlays toggle; module select, Inspect module, −/+ and Reset camera work; Presentation/Engineering and the camera presets still work.
10. **Safety & Simulation:** Safety shows the status with Critical / Warnings / Informational / Rooms-reach-exit counts; Findings is open when there are findings; Floor loading, Pressure networks and Emergency resilience and drills expand (the last opens by itself after a comparison). Life support and Mission ops behave as before.
11. Switching workspaces keeps optimizer suggestions, Design Intelligence results, a running life-support clock and an open mission; each workspace returns to its last sub-tab.
12. **File** menu: New layout, Load demo and Layouts… work and the menu closes after a choice; unsaved-changes confirmation still appears.
13. No errors in the browser console while switching through all five workspaces.

## U. State that must survive a view change (M23)

1. Stress test, then audit: run the stress test, wait for the resilience score, then **Run habitat audit**.
   The stress result stays on screen, the button still reads "Re-run stress test", and the exported report
   contains the stress section. (It used to disappear: the panel moved in the tree and React rebuilt it.)
2. Audit, then stress test: the reverse order leaves both results on screen.
3. Open another layout: the stress panel shows that layout's saved result, or nothing if it has none; it
   never shows the previous layout's result.
4. Two tabs: open ORBITAL in two tabs, save a layout in tab A, then save in tab B. Tab B refuses with
   "Another tab saved layouts after this tab loaded them…", tab A's layout is still in the library, and
   after reloading tab B its save works normally.
5. Optimize tab: switching tabs while a search runs does not cancel it (the panel is hidden, not unmounted).

## V. Way out of the habitat — egress emergencies (M24)

The stress panel's "Way out of the habitat" table is rendered from `EgressScenarioResult`. Its data is unit
tested in `src/safety/scenarios.test.ts`; these items cover what only a browser shows.

1. **Section appears.** Run the stress test on the demo. Under the resilience score there is a "Way out of
   the habitat" heading, a badge, a score out of 100, a table of emergencies and a list of recommendations.
   The badge and the score agree: a score below 100 is never shown beside "Resilient". *(✅ Verified
   2026-12-12 at 1366 × 768: "Fragile", 0/100, two rows, both "7 stranded".)*
2. **Single-storey layouts show two rows, not three.** The demo has no stair, so there is no "Stair or lift
   blocked" row at all — not an empty one. *(✅ Verified 2026-12-12.)*
3. **A multi-storey layout shows the third row**, and it names a stair or a ladder. It must never name a
   lift or a service riser: those are obstacles in the egress model, never routes. *(⛔ **Not verified in a
   browser.** "Load 3-deck demo" in the Floors dialog asks a `confirm()`, which the Claude browser pane
   cannot answer, so the multi-storey layout could not be loaded. Covered by `scenarios.test.ts`, which
   asserts the row names "Main stair" and counts only escape routes. **Walk this one by hand before the
   demo.**)*
4. **A room stranded before the emergency.** Select a room, set its door to **Locked (no evacuation)**, and
   re-run. The "Rooms still reaching an exit" cell gains a `(n/m before)` suffix, the stranded count
   excludes that room, and the door message counts only openable doors. *(✅ Verified 2026-12-12 with the
   Galley locked: both rows read `0/7 (6/7 before)` and **"6 stranded"**, not 7, and the note read "All 6
   openable internal door(s)". The same values appear in the PDF.)*
5. **The "n already stranded" cell.** Shown when an emergency strands nobody new but rooms are already cut
   off. *(⛔ **Not reachable on a single-storey layout:** the editor allows exactly one exit, so every
   egress emergency strands every room and the count is never zero. Needs the multi-storey layout blocked
   by item 3. Covered by `scenarios.test.ts`.)*
6. **Every door locked.** With all doors locked the "Internal doors fail shut" row disappears (nothing left
   to fail), and the remaining rows read "caution", never "Resilient". *(Unit-tested; not walked by hand.)*

## W. Door-state control (verified 2026-12-12)

1. **The control appears only with a zone selected**, labelled "Door in an emergency", with three options.
   *(✅)*
2. **Self-closing adds the delay it promises.** Set the Galley door to "Self-closing (+3 s)": its route
   time goes **6 s → 9 s**, matching the label and `ASSUMPTIONS.selfClosingDelay`. *(✅)*
3. **Locked removes the route.** The route table shows the room as `— / — / Door locked` and sorts it
   first; other rooms are unchanged. *(✅)*
4. **The audit reports it, and costs points.** Running the audit gives **55/100 UNSAFE** (65 before) with
   an EGR-01 error listed as "Door of Galley is locked. Show affected zones." *(✅)*
5. **Changing it invalidates saved results.** With a saved layout and a saved stress result, changing one
   door state alone raises **both** stale banners: "The layout or the thresholds changed since this audit"
   and "The layout, the test options or the thresholds changed since this result". The stale result stays
   on screen rather than disappearing. *(✅ — this is the browser counterpart of the `stressKey` test in
   `src/staleKeys.test.ts`.)*

