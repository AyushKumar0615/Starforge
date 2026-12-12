import type { Vec3 } from "./coords";
import type { Collider } from "./structure";

// WALKTHROUGH (advanced 3D). Pure first-person movement on the floor plane with collision against the
// architecture's colliders (walls, frames, hull, furniture). Door openings have no collider, so doorways
// are walkable. yaw 0 looks towards −Z (2D "up"); positive yaw turns left (anticlockwise seen from above).

export type Walker = { x: number; z: number; yaw: number; pitch: number };
export type WalkInput = { forward: number; right: number }; // each −1, 0 or 1
export const WALK = { radius: 0.25, eye: 1.6, speed: 1.4, maxPitch: 1.4, sensitivity: 0.0025 };

const hits = (x: number, z: number, r: number, c: Collider) => {
  const dx = x - Math.min(Math.max(x, c.minX), c.maxX), dz = z - Math.min(Math.max(z, c.minZ), c.maxZ);
  return dx * dx + dz * dz < r * r - 1e-12;
};

export function forwardVector(yaw: number) { return { x: -Math.sin(yaw), z: -Math.cos(yaw) }; }

// Moves the walker by input × speed × dt, one axis at a time so it slides along walls. A move is refused
// only if it enters a collider the walker was not already touching (so it can always back out of one).
export function stepWalker(w: Walker, input: WalkInput, dt: number, speed: number, colliders: Collider[], bounds: Collider, radius = WALK.radius): Walker {
  const f = forwardVector(w.yaw), r = { x: Math.cos(w.yaw), z: -Math.sin(w.yaw) };
  const mx = f.x * input.forward + r.x * input.right, mz = f.z * input.forward + r.z * input.right;
  const len = Math.hypot(mx, mz);
  if (len < 1e-9 || dt <= 0) return w;
  return moveBy(w, (mx / len) * speed * dt, (mz / len) * speed * dt, colliders, bounds, radius);
}

// Moves by (mx, mz) metres in scene X/Z, one axis at a time so it slides along walls, in sub-steps so it cannot
// tunnel through thin walls. A move is refused only if it enters a collider the walker was not already touching.
export function moveBy<T extends { x: number; z: number }>(w: T, mx: number, mz: number, colliders: Collider[], bounds: Collider, radius = WALK.radius): T {
  if (Math.hypot(mx, mz) < 1e-12) return w;
  const steps = Math.max(1, Math.ceil(Math.hypot(mx, mz) / (radius / 2)));
  let { x, z } = w;
  const blocked = (nx: number, nz: number) => (bounds.circle && Math.hypot(nx - bounds.circle.x, nz - bounds.circle.z) > bounds.circle.radius - radius) || colliders.some((c) => hits(nx, nz, radius, c) && !hits(x, z, radius, c));
  for (let i = 0; i < steps; i++) {
    const nx = Math.min(Math.max(x + mx / steps, bounds.minX + radius), bounds.maxX - radius);
    if (!blocked(nx, z)) x = nx;
    const nz = Math.min(Math.max(z + mz / steps, bounds.minZ + radius), bounds.maxZ - radius);
    if (!blocked(x, nz)) z = nz;
  }
  return { ...w, x, z };
}

export function look(w: Walker, dx: number, dy: number, sensitivity = WALK.sensitivity): Walker {
  return { ...w, yaw: w.yaw - dx * sensitivity, pitch: Math.min(Math.max(w.pitch - dy * sensitivity, -WALK.maxPitch), WALK.maxPitch) };
}

// Route following ("walk the evacuation route"): the pose at distance d along a 3D polyline in scene
// coordinates (stairs between storeys included), facing along the current segment (keeping the last
// heading on purely vertical segments). Returns done = true at (or past) the end.
export function routePose(points: Vec3[], d: number): { x: number; y: number; z: number; yaw: number; done: boolean } {
  if (points.length === 0) return { x: 0, y: 0, z: 0, yaw: 0, done: true };
  let left = Math.max(d, 0), yaw = 0;
  for (let i = 0; i + 1 < points.length; i++) {
    const a = points[i], b = points[i + 1], seg = Math.hypot(b.x - a.x, b.y - a.y, b.z - a.z);
    if (seg < 1e-9) continue;
    if (Math.hypot(b.x - a.x, b.z - a.z) > 1e-9) yaw = Math.atan2(-(b.x - a.x), -(b.z - a.z));
    if (left <= seg) { const t = left / seg; return { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t, z: a.z + (b.z - a.z) * t, yaw, done: false }; }
    left -= seg;
    if (i + 2 === points.length) return { x: b.x, y: b.y, z: b.z, yaw, done: true };
  }
  const last = points[points.length - 1];
  return { x: last.x, y: last.y, z: last.z, yaw, done: true };
}
