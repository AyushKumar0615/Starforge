import type { HabitatScenario } from "../domain/types";
import type { Vec3 } from "./coords";

export type PresetName = "plan" | "iso" | "front" | "side" | "fit" | "cinematic" | "inspect";
export type CameraPose = { position: Vec3; target: Vec3 };
export const PRESET_LABELS: Record<PresetName, string> = { plan: "Plan", iso: "Isometric", front: "Front", side: "Side", fit: "Fit", cinematic: "Overview", inspect: "Inspect" };

const norm = (v: Vec3): Vec3 => { const l = Math.hypot(v.x, v.y, v.z); return { x: v.x / l, y: v.y / l, z: v.z / l }; };

// Camera poses that frame the whole habitat for a perspective camera with vertical field of view `fovDeg`
// and viewport aspect (width / height). The target is the habitat centre at mid height.
export function cameraPreset(h: HabitatScenario["habitat"], name: PresetName, aspect = 16 / 9, fovDeg = 45, corners?: Vec3[]): CameraPose {
  const target: Vec3 = { x: 0, y: h.clearHeight / 2, z: 0 };
  const half = (fovDeg * Math.PI) / 360;
  const hHalf = Math.atan(Math.tan(half) * aspect); // horizontal half field of view
  if (name === "plan") {
    // Straight down; screen up = −Z = the 2D plan's top. Distance fits width and length.
    const d = Math.max(h.length / 2 / Math.tan(half), h.width / 2 / Math.tan(hHalf)) * 1.1 + h.clearHeight;
    return { position: { x: 0, y: d, z: 1e-3 }, target: { x: 0, y: 0, z: 0 } };
  }
  if (name === "cinematic" || name === "inspect") {
    const dir = norm({ x: name === "cinematic" ? 0.54 : 0.8, y: name === "cinematic" ? 0.49 : 0.38, z: 1 });
    const right = norm({ x: dir.z, y: 0, z: -dir.x });
    const up = { x: dir.y * right.z, y: dir.z * right.x - dir.x * right.z, z: -dir.y * right.x };
    const dot = (a: Vec3, b: Vec3) => a.x * b.x + a.y * b.y + a.z * b.z;
    let distance = 0;
    const points = corners ?? [-h.width / 2, h.width / 2].flatMap((x) =>
      [0, h.clearHeight].flatMap((y) => [-h.length / 2, h.length / 2].map((z) => ({ x, y, z }))));
    for (const p of points) {
      const corner = { ...p, y: p.y - target.y };
      distance = Math.max(distance, dot(corner, dir) + 1.09 * Math.max(Math.abs(dot(corner, right)) / Math.tan(hHalf), Math.abs(dot(corner, up)) / Math.tan(half)));
    }
    return { position: { x: dir.x * distance, y: target.y + dir.y * distance, z: dir.z * distance }, target };
  }
  const dir = norm(name === "front" ? { x: 0, y: 0.45, z: 1 } : name === "side" ? { x: 1, y: 0.45, z: 0 } : { x: 0.75, y: 0.8, z: 1 });
  // Fit the bounding sphere of the habitat box in both directions.
  const r = 0.5 * Math.hypot(h.width, h.length, h.clearHeight);
  const d = (r / Math.sin(Math.min(half, hHalf))) * 1.02;
  return { position: { x: target.x + dir.x * d, y: target.y + dir.y * d, z: target.z + dir.z * d }, target };
}
