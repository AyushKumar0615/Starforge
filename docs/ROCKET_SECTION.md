# Rocket section (multi-deck spacecraft, 0 g)

Open it from the **🚀 Rocket** menu in the top bar, or pick *Rocket stage* / *Crew capsule* as the pressure
shell in Habitat setup.

| Example | Real craft | Size used | Decks | Source |
|---|---|---|---|---|
| Skylab stage | Skylab orbital workshop, a Saturn V S-IVB stage fitted out as a home (1973) | 6.6 m diameter, 6.5 m barrel + √2:1 nose dome, about 270 m³ | 2 (crew quarters, forward compartment) | NASA (diameter, volume, two decks) |
| Gaganyaan capsule | ISRO Gaganyaan crew module | outside 3.5 m × 3.58 m; inside modelled as a 3.0 m × 2.6 m cone ≈ 8 m³ | 1 | ISRO / public figures; inside sizes estimated |

Chandrayaan-3 was not used: it is an uncrewed lander with no crew interior.

## What changes in microgravity (`hull.microgravity`)

- The whole volume under the shell counts as usable (walls, ceilings, space above the rooms), not only the
  clear height of each deck. Habitat setup shows the gain (Skylab: about 269 m³ vs 157 m³ floor-only).
- HULL-02 (standing headroom) is not checked: nobody stands in 0 g.
- Life support uses the full shell volume as the cabin air volume.
- 3D: a ring of wall-mounted lockers and water tanks round the top deck (as on Skylab), loose items that drift
  and turn (toggle **0 g float**), and one floating crew member. Illustrative only; no check uses them.
- 2D: a dashed band inside the shell marks the wall as usable stowage.

Room plans and crew numbers are illustrative. The Skylab layout audits SAFE 100. The Gaganyaan capsule is a
ride, not a home: its audit fails the space target (AREA-01) on purpose, which shows why the crew needs
the stage. Real Skylab was entered through the forward dome; the app's exit checks need a hatch on the
lowest deck, so a side hatch stands in for it.
