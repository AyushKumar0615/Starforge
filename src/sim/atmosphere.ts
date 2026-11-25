import { allZones, floorsOf, GROUND_ID, servedFloors } from "../domain/building";
import { doorSegment } from "../domain/egress";
import type { HabitatScenario, ZoneType } from "../domain/types";
import { hourOf, isRunning, LIMITS_LS, LS, M, molesAt, outsideTempC, R, thermalCapacityW, type Air, type LsState, type Status, type SystemKey, type Zonal, type ZonalWorst } from "./lifeSupport";

// SPATIAL LIFE SUPPORT (M15, pure, deterministic). A ZONAL model: every room is a well-mixed node, plus one
// circulation node ("hall") per storey for the floor space outside rooms. Nodes are linked through each room's
// door (and its ventilation ducts) to the hall of its storey, and through vertical connections between halls.
// Per node: O2, CO2, N2 (mol), temperature (°C) and airborne contaminants (mg; smoke or a chemical leak).
// Each link exchanges air at a volume flow (m³/s) from fan-driven duct ventilation, natural mixing through an
// open door or stairwell, and pressure-driven flow through open openings; an isolated (closed) link only leaks.
// The exchange of each pair is solved exactly (exponential relaxation), so it is stable for any step and
// conserves every gas. Equipment acts in the node that holds it; crew breathe where they are.
// EVERY coefficient is a PROTOTYPE ASSUMPTION for plausible orders of magnitude, not a design value.

export const ATMOS = {
  fanM3s: 0.1, // duct exchange per room (or air shaft) with the fans running
  doorM3s: 0.01, stairM3s: 0.05, // natural mixing through an open door / open stairwell or hatch
  bulkM3s: 1, bulkAtKPa: 2, // pressure-driven flow through an open opening, full at a 2 kPa difference
  leakM3s: 0.0005, // a closed (isolated) door or hatch
  partitionWPerK: 40, airJPerM3K: 1200, // heat through walls between linked nodes; heat carried by exchanged air
  depositionPerH: 0.5, filterM3s: 0.1, // contaminants settle on surfaces; the scrubber's filter cleans its room's air (fans on)
  hallMinShare: 0.1, // a storey's hall is at least 10 % of its volume
  overheatC: 45, overheatS: 1800, // equipment in a room above 45 °C for 30 min fails (cascade, M15)
};
// Which kind of room holds the equipment for a system (furniture.ts: life-support units in storage, racks in work rooms).
export const SYSTEM_ROOM: Record<SystemKey, ZoneType> = { o2Generator: "storage", scrubber: "storage", recycler: "storage", thermal: "storage", fans: "work" };

export type AirNode = { kind: "room" | "hall"; zoneId: string | null; floorId: string; name: string; v: number; x: number; y: number };
// `ref` identifies what closes the link (a zone id: that room's door and dampers; a connection id: its hatches).
export type AirLink = { a: number; b: number; ref: string; kind: "door" | "stair" | "shaft"; name: string; duct: boolean; doorOpen: boolean; at: { floorId: string; x: number; y: number }[] };
export type Network = {
  nodes: AirNode[]; links: AirLink[]; room: Map<string, number>; hall: Map<string, number>; volumeM3: number; equipment: Record<SystemKey, number>; refs: Map<string, number[]>;
  nodeRefs: string[][]; rooms: number[]; equipmentNodes: number[]; byType: Partial<Record<ZoneType, number[]>>; // lookups precomputed for the per-step code
};

