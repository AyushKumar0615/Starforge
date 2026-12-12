import { prng } from "../optimize/prng";
import { habitatOf, initialState, LIMITS_LS, loadKW, pressures, step, type Environment, type Habitat, type LsState, type Perf } from "../sim/lifeSupport";
import type { HabitatScenario } from "../domain/types";

// AUTONOMOUS FAULT DIAGNOSIS (M28, pure, deterministic). Model-based diagnosis on SIMULATED telemetry:
//  1. Anomaly: compare "observed" readings with the model's nominal prediction (residuals in noise units).
//  2. Root cause: re-simulate every fault hypothesis over a range of severities; score each by how well it
//     reproduces the observed readings (Gaussian log-likelihood) → posterior over hypotheses (equal priors).
//  3. Impact: run the best explanation forward (72 h) → time to each limit.
//  4. Recovery: simulate every recovery option against the best explanation (counterfactuals) and rank them.
//  5. Verify: apply the chosen option to the hidden true fault and confirm the readings recover.
// It RECOMMENDS only: nothing here changes the live simulation, and every number comes from the lumped
// life-support model with its prototype coefficients. Probabilities assume the hypothesis list is complete.

export type Channel = "co2" | "o2" | "pressure" | "temp" | "battery" | "loadKW";
export const CHANNELS: Channel[] = ["co2", "o2", "pressure", "temp", "battery", "loadKW"];
export const CHANNEL_INFO: Record<Channel, { label: string; unit: string; sigma: number }> = {
  co2: { label: "CO₂", unit: "kPa", sigma: 0.01 }, o2: { label: "O₂", unit: "kPa", sigma: 0.1 }, pressure: { label: "Pressure", unit: "kPa", sigma: 0.2 },
  temp: { label: "Temperature", unit: "°C", sigma: 0.1 }, battery: { label: "Battery", unit: "%", sigma: 0.5 }, loadKW: { label: "Power draw", unit: "kW", sigma: 0.03 },
}; // sigma: assumed sensor noise (prototype values), used both to add noise and to score fits

export type FaultKind = "fanWear" | "ductBlock" | "scrubber" | "o2Gen" | "thermal" | "solar" | "leak" | "co2Sensor";
export type Fault = { kind: FaultKind; severity: number }; // severity 0–1
export const FAULTS: Record<FaultKind, { label: string; cause: string; perf: (s: number) => Perf; bias?: (s: number) => Partial<Record<Channel, number>> }> = {
  fanWear: { label: "Ventilation fan wear", cause: "Worn fan bearings: less airflow, more electrical draw.", perf: (s) => ({ fans: 1 - s, fanPower: 1 + s }) },
  ductBlock: { label: "Blocked ventilation duct", cause: "Debris or a stuck damper: less airflow, and a throttled centrifugal fan draws a little less power.", perf: (s) => ({ fans: 1 - s, fanPower: 1 - 0.3 * s }) },
  scrubber: { label: "CO₂ scrubber degradation", cause: "Sorbent saturation or bed damage: less CO₂ removed.", perf: (s) => ({ scrubber: 1 - s }) },
  o2Gen: { label: "O₂ generator degradation", cause: "Electrolysis cell wear: less O₂ produced.", perf: (s) => ({ o2Gen: 1 - s }) },
  thermal: { label: "Thermal control degradation", cause: "Pump or heat-exchanger fouling: less heat moved.", perf: (s) => ({ thermal: 1 - s }) },
  solar: { label: "Solar array degradation", cause: "Dust or a failed string: less power generated.", perf: (s) => ({ solar: 1 - s }) },
  leak: { label: "Slow cabin leak", cause: "A seal or valve leaking gas to the outside.", perf: (s) => ({ leakPerH: 0.02 * s }) },
  co2Sensor: { label: "CO₂ sensor fault", cause: "Sensor drift or contamination: the reading is wrong, the air is not.", perf: () => ({}), bias: (s) => ({ co2: 0.3 * s }) },
};
export const FAULT_KINDS = Object.keys(FAULTS) as FaultKind[];

export type Sample = Record<Channel, number> & { t: number };
const STEP_S = 30, SAMPLE_S = 300;

