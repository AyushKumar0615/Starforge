import { habitatOf } from "../sim/lifeSupport";
import { ACTIVITY_LABEL, type Activity } from "./crew";
import { DESTINATION_LABEL, missionClock, SCENARIO_LABEL, type Mission } from "./mission";

// MISSION REPORT (M14, pure): a summary computed from the saved mission state only (no re-simulation).
// M14 missions carry exact statistics; for M13 missions peaks come from the 30-min history (marked sampled).

export type Report = {
  name: string; model: "M13" | "M14" | "M15"; destination: string; crew: number; durationDays: number; scenario: string; seed: number;
  habitat?: { modules: number; cylinders: number; pressurizedM3: number };
  outcome: string; elapsed: string; opsHours: number;
  objectives: { label: string; status: string; detail: string }[]; objectivesMet: number;
  unsafeShare: number; cautionShare: number | null; lowestHealth: number; finalHealth: number;
  peaks: { o2Min: number; co2Max: number; pressureMin: number; tempMin: number; tempMax: number; sampled: boolean } | null;
  foodUsedKg: number | null; deliveredFoodKg: number | null; deliveredWaterKg: number | null; energyInKWh: number | null; energyOutKWh: number | null;
  repairs: number; sparesUsed: number | null; failures: number | null; alerts: number;
  crewHours: Partial<Record<Activity, number>> | null;
  isolations: number | null; perCrew: { name: string; foodKg: number; waterKg: number; o2Kg: number }[] | null; // M15
  emergency: { at: string | null; firstActionAfterH: number | null; recoveredAfterH: number | null };
};
const r1 = (v: number) => Math.round(v * 10) / 10;

export function missionReport(m: Mission): Report {
  const s = m.state, st = s.stats;
  const hist = s.history, ops = s.opsSeconds;
  const peaks = st && ops ? { ...st.peaks, sampled: false } : hist.length ? {
    o2Min: Math.min(...hist.map((x) => x.o2)), co2Max: Math.max(...hist.map((x) => x.co2)), pressureMin: Math.min(...hist.map((x) => x.pressure)),
    tempMin: Math.min(...hist.map((x) => x.temp)), tempMax: Math.max(...hist.map((x) => x.temp)), sampled: true,
  } : null;
  const at = s.emergency.at;
  const firstAction = at === null ? undefined : s.log.find((l) => l.kind === "action" && l.t >= at);
  return {
    name: m.name, model: m.ops?.spatial ? "M15" : m.ops ? "M14" : "M13", destination: DESTINATION_LABEL[m.destination], crew: m.crew, durationDays: m.durationDays, scenario: SCENARIO_LABEL[m.emergency.kind], seed: m.seed,
    habitat: { modules: 1 + (m.layout.modules?.length ?? 0), cylinders: Number(m.layout.habitat.shape === "cylinder") + (m.layout.modules?.filter((module) => module.habitat.shape === "cylinder").length ?? 0), pressurizedM3: r1(habitatOf(m.layout).volumeM3) },
    outcome: s.outcome === "running" ? "in progress" : s.outcome, elapsed: missionClock(s.t), opsHours: r1(ops / 3600),
    objectives: s.objectives.map((o) => ({ label: o.label, status: o.status, detail: o.detail })), objectivesMet: s.objectives.filter((o) => o.status === "met").length,
    unsafeShare: ops ? s.unsafeSeconds / ops : 0, cautionShare: st && ops ? st.cautionS / ops : null, lowestHealth: r1(s.lowestHealth), finalHealth: r1(s.health),
    peaks, foodUsedKg: st ? r1(st.foodUsedKg) : null, deliveredFoodKg: st ? r1(st.delivered.foodKg) : null, deliveredWaterKg: st ? r1(st.delivered.waterKg) : null,
    energyInKWh: st ? r1(st.energyInKWh) : null, energyOutKWh: st ? r1(st.energyOutKWh) : null,
    repairs: st ? st.repairsDone : s.log.filter((l) => l.text.startsWith("Repair complete")).length, sparesUsed: st?.sparesUsed ?? null, failures: st?.failures ?? null,
    alerts: s.log.filter((l) => l.kind === "alert").length, crewHours: st ? st.crewH : null,
    isolations: st?.isolations ?? null,
    perCrew: st?.perCrew ? (s.crew ?? []).map((c) => { const u = st.perCrew![c.id] ?? { foodKg: 0, waterKg: 0, o2Kg: 0 }; return { name: c.name, foodKg: r1(u.foodKg), waterKg: r1(u.waterKg), o2Kg: Math.round(u.o2Kg * 100) / 100 }; }) : null,
    emergency: { at: at === null ? null : missionClock(at), firstActionAfterH: firstAction ? r1((firstAction.t - at!) / 3600) : null, recoveredAfterH: s.emergency.recoveredAt !== null && at !== null ? r1((s.emergency.recoveredAt - at) / 3600) : null },
  };
}

