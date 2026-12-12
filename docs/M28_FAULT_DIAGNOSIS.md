# M28 — Autonomous fault diagnosis

**Life** tab → **Fault diagnosis** → Show.

Workflow on simulated telemetry (lumped life-support model, current environment, 12 h, fault starts at 2 h):
1. **Anomaly** — readings vs the model's nominal prediction, in sensor-noise units (flag > 3×), with a sparkline and first detection time.
2. **Root cause** — 8 fault hypotheses (fan wear, blocked duct, scrubber, O₂ generator, thermal control, solar array, slow leak, CO₂ sensor fault) plus "no fault". Each is re-simulated at 9 severities; the best fit is scored with a Gaussian likelihood → probability (equal priors). A poor best fit is flagged as "cause probably not in the list".
   If two explanations fit about equally, the engine picks a short reversible **discriminating test** (fans off 1 h, scrubber off 30 min, or O₂ generator off 1 h) whose predicted readings differ most, and can run it.
3. **Impact** — best explanation run forward 72 h with no action, compared with a no-fault baseline.
4. **Recovery** — counterfactual runs: monitor only, switch to backup (80 %), repair (4 h), reduce crew activity, recalibrate sensor. Ranked by worst status, then time to unsafe, then CO₂, then crew hours.
5. **Verify** — the chosen option applied to the real hidden fault (not the diagnosed one).
"Random" mode hides the fault until **Reveal**.

Limits (shown in the panel): same model generates and explains the data, so fits are cleaner than on hardware; probabilities only compare the listed faults; noise levels, backup performance and repair time are prototype assumptions. It recommends; it never changes the live simulation.

Engine change: `Habitat.perf` (optional equipment performance multipliers) in `src/sim/lifeSupport.ts`, lumped model only; absent = identical behaviour (tested).

Note: before the surface sizing fix (docs/SURFACE_SIZING.md) a healthy habitat overheated on the Moon after ~55 h and ran out of battery on Mars within a day. Healthy Moon and Mars habitats now stay within limits; the panel still shows a "no-fault baseline" if a layout ever fails without faults.

Code: `src/diagnosis/diagnosis.ts`, `src/diagnosis/diagnosis.test.ts`, `src/components/DiagnosisPanel.tsx`.