const cache = new WeakMap<HabitatScenario, Network>();
export function buildNetwork(s: HabitatScenario): Network {
  const hit = cache.get(s);
  if (hit) return hit;
  const nodes: AirNode[] = [], links: AirLink[] = [], room = new Map<string, number>(), hall = new Map<string, number>(), refs = new Map<string, number[]>();
  const addLink = (l: AirLink) => { refs.set(l.ref, [...(refs.get(l.ref) ?? []), links.length]); links.push(l); };
  const floors = floorsOf(s);
  for (const f of floors) {
    const zones = f.isGround ? s.zones : s.building!.floors.find((x) => x.id === f.id)!.zones;
    const used = zones.reduce((t, z) => t + z.rect.width * z.rect.length, 0), total = f.width * f.length;
    hall.set(f.id, nodes.length);
    nodes.push({ kind: "hall", zoneId: null, floorId: f.id, name: `${f.name} circulation`, v: Math.max(total - used, total * ATMOS.hallMinShare, 1) * f.clearHeight, x: f.width / 2, y: f.length / 2 });
    for (const z of zones) {
      room.set(z.id, nodes.length);
      nodes.push({ kind: "room", zoneId: z.id, floorId: f.id, name: z.name, v: Math.max(0.5, z.rect.width * z.rect.length * f.clearHeight), x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 });
      const seg = z.door ? doorSegment(z.rect, z.door) : null;
      const at = seg ? { x: (seg[0].x + seg[1].x) / 2, y: (seg[0].y + seg[1].y) / 2 } : { x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 };
      addLink({ a: nodes.length - 1, b: hall.get(f.id)!, ref: z.id, kind: "door", name: z.name, duct: true, doorOpen: !z.door?.state || z.door.state === "normal", at: [{ floorId: f.id, ...at }] });
    }
  }
  for (const c of s.building?.connections ?? []) {
    const fs = servedFloors(s, c);
    if (fs.length < 2 || (c.kind === "shaft" && !c.utilities?.includes("air"))) continue; // a shaft carries air only with the air utility
    const at = (fid: string) => ({ floorId: fid, x: c.rect.x + c.rect.width / 2, y: c.rect.y + c.rect.length / 2 });
    for (let i = 0; i + 1 < fs.length; i++)
      addLink({ a: hall.get(fs[i].id)!, b: hall.get(fs[i + 1].id)!, ref: c.id, kind: c.kind === "shaft" ? "shaft" : "stair", name: c.name, duct: c.kind === "shaft", doorOpen: c.kind !== "shaft", at: [at(fs[i].id), at(fs[i + 1].id)] });
  }
  const zones = allZones(s), g = hall.get(GROUND_ID)!;
  const equipment = Object.fromEntries((Object.keys(SYSTEM_ROOM) as SystemKey[]).map((k) => { const z = zones.find((q) => q.type === SYSTEM_ROOM[k]); return [k, z ? room.get(z.id)! : g]; })) as Record<SystemKey, number>;
  const nodeRefs = nodes.map((_, i) => links.filter((l) => l.a === i || l.b === i).map((l) => l.ref));
  const rooms = zones.map((z) => room.get(z.id)!), byType: Network["byType"] = {};
  for (const z of zones) (byType[z.type] ??= []).push(room.get(z.id)!);
  const net: Network = { nodes, links, room, hall, volumeM3: nodes.reduce((t, n) => t + n.v, 0), equipment, refs, nodeRefs, rooms, byType, equipmentNodes: [...new Set(Object.values(equipment))] };
  cache.set(s, net);
  return net;
}

// Uniform start at the lumped initial state (same partial pressures and temperature in every node).
export function initialAir(net: Network, ls: LsState, totalV: number): Air {
  const per = (n: number) => net.nodes.map((x) => (n * x.v) / totalV);
  return { o2: per(ls.n.o2), co2: per(ls.n.co2), n2: per(ls.n.n2), temp: net.nodes.map(() => ls.tempC), tox: net.nodes.map(() => 0), closed: [], breachAt: null, leakAt: null, hotS: net.nodes.map(() => 0) };
}
export const copyAir = (a: Air): Air => ({ o2: [...a.o2], co2: [...a.co2], n2: [...a.n2], temp: [...a.temp], tox: [...a.tox], closed: a.closed, breachAt: a.breachAt, leakAt: a.leakAt, hotS: [...a.hotS] });

const kPa = (n: number, t: number, v: number) => (n * R * (t + 273.15)) / v / 1000;
export type NodeValues = { o2: number; co2: number; total: number; temp: number; tox: number };
export function nodeValues(air: Air, net: Network, i: number): NodeValues {
  const v = net.nodes[i].v, t = air.temp[i];
  const o2 = kPa(air.o2[i], t, v), co2 = kPa(air.co2[i], t, v);
  return { o2, co2, total: o2 + co2 + kPa(air.n2[i], t, v), temp: t, tox: air.tox[i] / v };
}
// A node is isolated when every link to it is closed (rooms: their door; halls are never isolated).
export const isIsolated = (air: Air, net: Network, i: number) => net.nodes[i].kind === "room" && (!air.closed.length ? false : net.nodeRefs[i].every((r) => air.closed.includes(r)));

