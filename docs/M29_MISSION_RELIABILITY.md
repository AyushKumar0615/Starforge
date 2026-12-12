# M29 — Monte Carlo mission reliability

**Mission** tab → **Mission reliability** → Show. Pick destination, mission length (3–90 days) and number of runs (50–400), then **Run Monte Carlo**. Runs are split over up to 4 web workers and can be stopped.

Each run uses the existing mission engine with operations on (random equipment failures from the MTBF, automatic crew repairs, 4 spare kits, resupply every 30 days) and draws:
- new failure timing (seed);
- 11 model inputs uniformly within their ranges from the M24 assumption registry (O₂/CO₂/water/heat per crew member, scrubber and O₂ generator capacity, recycler recovery, hull heat loss, solar array size, MTBF, food);
- resupply 0–50 % late.
The water tank mass is held fixed while the crew's water use varies (the engine would otherwise size the tank from the sampled use).

Outputs: share of runs with all objectives met / completed with problems / crew lost, each with a 95 % Wilson interval; chance each objective is missed; histogram of the day crews were lost; and a sensitivity ranking (failure chance with an input in the upper vs lower half of its range). Differences under 2.9 standard errors are faded as possible chance (keeps false alarms near 5 % across ~12 inputs).

Example (orbit, 10 days, 240 runs, demo layout): ~80 % all objectives met; scrubber capacity, crew CO₂ production and solar array size are the significant drivers.

Limits: the ranges for team assumptions are chosen bands, not measured uncertainty, so results are "if our assumptions are this uncertain" probabilities, not predictions; the intervals cover sampling error only. No emergencies are injected. Lunar and Mars results depend on the surface power/thermal sizing (docs/SURFACE_SIZING.md); before that fix every 30-day lunar or Mars run lost the crew, after it a 30-run check gave about 57 % all objectives met.

Code: `src/reliability/` (monteCarlo.ts, reliability.worker.ts, monteCarlo.test.ts), `src/components/ReliabilityPanel.tsx`.
