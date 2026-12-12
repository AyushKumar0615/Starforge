import { blocksDoor, radialAngle } from "../domain/envelope";
import { connectionGeometry, moduleFloorId, moduleGraph, modulesOf, moduleScenario } from "../domain/modules";
import { storeyVolumes } from "../domain/volume";
import { allZones, GROUND_ID, servedFloors } from "../domain/building";
import { doorSegment, exitWall, roomDoors } from "../domain/egress";
import type { HabitatScenario, ZoneType } from "../domain/types";
import { hourOf, isRunning, LIMITS_LS, LS, M, molesAt, outsideTempC, R, thermalCapacityW, type Air, type Environment, type LifeLimits, type LsState, type Status, type SystemKey, type Zonal, type ZonalWorst } from "./lifeSupport";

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
// M18 PHYSICS (prototype assumptions, see docs/M18_PHYSICS.md). Active only for missions created with
// ops.physics (older missions replay on the M15 model unchanged).
//  - Hull breach: compressible orifice flow (choked below the critical pressure ratio) through a hole of
//    `breachCm2`, towards the outside pressure; replaces M15's fixed 5 %/h loss.
//  - Airlocks: one node per exterior exit (sealed pressure hatches: no leak when shut); the inner hatch is a
//    link to the room or circulation at the exit, the outer hatch an orifice to the outside.
//  - Equipment heat in the room that holds it; with thermal control running, cold plates take `coldPlate` of
//    it straight into the coolant loop. Air-side thermal control reaches the other rooms only through the
//    ventilation ducts (fans running); without fans it acts in its own room only.
//  - Per-room ventilation units: a room's duct can be switched off on its own (air.ventOff).
export const PHYS = {
  gamma: 1.4, airJPerKgK: 287, dischargeCoeff: 0.6, // ideal air; sharp-edged orifice
  breachCm2: 2, // default hole for a scripted breach (≈ 16 mm diameter)
  hatchM2: 0.8, // outer airlock hatch opening
  coldPlate: 0.8, // share of equipment heat removed by cold plates while thermal control runs
  ambientKPa: { lunar: 0, orbit: 0, mars: 0.6, earth: 101.3 } as Record<Environment, number>, // outside pressure (Mars: mean surface, illustrative)
};
// Airlock module dimensions (M16 3D model and M18 airlock volume share them).
export const AIRLOCK = { depth: 2.2, wall: 0.15, height: 2.4 };
const SYSTEMS_HEAT: SystemKey[] = ["o2Generator", "scrubber", "fans", "recycler"];
const SYSTEM_KW: Record<SystemKey, number> = { o2Generator: LS.o2GenPowerKW, scrubber: LS.scrubberPowerKW, fans: LS.fansPowerKW, recycler: LS.recyclerPowerKW, thermal: 0 }; // thermal: its power is the heat it moves

// Mass fraction of a node's gas leaving per second through an orifice of `m2` (Cd·A·flux/(ρ·V)); 0 at or below
// the outside pressure. Choked (sonic) when outside/inside < the critical ratio, else subsonic.
export function orificeRate(m2: number, v: number, kPaIn: number, kPaOut: number, tempC: number): number {
  if (kPaIn <= kPaOut || kPaIn <= 0) return 0;
  const g = PHYS.gamma, RT = PHYS.airJPerKgK * (tempC + 273.15), pr = kPaOut / kPaIn, crit = (2 / (g + 1)) ** (g / (g - 1));
  const flux = pr <= crit ? Math.sqrt(g * RT) * (2 / (g + 1)) ** ((g + 1) / (2 * (g - 1))) : Math.sqrt(((2 * g) / (g - 1)) * RT * (pr ** (2 / g) - pr ** ((g + 1) / g)));
  return (PHYS.dischargeCoeff * m2 * flux) / v;
}

// Which kind of room holds the equipment for a system (furniture.ts: life-support units in storage, racks in work rooms).
export const SYSTEM_ROOM: Record<SystemKey, ZoneType> = { o2Generator: "storage", scrubber: "storage", recycler: "storage", thermal: "storage", fans: "work" };