function sample(st: LsState, h: Habitat): Sample {
  const p = pressures(st, h);
  return { t: st.t, co2: p.co2, o2: p.o2, pressure: p.total, temp: st.tempC, battery: st.batteryKWh, loadKW: loadKW(st, h) }; // battery → % in simulate
}
// Simulate `hours` of the lumped model with equipment performance `perf`; one sample every 5 min.
export function simulate(h0: Habitat, env: Environment, perf: Perf, hours: number, start?: LsState): { samples: Sample[]; end: LsState; h: Habitat } {
  const h: Habitat = { ...h0, perf };
  let st = start ?? initialState(h, 6, env);
  const cap = Math.max(1e-9, initialState(h, 6, env).batteryKWh / 0.8);
  const out: Sample[] = [];
  const push = () => { const s = sample(st, h); s.battery = (s.battery / cap) * 100; out.push(s); };
  const t0 = st.t;
  push();
  const steps = Math.round((hours * 3600) / STEP_S);
  for (let k = 1; k <= steps; k++) { st = step(st, h, env, STEP_S); if ((st.t - t0) % SAMPLE_S < 1e-6) push(); }
  return { samples: out, end: st, h };
}

// "Observed" telemetry: the hidden fault starts after `onsetH` hours of healthy running; seeded sensor noise.
export function observe(h: Habitat, env: Environment, fault: Fault, hours: number, onsetH: number, seed: number): Sample[] {
  const pre = simulate(h, env, {}, onsetH);
  const post = simulate(h, env, FAULTS[fault.kind].perf(fault.severity), hours - onsetH, pre.end);
  const bias = FAULTS[fault.kind].bias?.(fault.severity) ?? {};
  const rnd = prng(seed), gauss = () => { const u = Math.max(1e-12, rnd()), v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  return [...pre.samples, ...post.samples.slice(1)].map((s) => {
    const o = { ...s };
    for (const c of CHANNELS) o[c] = s[c] + (s.t >= onsetH * 3600 ? bias[c] ?? 0 : 0) + gauss() * CHANNEL_INFO[c].sigma;
    return o;
  });
}

export type Anomaly = { channel: Channel; meanZ: number; residual: number; firstS: number | null };
// Residuals against the nominal prediction over the last hour, in noise units; first time |z| stayed above 3.
export function anomalies(observed: Sample[], expected: Sample[]): Anomaly[] {
  const n = Math.min(observed.length, expected.length), tail = Math.max(1, Math.round(3600 / SAMPLE_S));
  return CHANNELS.map((c) => {
    const sig = CHANNEL_INFO[c].sigma, z = (i: number) => (observed[i][c] - expected[i][c]) / sig;
    let sum = 0, res = 0;
    for (let i = n - tail; i < n; i++) { sum += z(i); res += observed[i][c] - expected[i][c]; }
    let firstS: number | null = null, run = 0;
    for (let i = 0; i < n; i++) { run = Math.abs(z(i)) > 3 ? run + 1 : 0; if (run === 3) { firstS = observed[i - 2].t; break; } }
    return { channel: c, meanZ: sum / tail, residual: res / tail, firstS };
  }).filter((a) => Math.abs(a.meanZ) > 3).sort((a, b) => Math.abs(b.meanZ) - Math.abs(a.meanZ));
}

export type Hypothesis = { kind: FaultKind | "none"; label: string; severity: number; logL: number; probability: number; chi2: number; explains: string[] };
const SEVERITIES = [0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9];
function fitLogL(obs: Sample[], model: Sample[]): { logL: number; chi2: number } {
  let chi = 0, k = 0;
  for (let i = 0; i < Math.min(obs.length, model.length); i++) for (const c of CHANNELS) { chi += ((obs[i][c] - model[i][c]) / CHANNEL_INFO[c].sigma) ** 2; k++; }
  return { logL: -chi / 2, chi2: chi / Math.max(1, k) };
}
export function diagnose(h: Habitat, env: Environment, observed: Sample[], onsetH: number): { hypotheses: Hypothesis[]; unexplained: boolean } {
  const hours = (observed[observed.length - 1].t - observed[0].t) / 3600;
  const pre = simulate(h, env, {}, onsetH);
  const run = (perf: Perf, bias: Partial<Record<Channel, number>> = {}) => {
    const post = simulate(h, env, perf, hours - onsetH, pre.end);
    return [...pre.samples, ...post.samples.slice(1).map((s) => { const o = { ...s }; for (const c of CHANNELS) o[c] += bias[c] ?? 0; return o; })];
  };
  const nominal = run({});
  const base = fitLogL(observed, nominal);
  const list: Omit<Hypothesis, "probability">[] = [{ kind: "none", label: "No fault (noise only)", severity: 0, logL: base.logL, chi2: base.chi2, explains: [] }];
  for (const kind of FAULT_KINDS) {
    let best = { severity: 0, logL: -Infinity, chi2: Infinity, model: nominal };
    for (const sv of SEVERITIES) {
      const model = run(FAULTS[kind].perf(sv), FAULTS[kind].bias?.(sv));
      const f = fitLogL(observed, model);
      if (f.logL > best.logL) best = { severity: sv, ...f, model };
    }
    // Channels where this fault moves the prediction (last hour, > 3σ) the same way the observations moved.
    const tail = Math.max(1, Math.round(3600 / SAMPLE_S)), n = Math.min(observed.length, best.model.length);
    const mean = (xs: Sample[], c: Channel) => { let t = 0; for (let i = n - tail; i < n; i++) t += xs[i][c]; return t / tail; };
    const explains = CHANNELS.filter((c) => {
      const sig = CHANNEL_INFO[c].sigma, dm = mean(best.model, c) - mean(nominal, c), dobs = mean(observed, c) - mean(nominal, c);
      return Math.abs(dm) > 3 * sig && Math.abs(dobs) > 3 * sig && Math.sign(dm) === Math.sign(dobs);
    }).map((c) => CHANNEL_INFO[c].label);
    list.push({ kind, label: FAULTS[kind].label, severity: best.severity, logL: best.logL, chi2: best.chi2, explains });
  }
  const top = Math.max(...list.map((x) => x.logL));
  const w = list.map((x) => Math.exp(x.logL - top)), total = w.reduce((a, b) => a + b, 0);
  const hypotheses = list.map((x, i) => ({ ...x, probability: w[i] / total })).sort((a, b) => b.probability - a.probability);
  return { hypotheses, unexplained: hypotheses[0].chi2 > 4 }; // best fit still ≫ noise → the true cause is probably not in the list
}

// Recovery options, simulated against a fault: each changes equipment performance or crew activity.
export type Recovery = { id: string; label: string; detail: string; crewHours: number; perf: (f: Fault) => Perf; metabolic?: number; recalibrate?: boolean; afterH?: number };
export const RECOVERIES: Recovery[] = [
  { id: "wait", label: "Monitor only", detail: "No action; keep watching.", crewHours: 0, perf: (f) => FAULTS[f.kind].perf(f.severity) },
  { id: "backup", label: "Switch to backup unit", detail: "Isolate the faulty unit and run the backup at 80 % performance (prototype assumption).", crewHours: 0.5,
    perf: (f) => f.kind === "co2Sensor" ? {} : f.kind === "leak" ? FAULTS.leak.perf(f.severity) : backupPerf(f.kind) },
  { id: "repair", label: "Repair or replace", detail: "Crew repair: full performance after 4 h of work (prototype assumption).", crewHours: 4, perf: () => ({}), afterH: 4 },
  { id: "reduce", label: "Reduce crew activity", detail: "Light duties only: −25 % O₂ use, CO₂ and heat.", crewHours: 0, metabolic: 0.75, perf: (f) => FAULTS[f.kind].perf(f.severity) },
  { id: "recal", label: "Recalibrate sensor", detail: "Check the reading against a portable meter and recalibrate.", crewHours: 0.5, recalibrate: true, perf: (f) => FAULTS[f.kind].perf(f.severity) },
];
function backupPerf(kind: FaultKind): Perf {
  return kind === "fanWear" || kind === "ductBlock" ? { fans: 0.8 } : kind === "scrubber" ? { scrubber: 0.8 } : kind === "o2Gen" ? { o2Gen: 0.8 } : kind === "thermal" ? { thermal: 0.8 } : kind === "solar" ? { solar: 0.8 } : {};
}

export type Outcome = { id: string; label: string; detail: string; crewHours: number; peakCo2: number; minO2: number; minPressure: number; tempRange: [number, number]; minBattery: number; worst: "nominal" | "caution" | "unsafe"; firstUnsafeH: number | null; readingBiased: boolean };
export function outcome(h: Habitat, env: Environment, start: LsState, fault: Fault, r: Recovery, hours = 72): Outcome {
  const faulty = FAULTS[fault.kind].perf(fault.severity);
  const hh: Habitat = { ...h, metabolic: r.metabolic ?? h.metabolic };
  const first = r.afterH ? simulate(hh, env, faulty, r.afterH, start) : null;
  const rest = simulate(hh, env, r.perf(fault), hours - (r.afterH ?? 0), first?.end ?? start);
  const all = [...(first?.samples ?? []), ...rest.samples];
  const L = LIMITS_LS;
  let peakCo2 = 0, minO2 = Infinity, minP = Infinity, t0 = Infinity, t1 = -Infinity, minB = Infinity, firstUnsafe: number | null = null, worst: Outcome["worst"] = "nominal";
  for (const s of all) {
    peakCo2 = Math.max(peakCo2, s.co2); minO2 = Math.min(minO2, s.o2); minP = Math.min(minP, s.pressure); t0 = Math.min(t0, s.temp); t1 = Math.max(t1, s.temp); minB = Math.min(minB, s.battery);
    const unsafe = s.co2 > L.co2.unsafe || s.o2 < L.o2.unsafe || s.pressure < L.pressure.unsafe || s.temp < L.temp.unsafe[0] || s.temp > L.temp.unsafe[1] || s.battery / 100 < L.battery.unsafe;
    const caution = s.co2 > L.co2.caution || s.o2 < L.o2.caution || s.pressure < L.pressure.caution || s.temp < L.temp.caution[0] || s.temp > L.temp.caution[1] || s.battery / 100 < L.battery.caution;
    if (unsafe) { worst = "unsafe"; firstUnsafe ??= (s.t - start.t) / 3600; } else if (caution && worst === "nominal") worst = "caution";
  }
  const r2 = (v: number, d = 2) => Math.round(v * 10 ** d) / 10 ** d;
  return { id: r.id, label: r.label, detail: r.detail, crewHours: r.crewHours, peakCo2: r2(peakCo2), minO2: r2(minO2, 1), minPressure: r2(minP, 1), tempRange: [r2(t0, 1), r2(t1, 1)], minBattery: Math.round(minB),
    worst, firstUnsafeH: firstUnsafe === null ? null : r2(firstUnsafe, 1), readingBiased: fault.kind === "co2Sensor" && !r.recalibrate };
}
const RANK = { nominal: 0, caution: 1, unsafe: 2 };
export function rankOutcomes(xs: Outcome[]): Outcome[] {
  const late = (o: Outcome) => o.firstUnsafeH ?? Infinity;
  return [...xs].sort((a, b) => Number(a.readingBiased) - Number(b.readingBiased) || RANK[a.worst] - RANK[b.worst] || late(b) - late(a) || a.peakCo2 - b.peakCo2 || a.crewHours - b.crewHours);
}

// Full workflow for one hidden fault. `start` of recovery = the state at the end of the observation window.
export type Case = { fault: Fault; hours: number; onsetH: number; seed: number; environment: Environment };
export function runCase(s: HabitatScenario, c: Case) {
  const h = habitatOf(s);
  const observed = observe(h, c.environment, c.fault, c.hours, c.onsetH, c.seed);
  const expected = simulate(h, c.environment, {}, c.hours).samples;
  const found = anomalies(observed, expected);
  const dx = diagnose(h, c.environment, observed, c.onsetH);
  const best = dx.hypotheses[0];
  const bestFault: Fault | null = best.kind === "none" ? null : { kind: best.kind, severity: best.severity };
  const truthEnd = simulate(h, c.environment, FAULTS[c.fault.kind].perf(c.fault.severity), c.hours - c.onsetH, simulate(h, c.environment, {}, c.onsetH).end).end;
  const impact = bestFault ? outcome(h, c.environment, truthEnd, bestFault, RECOVERIES[0]) : null;
  const options = bestFault ? rankOutcomes(RECOVERIES.filter((r) => r.id !== "recal" || bestFault.kind === "co2Sensor").map((r) => outcome(h, c.environment, truthEnd, bestFault, r))) : [];
  // The same 72 h with no fault at all: the model's own baseline (it can reach limits without any fault, e.g. lunar-day heat).
  const baseline = outcome(h, c.environment, simulate(h, c.environment, {}, c.hours).end, { kind: "solar", severity: 0 }, { ...RECOVERIES[0], label: "No fault (baseline)", detail: "The same 72 h with healthy equipment." });
  return { h, observed, expected, anomalies: found, ...dx, bestFault, impact, options, truthEnd, baseline };
}
// Verify: apply the chosen option to the TRUE hidden fault (not the diagnosed one).
export function verify(s: HabitatScenario, c: Case, recoveryId: string, truthEnd: LsState): Outcome {
  const r = RECOVERIES.find((x) => x.id === recoveryId) ?? RECOVERIES[0];
  return outcome(habitatOf(s), c.environment, truthEnd, c.fault, r);
}

// DISCRIMINATING TEST. When two explanations fit about equally, pick a short, reversible action whose predicted
// readings differ most between them, then "run" it on the true system and re-score the two.
export type Probe = { id: string; label: string; system: "fans" | "scrubber" | "o2Generator"; hours: number };
export const PROBES: Probe[] = [
  { id: "fans-off", label: "Switch the fans off for 1 h", system: "fans", hours: 1 },
  { id: "scrubber-off", label: "Switch the CO₂ scrubber off for 30 min", system: "scrubber", hours: 0.5 },
  { id: "o2-off", label: "Switch the O₂ generator off for 1 h", system: "o2Generator", hours: 1 },
];
function probeRun(h: Habitat, env: Environment, start: LsState, f: Fault | null, p: Probe): Sample[] {
  const st: LsState = { ...start, systems: { ...start.systems, [p.system]: false } };
  const out = simulate(h, env, f ? FAULTS[f.kind].perf(f.severity) : {}, p.hours, st).samples;
  const bias = f ? FAULTS[f.kind].bias?.(f.severity) ?? {} : {};
  return out.map((s) => { const o = { ...s }; for (const c of CHANNELS) o[c] += bias[c] ?? 0; return o; });
}
const asFault = (x: Hypothesis): Fault | null => x.kind === "none" ? null : { kind: x.kind, severity: x.severity };
export function bestProbe(h: Habitat, env: Environment, start: LsState, a: Hypothesis, b: Hypothesis): { probe: Probe; separation: number } | null {
  let best: { probe: Probe; separation: number } | null = null;
  for (const p of PROBES) {
    const sa = probeRun(h, env, start, asFault(a), p), sb = probeRun(h, env, start, asFault(b), p);
    const separation = -fitLogL(sa, sb).logL; // expected log-likelihood ratio in noise units
    if (!best || separation > best.separation) best = { probe: p, separation };
  }
  return best && best.separation > 4 ? best : null;
}
export function runProbe(h: Habitat, env: Environment, start: LsState, truth: Fault, a: Hypothesis, b: Hypothesis, p: Probe, seed: number): { a: number; b: number } {
  const rnd = prng(seed), gauss = () => { const u = Math.max(1e-12, rnd()), v = rnd(); return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v); };
  const obs = probeRun(h, env, start, truth, p).map((s) => { const o = { ...s }; for (const c of CHANNELS) o[c] += gauss() * CHANNEL_INFO[c].sigma; return o; });
  const la = fitLogL(obs, probeRun(h, env, start, asFault(a), p)).logL + Math.log(Math.max(1e-300, a.probability));
  const lb = fitLogL(obs, probeRun(h, env, start, asFault(b), p)).logL + Math.log(Math.max(1e-300, b.probability));
  const m = Math.max(la, lb), wa = Math.exp(la - m), wb = Math.exp(lb - m);
  return { a: wa / (wa + wb), b: wb / (wa + wb) };
}
