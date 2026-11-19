# QA Report — ORBITAL 2.0 Phase 1 (Evacuation Engine)

Date: 2026-11-19 · Build: Vite production build · Browser: Chromium (Claude desktop app browser pane) on macOS.

This report separates four kinds of evidence. **No testing by a human tester has been done yet.** Section 4 lists what a person should still check by hand.

## 1. Automated tests (Vitest)

- **63 / 63 pass.** That is the 61 from Phase 1 plus 2 new hand-calculated distance tests. `npm run build` succeeds.
- **Covered:**
  - geometry, all audit rules, and the pathfinding (detours, blocked corridors, no corner cutting, 60 m maximum, odd habitat sizes)
  - doors: start point, blocked by a wall or a zone, offset clamping, legacy zones without doors, validation
  - bottlenecks: a 0.5 m gap, a 1 m gap, and choosing a longer clear route over a shorter narrow one
  - time formulas and EGR-06
  - persistence, import/export, undo and performance
- **New regression tests:** Medical bay = 2.10 m and Hygiene = 1.91 m, matching the hand calculations in section 3.

## 2. Browser automation with scripted DOM events

Earlier sessions used page scripts that dispatch pointer, keyboard and input events. They cover drag timing at 200 zones, routes not recalculating during a drag, the import/export round trip, and the corrupted-storage cases. They show what the code does with those events. They are **not** proof of real input handling.

## 3. Browser automation with real input events (this QA pass)

These steps used the browser tool's real mouse clicks, drags, typing and key presses, which reach the page as trusted input. One exception: door-side **dropdown options** were chosen with the tool's form-input action (see the findings).

| # | Check | Result |
|---|---|---|
| 1 | Click a zone to select it; the inspector shows the door side and position | Pass |
| 2 | Type a door position (0.5 m) | Pass: door marker moves, Galley route 6.02 → 5.02 m (hand calc 5.02 m) |
| 3 | Type an out-of-range position (0) | Pass: "Minimum 0.5" shown, value not applied |
| 4 | Change the door side to "Not set (any side)" with the keyboard | Pass: "any side" tag, route 4.62 m (hand calc 4.62 m) |
| 5 | Door side North (faces the habitat wall) | Pass: red blocked-door marker, "DOOR BLOCKED", "Door blocked" in the table, group estimate "n/a" |
| 6 | Drag Exercise up exactly 1.5 m (at native viewport size) | Pass: moved exactly 1.5 m. Crew quarters and Exercise go "Narrow"; 4 bottleneck cells; Exercise 9.81 m (hand calc 9.81 m) |
| 7 | Drag Exercise up another 0.5 m so it touches Crew quarters | Pass: both doors blocked, 2 routes "none" |
| 8 | Cmd+Z twice | Pass: both drags undone, 7 clear routes again |
| 9 | Drag Lab / work up 2.5 m across the corridor | Pass: Crew quarters and Exercise "No route" with open doors; Galley and Lab / work doors blocked |
| 10 | Open a pre-2.0 layout (no `door` fields) from storage with real clicks | Pass: loads, stays "Saved" (no silent change), 7 "any side" tags, audit shows EGR-05 (info) with egress still 25/25 |
| 11 | Set a door on that layout, Save with a click, reload, reopen | Pass: door kept |
| 12 | Export with a click → clear storage → import | Pass: byte-identical. The zones without doors have no `door` key. The OS file picker was not used; the file was handed to the import input directly |
| 13 | Desktop 1366×768 and phone 375×812 | Pass: no horizontal overflow; route panel readable |
| 14 | Console | No errors at any point |

### Hand-calculated distances (demo layout)

Grid 0.5 m. A straight step is 0.5 m and a diagonal 0.707 m. A route = leg from the door midpoint to the first cell centre + grid path + 0.25 m from the last cell centre to the exit wall. Exit cells are centred at (0.25, 3.75) and (0.25, 4.25).

| Zone | Door midpoint → first cell | Grid path | Total | App |
|---|---|---|---|---|
| Medical bay | (2, 4) → (1.75, 3.75) = 0.354 | 3 straight = 1.5 | 2.104 | 2.1 m |
| Hygiene | (1.25, 2.5) → (1.25, 2.75) = 0.25 | 2 diagonal = 1.414 | 1.914 | 1.91 m |
| Galley | (5.5, 2.5) → (5.25, 2.75) = 0.354 | 2 diagonal + 8 straight = 5.414 | 6.018 | 6.02 m |
| Storage | (4.25, 5) → (4.25, 4.75) = 0.25 | 2 diagonal + 6 straight = 4.414 | 4.914 | 4.91 m |
| Crew quarters | (10, 3) → (9.75, 3.25) = 0.354 | 1 diagonal + 18 straight = 9.707 | 10.311 | 10.31 m |

- **Individual walking time** = distance ÷ 1.0 m/s. The table shows 10 s for 10.31 m (rounded).
- **Group estimate** = 30 s + 10.31 s + (4 − 1) × 1 s = 43.31 s. The app shows 43 s.

## 4. Not yet tested by a person (please check by hand)

- Choosing door-side options from the **native dropdown with a mouse**. On macOS, Chrome's dropdown pop-up does not appear in the automation pane, and arrow and Enter keys did not pick options reliably there. The form-input action and keyboard type-ahead both worked. This looks like a limit of the test tool, but only a person can confirm it.
- Choosing a file through the **OS file picker**.
- Dragging zones inside the pane's **scaled-down emulated viewport**. There, real drags moved zones about half as far as the cursor. At native size, drags were exact (111 px = 2.00 m). This is consistent with the emulation's scaling, but a person should confirm normal drags on the demo machine.
- Smoothness on screen at 200 zones, and Safari / Firefox.

## 5. Issues found and fixed in this pass

1. **Route distance was not always the shortest.** The first cell was chosen without counting the short leg from the door. The Hygiene route read 2.02 m instead of 1.91 m (at most about 0.5 m too long). Fixed in `egress.ts`, with regression tests.
2. **The door-position field could show a number the door wasn't using.** After a zone was shrunk it showed a false red "Maximum" error, and typing 0 was accepted while the door was drawn at 0.5 m. It now shows the clamped position the engine uses, with matching min/max.
3. **"DOOR BLOCKED" overlapped the zone's size label** on zones 3–4 m wide. The size label now hides when there isn't room for both.

## 6. Remaining limitations (honest list)

- **Estimates only.** Times are indicative formulas, not crowd simulation or certification. Narrow passages don't slow walking; they are only flagged. Walking inside a zone isn't counted.
- **0.5 m resolution.** Widths are measured in whole cells, so a 0.75 m gap counts as narrow (on the cautious side).
- **No undo for inspector edits.** Door and other inspector changes can't be undone with Cmd+Z (only canvas delete, add, move and resize can).
- **Invalid text stays in a field.** A number field keeps the invalid text you typed, showing an error, until you correct it. The last valid value stays in effect.
- **Label covered.** When a zone is selected, its resize handle can cover the last letter of a blocked marker.
- **One exit only;** the multiple-exit model is still not editable.
- **Legacy zones** (no door) are routed from any side until someone sets a door. Nothing is migrated automatically.
