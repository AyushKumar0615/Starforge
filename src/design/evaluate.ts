import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { auditBuilding } from "../safety/buildingAudit";
import { CORE } from "../domain/modules";
import { compareEmergency } from "../safety/resilience";
import { structuralSafety } from "../domain/structuralSafety";
import type { Finding, HabitatScenario, Route } from "../domain/types";
import { evaluationKey } from "../optimize/cache";
import { evaluateFull } from "../optimize/constraints";
import { pressureSafety } from "../sim/pressureSafety";
import { advance, batteryCapacity, habitatOf, initialState, loadKW, nominalLoadKW, overall, readings, type Environment, type Status } from "../sim/lifeSupport";
import type { RawValues } from "./objectives";
import { requirementsKey, type DesignRequirements } from "./requirements";

// UNIFIED ENGINEERING EVALUATION (Design Intelligence, D2). Every design — the current one and every
// candidate — goes through exactly this function, which only CALLS the existing engines:
//   evaluateFull()      audit + egress routes + optimizer layout metrics (evacuation, walking, space, margin)
//   auditBuilding()     the same rule audit plus structuralSafety() and pressureSafety() findings
//   structuralSafety()  floor-load estimate per storey
//   pressureSafety()    pressure-boundary network findings
//   compareEmergency()  primary emergency exit blocked → routes lost
//   advance()           one simulated day of the lumped life-support model at the mission destination
// No safety rule is re-implemented here: this module turns their outputs into raw objectives and checks
// the user's hard-constraint thresholds against them. Pure and deterministic (audit time fixed at epoch 0).

export type ConstraintId = "rules" | "reach" | "evacTime" | "volume" | "zones" | "structure" | "pressure" | "separation" | "power" | "water" | "lifeSupport";
export type ConstraintStatus = "pass" | "fail" | "unavailable" | "not-set";
export type ConstraintResult = { id: ConstraintId; label: string; status: ConstraintStatus; detail: string; source: string };

export type LifeSupportDay = { destination: Environment; nominalKW: number; energyKWh: number; waterKg: number; minBatteryPct: number; worstStatus: Status; worstReading: string | null };

export type DesignEvaluation = {
  key: string; // evaluationKey of the scenario + requirements: what this evaluation is valid for
  raw: RawValues;
  constraints: ConstraintResult[];
  feasible: boolean;
  failed: ConstraintId[];
  score: number;
  errors: number;
  warnings: number;
  findings: Finding[]; // auditBuilding findings (errors and warnings) of this design, for the 2D/3D overlays
  routes: Route[];
  lifeSupport: LifeSupportDay;
  resilience: { total: number; lost: number };
  volumePerCrewM3: number;
  zoneCount: number;
};

const r1 = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
const STATUS_RANK: Record<Status, number> = { nominal: 0, caution: 1, unsafe: 2 };

// One day–night cycle (24 h, 10-minute samples) of the existing life-support model from its standard
// initial state. Energy is the load integrated over the samples.
export function lifeSupportDay(s: HabitatScenario, destination: Environment): LifeSupportDay {
  const h = habitatOf(s);
  const cap = batteryCapacity(h, destination); // storage is sized per destination (lunar night etc.)
  let st = initialState(h, 6, destination);
  const water0 = st.waterKg;
  let energy = 0, minBattery = st.batteryKWh / cap, worst: Status = "nominal", worstReading: string | null = null;
  const SAMPLE = 600;
  for (let t = 0; t < 86400; t += SAMPLE) {
    const before = loadKW(st, h);
    st = advance(st, h, destination, SAMPLE);
    energy += ((before + loadKW(st, h)) / 2) * (SAMPLE / 3600);
    minBattery = Math.min(minBattery, st.batteryKWh / cap);
    const rs = readings(st, h, destination), status = overall(rs);
    if (STATUS_RANK[status] > STATUS_RANK[worst]) { worst = status; worstReading = rs.find((x) => x.status === status)?.label ?? null; }
  }
  return { destination, nominalKW: r1(nominalLoadKW(h), 3), energyKWh: r1(energy, 2), waterKg: r1(water0 - st.waterKg, 3), minBatteryPct: r1(minBattery * 100, 1), worstStatus: worst, worstReading };
}

