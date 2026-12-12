# M24 — Standards traceability and assumption registry

Audit tab → **Evidence** (click *Show*).

- **NASA standards**: 15 entries, NASA requirement → HABITERRA rule/model → tests → result for the layout on screen. Results come from a 24 h nominal verification run (lumped life-support model, current environment), the reference breach estimate, and the latest audit.
  Statuses: Pass (model) · Fail (model) · Unverified · Not modelled · Not applicable.
- **Assumptions**: 24 model inputs read live from the code constants, each labelled Physics / Published / Team assumption, with a source and a range (used later by the Monte Carlo milestone). Ranges for team assumptions are chosen bands, not measured uncertainty.
- The audit report (Markdown and PDF) gains two sections: "Standards traceability" and "Model assumption registry".

Limits, stated in the app:
- Requirement ids and wording are paraphrased from NASA-STD-3001 Vol 2 **Rev D**. Rev F (14 July 2026) is current; its section numbers are given but its text was not re-checked (the PDF could not be downloaded from the build environment).
- Values in tables/figures not transcribed (Table 6.2-1 inspired O₂, Figure 6.2-2 temperature/humidity, volume, acoustics, lighting) are **Unverified** or **Not modelled**, never guessed.
- "Pass" means this app's simplified model meets the number for this layout. It is not NASA verification, certification or compliance.

Code: `src/science/` (assumptionRegistry.ts, requirements.ts, verifyRun.ts, report.ts, useEvidence.ts, science.test.ts), `src/components/EvidencePanel.tsx`.
