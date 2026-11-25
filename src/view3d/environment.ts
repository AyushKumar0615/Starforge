import { prng } from "../optimize/prng";

// LIGHTING AND SURROUNDINGS (M10, pure). Presentation presets only; they never change any check.
// Lighting: day (sun + sky), night (interior light panels and the astronaut's helmet lamp), emergency (dim red
// interior, bright exit signs and evacuation routes). Surroundings: lunar or Martian ground with a sky, or
// orbit (no ground, engineering grid, stars). Colours are illustrative, not photometric data.

export type Lighting = "day" | "night" | "emergency";
export type Surroundings = "lunar" | "mars" | "orbit" | "earth";
export const LIGHTING_LABEL: Record<Lighting, string> = { day: "Day", night: "Night", emergency: "Emergency" };
export const SURROUNDINGS_LABEL: Record<Surroundings, string> = { lunar: "Lunar surface", mars: "Mars surface", orbit: "Orbit", earth: "Earth analog site" };

export type LightingSpec = { sun: number; sunColor: string; hemi: number; sky: string; ground: string; env: number; exposure: number; panel: string; exit: string; route: string; lamp: number };
export const LIGHTING: Record<Lighting, LightingSpec> = {
  day: { sun: 2.2, sunColor: "#fff4e0", hemi: 0.9, sky: "#dfe8ff", ground: "#1a2235", env: 0.45, exposure: 1.0, panel: "#ffffff", exit: "#ffffff", route: "#46c6ff", lamp: 0 },
  night: { sun: 0, sunColor: "#9fb3d1", hemi: 0.25, sky: "#7f9bd1", ground: "#0b1220", env: 0.18, exposure: 1.15, panel: "#ffffff", exit: "#ffffff", route: "#46c6ff", lamp: 6 },
  emergency: { sun: 0, sunColor: "#ff6b6b", hemi: 0.3, sky: "#ff8080", ground: "#200808", env: 0.1, exposure: 1.1, panel: "#ff4d4d", exit: "#7dffb0", route: "#7dffb0", lamp: 6 },
};

export type SurroundingsSpec = { background: string; ground: string | null; groundVariation: number; grid: boolean; stars: boolean; fog: string };
export const SURROUNDINGS: Record<Surroundings, SurroundingsSpec> = {
  lunar: { background: "#05070c", ground: "#5f6267", groundVariation: 0.18, grid: false, stars: true, fog: "#05070c" },
  mars: { background: "#3b2418", ground: "#8a4f30", groundVariation: 0.2, grid: false, stars: false, fog: "#5a3420" },
  orbit: { background: "#0b1220", ground: null, groundVariation: 0, grid: true, stars: true, fog: "#0b1220" },
  earth: { background: "#9cc3e6", ground: "#6f7d4c", groundVariation: 0.25, grid: false, stars: false, fog: "#cfe2f3" }, // M16: analog test site (haze = the sky's horizon colour)
};

// Deterministic star directions on a sphere of `radius` (same sky every time).
export function starPositions(count: number, radius: number, seed = 7): Float32Array {
  const rnd = prng(seed), out = new Float32Array(count * 3);
  for (let i = 0; i < count; i++) {
    const u = rnd() * 2 - 1, t = rnd() * Math.PI * 2, r = Math.sqrt(1 - u * u);
    out.set([radius * r * Math.cos(t), radius * Math.abs(u), radius * r * Math.sin(t)], i * 3); // upper hemisphere
  }
  return out;
}

// Per-vertex brightness factors for the ground (subtle, deterministic regolith variation), one per vertex.
export function groundShades(count: number, variation: number, seed = 11): Float32Array {
  const rnd = prng(seed), out = new Float32Array(count);
  for (let i = 0; i < count; i++) out[i] = 1 - variation / 2 + rnd() * variation;
  return out;
}

// STAR FIELD (M17): per-star colour and brightness (blue-white to orange, mostly faint), plus a denser band of
// faint stars along a tilted great circle (the Milky Way). Deterministic, illustrative.
export function starColours(count: number, seed = 13): Float32Array {
  const rnd = prng(seed), out = new Float32Array(count * 3);
  const tints = [[0.75, 0.85, 1], [1, 1, 1], [1, 0.95, 0.85], [1, 0.82, 0.62]];
  for (let i = 0; i < count; i++) { const t = tints[Math.floor(rnd() * tints.length)], b = 0.25 + 0.75 * rnd() ** 3; out.set([t[0] * b, t[1] * b, t[2] * b], i * 3); }
  return out;
}
export function milkyWay(count: number, radius: number, seed = 17): Float32Array {
  const rnd = prng(seed), out = new Float32Array(count * 3), tilt = 1.1;
  for (let i = 0; i < count; i++) {
    const t = rnd() * Math.PI * 2, spread = (rnd() + rnd() + rnd() - 1.5) * 0.18; // ≈ gaussian width around the band
    const x = Math.cos(t), y0 = Math.sin(t) * Math.cos(tilt), z0 = Math.sin(t) * Math.sin(tilt);
    const v = [x, y0 + spread, z0 + spread * 0.5], n = Math.hypot(v[0], v[1], v[2]);
    out.set([(radius * v[0]) / n, (radius * Math.abs(v[1])) / n, (radius * v[2]) / n], i * 3);
  }
  return out;
}