const pct = (v: number | null) => (v === null ? "n/a" : `${r1(v * 100)} %`);
const num = (v: number | null, u = "") => (v === null ? "n/a" : `${v}${u}`);
export function reportMarkdown(r: Report): string {
  const L: string[] = [
    `# Mission report: ${r.name}`, "",
    "Simulated prototype mission (HABITERRA). All values come from a simplified model with prototype assumptions; crew health is a simulated exposure score, not a medical model. Not a certified analysis.", "",
    `- Model: ${r.model} · ${r.destination} · ${r.crew} crew · ${r.durationDays} days · scenario: ${r.scenario} · seed ${r.seed}`,
    `- Outcome: **${r.outcome}** at ${r.elapsed} (${r.opsHours} h of habitat operations)`,
    `- Objectives met: ${r.objectivesMet}/${r.objectives.length}`, "",
    "## Objectives", ...r.objectives.map((o) => `- [${o.status === "met" ? "x" : " "}] ${o.label} (${o.status}${o.detail ? `: ${o.detail}` : ""})`), "",
    "## Life support",
    ...(r.habitat ? [`- Habitat: ${r.habitat.modules} modules · ${r.habitat.cylinders} cylindrical · ${r.habitat.pressurizedM3} m³ pressurized internal volume`] : []),
    `- Time unsafe: ${pct(r.unsafeShare)} · in caution: ${pct(r.cautionShare)}`,
    r.peaks ? `- Extremes${r.peaks.sampled ? " (from 30-min samples)" : ""}: O₂ min ${r.peaks.o2Min} kPa · CO₂ max ${r.peaks.co2Max} kPa · pressure min ${r.peaks.pressureMin} kPa · temperature ${r.peaks.tempMin}–${r.peaks.tempMax} °C` : "- Extremes: n/a (operations not started)",
    `- Crew health (simulated): lowest ${r.lowestHealth} %, final ${r.finalHealth} %`, "",
    "## Operations",
    `- Food used ${num(r.foodUsedKg, " kg")} · delivered ${num(r.deliveredFoodKg, " kg")} food, ${num(r.deliveredWaterKg, " kg")} water`,
    `- Energy generated ${num(r.energyInKWh, " kWh")} · used ${num(r.energyOutKWh, " kWh")}`,
    `- Repairs completed ${r.repairs} · spare kits used ${num(r.sparesUsed)} · equipment failures ${num(r.failures)} · alerts ${r.alerts}`,
    ...(r.isolations !== null ? [`- Room isolations ${r.isolations} · life-support values are the worst habitable room (room-level model)`] : []),
    `- Emergency at ${r.emergency.at ?? "n/a"} · first crew action after ${num(r.emergency.firstActionAfterH, " h")} · recovered after ${num(r.emergency.recoveredAfterH, " h")}`,
  ];
  if (r.perCrew) L.push("", "## Consumption per crew member", ...r.perCrew.map((c) => `- ${c.name}: food ${c.foodKg} kg · water ${c.waterKg} kg · O₂ ${c.o2Kg} kg`));
  if (r.crewHours) L.push("", "## Crew-hours by activity", ...Object.entries(r.crewHours).map(([a, h]) => `- ${ACTIVITY_LABEL[a as Activity]}: ${r1(h!)} h`));
  return L.join("\n") + "\n";
}

// Side-by-side comparison rows; `better` follows the row's direction (null when equal or not comparable).
export function compareReports(a: Report, b: Report) {
  const row = (label: string, x: number | null, y: number | null, fmt: (v: number) => string, higherIsBetter: boolean | null) => ({
    label, a: x === null ? "n/a" : fmt(x), b: y === null ? "n/a" : fmt(y),
    better: x === null || y === null || higherIsBetter === null || Math.abs(x - y) < 1e-9 ? null : (x > y) === higherIsBetter ? ("a" as const) : ("b" as const),
  });
  return [
    row("Objectives met", a.objectivesMet, b.objectivesMet, (v) => `${v}`, true),
    row("Time unsafe", a.unsafeShare, b.unsafeShare, (v) => pct(v), false),
    row("Time in caution", a.cautionShare, b.cautionShare, (v) => pct(v), false),
    row("Lowest crew health (simulated)", a.lowestHealth, b.lowestHealth, (v) => `${v} %`, true),
    row("Final crew health (simulated)", a.finalHealth, b.finalHealth, (v) => `${v} %`, true),
    row("Lowest O₂", a.peaks?.o2Min ?? null, b.peaks?.o2Min ?? null, (v) => `${v} kPa`, true),
    row("Highest CO₂", a.peaks?.co2Max ?? null, b.peaks?.co2Max ?? null, (v) => `${v} kPa`, false),
    row("Lowest pressure", a.peaks?.pressureMin ?? null, b.peaks?.pressureMin ?? null, (v) => `${v} kPa`, true),
    row("Recovered after", a.emergency.recoveredAfterH, b.emergency.recoveredAfterH, (v) => `${v} h`, false),
    row("Repairs completed", a.repairs, b.repairs, (v) => `${v}`, null),
    row("Equipment failures", a.failures, b.failures, (v) => `${v}`, null),
    row("Energy used", a.energyOutKWh, b.energyOutKWh, (v) => `${v} kWh`, null),
    row("Operations simulated", a.opsHours, b.opsHours, (v) => `${v} h`, null),
  ];
}