export type AirNode = { kind: "room" | "hall" | "airlock"; zoneId: string | null; floorId: string; name: string; v: number; x: number; y: number; exitId?: string };
// `ref` identifies what closes the link (a zone id: that room's door and dampers; a connection id: its hatches).
export type AirLink = { a: number; b: number; ref: string; kind: "door" | "stair" | "shaft" | "airlock"; name: string; duct: boolean; doorOpen: boolean; sealed?: boolean; failedExchangeM3s?: number; at: { floorId: string; x: number; y: number }[] };
export type Network = {
  nodes: AirNode[]; links: AirLink[]; room: Map<string, number>; hall: Map<string, number>; volumeM3: number; equipment: Record<SystemKey, number>; refs: Map<string, number[]>;
  nodeRefs: string[][]; rooms: number[]; equipmentNodes: number[]; byType: Partial<Record<ZoneType, number[]>>; // lookups precomputed for the per-step code
  physics?: boolean; airlocks?: number[]; // M18: airlock nodes (appended after every room and hall, so M15 indices are unchanged)
};

const cache = new WeakMap<HabitatScenario, Network>(), cacheM18 = new WeakMap<HabitatScenario, Network>();
// `physics` (M18) adds the airlock nodes and selects the M18 physics in zonalFor.
export function buildNetwork(s: HabitatScenario, physics = false): Network {
  const hit = (physics ? cacheM18 : cache).get(s);
  if (hit) return hit;
  const nodes: AirNode[] = [], links: AirLink[] = [], room = new Map<string, number>(), hall = new Map<string, number>(), refs = new Map<string, number[]>();
  const addLink = (l: AirLink) => { refs.set(l.ref, [...(refs.get(l.ref) ?? []), links.length]); links.push(l); };
  const modules = modulesOf(s);
  const airlockNodes: number[] = [];
  for (const module of modules) {
    const layout = moduleScenario(s, module);
    const floorKey = (id: string) => moduleFloorId(module.id, id);
    for (const { floor: f, area: total } of storeyVolumes(layout)) {
      const zones = f.isGround ? layout.zones : layout.building!.floors.find((x) => x.id === f.id)!.zones;
      const used = zones.reduce((t, z) => t + z.rect.width * z.rect.length, 0);
      const roomScale = used > 0 ? Math.min(1, total * (1 - ATMOS.hallMinShare) / used) : 1;
      hall.set(floorKey(f.id), nodes.length);
      nodes.push({ kind: "hall", zoneId: null, floorId: floorKey(f.id), name: `${f.name} circulation`, v: (total - used * roomScale) * f.clearHeight, x: f.width / 2, y: f.length / 2 });
      for (const z of zones) {
        room.set(z.id, nodes.length);
        nodes.push({ kind: "room", zoneId: z.id, floorId: floorKey(f.id), name: z.name, v: z.rect.width * z.rect.length * f.clearHeight * roomScale, x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 });
        const doors = roomDoors(z);
        const seg = doors[0] ? doorSegment(z.rect, doors[0]) : null;
        const at = seg ? { x: (seg[0].x + seg[1].x) / 2, y: (seg[0].y + seg[1].y) / 2 } : { x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 };
        addLink({ a: nodes.length - 1, b: hall.get(floorKey(f.id))!, ref: z.id, kind: "door", name: z.name, duct: true, doorOpen: !doors.length || doors.some((door) => !door.state || ["normal", "open"].includes(door.state)), at: [{ floorId: floorKey(f.id), ...at }] });
      }
    }
    for (const c of layout.building?.connections ?? []) {
      const fs = servedFloors(layout, c);
      if (fs.length < 2 || (c.kind === "shaft" && !c.utilities?.includes("air"))) continue; // a shaft carries air only with the air utility
      const at = (fid: string) => ({ floorId: floorKey(fid), x: c.rect.x + c.rect.width / 2, y: c.rect.y + c.rect.length / 2 });
      for (let i = 0; i + 1 < fs.length; i++)
        addLink({ a: hall.get(floorKey(fs[i].id))!, b: hall.get(floorKey(fs[i + 1].id))!, ref: floorKey(c.id), kind: c.kind === "shaft" ? "shaft" : "stair", name: c.name, duct: c.kind === "shaft", doorOpen: c.kind !== "shaft", at: [at(fs[i].id), at(fs[i + 1].id)] });
    }
    if (physics) for (const e of layout.exits.filter((exit) => exit.kind !== "entrance" && !blocksDoor(exit.state))) {
      const exitId = floorKey(e.id);
      // Inside end: the ground-floor room whose wall holds the exit, else the ground circulation.
      const z = layout.zones.find((q) => e.position.x >= q.rect.x - 0.05 && e.position.x <= q.rect.x + q.rect.width + 0.05 && e.position.y >= q.rect.y - 0.05 && e.position.y <= q.rect.y + q.rect.length + 0.05);
      const side = exitWall(e, layout.habitat.width, layout.habitat.length), d = AIRLOCK.depth / 2;
      const angle = radialAngle(layout.habitat, e.position);
      const o = layout.habitat.shape === "cylinder" ? [Math.cos(angle) * d, Math.sin(angle) * d] : { west: [-d, 0], east: [d, 0], north: [0, -d], south: [0, d] }[side];
      airlockNodes.push(nodes.length);
      nodes.push({ kind: "airlock", zoneId: null, floorId: floorKey(GROUND_ID), name: `Airlock ${airlockNodes.length}`, v: Math.max(2, e.width + 1) * AIRLOCK.depth * AIRLOCK.height, x: e.position.x + o[0], y: e.position.y + o[1], exitId });
      addLink({ a: nodes.length - 1, b: z ? room.get(z.id)! : hall.get(floorKey(GROUND_ID))!, ref: `airlock:${exitId}`, kind: "airlock", name: `Airlock ${airlockNodes.length} inner hatch`, duct: false, doorOpen: true, at: [{ floorId: floorKey(GROUND_ID), x: e.position.x, y: e.position.y }] });
    }
  }
  for (const c of moduleGraph(s).edges) {
    const g = connectionGeometry(modules, c)!;
    const from = modules.find((m) => m.id === c.from)!, to = modules.find((m) => m.id === c.to)!;
    const a = moduleFloorId(from.id, GROUND_ID), b = moduleFloorId(to.id, GROUND_ID);
    addLink({ a: hall.get(a)!, b: hall.get(b)!, ref: c.id, kind: "door", name: `${from.name} / ${to.name}`, duct: false, doorOpen: true,
      at: [{ floorId: a, x: g.from.point.x - from.position.x, y: g.from.point.y - from.position.y },
        { floorId: b, x: g.to.point.x - to.position.x, y: g.to.point.y - to.position.y }] });
  }
  const zones = allZones(s), g = hall.get(GROUND_ID)!;
  const equipment = Object.fromEntries((Object.keys(SYSTEM_ROOM) as SystemKey[]).map((k) => { const z = zones.find((q) => q.type === SYSTEM_ROOM[k]); return [k, z ? room.get(z.id)! : g]; })) as Record<SystemKey, number>;
  const nodeRefs = nodes.map((_, i) => links.filter((l) => (l.a === i || l.b === i) && l.kind !== "airlock").map((l) => l.ref)); // airlock hatches are not part of a room's isolation
  const rooms = zones.map((z) => room.get(z.id)!), byType: Network["byType"] = {};
  for (const z of zones) (byType[z.type] ??= []).push(room.get(z.id)!);
  // Habitat volume: pressurised living space (airlocks excluded: their air counts once it is back inside).
  const net: Network = { nodes, links, room, hall, volumeM3: nodes.reduce((t, n) => t + (n.kind === "airlock" ? 0 : n.v), 0), equipment, refs, nodeRefs, rooms, byType, equipmentNodes: [...new Set(Object.values(equipment))], ...(physics ? { physics, airlocks: airlockNodes } : {}) };
  (physics ? cacheM18 : cache).set(s, net);
  return net;
}

