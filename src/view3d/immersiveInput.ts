import { airFlows, habitatFor, MISSION, missionMarkers, roomStates, type Mission } from "../mission/mission";
import { batteryCapacity, generationKW, pressures, type Environment, type Habitat, type LsState } from "../sim/lifeSupport";
import type { CrewInput, ImmersiveData } from "./immersiveScene";

// What the immersive 3D layer shows (M16, pure): built from the open mission (M13–M15) or, without one, from
// the life-support sandbox (M12). The 3D view adds the layout, the sun and the wall height.
export type ImmersiveInput = Omit<ImmersiveData, "scenario" | "ls" | "wallHeight" | "sunDir"> & { spatial: boolean; inMission: boolean };

export function missionImmersive(m: Mission): ImmersiveInput | null {
  const ls = m.state.ls;
  if (!ls) return null;
  const h = habitatFor(m), s = m.state, markers = missionMarkers(m), rooms = roomStates(m), spatial = !!m.ops?.spatial;
  const crew: CrewInput[] = markers.filter((k) => k.kind === "crew" && k.crew).map((k) => ({ ...k.crew!, health: k.health ?? 100, floorId: k.floorId, x: k.x, y: k.y }));
  const fireM = markers.find((k) => k.kind === "fire"), breachM = markers.find((k) => k.kind === "breach");
  const breachRoom = spatial && ls.air?.breachAt != null ? rooms[ls.air.breachAt] : null;
  return {
    spatial, inMission: true,
    generationKW: generationKW(ls, h, m.destination), batteryFrac: ls.batteryKWh / batteryCapacity(h, m.destination),
    // Progress of each repair: crew-hours done (M14+) or elapsed of the fixed time (M13).
    repairs: s.repairs.map((r) => ({ target: r.target, progress: r.workH ? Math.min(1, (r.doneH ?? 0) / r.workH) : Math.max(0, Math.min(1, 1 - (r.doneAt - s.t) / (MISSION.repairH[r.target] * 3600))) })),
    rooms: rooms.length ? rooms.map((r) => ({ zoneId: r.zoneId, floorId: r.floorId, values: r.values, isolated: r.isolated, status: r.status })) : null,
    flows: airFlows(m), crew,
    fire: s.fire?.active && fireM ? { zoneId: s.fire.zoneId, floorId: fireM.floorId, x: fireM.x, y: fireM.y } : null,
    breach: ls.events.breach && breachM ? { floorId: breachM.floorId, x: breachM.x, y: breachM.y, kPa: breachRoom ? breachRoom.values.total : pressures(ls, h).total } : null,
    smokeFallback: !spatial && s.fire?.active ? s.fire.zoneId : null,
  };
}
export function sandboxImmersive(ls: LsState, h: Habitat, env: Environment): ImmersiveInput {
  return { spatial: false, inMission: false, generationKW: generationKW(ls, h, env), batteryFrac: ls.batteryKWh / batteryCapacity(h, env), repairs: [], rooms: null, flows: [], crew: [], fire: null, breach: null, smokeFallback: null };
}
