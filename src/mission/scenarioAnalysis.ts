import { ASSUMPTIONS } from "../domain/assumptions";
import { allZones } from "../domain/building";
import type { HabitatScenario } from "../domain/types";
import { SYSTEMS, isRunning, type Environment, type SystemKey } from "../sim/lifeSupport";
import { advanceMission, applyAction, createMission, missionStatus, opsStart, type ScenarioKind } from "./mission";

const cases: { label: string; kind: ScenarioKind; failures?: SystemKey[] }[] = [
  { label: "Normal operations", kind: "none" }, { label: "Power failure", kind: "power" },
  { label: "O₂ generator failure", kind: "none", failures: ["o2Generator"] },
  { label: "CO₂ scrubber failure", kind: "none", failures: ["scrubber"] },
  { label: "Pressure loss", kind: "breach" }, { label: "Fire and evacuation", kind: "fire" },
  { label: "Water recycler failure", kind: "none", failures: ["recycler"] },
  { label: "Multiple equipment failures", kind: "none", failures: ["o2Generator", "scrubber", "recycler"] },
];

export function compareMissions(layout: HabitatScenario, destination: Environment, hours = ASSUMPTIONS.control.comparisonHours, target?: string) {
  const zone = allZones(layout).find((r) => r.id === target)?.id ?? allZones(layout)[0]?.id;
  return cases.map(({ label, kind, failures }) => {
    const m = createMission({ id: "comparison", name: label, now: new Date(0).toISOString(), layout, destination,
      durationDays: Math.max(1, Math.ceil(hours / 24) + 1), crew: layout.crewSize, seed: 0, emergency: { kind, atHour: 0, targetZoneId: zone },
      ops: { spatial: true, physics: true, shifts: "single", spares: 2, failures: false, resupplyDays: 0 } });
    if (failures) m.plan = failures.map((system) => ({ system, atHour: 0 }));
    const initial = { ...m.state, t: opsStart(m) };
    const window = hours * 3600;
    const first = kind === "fire" && zone ? Math.min(60, window) : window;
    let state = advanceMission(m, initial, first);
    if (kind === "fire" && zone) state = advanceMission(m, applyAction(m, state, { type: "evacuate" }), window - first);
    return { label, outcome: state.outcome, status: missionStatus({ ...m, state }), health: state.health, water: state.ls?.waterKg,
      food: state.foodKg, battery: state.ls?.batteryKWh, pressureMin: state.opsSeconds ? state.stats?.peaks.pressureMin : undefined,
      unavailable: state.ls ? SYSTEMS.filter((system) => !isRunning(state.ls!, system)) : [], failed: state.ls?.failed ?? [],
      evacuated: state.evacuated, stranded: Object.keys(state.stranded ?? {}).length, recoveryS: state.emergency.recoveredAt !== null && state.emergency.at !== null
        ? state.emergency.recoveredAt - state.emergency.at : null, usedHours: state.opsSeconds / 3600 };
  });
}