// Uniform start at the lumped initial state (same partial pressures and temperature in every node).
export function initialAir(net: Network, ls: LsState, totalV: number): Air {
  const per = (n: number) => net.nodes.map((x) => (n * x.v) / totalV);
  return { o2: per(ls.n.o2), co2: per(ls.n.co2), n2: per(ls.n.n2), temp: net.nodes.map(() => ls.tempC), tox: net.nodes.map(() => 0), closed: [], breachAt: null, leakAt: null, hotS: net.nodes.map(() => 0), ...(net.physics ? { locks: {} } : {}) };
}
export const copyAir = (a: Air): Air => ({ ...a, o2: [...a.o2], co2: [...a.co2], n2: [...a.n2], temp: [...a.temp], tox: [...a.tox], hotS: [...a.hotS] });
// M18: an airlock hatch (absent = shut).
export const hatchOpen = (air: Air, exitId: string, h: "inner" | "outer") => !!air.locks?.[exitId]?.[h];

const kPa = (n: number, t: number, v: number) => (n * R * (t + 273.15)) / v / 1000;
export type NodeValues = { o2: number; co2: number; total: number; temp: number; tox: number };
export function nodeValues(air: Air, net: Network, i: number): NodeValues {
  const v = net.nodes[i].v, t = air.temp[i];
  const o2 = kPa(air.o2[i], t, v), co2 = kPa(air.co2[i], t, v);
  return { o2, co2, total: o2 + co2 + kPa(air.n2[i], t, v), temp: t, tox: air.tox[i] / v };
}
// A node is isolated when every link to it is closed (rooms: their door; halls are never isolated).
export const isIsolated = (air: Air, net: Network, i: number) => net.nodes[i].kind === "room" && (!air.closed.length ? false : net.nodeRefs[i].every((r) => air.closed.includes(r)));
// Where people live: rooms and circulation (not airlocks).
export const habitable = (net: Network, i: number) => net.nodes[i].kind !== "airlock";

