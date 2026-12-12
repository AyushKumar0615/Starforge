import { overall, readings, SYSTEM_LABEL, SYSTEMS } from "../sim/lifeSupport";
import { isIsolated, nodeStatus, nodeValues } from "../sim/atmosphere";
import { advanceMission, applyAction, DEFAULT_ALLOC, habitatFor, limitsOf, MISSION, netOf, missionClock, missionEnd, reserves, type Mission, type MissionAction, type MissionState } from "./mission";

// DECISION SUPPORT (M14, pure). Answers "what happens next?" and "which action helps most?" by running the
// SAME deterministic mission engine ahead from the current state. It is a simulation forecast of a prototype
// model, ranked by the explicit rules in `compare`; it is not an AI judgement and not a safety decision.

export type Outlook = {
  hours: number; lost: boolean; minHealth: number; unsafeH: number; cautionH: number;
  recovered: boolean | null; // the scripted emergency resolved by the end of the horizon (null: none pending)
  batteryEnd: number; firstUnsafe: { t: number; what: string[]; where?: string } | null;
  samples: { t: number; o2: number; co2: number; pressure: number; temp: number; battery: number; water: number; health: number; tox?: number }[];
  // M15 predictions. The reliability plan is hidden from every forecast: failures are a probability, not foreseen.
  recoveredAt?: number | null; fatigue?: { name: string; max: number; t: number } | null;
  shortages?: { what: string; t: number }[]; failureRisk?: { expected: number; pAny: number } | null; end?: { waterKg: number; foodKg: number | null; o2ReserveKg: number; n2Kg: number };
};
// The forecast may only know what mission control knows (M15): future failures from the seeded reliability plan
// are removed (only the ones that already happened stay), and a scripted emergency that has not happened yet is
// not part of the future, so a forecast never "predicts" a random failure or the drill.
export function withoutFuture(m: Mission, s: MissionState): Mission {
  const plan = m.plan?.length && (s.nextPlan ?? 0) < m.plan.length, drill = !s.emergency.triggered && m.emergency.kind !== "none";
  if (!plan && !drill) return m;
  return { ...m, ...(plan ? { plan: m.plan!.slice(0, s.nextPlan ?? 0) } : {}), ...(drill ? { emergency: { ...m.emergency, kind: "none" as const } } : {}) };
}
const CHUNK = 600; // seconds: resolution of the first-unsafe time and caution hours

const worstOf = (s: MissionState) => (s.crew ? Math.min(...s.crew.map((c) => c.health)) : s.health);

