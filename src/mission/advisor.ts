import { overall, readings, SYSTEM_LABEL, SYSTEMS } from "../sim/lifeSupport";
import { advanceMission, applyAction, habitatFor, missionEnd, type Mission, type MissionAction, type MissionState } from "./mission";

// DECISION SUPPORT (M14, pure). Answers "what happens next?" and "which action helps most?" by running the
// SAME deterministic mission engine ahead from the current state. It is a simulation forecast of a prototype
// model, ranked by the explicit rules in `compare`; it is not an AI judgement and not a safety decision.

export type Outlook = {
  hours: number; lost: boolean; minHealth: number; unsafeH: number; cautionH: number;
  recovered: boolean | null; // the scripted emergency resolved by the end of the horizon (null: none pending)
  batteryEnd: number; firstUnsafe: { t: number; what: string[] } | null;
  samples: { t: number; o2: number; co2: number; pressure: number; temp: number; battery: number; water: number; health: number }[];
};
const CHUNK = 600; // seconds: resolution of the first-unsafe time and caution hours

const worstOf = (s: MissionState) => (s.crew ? Math.min(...s.crew.map((c) => c.health)) : s.health);

export function forecast(m: Mission, s0: MissionState, hours = 48, sampleEveryS = 1800): Outlook {
  const h = habitatFor(m), end = Math.min(missionEnd(m), s0.t + hours * 3600);
  let x: MissionState = { ...s0, carry: 0 }, minHealth = worstOf(x), cautionS = 0, firstUnsafe: Outlook["firstUnsafe"] = null;
  const samples: Outlook["samples"] = [];
  const sample = () => {
    if (!x.ls) return;
    const rs = readings(x.ls, h, m.destination), v = (k: string) => rs.find((r) => r.key === k)!.value;
    samples.push({ t: x.t, o2: v("o2"), co2: v("co2"), pressure: v("pressure"), temp: v("temp"), battery: v("power"), water: v("water"), health: Math.round(x.health * 10) / 10 });
  };
  if (sampleEveryS) sample();
  while (x.t < end && x.outcome === "running") {
    const before = x.unsafeSeconds;
    x = advanceMission(m, x, Math.min(CHUNK, end - x.t));
    minHealth = Math.min(minHealth, worstOf(x));
    if (x.ls) {
      const rs = readings(x.ls, h, m.destination), st = overall(rs);
      if (st === "caution") cautionS += CHUNK;
      if (!firstUnsafe && x.unsafeSeconds > before) firstUnsafe = { t: x.t, what: rs.filter((r) => r.status === "unsafe").map((r) => r.label) };
    }
    if (sampleEveryS && Math.round(x.t - s0.t) % sampleEveryS === 0) sample();
  }
  if (sampleEveryS && samples.at(-1)?.t !== x.t) sample(); // always end on the final state (e.g. a mission that ends early)
  const battery = x.ls ? readings(x.ls, h, m.destination).find((r) => r.key === "power")!.value : 0;
  return {
    hours, lost: x.outcome === "failed", minHealth, unsafeH: (x.unsafeSeconds - s0.unsafeSeconds) / 3600, cautionH: cautionS / 3600,
    recovered: x.emergency.triggered ? x.emergency.recoveredAt !== null : null, batteryEnd: battery, firstUnsafe, samples,
  };
}

// Ranking rules, in order: crew survives; higher lowest crew health; fewer unsafe hours; fewer caution hours;
// the emergency resolved; then battery (only differences of 5 points or more count).
export function compare(a: Outlook, b: Outlook): number {
  if (a.lost !== b.lost) return a.lost ? -1 : 1;
  if (Math.abs(a.minHealth - b.minHealth) > 0.1) return a.minHealth - b.minHealth;
  if (Math.abs(a.unsafeH - b.unsafeH) > 0.05) return b.unsafeH - a.unsafeH;
  if (Math.abs(a.cautionH - b.cautionH) > 0.25) return b.cautionH - a.cautionH;
  if (a.recovered !== b.recovered && a.recovered !== null && b.recovered !== null) return a.recovered ? 1 : -1;
  if (Math.abs(a.batteryEnd - b.batteryEnd) >= 5) return a.batteryEnd - b.batteryEnd;
  return 0;
}

