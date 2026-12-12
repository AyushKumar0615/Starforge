import { prng } from "../optimize/prng";
import type { Surroundings } from "./environment";

// TERRAIN AND SKY (M12, pure). Deterministic, illustrative: a flat pad under the habitat, rolling ground beyond
// it, bowl craters with raised rims on the Moon, long dunes on Mars; no terrain in orbit. Heights in metres,
// x/z in scene metres around the habitat centre. Not a survey of any real site.

export type Crater = { x: number; z: number; r: number; depth: number; stretch?: number; tilt?: number };
export function craters(seed: number, extent: number, pad: number, count = 18): Crater[] {
  const rnd = prng(seed), out: Crater[] = [];
  for (let i = 0; i < count * 4 && out.length < count; i++) {
    const a = rnd() * Math.PI * 2, d = pad * 1.1 + rnd() * Math.max(0, extent * 0.88 - pad * 1.1), r = 1.8 + rnd() ** 2 * extent * 0.12;
    const c = { x: Math.cos(a) * d, z: Math.sin(a) * d, r, depth: r * (0.13 + rnd() * 0.08), stretch: 0.85 + rnd() * 0.25, tilt: rnd() * Math.PI };
    if (d - c.r * 1.25 > pad && out.every((old) => Math.hypot(c.x - old.x, c.z - old.z) > (c.r + old.r) * 0.75)) out.push(c);
  }
  return out;
}

export function terrainHeight(kind: Surroundings, x: number, z: number, pad: number, list: Crater[] = []): number {
  if (kind === "orbit") return 0;
  const d = Math.hypot(x, z);
  const blend = Math.min(1, Math.max(0, (d - pad) / (pad * 0.6))); // 0 on the pad, 1 beyond its apron
  if (blend === 0) return 0;
  const apron = blend * blend * (3 - 2 * blend);
  let h = kind === "earth"
    ? 0.8 * Math.sin(x * 0.03 + 0.4) * Math.cos(z * 0.025) + 0.3 * Math.sin(x * 0.11 - z * 0.07) // gentle grassland (M16)
    : kind === "mars"
    ? 1.2 * Math.sin(x * 0.07 + z * 0.02) + 0.5 * Math.sin(x * 0.19 - z * 0.11) + 0.25 * Math.sin(z * 0.37)
    : 1.35 * Math.sin(x * 0.047 + 1.3) * Math.cos(z * 0.034) + 0.32 * Math.sin(x * 0.18 + z * 0.16)
      + 0.14 * Math.cos(z * 0.33 - x * 0.52) * Math.sin(x * 0.23 + z * 0.37);
  for (const c of list) {
    const dx = x - c.x, dz = z - c.z, angle = c.tilt ?? 0;
    const a = dx * Math.cos(angle) + dz * Math.sin(angle), b = dz * Math.cos(angle) - dx * Math.sin(angle);
    const q = Math.hypot(a, b / (c.stretch ?? 1)) / c.r;
    const rim = 1 + 0.045 * Math.sin(Math.atan2(b, a) * 5 + c.x);
    if (q < rim) h -= c.depth * (1 - (q / rim) ** 2) ** 1.2;
    else if (q < rim + 0.4) h += c.depth * 0.32 * Math.sin((q - rim) / 0.4 * Math.PI) ** 2;
  }
  return h * apron;
}

// Sky gradient (zenith → horizon) and where Earth sits in the sky (unit direction, angular size) per place.
export const SKY: Record<Surroundings, { zenith: string; horizon: string; earth: { dir: [number, number, number]; size: number } | null }> = {
  lunar: { zenith: "#000000", horizon: "#0a0d14", earth: { dir: [-0.45, 0.62, -0.64], size: 0.033 } }, // Earth ≈ 2° across from the Moon
  mars: { zenith: "#6b4a35", horizon: "#c9946b", earth: null }, // dusty butterscotch sky; Earth too small to show
  orbit: { zenith: "#000000", horizon: "#0b1220", earth: { dir: [0, -1, 0], size: 0.7 } }, // Earth fills the view below
  earth: { zenith: "#3d7cc9", horizon: "#cfe2f3", earth: null }, // M16: blue daytime sky (darkens at night)
};

// ROCKS (M17): deterministic boulder field beyond the pad (none in orbit), denser on the Moon and Mars than at
// the Earth site; scale grows with distance so the near field stays walkable-looking. Not a survey.
export type Rock = { x: number; z: number; s: number; flat: number; ry: number; stretch: number; tone: number; tilt: number };
export const ROCK_COUNT: Record<Surroundings, number> = { lunar: 260, mars: 300, earth: 70, orbit: 0 };
export function rocks(kind: Surroundings, seed: number, extent: number, pad: number, list: Crater[] = []): Rock[] {
  const rnd = prng(seed), out: Rock[] = [];
  for (let i = 0; i < ROCK_COUNT[kind] * 3 && out.length < ROCK_COUNT[kind]; i++) {
    const a = rnd() * Math.PI * 2, d = pad * 1.15 + Math.pow(rnd(), 0.7) * (extent - pad * 1.15), x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (list.some((c) => Math.hypot(x - c.x, z - c.z) < c.r * 0.8)) continue; // not in crater floors
    const ejecta = list.some((c) => Math.abs(Math.hypot(x - c.x, z - c.z) - c.r * 1.4) < c.r * 0.6);
    const patch = 0.62 + 0.22 * Math.sin(x * 0.25 + z * 0.16) + 0.13 * Math.cos(z * 0.31 - x * 0.12);
    if (kind === "lunar" && !ejecta && rnd() > patch) continue;
    const s = (0.07 + rnd() ** 3 * (ejecta ? 1.45 : 0.95)) * (1 + d / extent * 0.6);
    out.push({ x, z, s, flat: 0.35 + rnd() * 0.52, ry: rnd() * Math.PI * 2, stretch: 0.68 + rnd() * 0.76, tone: 0.63 + rnd() * 0.34, tilt: (rnd() - 0.5) * 0.9 });
  }
  return out;
}
// Natural satellites in the sky (illustrative sizes, exaggerated ≈ 2.5× like the Earth from the Moon): the Moon
// from the Earth site, Phobos from Mars.
export const MOONS: Record<Surroundings, { dir: [number, number, number]; size: number; color: string; squash: number } | null> = {
  earth: { dir: [0.55, 0.42, -0.6], size: 0.012, color: "#d9d6cf", squash: 1 },
  mars: { dir: [-0.6, 0.35, 0.55], size: 0.006, color: "#8a7a6a", squash: 0.75 },
  lunar: null, orbit: null,
};