// M21: limits are a parameter (default: LIMITS_LS), so missions can use their own snapshot.
export function nodeStatus(v: NodeValues, L: LifeLimits = LIMITS_LS): { status: Status; o2: Status; co2: Status; pressure: Status; temp: Status; tox: Status } {
  const lo = (x: number, l: { caution: number; unsafe: number }): Status => (x < l.unsafe ? "unsafe" : x < l.caution ? "caution" : "nominal");
  const hi = (x: number, l: { caution: number; unsafe: number }): Status => (x > l.unsafe ? "unsafe" : x > l.caution ? "caution" : "nominal");
  const temp: Status = v.temp < L.temp.unsafe[0] || v.temp > L.temp.unsafe[1] ? "unsafe" : v.temp < L.temp.caution[0] || v.temp > L.temp.caution[1] ? "caution" : "nominal";
  const r = { o2: lo(v.o2, L.o2), co2: hi(v.co2, L.co2), pressure: lo(v.total, L.pressure), temp, tox: hi(v.tox, L.tox) };
  const all = Object.values(r);
  return { ...r, status: all.includes("unsafe") ? "unsafe" : all.includes("caution") ? "caution" : "nominal" };
}
// Readings for one node in the shape crew-health rules use (keys o2, co2, pressure, temp, tox).
export function nodeReadings(air: Air, net: Network, i: number, L: LifeLimits = LIMITS_LS) {
  const v = nodeValues(air, net, i), st = nodeStatus(v, L);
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
  if (l.sealed) return { q: 0, dp: 0 };
  if (l.kind === "airlock" && !hatchOpen(air, net.nodes[a].exitId!, "inner")) return { q: 0, dp: 0 }; // M18: a shut pressure hatch is sealed
  let q = l.failedExchangeM3s ?? ATMOS.leakM3s, dp = 0;
  if (!air.closed.length || !air.closed.includes(l.ref)) {
    if (l.duct && fans && !air.ventOff?.includes(l.ref)) q += ATMOS.fanM3s; // M18: a room's own ventilation unit can be off
    if (l.doorOpen) {
      dp = kPa(air.o2[a] + air.co2[a] + air.n2[a], air.temp[a], na.v) - kPa(air.o2[b] + air.co2[b] + air.n2[b], air.temp[b], nb.v);
      q += (l.kind === "stair" ? ATMOS.stairM3s : ATMOS.doorM3s) + ATMOS.bulkM3s * Math.min(1, Math.abs(dp) / ATMOS.bulkAtKPa);
    }
  }
  return { q, dp };
}