const L = LIMITS_LS;
export function nodeStatus(v: NodeValues): { status: Status; o2: Status; co2: Status; pressure: Status; temp: Status; tox: Status } {
  const lo = (x: number, l: { caution: number; unsafe: number }): Status => (x < l.unsafe ? "unsafe" : x < l.caution ? "caution" : "nominal");
  const hi = (x: number, l: { caution: number; unsafe: number }): Status => (x > l.unsafe ? "unsafe" : x > l.caution ? "caution" : "nominal");
  const temp: Status = v.temp < L.temp.unsafe[0] || v.temp > L.temp.unsafe[1] ? "unsafe" : v.temp < L.temp.caution[0] || v.temp > L.temp.caution[1] ? "caution" : "nominal";
  const r = { o2: lo(v.o2, L.o2), co2: hi(v.co2, L.co2), pressure: lo(v.total, L.pressure), temp, tox: hi(v.tox, L.tox) };
  const all = Object.values(r);
  return { ...r, status: all.includes("unsafe") ? "unsafe" : all.includes("caution") ? "caution" : "nominal" };
}
// Readings for one node in the shape crew-health rules use (keys o2, co2, pressure, temp, tox).
export function nodeReadings(air: Air, net: Network, i: number) {
  const v = nodeValues(air, net, i), st = nodeStatus(v);
  return [
    { key: "o2", label: "O₂", value: v.o2, unit: "kPa", status: st.o2, note: "" }, { key: "co2", label: "CO₂", value: v.co2, unit: "kPa", status: st.co2, note: "" },
    { key: "pressure", label: "Pressure", value: v.total, unit: "kPa", status: st.pressure, note: "" }, { key: "temp", label: "Temperature", value: v.temp, unit: "°C", status: st.temp, note: "" },
    { key: "tox", label: "Contaminants", value: v.tox, unit: "mg/m³", status: st.tox, note: "" },
  ];
}

// Exchange flow of one link (m³/s) and the pressure difference a − b (kPa). Used by the step and by the 3D
// airflow visuals (M16), so both show the same numbers.
export function linkFlow(air: Air, net: Network, k: number, fans: boolean): { q: number; dp: number } {
  const l = net.links[k], a = l.a, b = l.b, na = net.nodes[a], nb = net.nodes[b];
  let q = ATMOS.leakM3s, dp = 0;
  if (!air.closed.length || !air.closed.includes(l.ref)) {
    if (l.duct && fans) q += ATMOS.fanM3s;
    if (l.doorOpen) {
      dp = kPa(air.o2[a] + air.co2[a] + air.n2[a], air.temp[a], na.v) - kPa(air.o2[b] + air.co2[b] + air.n2[b], air.temp[b], nb.v);
      q += (l.kind === "stair" ? ATMOS.stairM3s : ATMOS.doorM3s) + ATMOS.bulkM3s * Math.min(1, Math.abs(dp) / ATMOS.bulkAtKPa);
    }
  }
  return { q, dp };
}

