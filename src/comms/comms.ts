import { CREW_RESPONSE_S } from "../domain/hazards";
import type { HabitatScenario } from "../domain/types";
import { FAULTS, outcome, RECOVERIES, type FaultKind } from "../diagnosis/diagnosis";
import { breachRate } from "../science/verifyRun";
import { habitatOf, initialState, LIMITS_LS, type Environment } from "../sim/lifeSupport";

// COMMUNICATION DELAY (M30a, pure). Can mission control help in time, or must the crew act alone?
//  physics:    speed of light; 1 AU light time 499.005 s; mean Earth–Moon distance 384 400 km; GEO altitude 35 786 km;
//              Mars semi-major axis 1.524 AU; Earth–Mars synodic period 779.9 d.
//  simplified: circular, coplanar orbits for Mars (real distance 0.37–2.68 AU; this model 0.52–2.52 AU).
//  literature: solar-conjunction command moratorium, roughly 2 weeks every ~26 months (NASA Mars missions);
//              modelled here as Sun–Earth–Mars angle below SUN_EXCLUSION_DEG.
//  prototype:  ground response time (team value), verdict thresholds.
export const C_KM_S = 299_792.458;
export const AU_LIGHT_S = 499.005;
export const MOON_KM = 384_400;
export const GEO_KM = 35_786;
export const MARS_AU = 1.524;
export const SYNODIC_D = 779.9;
export const SUN_EXCLUSION_DEG = 2; // literature-informed: commanding paused when Mars is this close to the Sun as seen from Earth
export const GROUND_RESPONSE_MIN = 10; // prototype: time for mission control to see the data, decide and send a reply

export type Link = { oneWayS: number; distanceKm: number; blackout: boolean; elongationDeg: number | null; note: string };

// Mars geometry for a given number of days since opposition (closest approach).
export function marsGeometry(daysSinceOpposition: number): { au: number; elongationDeg: number } {
  const th = (2 * Math.PI * (((daysSinceOpposition % SYNODIC_D) + SYNODIC_D) % SYNODIC_D)) / SYNODIC_D;
  // Earth at (1,0); Mars at angle th behind/ahead in the heliocentric frame.
  const mx = MARS_AU * Math.cos(th), my = MARS_AU * Math.sin(th), dx = mx - 1, dy = my;
  const au = Math.hypot(dx, dy);
  // Elongation: angle at Earth between the Sun (direction (-1,0)) and Mars.
  const cos = (-dx) / au;
  return { au, elongationDeg: (Math.acos(Math.max(-1, Math.min(1, cos))) * 180) / Math.PI };
}

export function link(env: Environment, daysSinceOpposition = 0): Link {
  if (env === "lunar") return { oneWayS: MOON_KM / C_KM_S, distanceKm: MOON_KM, blackout: false, elongationDeg: null, note: "Mean Earth–Moon distance (356 500–406 700 km). Far-side or polar sites need a relay satellite." };
  if (env === "orbit") return { oneWayS: (2 * GEO_KM) / C_KM_S, distanceKm: 2 * GEO_KM, blackout: false, elongationDeg: null, note: "Low Earth orbit via a geostationary relay (up and down), ground-network delays not included." };
  if (env === "earth") return { oneWayS: 0, distanceKm: 0, blackout: false, elongationDeg: null, note: "Earth analog site: no light-time delay." };
  const g = marsGeometry(daysSinceOpposition), km = g.au * AU_LIGHT_S * C_KM_S;
  return { oneWayS: g.au * AU_LIGHT_S, distanceKm: km, blackout: g.elongationDeg < SUN_EXCLUSION_DEG, elongationDeg: g.elongationDeg,
    note: "Circular-orbit model; real Mars distance varies more (0.37–2.68 AU)." };
}

// Days around conjunction with the Sun inside the exclusion angle (this model).
export function blackoutDays(): number {
  let n = 0; for (let d = 0; d < SYNODIC_D; d += 0.25) if (marsGeometry(d).elongationDeg < SUN_EXCLUSION_DEG) n += 0.25;
  return n;
}