export type Candidate = { action: MissionAction; label: string };
// Every action the crew could take now that changes something.
export function candidates(m: Mission, s: MissionState): Candidate[] {
  const ls = s.ls;
  if (!ls || s.outcome !== "running") return [];
  const out: Candidate[] = [];
  const busy = (t: string) => s.repairs.some((r) => r.target === t);
  if (ls.events.breach && !busy("breach")) out.push({ action: { type: "repair", target: "breach" }, label: "Seal the hull breach" });
  if (ls.events.powerFailure && !busy("power")) out.push({ action: { type: "repair", target: "power" }, label: "Repair the power system" });
  for (const k of ls.failed ?? []) if (!busy(k)) out.push({ action: { type: "repair", target: k }, label: `Repair the ${SYSTEM_LABEL[k]}` });
  if (s.fire?.active && s.fire.outAt === null) out.push({ action: { type: "suppress-fire" }, label: "Activate fire suppression" });
  if (!s.evacuated) out.push({ action: { type: "evacuate" }, label: "Evacuate the crew to the exit" });
  else if (!s.fire?.active) out.push({ action: { type: "return" }, label: "Bring the crew back inside" });
  if (ls.reserveO2Kg > 0 && !ls.events.releasing) out.push({ action: { type: "release-o2" }, label: "Release emergency O₂" });
  if (s.reserveN2Kg > 0 && !ls.events.breach && !s.repressurizing) out.push({ action: { type: "repressurize" }, label: "Repressurise from the N₂ reserve" });
  for (const k of SYSTEMS) if (!ls.systems[k] && !(ls.failed ?? []).includes(k)) out.push({ action: { type: "toggle", system: k }, label: `Switch on the ${SYSTEM_LABEL[k]}` });
  // Power saving is offered only when power is the problem.
  const h = habitatFor(m), battery = readings(ls, h, m.destination).find((r) => r.key === "power")!;
  if (ls.events.powerFailure || battery.status !== "nominal") for (const k of ["recycler", "thermal"] as const) if (ls.systems[k]) out.push({ action: { type: "toggle", system: k }, label: `Switch off the ${SYSTEM_LABEL[k]} to save power` });
  return out;
}

function reasons(o: Outlook, ref: Outlook): string[] {
  const r: string[] = [];
  if (o.lost !== ref.lost) r.push(o.lost ? "crew lost" : "crew survives (crew lost without it)");
  const sameSpan = o.lost === ref.lost; // a run that loses the crew stops early: time-based totals are not comparable
  if (Math.abs(o.minHealth - ref.minHealth) > 0.1) r.push(`lowest crew health ${o.minHealth.toFixed(1)} % vs ${ref.minHealth.toFixed(1)} %`);
  if (Math.abs(o.unsafeH - ref.unsafeH) > 0.05) r.push(`${o.unsafeH.toFixed(1)} h unsafe vs ${ref.unsafeH.toFixed(1)} h`);
  if (sameSpan && Math.abs(o.cautionH - ref.cautionH) > 0.25) r.push(`${o.cautionH.toFixed(1)} h in caution vs ${ref.cautionH.toFixed(1)} h`);
  if (o.recovered !== ref.recovered && o.recovered !== null) r.push(o.recovered ? "emergency resolved within the horizon" : "emergency not resolved");
  if (sameSpan && Math.abs(o.batteryEnd - ref.batteryEnd) >= 5) r.push(`battery ${o.batteryEnd} % vs ${ref.batteryEnd} % at the end`);
  return r;
}

export type Advice = { at: number; hours: number; baseline: Outlook; steps: { label: string; action: MissionAction; outlook: Outlook; reasons: string[] }[]; evaluated: number };
// Greedy plan: the best single action now, then the best next action given it, up to `maxSteps`; each must
// beat the plan so far by the ranking rules. A generator so the UI can yield between simulations.
export function* adviseSteps(m: Mission, s: MissionState, opt: { hours?: number; maxSteps?: number; evacuationS?: number | null } = {}): Generator<void, Advice> {
  const hours = opt.hours ?? 24, maxSteps = opt.maxSteps ?? 3;
  const baseline = forecast(m, s, hours, 0);
  yield;
  let cur = s, ref = baseline, evaluated = 0;
  const steps: Advice["steps"] = [];
  for (let k = 0; k < maxSteps; k++) {
    let best: { c: Candidate; o: Outlook; next: MissionState } | null = null;
    for (const c of candidates(m, cur)) {
      const next = applyAction(m, cur, c.action, opt.evacuationS ?? null);
      if (next === cur || next.repairs.length === cur.repairs.length && c.action.type === "repair") continue; // refused
      const o = forecast(m, next, hours, 0);
      evaluated++;
      yield;
      if (compare(o, ref) > 0 && (!best || compare(o, best.o) > 0)) best = { c, o, next };
    }
    if (!best) break;
    steps.push({ label: best.c.label, action: best.c.action, outlook: best.o, reasons: reasons(best.o, ref) });
    cur = best.next; ref = best.o;
  }
  return { at: s.t, hours, baseline, steps, evaluated };
}
export function advise(m: Mission, s: MissionState, opt?: Parameters<typeof adviseSteps>[2]): Advice {
  const g = adviseSteps(m, s, opt);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}