export function forecast(m0: Mission, s0: MissionState, hours = 48, sampleEveryS = 1800): Outlook {
  const m = withoutFuture(m0, s0), h = habitatFor(m), end = Math.min(missionEnd(m), s0.t + hours * 3600);
  let x: MissionState = { ...s0, carry: 0 }, minHealth = worstOf(x), cautionS = 0, firstUnsafe: Outlook["firstUnsafe"] = null;
  const samples: Outlook["samples"] = [], shortages: { what: string; t: number }[] = [];
  let fatigue: Outlook["fatigue"] = null;
  const short = (what: string, cond: boolean) => { if (cond && !shortages.some((q) => q.what === what)) shortages.push({ what, t: x.t }); };
  const sample = () => {
    if (!x.ls) return;
    const rs = readings(x.ls, h, m.destination), v = (k: string) => rs.find((r) => r.key === k)?.value;
    samples.push({ t: x.t, o2: v("o2")!, co2: v("co2")!, pressure: v("pressure")!, temp: v("temp")!, battery: v("power")!, water: v("water")!, health: Math.round(x.health * 10) / 10, ...(v("tox") !== undefined ? { tox: v("tox") } : {}) });
  };
  if (sampleEveryS) sample();
  while (x.t < end && x.outcome === "running") {
    const before = x.unsafeSeconds;
    x = advanceMission(m, x, Math.min(CHUNK, end - x.t));
    minHealth = Math.min(minHealth, worstOf(x));
    if (x.ls) {
      const rs = readings(x.ls, h, m.destination), st = overall(rs);
      if (st === "caution") cautionS += CHUNK;
      if (!firstUnsafe && x.unsafeSeconds > before) { const u = rs.filter((r) => r.status === "unsafe"); firstUnsafe = { t: x.t, what: u.map((r) => r.label), ...(h.zonal ? { where: u[0]?.note.split("worst room: ")[1] } : {}) }; }
      if (m.ops) {
        // M15 predictions: shortages (unsafe reserve levels) and the most tired crew member.
        short("water", rs.find((r) => r.key === "water")!.status === "unsafe");
        short("battery", rs.find((r) => r.key === "power")!.status === "unsafe");
        short("food", (x.foodKg ?? 1) <= 0);
        short("emergency O₂", x.ls.reserveO2Kg <= 0 && s0.ls!.reserveO2Kg > 0);
        for (const c of x.crew ?? []) if (!fatigue || c.fatigue > fatigue.max) fatigue = { name: c.name, max: Math.round(c.fatigue), t: x.t };
      }
    }
    if (sampleEveryS && Math.round(x.t - s0.t) % sampleEveryS === 0) sample();
  }
  if (sampleEveryS && samples.at(-1)?.t !== x.t) sample(); // always end on the final state (e.g. a mission that ends early)
  const battery = x.ls ? readings(x.ls, h, m.destination).find((r) => r.key === "power")!.value : 0;
  const running = x.ls ? SYSTEMS.filter((k) => !(x.ls!.failed ?? []).includes(k)).length : 0, expected = m0.ops?.failures ? (running * (end - s0.t)) / (MISSION.ops.mtbfDays * 86400) : 0;
  return {
    hours, lost: x.outcome === "failed", minHealth, unsafeH: (x.unsafeSeconds - s0.unsafeSeconds) / 3600, cautionH: cautionS / 3600,
    recovered: x.emergency.triggered ? x.emergency.recoveredAt !== null : null, batteryEnd: battery, firstUnsafe, samples,
    ...(m.ops ? {
      recoveredAt: x.emergency.recoveredAt, fatigue, shortages, failureRisk: m0.ops?.failures ? { expected, pAny: 1 - Math.exp(-expected) } : null,
      end: { waterKg: x.ls?.waterKg ?? 0, foodKg: x.foodKg ?? null, o2ReserveKg: x.ls?.reserveO2Kg ?? 0, n2Kg: x.reserveN2Kg },
    } : {}),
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
  if (ls.events.leak && !busy("leak")) out.push({ action: { type: "repair", target: "leak" }, label: "Stop the chemical leak" });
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
  if (m.ops?.spatial && ls.air) out.push(...spatialCandidates(m, s));
  return out;
}

// M15: room-level options. Isolate the room where a hazard is (fire, breach, leak: isolating a room that only
// received smoke would just trap it there); reopen an isolated
// room whose hazard is gone; shelter the crew in the best room while any habitable room is unsafe; priorities
// when a reserve runs short.
function spatialCandidates(m: Mission, s: MissionState): Candidate[] {
  const ls = s.ls!, air = ls.air!, net = netOf(m), out: Candidate[] = [];
  const hazard = new Set<number>();
  if (s.fire?.active) hazard.add(net.room.get(s.fire.zoneId)!);
  if (ls.events.breach && air.breachAt !== null) hazard.add(air.breachAt);
  if (ls.events.leak && air.leakAt !== null) hazard.add(air.leakAt);
  const st = net.nodes.map((_, i) => nodeStatus(nodeValues(air, net, i), limitsOf(m)).status); // M21: the mission's limits
  net.nodes.forEach((n, i) => {
    if (n.kind !== "room") return;
    const iso = isIsolated(air, net, i);
    if (!iso && hazard.has(i)) out.push({ action: { type: "isolate", ref: n.zoneId! }, label: `Isolate ${n.name} (close its door and dampers)` });
    if (iso && !hazard.has(i)) out.push({ action: { type: "isolate", ref: n.zoneId! }, label: `Reopen ${n.name}` });
  });
  const rank = { nominal: 0, caution: 1, unsafe: 2 } as const;
  const habitable = net.nodes.map((_, i) => i).filter((i) => net.nodes[i].kind === "room" && !hazard.has(i) && !isIsolated(air, net, i));
  const anyBad = net.nodes.some((n, i) => n.kind !== "airlock" && !isIsolated(air, net, i) && st[i] !== "nominal"); // M18: an emptied airlock is not living space
  if (!s.evacuated && !s.refuge && anyBad) {
    const best = [...habitable].sort((a, b) => rank[st[a]] - rank[st[b]] || nodeValues(air, net, a).tox - nodeValues(air, net, b).tox || nodeValues(air, net, b).total - nodeValues(air, net, a).total)[0];
    if (best !== undefined) out.push({ action: { type: "shelter", zoneId: net.nodes[best].zoneId }, label: `Shelter the crew in ${net.nodes[best].name}` });
  }
  if (s.refuge) out.push({ action: { type: "shelter", zoneId: null }, label: "End sheltering (back to the schedule)" });
  const r = reserves(m, s)!, al = s.alloc ?? DEFAULT_ALLOC;
  if (al.water === "oxygen" && r.waterDays < 5) out.push({ action: { type: "allocate", alloc: { water: "crew" } }, label: "Keep water for the crew (stop O₂ generation below 3 days of water)" });
  if (al.water === "crew") out.push({ action: { type: "allocate", alloc: { water: "oxygen" } }, label: "Use water for O₂ generation first" });
  if (al.ration === 1 && r.foodDays !== null && r.foodDays < r.opsDaysLeft) out.push({ action: { type: "allocate", alloc: { ration: 0.75 } }, label: "Ration food to 75 %" });
  const battery = readings(ls, habitatFor(m), m.destination).find((x) => x.key === "power")!;
  if (battery.status !== "nominal" || ls.events.powerFailure) out.push({ action: { type: "allocate", alloc: { power: al.power === "air" ? "thermal" : "air" } }, label: al.power === "air" ? "Power priority: protect temperature (shed fans and O₂ generation before thermal control)" : "Power priority: protect air" });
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

// M15: concrete consequences at the end of the horizon (and when the emergency resolves), against the reference.
export function consequences(o: Outlook, ref: Outlook): string[] {
  const a = o.samples.at(-1), b = ref.samples.at(-1), out: string[] = [];
  if ((o.recoveredAt ?? null) !== (ref.recoveredAt ?? null) && o.recoveredAt) out.push(`emergency resolved at ${missionClock(o.recoveredAt)}${ref.recoveredAt ? ` (vs ${missionClock(ref.recoveredAt)})` : " (not without it)"}`);
  if (ref.lost && !o.lost && b) out.push(`the crew survives the horizon (lost at ${missionClock(b.t)} without it)`);
  if (o.lost && a) out.push(`the crew is lost at ${missionClock(a.t)}`);
  if (!a || !b || o.lost || ref.lost) return out;
  const d = (label: string, x: number | undefined, y: number | undefined, unit: string, min: number) => { if (x !== undefined && y !== undefined && Math.abs(x - y) >= min) out.push(`${label} ${x} vs ${y} ${unit}`); };
  d("worst-room O₂", a.o2, b.o2, "kPa", 0.3); d("worst-room CO₂", a.co2, b.co2, "kPa", 0.1); d("lowest pressure", a.pressure, b.pressure, "kPa", 2);
  d("worst temperature", a.temp, b.temp, "°C", 1); d("contaminants", a.tox, b.tox, "mg/m³", 1); d("water", a.water, b.water, "kg", 5);
  if (o.end && ref.end && o.end.foodKg !== null && ref.end.foodKg !== null) d("food", Math.round(o.end.foodKg), Math.round(ref.end.foodKg), "kg", 1);
  return out.map((t, i) => (i === 0 && !t.startsWith("emergency") ? `at the horizon: ${t}` : t));
}
const summary = (o: Outlook) => (o.lost ? "crew lost" : `lowest health ${o.minHealth.toFixed(1)} %, ${o.unsafeH.toFixed(1)} h unsafe`);
export type Advice = { at: number; hours: number; baseline: Outlook; steps: { label: string; action: MissionAction; outlook: Outlook; reasons: string[]; consequences?: string[] }[]; evaluated: number; alternatives?: { label: string; summary: string }[] };
// Greedy plan: the best single action now, then the best next action given it, up to `maxSteps`; each must
// beat the plan so far by the ranking rules. A generator so the UI can yield between simulations.
export function* adviseSteps(m: Mission, s: MissionState, opt: { hours?: number; maxSteps?: number; evacuationS?: number | null } = {}): Generator<void, Advice> {
  const hours = opt.hours ?? 24, maxSteps = opt.maxSteps ?? 3;
  const baseline = forecast(m, s, hours, m.ops?.spatial ? 3600 : 0); // M15: hourly samples for the consequences
  yield;
  let cur = s, ref = baseline, evaluated = 0;
  const steps: Advice["steps"] = [], first: { label: string; o: Outlook }[] = [];
  for (let k = 0; k < maxSteps; k++) {
    let best: { c: Candidate; o: Outlook; next: MissionState } | null = null;
    for (const c of candidates(m, cur)) {
      const next = applyAction(m, cur, c.action, opt.evacuationS ?? null);
      if (next === cur || next.repairs.length === cur.repairs.length && c.action.type === "repair") continue; // refused
      const o = forecast(m, next, hours, m.ops?.spatial ? 3600 : 0);
      evaluated++;
      if (k === 0) first.push({ label: c.label, o });
      yield;
      if (compare(o, ref) > 0 && (!best || compare(o, best.o) > 0)) best = { c, o, next };
    }
    if (!best) break;
    steps.push({ label: best.c.label, action: best.c.action, outlook: best.o, reasons: reasons(best.o, ref), ...(m.ops?.spatial ? { consequences: consequences(best.o, ref) } : {}) });
    cur = best.next; ref = best.o;
  }
  // M15: the options considered for the first step, best first (so the user sees what was rejected and why).
  const alternatives = m.ops?.spatial ? [...first].sort((a, b) => compare(b.o, a.o)).filter((x) => x.label !== steps[0]?.label).slice(0, 4).map((x) => ({ label: x.label, summary: summary(x.o) })) : undefined;
  return { at: s.t, hours, baseline, steps, evaluated, ...(alternatives ? { alternatives } : {}) };
}
export function advise(m: Mission, s: MissionState, opt?: Parameters<typeof adviseSteps>[2]): Advice {
  const g = adviseSteps(m, s, opt);
  for (;;) { const r = g.next(); if (r.done) return r.value; }
}
