import type { ThresholdProfile } from "../domain/thresholds";
import type { AuditResult } from "../domain/types";
import type { Environment } from "../sim/lifeSupport";
import type { NominalRun } from "./verifyRun";

// STANDARDS TRACEABILITY (M24, pure). NASA requirement → HABITERRA rule or model → verification (tests and a run)
// → result for the layout on screen. Rules this registry follows:
//  - Requirement ids and wording are paraphrased from NASA-STD-3001 Volume 2 Revision D, the revision whose text
//    this project has read. Revision F (approved 14 July 2026) is current; its section numbers are given, but its
//    requirement text has NOT been re-checked here, so each entry says "Rev D wording".
//  - A "pass" means: this app's model, for this layout, meets the stated number. It is not a NASA verification,
//    not certification, and not a claim that the habitat complies.
//  - Where the standard's numbers live in tables or figures this project has not transcribed, the result is
//    "unverified" — never guessed.

export type ReqStatus = "pass" | "fail" | "unverified" | "not-modelled" | "n/a";
export type Confidence = "model run" | "rule check" | "none";
export type ReqResult = { status: ReqStatus; evidence: string; confidence: Confidence };
export type TraceContext = { audit: AuditResult | null; profile: ThresholdProfile; run: NominalRun | null; breach: { kPaPerMin: number; holeCm2: number; volumeM3: number } | null; environment: Environment };
export type Requirement = {
  id: string; title: string; text: string; revFSection: string; applicability: string;
  implementation: string; // which app rule, threshold or model represents it
  verification: string[]; // automated tests in this repository that check the implementation
  evaluate: (c: TraceContext) => ReqResult;
};

const STD = "NASA-STD-3001 Vol 2";
const kPaToMmHg = (k: number) => Math.round(k * 7.50062 * 10) / 10;
const noRun: ReqResult = { status: "unverified", evidence: "No verification run yet.", confidence: "none" };
const rulesFailing = (a: AuditResult | null, ids: string[]) => a?.findings.filter((f) => f.severity === "error" && ids.includes(f.ruleId)) ?? [];

