# M30a Communication delay and crew autonomy

Mission tab → **Communication delay** (collapsed by default).

## What it shows
- One-way light time, question-and-answer time (2 × one-way + ground response), distance.
- Mars: delay across the 780-day synodic cycle with the solar-conjunction gap (slider = days since opposition).
- For each emergency, the time until the first unsafe reading from the app's own models, and who can handle it:
  - **Ground can direct**: the round trip fits 4× into that time.
  - **Ground can advise; crew leads**: it fits once.
  - **Crew must act alone**: otherwise, or during conjunction.
- The autonomy the crew needs (procedures, onboard diagnosis from M28, store-and-forward messaging).

## Sources
| Value | Kind |
|---|---|
| Speed of light, 1 AU = 499.005 light-s, Earth–Moon 384 400 km, GEO 35 786 km, Mars 1.524 AU, synodic 779.9 d | physics |
| Mars circular coplanar orbits (0.52–2.52 AU; real 0.37–2.68 AU) | simplification |
| Conjunction: no commanding when Mars is within 2° of the Sun (about 2 weeks per cycle, as in NASA Mars operations) | literature-informed |
| Ground response 10 min, verdict thresholds (4× / 1×) | team assumption |
| Event times: fire = crew response 30 s; breach = orifice model; faults = life-support model with no action (72 h) | app models |

If the healthy layout itself turns unsafe within 72 h in that environment (known sizing issue on the Moon/Mars), the panel says so.

## Code
`src/comms/comms.ts`, `src/comms/comms.test.ts`, `src/components/CommsPanel.tsx`.