// The zonal hook for lifeSupport.step (see Habitat.zonal). Cached per network.
const zonals = new WeakMap<Network, Zonal>();
export function zonalFor(net: Network): Zonal {
  const hit = zonals.get(net);
  if (hit) return hit;
  const N = net.nodes.length, V = net.volumeM3, C = net.nodes.map((n) => LS.thermalMassKJPerKM3 * 1000 * n.v);
  const vr = net.links.map((l) => (net.nodes[l.a].v * net.nodes[l.b].v) / (net.nodes[l.a].v + net.nodes[l.b].v));
  const cr = net.links.map((l) => (C[l.a] * C[l.b]) / (C[l.a] + C[l.b]));
  const z: Zonal = {
    volumeM3: V,
    gas(s, h, env, dt, ctx) {
      const air = copyAir(s.air!), day = dt / 86400, crewAt = h.crewAt ?? net.nodes.map((n) => (h.crew * n.v) / V);
      // Crew metabolism where each person is.
      for (let i = 0; i < N; i++) if (crewAt[i]) { air.o2[i] = Math.max(0, air.o2[i] - (crewAt[i] * LS.o2PerCrewKgDay * day) / M.o2); air.co2[i] += (crewAt[i] * LS.co2PerCrewKgDay * day) / M.co2; }
      // O2 generator fills its room towards the target, up to capacity; uses water.
      const g = net.equipment.o2Generator, sc = net.equipment.scrubber;
      const spare = s.waterKg - (s.waterFloorKg ?? 0); // water the generator may use (allocation priority)
      if (isRunning(s, "o2Generator") && spare > 0) {
        const p = nodeValues(air, net, g);
        const kg = Math.min(h.crew * LS.o2GenCapacityPerCrewKgDay * day, Math.max(0, molesAt(LS.o2TargetKPa - p.o2, air.temp[g], net.nodes[g].v)) * M.o2, spare / LS.waterPerKgO2);
        air.o2[g] += kg / M.o2; s.waterKg -= kg * LS.waterPerKgO2;
      }
      // CO2 scrubber removes in proportion to its room's ppCO2 (saturating); its filter cleans that room's air.
      if (isRunning(s, "scrubber")) {
        const p = nodeValues(air, net, sc);
        const kg = Math.min(h.crew * LS.scrubberCapacityPerCrewKgDay * day * Math.min(1, p.co2 / LS.scrubberHalfKPa), air.co2[sc] * M.co2);
        air.co2[sc] -= kg / M.co2;
        if (isRunning(s, "fans")) air.tox[sc] *= Math.exp((-ATMOS.filterM3s * dt) / net.nodes[sc].v);
      }
      // Emergency O2 release into the ground-floor circulation (the distribution manifold).
      const gh = net.hall.get(GROUND_ID)!;
      if (s.events.releasing) {
        const kg = Math.min(s.reserveO2Kg, (LS.emergencyReleaseKgPerMin * dt) / 60, Math.max(0, molesAt(LS.o2TargetKPa - nodeValues(air, net, gh).o2, air.temp[gh], net.nodes[gh].v)) * M.o2);
        s.reserveO2Kg -= kg; air.o2[gh] += kg / M.o2;
        if (kg <= 1e-9) s.events = { ...s.events, releasing: false };
      }
      // Hull breach in one room: its air escapes at the lumped rate scaled to that room (same total loss when uniform).
      if (s.events.breach && air.breachAt !== null) {
        const b = air.breachAt, f = Math.exp((-LS.breachFractionPerHour * (V / net.nodes[b].v) * dt) / 3600);
        air.o2[b] *= f; air.co2[b] *= f; air.n2[b] *= f; air.tox[b] *= f;
      }
      // Heat per node: crew, equipment and hull shares by volume, ducted thermal control towards the set point.
      const out = outsideTempC(env, hourOf(s)), tcap = thermalCapacityW(h), therm = isRunning(s, "thermal");
      let ctrlW = 0;
      for (let i = 0; i < N; i++) {
        const share = net.nodes[i].v / V;
        const hull = LS.hullUA_WPerM2K * h.hullAreaM2 * share * (out - air.temp[i]);
        const ctrl = therm ? Math.max(-tcap * share, Math.min(tcap * share, -LS.thermalGainWPerK * share * (air.temp[i] - s.setpointC))) : 0;
        ctrlW += ctrl;
        air.temp[i] += ((crewAt[i] * LS.heatPerCrewW + ctx.equipmentW * share + hull + ctrl) * dt) / C[i];
        if (air.tox[i]) air.tox[i] *= Math.exp((-ATMOS.depositionPerH * dt) / 3600);
      }
      s.lastThermalW = ctrlW;
      // Exchange along every link (exact pairwise relaxation, applied link by link in a fixed order).
      const fans = isRunning(s, "fans"), species = [air.o2, air.co2, air.n2, air.tox];
      for (let k = 0; k < net.links.length; k++) {
        const l = net.links[k], a = l.a, b = l.b, na = net.nodes[a], nb = net.nodes[b];
        const q = linkFlow(air, net, k, fans).q;
        const f = vr[k] * (1 - Math.exp(-q * dt * (1 / na.v + 1 / nb.v)));
        for (const x of species) { const d = (x[a] / na.v - x[b] / nb.v) * f; x[a] -= d; x[b] += d; }
        const G = q * ATMOS.airJPerM3K + ATMOS.partitionWPerK, e = (air.temp[a] - air.temp[b]) * cr[k] * (1 - Math.exp(-G * dt * (1 / C[a] + 1 / C[b])));
        air.temp[a] -= e / C[a]; air.temp[b] += e / C[b];
      }
      // Habitat totals for the lumped readers (power, water, rates, history).
      let o2 = 0, co2 = 0, n2 = 0, heat = 0, cap = 0;
      for (let i = 0; i < N; i++) { o2 += air.o2[i]; co2 += air.co2[i]; n2 += air.n2[i]; heat += air.temp[i] * C[i]; cap += C[i]; }
      s.n = { o2, co2, n2 }; s.tempC = heat / cap; s.air = air;
    },
    worst(s) {
      const air = s.air!, w: ZonalWorst = { o2: Infinity, co2: -Infinity, total: Infinity, temp: 22.5, tox: 0, where: { o2: "", co2: "", pressure: "", temp: "", tox: "" } };
      for (let i = 0; i < N; i++) {
        if (isIsolated(air, net, i)) continue; // sealed-off rooms are reported separately (rooms table), not as habitable space
        const v = nodeValues(air, net, i), nm = net.nodes[i].name;
        if (v.o2 < w.o2) { w.o2 = v.o2; w.where.o2 = nm; }
        if (v.co2 > w.co2) { w.co2 = v.co2; w.where.co2 = nm; }
        if (v.total < w.total) { w.total = v.total; w.where.pressure = nm; }
        if (Math.abs(v.temp - 22.5) > Math.abs(w.temp - 22.5) || !w.where.temp) { w.temp = v.temp; w.where.temp = nm; }
        if (v.tox > w.tox || !w.where.tox) { w.tox = v.tox; w.where.tox = nm; }
      }
      return w;
    },
  };
  zonals.set(net, z);
  return z;
}
