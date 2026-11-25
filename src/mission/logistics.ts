import { isRunning, LS, loadKW, SYSTEMS } from "../sim/lifeSupport";
import { DEFAULT_ALLOC, foodPerDay, habitatFor, MISSION, missionEnd, opsStart, type Mission, type MissionState } from "./mission";

// LOGISTICS (M15, pure). Inventory of every consumable with its current daily use and a projection to the end
// of the mission that includes the scheduled resupplies, giving the first shortage date. Daily uses are the
// model's own averages (the crew schedule is normalised to them), so the projection matches the engine over
// whole days; short-term swings (time of day, emergencies) are the forecast's job.

export type Item = { key: "food" | "water" | "o2" | "n2" | "spares" | "power"; label: string; stock: number; unit: string; usePerDay: number; daysLeft: number | null; shortageAt: number | null; note: string };

// First mission time at which the stock runs out (null: lasts to the end). `deliver` returns the stock after a
// resupply given the stock before it.
export function project(stock: number, usePerDay: number, now: number, end: number, nextResupply: number | null, everyS: number, deliver: (before: number) => number): number | null {
  let t = now, x = stock, next = nextResupply;
  while (t < end - 1e-9) {
    const stop = next !== null && next < end ? next : end;
    const need = (usePerDay * (stop - t)) / 86400;
    if (usePerDay > 0 && x - need < -1e-9) return t + (x / usePerDay) * 86400;
    x -= need; t = stop;
    if (next !== null && t >= next - 1e-9) { x = deliver(x); next += everyS; }
  }
  return null;
}

export function logistics(m: Mission, s: MissionState): Item[] | null {
  const ls = s.ls;
  if (!ls || !m.ops) return null;
  const h = habitatFor(m), crew = m.crew, end = missionEnd(m), ops = m.ops, al = s.alloc ?? DEFAULT_ALLOC;
  const every = ops.resupplyDays * 86400, next = ops.resupplyDays > 0 ? opsStart(m) + ((s.resupplies ?? 0) + 1) * every : null;
  const days = (stock: number, use: number) => (use > 1e-9 ? stock / use : null);
  const items: Item[] = [];
  // Food: the crew average times the ration; each resupply brings food for its interval.
  const food = foodPerDay(crew) * al.ration;
  items.push({ key: "food", label: "Food", stock: s.foodKg ?? 0, unit: "kg", usePerDay: food, daysLeft: days(s.foodKg ?? 0, food), shortageAt: project(s.foodKg ?? 0, food, s.t, end, next, every, (x) => x + foodPerDay(crew) * ops.resupplyDays), note: al.ration < 1 ? `rationed to ${al.ration * 100} %` : "full ration" });
  // Water: crew use net of recycling, plus electrolysis replacing the O2 the crew breathes (while it may use water).
  const recycling = isRunning(ls, "recycler"), electrolysis = isRunning(ls, "o2Generator") && ls.waterKg > (ls.waterFloorKg ?? 0);
  const water = crew * LS.waterPerCrewKgDay * (recycling ? 1 - LS.recyclerRecovery : 1) + (electrolysis ? crew * LS.o2PerCrewKgDay * LS.waterPerKgO2 : 0);
  const cap = crew * LS.waterPerCrewKgDay * LS.waterDaysInitial;
  items.push({ key: "water", label: "Water", stock: ls.waterKg, unit: "kg", usePerDay: water, daysLeft: days(ls.waterKg, water), shortageAt: project(ls.waterKg, water, s.t, end, next, every, (x) => Math.max(x, cap)), note: `${recycling ? `recycler recovers ${LS.recyclerRecovery * 100} %` : "no recycling"}${electrolysis ? " · includes O₂ generation" : ""}${al.water === "crew" ? " · O₂ generation stops below 3 days" : ""}` });
  // Emergency O2: used only while the generator cannot make O2 (then at the crew's breathing rate) or during a release.
  const o2 = !electrolysis || ls.events.releasing ? crew * LS.o2PerCrewKgDay : 0;
  items.push({ key: "o2", label: "Emergency O₂", stock: ls.reserveO2Kg, unit: "kg", usePerDay: o2, daysLeft: days(ls.reserveO2Kg, o2), shortageAt: o2 ? project(ls.reserveO2Kg, o2, s.t, end, null, 0, (x) => x) : null, note: o2 ? "in use: the O₂ generator is not producing" : "standby (O₂ generator running)" });
  // N2: only a leak or repressurisation uses it; resupply adds a fixed amount per crew member.
  const n2 = s.repressurizing ? MISSION.repressKgPerMin * 1440 : 0;
  items.push({ key: "n2", label: "N₂ reserve", stock: s.reserveN2Kg, unit: "kg", usePerDay: n2, daysLeft: days(s.reserveN2Kg, n2), shortageAt: n2 ? project(s.reserveN2Kg, n2, s.t, end, null, 0, (x) => x) : null, note: s.repressurizing ? "repressurising" : "standby" });
  // Spare kits: the expected number of random failures (running systems / MTBF), one kit per repair.
  const spares = ops.failures ? SYSTEMS.filter((k) => !(ls.failed ?? []).includes(k)).length / MISSION.ops.mtbfDays : 0;
  items.push({ key: "spares", label: "Spare repair kits", stock: s.spares ?? 0, unit: "kits", usePerDay: spares, daysLeft: days(s.spares ?? 0, spares), shortageAt: spares ? project(s.spares ?? 0, spares, s.t, end, next, every, (x) => x + MISSION.ops.resupplySpares) : null, note: ops.failures ? "expected demand from the reliability model (MTBF)" : "random failures off" });
  // Power: hours the battery carries the current load with no generation (night or power failure).
  const load = loadKW(ls, h);
  items.push({ key: "power", label: "Battery reserve", stock: Math.round(ls.batteryKWh * 10) / 10, unit: "kWh", usePerDay: load * 24, daysLeft: days(ls.batteryKWh, load * 24), shortageAt: null, note: `${(ls.batteryKWh / load).toFixed(1)} h at the current ${load.toFixed(1)} kW load without generation · priority: ${al.power === "thermal" ? "protect temperature" : "protect air"}` });
  return items;
}
