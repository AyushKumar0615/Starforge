# M30c Local resources / ISRU (estimates)

Life tab → **Local resources (ISRU)** (collapsed by default). Moon and Mars only.

## Model
- Daily O₂ = crew × 0.84 kg (LS) + cabin leak (0.2 kg air/day) + airlock losses (0.6 kg air/cycle) × 21 % O₂.
- Water makeup = crew × 3.5 kg × (1 − recycler recovery 85 %). Water split for O₂ = O₂ ÷ (8/9).
- Without ISRU, Earth supplies the makeup water plus the water that is split for O₂.
- Processes (choose one for water, one for O₂; "Made locally" scales the share):

| Process | Where | Grade / yield | Energy | Plant mass |
|---|---|---|---|---|
| Polar ice mining | Moon | 5.6 wt % ice (LCROSS, Colaprete et al. 2010) | 10 kWh/kg water (team) | 150 kg per kg/day (team) |
| H₂ reduction of regolith | Moon | 1.5 % O₂ (team pick from ~1–3 %) | 30 kWh/kg O₂ (team) | 300 kg per kg/day (team) |
| CO₂ electrolysis (MOXIE-type) | Mars | air | 15 kWh/kg O₂ (team scale-up; MOXIE demo ≤ ~10 g/h, Hoffman et al. 2022) | 200 kg per kg/day (team) |
| Ground ice mining | Mars | 30 % ice (team) | 8 kWh/kg water (team) | 150 kg per kg/day (team) |

- Water split for O₂ adds electrolysis energy: 4.41 kWh/kg (physics minimum) ÷ 70 % efficiency (team).
- Array = continuous power ÷ sunlit fraction; 60 kg per kW including storage (team).
- Pays back = hardware mass ÷ Earth supply avoided per day.

## Code
`src/isru/isru.ts`, `src/isru/isru.test.ts`, `src/components/IsruPanel.tsx`.