export const REQUIREMENTS: Requirement[] = [
  { id: "V2 6002", title: "Diluent gas", text: "The cabin atmosphere contains at least 30 % diluent gas (O₂ at most 70 %).", revFSection: "6.2", applicability: "Every pressurised habitable volume.",
    implementation: "Life-support set-points (O₂ target and initial pressure in sim/lifeSupport.ts).", verification: ["src/science/science.test.ts"],
    evaluate: ({ run }) => !run ? noRun : { status: run.o2FractionMax <= 0.7 ? "pass" : "fail", confidence: "model run",
      evidence: `Highest O₂ share in a ${run.hours} h nominal run: ${Math.round(run.o2FractionMax * 1000) / 10} % (limit 70 %).` } },
  { id: "V2 6003", title: "Inspired O₂ partial pressure", text: "Inspired O₂ partial pressure stays within the exposure ranges of Table 6.2-1.", revFSection: "6.2 (Table 6.2-1)", applicability: "Every habitable volume.",
    implementation: "O₂ thresholds (domain/thresholds.ts) — prototype values, Table 6.2-1 not transcribed.", verification: ["src/domain/thresholds.test.ts"],
    evaluate: ({ run }) => ({ status: "unverified", confidence: "none", evidence: `Table 6.2-1 values are not in the app yet.${run ? ` Model minimum ppO₂ in the nominal run: ${run.o2MinKPa} kPa (${kPaToMmHg(run.o2MinKPa)} mmHg).` : ""}` }) },
  { id: "V2 6004", title: "CO₂ one-hour average", text: "One-hour average ppCO₂ in the habitable volume ≤ 3 mmHg (0.40 kPa).", revFSection: "6.2", applicability: "Nominal operations.",
    implementation: "CO₂ threshold with a 1-hour average in the NASA-STD-3001 profile (domain/thresholds.ts); 0.40 kPa caution in the app defaults.", verification: ["src/domain/thresholds.test.ts", "src/science/science.test.ts"],
    evaluate: ({ run, profile }) => !run ? noRun : !run.co2AvgComplete ? { status: "unverified", confidence: "model run", evidence: "Run shorter than one hour." }
      : { status: run.co2Max1hKPa <= 0.4 ? "pass" : "fail", confidence: "model run",
        evidence: `Highest 1-h average ppCO₂ in a ${run.hours} h nominal run: ${run.co2Max1hKPa} kPa (${kPaToMmHg(run.co2Max1hKPa)} mmHg); limit 0.40 kPa (3 mmHg). Active threshold profile: ${profile.label}${profile.thresholds.some((t) => t.key === "co2" && t.averagingS === 3600) ? " (judges CO₂ on the 1-h average)" : " (judges CO₂ on the instantaneous value, stricter)"}.` } },
  { id: "V2 6006", title: "Total pressure range", text: "Total pressure above 34.5 kPa and at most 103 kPa for indefinite exposure.", revFSection: "6.2", applicability: "Indefinite crew exposure.",
    implementation: "Upper pressure bound in the NASA-STD-3001 profile; prototype 90/70 kPa alarms (stricter at the low end).", verification: ["src/domain/thresholds.test.ts", "src/science/science.test.ts"],
    evaluate: ({ run }) => !run ? noRun : { status: run.pressureMinKPa > 34.5 && run.pressureMaxKPa <= 103 ? "pass" : "fail", confidence: "model run",
      evidence: `Nominal run total pressure ${run.pressureMinKPa}–${run.pressureMaxKPa} kPa (allowed 34.5 < p ≤ 103 kPa).` } },
  { id: "V2 6007", title: "Rate of pressure change", text: "For changes above 1.0 psi, the rate of change is at most 13.5 psi/min (≈ 93 kPa/min).", revFSection: "6.2", applicability: "Planned pressure changes. A breach is off-nominal and shown for information only.",
    implementation: "Orifice breach model (sim/atmosphere.ts). Planned repressurisation profiles are not modelled.", verification: ["src/science/science.test.ts"],
    evaluate: ({ breach }) => ({ status: "unverified", confidence: breach ? "model run" : "none",
      evidence: breach ? `Information: the reference ${breach.holeCm2} cm² breach starts at ${breach.kPaPerMin} kPa/min for this ${breach.volumeM3} m³ volume. Planned pressure changes are not modelled, so the requirement itself is not checked.` : "No breach estimate." }) },
  { id: "V2 6012", title: "Temperature and humidity", text: "Temperature and humidity stay within the operating limits of Figure 6.2-2 with crew aboard.", revFSection: "6.2 (Table 6.2-2)", applicability: "Crew aboard; not suited operations.",
    implementation: "Temperature thresholds (prototype 18–27 °C caution). Humidity is not simulated.", verification: ["src/sim/lifeSupport.test.ts"],
    evaluate: ({ run }) => ({ status: "unverified", confidence: run ? "model run" : "none", evidence: `The figure's envelope is not transcribed and humidity is not simulated.${run ? ` Model temperature range: ${run.tempMinC}–${run.tempMaxC} °C.` : ""}` }) },
  { id: "V2 6020", title: "Atmosphere monitoring per compartment", text: "Pressure, humidity, temperature, ppO₂ and ppCO₂ are recorded continuously for each isolatable compartment.", revFSection: "6.2", applicability: "Each isolatable habitable compartment.",
    implementation: "Mission Control readings per room (zonal model). Humidity is not recorded.", verification: ["src/mission/control.test.ts"],
    evaluate: () => ({ status: "unverified", confidence: "none", evidence: "The app shows per-room readings, but humidity is missing and sensor placement is not part of the layout." }) },
  { id: "V2 6050", title: "Gaseous pollutants (SMAC)", text: "Gaseous pollutants stay below spacecraft maximum allowable concentrations (JSC-20584).", revFSection: "6.2", applicability: "Per compound.",
    implementation: "Generic contaminant index only (not a per-compound model).", verification: [],
    evaluate: () => ({ status: "not-modelled", confidence: "none", evidence: "The app's 'tox' value is a generic index, not a comparison with SMACs." }) },
  { id: "V2 6107", title: "Ventilation", text: "Ventilation prevents CO₂ and thermal pockets.", revFSection: "6.2", applicability: "Habitable volumes, except suited or toxic events.",
    implementation: "Zonal atmosphere model (sim/atmosphere.ts) can show room-to-room differences; no pocket check yet.", verification: [],
    evaluate: () => ({ status: "not-modelled", confidence: "none", evidence: "No rule compares room CO₂ or temperature with the hall yet." }) },
  { id: "Rev F 8.3", title: "Translation paths and emergency egress", text: "Every crew location has an unobstructed path to an exit wide enough for crew.", revFSection: "8.3, 12.2", applicability: "All habitable areas.",
    implementation: "Audit egress rules EGR-01 (route exists), EGR-02 (exit clear), EGR-03 (exit width), EGR-04 (narrow passages); 1 m passage is a team value, not the standard's.", verification: ["src/domain/egress.test.ts", "src/domain/audit.test.ts"],
    evaluate: ({ audit }) => {
      if (!audit) return { status: "unverified", evidence: "Run the audit first.", confidence: "none" };
      const bad = rulesFailing(audit, ["EGR-01", "EGR-02", "EGR-03"]);
      return { status: bad.length ? "fail" : "pass", confidence: "rule check",
        evidence: bad.length ? `${bad.length} egress error(s): ${bad.slice(0, 3).map((f) => f.title).join("; ")}.` : `Every room has a route to an exit (${audit.metrics.reachableZoneCount}/${audit.metrics.totalZoneCount}) under the app's 1 m passage rule. Section-level reference; Rev F requirement ids not transcribed.` };
    } },
  { id: "Rev F 8.1", title: "Habitable volume", text: "Enough net habitable volume for the crew, mission length and tasks.", revFSection: "8.1", applicability: "Whole habitat.",
    implementation: "Audit rule AREA-01 with team volume targets (10/20/25 m³ per crew member by mission length).", verification: ["src/domain/audit.test.ts"],
    evaluate: ({ audit }) => !audit ? { status: "unverified", evidence: "Run the audit first.", confidence: "none" }
      : { status: "unverified", confidence: "rule check", evidence: `${audit.metrics.volumePerCrewMember} m³ per crew member; the app's own target is ${audit.findings.some((f) => f.ruleId === "AREA-01") ? "NOT met" : "met"}. NASA's volume values are not transcribed, so this is not a NASA check.` } },
  { id: "Rev F 6.6", title: "Acoustics", text: "Continuous noise in work and sleep areas stays within octave-band limits (Table 6.6-3).", revFSection: "6.6", applicability: "All crew areas.",
    implementation: "NOISE-01 keeps a 2 m gap between noisy and quiet rooms; no sound levels are computed.", verification: ["src/domain/audit.test.ts"],
    evaluate: () => ({ status: "not-modelled", confidence: "none", evidence: "The app checks distance between rooms, not sound levels in dB." }) },
  { id: "Rev F 8.7", title: "Lighting", text: "Illuminance levels per task area (Table 8.7-1).", revFSection: "8.7", applicability: "All crew areas.",
    implementation: "Lighting power only (energy budget); no illuminance.", verification: [],
    evaluate: () => ({ status: "not-modelled", confidence: "none", evidence: "No illuminance model." }) },
  { id: "Rev F 6.8", title: "Radiation protection", text: "Space radiation protection and monitoring (Section 6.8; exposure limits in Volume 1).", revFSection: "6.8", applicability: "Missions beyond low shielding by Earth's field.",
    implementation: "Areal density per room, storm shelter options and a storm drill (Safety tab, M27a); geometric index overlay in 3D.", verification: ["src/shielding/shielding.test.ts", "src/sim/engOverlays.test.ts"],
    evaluate: () => ({ status: "not-modelled", confidence: "none", evidence: "No dose model. Shielding is reported as areal density (g/cm²), which needs a transport model to become dose." }) },
  { id: "V2 6008", title: "Decompression sickness", text: "Program-defined decompression sickness mitigations.", revFSection: "6.2", applicability: "Programmatic; outside a layout tool.",
    implementation: "None.", verification: [],
    evaluate: () => ({ status: "n/a", confidence: "none", evidence: "A programme-level requirement, outside the scope of habitat layout." }) },
];

export type TraceRow = Omit<Requirement, "evaluate"> & ReqResult;
export function traceability(c: TraceContext): TraceRow[] {
  return REQUIREMENTS.map(({ evaluate, ...r }) => {
    let res: ReqResult;
    try { res = evaluate(c); } catch { res = { status: "unverified", evidence: "Evaluation failed.", confidence: "none" }; }
    return { ...r, ...res };
  });
}
export function traceSummary(rows: TraceRow[]): Record<ReqStatus, number> {
  const out: Record<ReqStatus, number> = { pass: 0, fail: 0, unverified: 0, "not-modelled": 0, "n/a": 0 };
  for (const r of rows) out[r.status]++;
  return out;
}
export const STATUS_LABEL: Record<ReqStatus, string> = { pass: "Pass (model)", fail: "Fail (model)", unverified: "Unverified", "not-modelled": "Not modelled", "n/a": "Not applicable" };
export const TRACE_NOTE = `Requirements paraphrased from ${STD} Rev D (Rev F section numbers given; Rev F text not re-checked). "Pass" means this app's simplified model meets the number for this layout. It is not NASA verification, certification or compliance.`;