const SEPARATION_RULES = ["NOISE-01", "ADJ-01"];
const isStructural = (f: Finding) => f.safetyCategory === "Structural Integrity" || f.ruleId.startsWith("STR-");
const isPressure = (f: Finding) => f.safetyCategory === "Pressure Integrity" || f.ruleId.startsWith("PRE-");

export function evaluateDesign(s: HabitatScenario, req: DesignRequirements, a: Assumptions = ASSUMPTIONS): DesignEvaluation {
  const full = evaluateFull(s, a);
  const building = auditBuilding(s, a, new Date(0));
  const structural = structuralSafety(s, a);
  const pressure = pressureSafety(s);
  const emergency = compareEmergency(s, { kind: "primary", moduleId: CORE }, a, building);
  const ls = lifeSupportDay(s, req.destination);
  const m = full.metrics;

  const findings = building.findings.filter((f) => f.severity !== "info");
  const errors = findings.filter((f) => f.severity === "error");
  const totalRoutes = building.routes.length;
  const lost = emergency.lostRoutes.length;
  const peakLoad = structural.floors.reduce((p, f) => Math.max(p, f.loadKgM2), 0);
  const volumePerCrew = building.metrics.volumePerCrewMember;

  const raw: RawValues = {
    safetyScore: building.score,
    evacTime: m.evacuation.groupEstimateS,
    longestRoute: m.evacuation.routes ? m.evacuation.longestM : null,
    resilience: totalRoutes ? r1((100 * (totalRoutes - lost)) / totalRoutes, 1) : null,
    structuralLoad: r1((100 * peakLoad) / a.safety.floorLoadLimitKgM2, 1),
    pressureFindings: pressure.findings.filter((f) => f.severity !== "info").length,
    volumePerCrew,
    wastedShare: m.space.floorM2 ? r1((100 * m.space.wastedM2) / m.space.floorM2, 2) : null,
    nominalPower: ls.nominalKW,
    dailyEnergy: ls.energyKWh,
    waterUse: ls.waterKg,
    batteryMin: ls.minBatteryPct,
    dailyWalking: m.circulation.pairs.some((p) => p.status === "ok") ? m.circulation.perCrewMPerDay : null,
    comfortShortfall: m.marginShortfallM,
  };

  // ---- hard constraints: thresholds from the requirements applied to the engines' outputs ----
  const c: ConstraintResult[] = [];
  const add = (id: ConstraintId, label: string, status: ConstraintStatus, detail: string, source: string) => c.push({ id, label, status, detail, source });
  const ruleErrors = errors.filter((f) => f.ruleId !== "AREA-01" && !isStructural(f) && !isPressure(f));
  add("rules", "No layout rule errors", ruleErrors.length ? "fail" : "pass",
    ruleErrors.length ? `${ruleErrors.length} error(s): ${[...new Set(ruleErrors.map((f) => f.ruleId))].join(", ")} — e.g. ${ruleErrors[0].title}.` : "No overlap, out-of-hull or blocked-exit errors.", "auditBuilding()");
  const unreachable = s.zones.length - full.egress.routes.length;
  add("reach", "Every room reaches an exit", unreachable > 0 || m.evacuation.unreachable > 0 ? "fail" : "pass",
    unreachable > 0 ? `${unreachable} room(s) have no evacuation route.` : `${full.egress.routes.length}/${s.zones.length} rooms have a route.`, "analyseEgress()");
  const g = m.evacuation.groupEstimateS;
  add("evacTime", `Group evacuation ≤ ${req.maxGroupEvacuationS} s`, g === null ? "unavailable" : g <= req.maxGroupEvacuationS ? "pass" : "fail",
    g === null ? "No estimate: at least one room cannot reach an exit, so the requirement cannot be verified." : `Estimate ${g} s (limit ${req.maxGroupEvacuationS} s).`, "analyseEgress() group estimate");
  add("volume", `Volume per crew ≥ ${req.minVolumePerCrewM3} m³`, volumePerCrew >= req.minVolumePerCrewM3 - 1e-9 ? "pass" : "fail",
    `${volumePerCrew} m³ per crew member for ${s.crewSize} crew (minimum ${req.minVolumePerCrewM3} m³).`, "auditBuilding() metrics");
  const missing = req.requiredZones.filter((t) => !s.zones.some((z) => z.type === t));
  add("zones", "Required functional zones present", missing.length ? "fail" : "pass", missing.length ? `Missing: ${missing.join(", ")}.` : `All ${req.requiredZones.length} required zone types present.`, "zone list");
  const strErr = errors.filter(isStructural);
  add("structure", "No structural-integrity errors", strErr.length ? "fail" : "pass",
    strErr.length ? strErr.map((f) => f.title).join("; ") : `Peak estimated floor load ${r1(peakLoad, 1)} kg/m² (screening limit ${a.safety.floorLoadLimitKgM2} kg/m²).`, "structuralSafety()");
  const preErr = pressure.findings.filter((f) => f.severity === "error");
  add("pressure", "No pressure-integrity errors", preErr.length ? "fail" : "pass", preErr.length ? preErr.map((f) => f.title).join("; ") : `${pressure.zones.length} pressure zone(s), no failed boundary.`, "pressureSafety()");
  const sep = findings.filter((f) => SEPARATION_RULES.includes(f.ruleId));
  add("separation", "Noise and neighbour separation", !req.enforceSeparation ? "not-set" : sep.length ? "fail" : "pass",
    sep.length ? `${sep.length} conflict(s): ${sep.map((f) => f.title).join("; ")}.` : "No noise or neighbour conflicts.", "auditBuilding() NOISE-01 / ADJ-01");
  add("power", req.maxPowerKW === null ? "Power limit" : `Nominal load ≤ ${req.maxPowerKW} kW`, req.maxPowerKW === null ? "not-set" : ls.nominalKW <= req.maxPowerKW + 1e-9 ? "pass" : "fail",
    `Nominal load ${ls.nominalKW} kW${req.maxPowerKW === null ? " (no limit set)" : ` (limit ${req.maxPowerKW} kW)`}.`, "nominalLoadKW()");
  add("water", req.maxWaterKgDay === null ? "Water limit" : `Net water ≤ ${req.maxWaterKgDay} kg/day`, req.maxWaterKgDay === null ? "not-set" : ls.waterKg <= req.maxWaterKgDay + 1e-9 ? "pass" : "fail",
    `${ls.waterKg} kg over the simulated day${req.maxWaterKgDay === null ? " (no limit set)" : ` (limit ${req.maxWaterKgDay} kg)`}.`, "advance() life support");
  add("lifeSupport", "Life support never unsafe over a day", ls.worstStatus === "unsafe" ? "fail" : "pass",
    ls.worstStatus === "nominal" ? `All readings nominal for 24 h at the ${req.destination} destination.` : `Worst state ${ls.worstStatus}${ls.worstReading ? ` (${ls.worstReading})` : ""} during the simulated day.`, "advance() + readings()");

  const failed = c.filter((x) => x.status === "fail" || x.status === "unavailable").map((x) => x.id);
  return {
    key: evaluationKey(s, a) + "\u0000" + requirementsKey(req),
    raw, constraints: c, feasible: failed.length === 0, failed,
    score: building.score, errors: errors.length, warnings: findings.length - errors.length,
    findings, routes: building.routes, lifeSupport: ls, resilience: { total: totalRoutes, lost }, volumePerCrewM3: volumePerCrew, zoneCount: s.zones.length,
  };
}
