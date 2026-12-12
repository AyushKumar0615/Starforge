# M30b Maintenance strategy (estimates)

Mission tab → **Maintenance strategy** (collapsed by default).

Compares, for the five life-support systems, over the mission length:
- **Run to failure**: repair after a breakdown.
- **Fixed schedule**: replace every X % of the mean life, and after any breakdown.
- **Condition monitoring**: a sensor catches wear-out a few days before failure with probability p; caught parts are swapped as planned work.

Outputs (2 000 simulated missions per system): expected breakdowns, planned swaps, spares to carry (95th percentile,
summed), crew hours (planned work at 50 %), downtime (repair + 2 h to diagnose), chance each system breaks.

## Values
| Value | Kind |
|---|---|
| Mean life = mission engine MTBF (120 d) | team value (same as mission simulation) |
| Weibull wear shape: fans 2.5, thermal 2, recycler 1.8, O₂ generator 1.5, scrubber 1.3 (editable) | team assumption |
| Schedule 50 % of mean life, sensor catches 80 %, warning 5 days | team assumption |
| Planned work 50 % crew time, 2 h to diagnose | team assumption |
| Repair hours | MISSION.repairH (team values) |

Shape 1 = random failures (the mission simulation's model): a fixed schedule then only uses spares; the panel says so.

## Code
`src/maintenance/maintenance.ts`, `src/maintenance/maintenance.test.ts`, `src/components/MaintenancePanel.tsx`.
