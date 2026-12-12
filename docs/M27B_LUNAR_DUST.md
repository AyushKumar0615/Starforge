# M27b Lunar dust (estimates)

Life tab → **Lunar dust** (collapsed by default). Moon and Mars only.

**Estimates.** Except NASA's 0.3 mg/m³ respirable lunar dust limit (LADTAG; James et al. 2014), all inputs are team
assumptions: almost no measured data exists on dust carried into a habitat per EVA.

## Model
- Dust in per week = g per suit (by entry type) × crew per EVA × EVAs per week.
  Entry types: airlock 50 g/suit, airlock + dust-off 10 g, suitport 1 g (team guesses).
- 10 % becomes airborne and ends in the HEPA filters (500 g capacity → filter change interval); 1 % is respirable.
- The rest settles in rooms, weighted by room area × e^(−walk distance / 5 m) from the airlock (or the first exit if
  no airlock is set). Walk = 1.3 × straight line, climbs count double.
- After-EVA air in the first room: one EVA's respirable dust ÷ (room volume + 1 h of 0.1 m³/s filtered flow).
- Cabin week average: respirable input rate ÷ filtered flow.
- Solar arrays without cleaning: 1 %/month power loss.

## Output
Tiles (dust inside, filter change, after-EVA air vs limit), entry-option comparison, per-room settling chart
(● marks sleep/medical/galley/hygiene), and suggestions (move clean-air rooms away from the entry, add dust-off/suitport).

## Code
`src/dust/dust.ts`, `src/dust/dust.test.ts`, `src/components/DustPanel.tsx`.
