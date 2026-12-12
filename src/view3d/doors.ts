import type { Collider, DoorLeaf } from "./structure";

// FUNCTIONAL DOORS (M10, pure). Sliding leaves animate between closed (0) and open (1).
// Modes: "auto" opens a door when the astronaut is within reach and keeps all doors open when nobody is
// walking (so the overview still shows into every room); "open" and "closed" hold every door.
// A per-door override (toggled with E) holds that door open or closed regardless of the mode.
// Doors are visual and walkthrough-only: they never change any check or evacuation route.

export type DoorMode = "auto" | "open" | "closed";
export const DOOR = { reach: 1.6, speed: 1.6, passable: 0.85 }; // m, open fraction per second, fraction a walker fits through

export const leafKey = (floorId: string, d: DoorLeaf) => `${floorId}:${d.zoneId}${d.id ? ":" + d.id : ""}`;
const centre = (d: DoorLeaf) => ({ x: d.box.centre.x, z: d.box.centre.z });

// Target openness for one leaf. `walker` is the astronaut's position on this storey (null = not walking here).
export function doorTarget(d: DoorLeaf, walker: { x: number; z: number } | null, mode: DoorMode, override?: "open" | "closed"): 0 | 1 {
  if (d.locked) return 0; // a locked door (M11) stays shut, whatever the mode
  if (override) return override === "open" ? 1 : 0;
  if (mode !== "auto") return mode === "open" ? 1 : 0;
  if (!walker) return 1;
  const c = centre(d);
  return Math.hypot(walker.x - c.x, walker.z - c.z) <= DOOR.reach ? 1 : 0;
}

// M17: in automatic mode a door also opens for crew figures near it, but only while the astronaut walks on this
// storey (with nobody walking, every door is already open in the overview). Locks, overrides and fixed modes win.
export function doorTargetWith(d: DoorLeaf, walker: { x: number; z: number } | null, crew: { x: number; z: number }[], mode: DoorMode, override?: "open" | "closed"): 0 | 1 {
  const own = doorTarget(d, walker, mode, override);
  if (own || !walker) return own;
  return crew.some((c) => doorTarget(d, c, mode, override) === 1) ? 1 : 0;
}

// Moves openness towards the target at DOOR.speed per second.
export function stepDoor(open: number, target: number, dt: number): number {
  const d = DOOR.speed * dt;
  return target > open ? Math.min(target, open + d) : Math.max(target, open - d);
}

// Leaf centre offset (scene X/Z) for an openness.
export const leafOffset = (d: DoorLeaf, open: number) => ({ x: d.slide.x * d.travel * open, z: d.slide.z * d.travel * open });

// A leaf that is not open far enough blocks the walkthrough (its closed footprint is a collider).
export function doorColliders(leaves: DoorLeaf[], openness: (d: DoorLeaf) => number): Collider[] {
  return leaves.filter((d) => openness(d) < DOOR.passable).map((d) => ({ minX: d.box.centre.x - d.box.size.x / 2, maxX: d.box.centre.x + d.box.size.x / 2, minZ: d.box.centre.z - d.box.size.z / 2, maxZ: d.box.centre.z + d.box.size.z / 2 }));
}

// The door nearest to a point within reach (for the E key), or null.
export function nearestDoor(leaves: DoorLeaf[], p: { x: number; z: number }, reach = DOOR.reach): DoorLeaf | null {
  let best: DoorLeaf | null = null, bd = reach;
  for (const d of leaves) { const c = centre(d), dist = Math.hypot(p.x - c.x, p.z - c.z); if (dist <= bd) { bd = dist; best = d; } }
  return best;
}