export type Event = { id: string; label: string; source: string; timeToUnsafeS: number | null }; // null = not unsafe within the window
export type Verdict = "ground" | "advise" | "crew";
export const VERDICT_LABEL: Record<Verdict, string> = { ground: "Ground can direct", advise: "Ground can advise; crew leads", crew: "Crew must act alone" };
export type Row = Event & { loopS: number; verdict: Verdict };

const FAULT_EVENTS: { kind: FaultKind; label: string }[] = [
  { kind: "scrubber", label: "CO₂ scrubber fails" }, { kind: "o2Gen", label: "O₂ generator fails" },
  { kind: "thermal", label: "Thermal control fails" }, { kind: "solar", label: "Solar power lost" }, { kind: "leak", label: "Slow leak (2 %/h)" },
];

// Time to the first unsafe reading for each event, from the app's own models.
export function events(s: HabitatScenario, env: Environment, hours = 72): { list: Event[]; baselineUnsafeH: number | null } {
  const h = habitatOf(s), start = initialState(h, 6, env), wait = RECOVERIES.find((r) => r.id === "wait")!;
  const base = outcome(h, env, start, { kind: "leak", severity: 0 }, wait, hours).firstUnsafeH;
  const list: Event[] = [{ id: "fire", label: "Cabin fire", source: `Crew response time ${CREW_RESPONSE_S} s (hazards.ts): a fire grows in seconds to minutes.`, timeToUnsafeS: CREW_RESPONSE_S }];
  const b = breachRate(s, env), margin = Math.max(0, 101.3 - LIMITS_LS.pressure.unsafe);
  list.push({ id: "breach", label: `Hull breach (${b.holeCm2} cm² hole)`, source: `Orifice flow model: ${Math.round(b.kPaPerMin * 100) / 100} kPa/min, ${margin.toFixed(1)} kPa to the unsafe limit.`,
    timeToUnsafeS: b.kPaPerMin > 0 ? (margin / b.kPaPerMin) * 60 : null });
  for (const f of FAULT_EVENTS) {
    const o = outcome(h, env, start, { kind: f.kind, severity: 1 }, wait, hours);
    list.push({ id: f.kind, label: f.label, source: `Life-support model, no action taken. ${FAULTS[f.kind].cause}`, timeToUnsafeS: o.firstUnsafeH === null ? null : o.firstUnsafeH * 3600 });
  }
  return { list, baselineUnsafeH: base };
}

export function judge(list: Event[], l: Link, groundMin = GROUND_RESPONSE_MIN): Row[] {
  const loopS = l.blackout ? Infinity : 2 * l.oneWayS + groundMin * 60;
  return list.map((e) => {
    const t = e.timeToUnsafeS ?? Infinity;
    const verdict: Verdict = !Number.isFinite(loopS) ? "crew" : loopS * 4 <= t ? "ground" : loopS < t ? "advise" : "crew"; // no contact = crew alone, even with no deadline
    return { ...e, loopS, verdict };
  });
}

export function autonomyNeeds(rows: Row[], l: Link): string[] {
  const out: string[] = [], crew = rows.filter((r) => r.verdict === "crew");
  if (crew.length) out.push(`Onboard procedures and authority for: ${crew.map((r) => r.label.toLowerCase()).join(", ")}.`);
  if (rows.some((r) => r.verdict !== "ground" && r.id !== "fire")) out.push("Onboard fault diagnosis (Life tab, Fault diagnosis) so the crew can find the cause without the ground.");
  if (l.blackout) out.push("Solar conjunction: no contact with Earth. Plan the whole period as crew-only operations.");
  else if (l.oneWayS > 60) out.push("Talk by recorded messages, not live calls: each reply takes at least twice the one-way delay.");
  if (!out.length) out.push("Mission control can follow every event in this list in time.");
  return out;
}