// Shared spatial fire source. The atmospheric step subsequently transports and removes contaminants.
export function addFireProducts(air: Air, net: Network, node: number, seconds: number, rates: { o2KgH: number; co2KgPerKgO2: number; heatW: number; smokeMgS: number }) {
  const oxygenKg = Math.min(rates.o2KgH * seconds / 3600, air.o2[node] * M.o2);
  air.o2[node] -= oxygenKg / M.o2;
  air.co2[node] += oxygenKg * rates.co2KgPerKgO2 / M.co2;
  air.temp[node] += rates.heatW * seconds / (LS.thermalMassKJPerKM3 * 1000 * net.nodes[node].v);
  air.tox[node] += rates.smokeMgS * seconds;
}

// The zonal hook for lifeSupport.step (see Habitat.zonal). Cached per network.
const zonals = new WeakMap<Network, Zonal>();
export function zonalFor(net: Network): Zonal {
  const hit = zonals.get(net);
  if (hit) return hit;
  const N = net.nodes.length, V = net.volumeM3, C = net.nodes.map((n) => LS.thermalMassKJPerKM3 * 1000 * n.v), m18 = !!net.physics;
  const share = net.nodes.map((n) => (n.kind === "airlock" ? 0 : n.v / V)); // hull, lighting and default crew shares (airlocks: none)
  const vr = net.links.map((l) => (net.nodes[l.a].v * net.nodes[l.b].v) / (net.nodes[l.a].v + net.nodes[l.b].v));
  const cr = net.links.map((l) => (C[l.a] * C[l.b]) / (C[l.a] + C[l.b]));
  const z: Zonal = {
    volumeM3: V,
    gas(s, h, env, dt, ctx) {
      let o2Kg = 0, co2Kg = 0;
      const air = copyAir(s.air!), day = dt / 86400, crewAt = h.crewAt ?? net.nodes.map((n, i) => (share[i] ? (h.crew * n.v) / V : 0));
      // Crew metabolism where each person is.
      for (let i = 0; i < N; i++) if (crewAt[i]) { air.o2[i] = Math.max(0, air.o2[i] - (crewAt[i] * LS.o2PerCrewKgDay * day) / M.o2); air.co2[i] += (crewAt[i] * LS.co2PerCrewKgDay * day) / M.co2; }
      // O2 generator fills its room towards the target, up to capacity; uses water.
      const g = net.equipment.o2Generator, sc = net.equipment.scrubber;
      const spare = s.waterKg - (s.waterFloorKg ?? 0); // water the generator may use (allocation priority)
      if (isRunning(s, "o2Generator") && spare > 0) {
        const p = nodeValues(air, net, g);
        const kg = Math.min(h.crew * LS.o2GenCapacityPerCrewKgDay * day, Math.max(0, molesAt(LS.o2TargetKPa - p.o2, air.temp[g], net.nodes[g].v)) * M.o2, spare / LS.waterPerKgO2);
        air.o2[g] += kg / M.o2; s.waterKg -= kg * LS.waterPerKgO2;
        o2Kg = kg;
      }
      // CO2 scrubber removes in proportion to its room's ppCO2 (saturating); its filter cleans that room's air.
      if (isRunning(s, "scrubber")) {
        const p = nodeValues(air, net, sc);
        const kg = Math.min(h.crew * LS.scrubberCapacityPerCrewKgDay * day * Math.min(1, p.co2 / LS.scrubberHalfKPa), air.co2[sc] * M.co2);
        air.co2[sc] -= kg / M.co2; co2Kg = kg;
        if (isRunning(s, "fans")) air.tox[sc] *= Math.exp((-ATMOS.filterM3s * dt) / net.nodes[sc].v);
      }
      // Emergency O2 release into the ground-floor circulation (the distribution manifold).
      const gh = net.hall.get(GROUND_ID)!;
      if (s.events.releasing) {
        const kg = Math.min(s.reserveO2Kg, (LS.emergencyReleaseKgPerMin * dt) / 60, Math.max(0, molesAt(LS.o2TargetKPa - nodeValues(air, net, gh).o2, air.temp[gh], net.nodes[gh].v)) * M.o2);
        s.reserveO2Kg -= kg; air.o2[gh] += kg / M.o2;
        if (kg <= 1e-9) s.events = { ...s.events, releasing: false };
      }
      // Hull breach in one room. M15: its air escapes at the lumped rate scaled to that room (same total loss when uniform).
      // M18: the hole vents towards the outside pressure (orifice flow); M15: a fixed fraction per hour.
      const vent = (i: number, m2: number) => {
        const p = nodeValues(air, net, i).total, out = Math.min(p, PHYS.ambientKPa[env]), f = Math.exp(-orificeRate(m2, net.nodes[i].v, p, out, air.temp[i]) * dt);
        const k = p > 0 ? (out + (p - out) * f) / p : 1; // never below the outside pressure (outside gas flowing in is not modelled)
        air.o2[i] *= k; air.co2[i] *= k; air.n2[i] *= k; air.tox[i] *= k;
      };
      if (s.events.breach && air.breachAt !== null) {
        const b = air.breachAt;
        if (m18) vent(b, (air.breachCm2 ?? PHYS.breachCm2) / 1e4);
        else { const f = Math.exp((-LS.breachFractionPerHour * (V / net.nodes[b].v) * dt) / 3600); air.o2[b] *= f; air.co2[b] *= f; air.n2[b] *= f; air.tox[b] *= f; }
      }
      if (m18) for (const i of net.airlocks!) if (hatchOpen(air, net.nodes[i].exitId!, "outer")) vent(i, PHYS.hatchM2);
      // Heat per node: crew, equipment and hull shares by volume, ducted thermal control towards the set point.
      const out = outsideTempC(env, hourOf(s)), tcap = thermalCapacityW(h), therm = isRunning(s, "thermal");
      // M18: running equipment heats its own room (cold plates take most of it while thermal control runs);
      // the rest of the load (base, lighting) is spread by volume. Air-side control needs the ducts (fans).
      const local = m18 ? net.nodes.map(() => 0) : null;
      let spread = ctx.equipmentW, coldW = 0;
      if (m18) for (const k of SYSTEMS_HEAT) if (isRunning(s, k)) {
        const w = SYSTEM_KW[k] * 1000, cold = therm ? w * PHYS.coldPlate : 0;
        spread -= w; local![net.equipment[k]] += w - cold; coldW += cold;
      }
      const ducted = !m18 || isRunning(s, "fans"), tn = net.equipment.thermal;
      const noDuct = air.ventOff?.length ? net.nodes.map((n) => !!n.zoneId && air.ventOff!.includes(n.zoneId)) : null; // M18: a room whose unit is off gets no ducted air
      let ctrlW = -coldW;
      for (let i = 0; i < N; i++) {
        const sh = share[i], reach = ducted && !noDuct?.[i] ? sh : i === tn ? share[tn] : 0;
        const hull = LS.hullUA_WPerM2K * h.hullAreaM2 * sh * (out - air.temp[i]);
        const ctrl = therm && reach ? Math.max(-tcap * reach, Math.min(tcap * reach, -LS.thermalGainWPerK * reach * (air.temp[i] - s.setpointC))) : 0;
        ctrlW += ctrl;
        air.temp[i] += ((crewAt[i] * LS.heatPerCrewW + Math.max(0, spread) * sh + (local ? local[i] : 0) + hull + ctrl) * dt) / C[i];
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
      for (let i = 0; i < N; i++) { if (!share[i]) continue; o2 += air.o2[i]; co2 += air.co2[i]; n2 += air.n2[i]; heat += air.temp[i] * C[i]; cap += C[i]; }
      s.n = { o2, co2, n2 }; s.tempC = heat / cap; s.air = air;
      if (m18) s.out = { o2KgH: (o2Kg * 3600) / dt, co2KgH: (co2Kg * 3600) / dt, coldW }; // what the equipment actually did this step
    },
    worst(s) {
      const air = s.air!, w: ZonalWorst = { o2: Infinity, co2: -Infinity, total: Infinity, temp: 22.5, tox: 0, where: { o2: "", co2: "", pressure: "", temp: "", tox: "" } };
      for (let i = 0; i < N; i++) {
        if (isIsolated(air, net, i) || !share[i]) continue; // sealed-off rooms are reported separately (rooms table), not as habitable space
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
