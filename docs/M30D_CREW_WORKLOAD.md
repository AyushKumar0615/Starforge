# M30d Crew workload (estimates)

Mission tab → **Crew workload** (collapsed by default). A weekly time budget per crew member (168 h), not a fatigue model.

| Item | Value | Kind |
|---|---|---|
| Sleep | 8.5 h/day | typical ISS schedule |
| Exercise | 2.5 h/day | typical ISS schedule |
| Meals, hygiene, personal | 3 h/day | team |
| Planned work | 8.5 h × 5.5 days | team |
| Maintenance | M30b model (life-support systems only), chosen strategy | app model |
| EVA | (7 h outside + 4 h prep + 0.5 h dust clean-up on Moon/Mars) × crew per EVA × EVAs/week ÷ crew | team |
| Housekeeping | 0.5 h/day | team |
| Walking | optimizer daily-trip metric ÷ walking speed | app model |
| Self-planning | 10 % of work time when one-way delay > 1 min (M30a) | team |

Mission work = planned work − operations. Overloaded when negative.
Colours: neutral = fixed needs, orange = operations, blue = mission work (palette validated for the dark surface).

Also: the Mission and Life tab columns now scroll as one (like Audit) so several open panels are not squeezed.

## Code
`src/workload/workload.ts`, `src/workload/workload.test.ts`, `src/components/WorkloadPanel.tsx`.
