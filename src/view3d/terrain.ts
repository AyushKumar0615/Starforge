import { prng } from "../optimize/prng";
import type { Surroundings } from "./environment";

// TERRAIN AND SKY (M12, pure). Deterministic, illustrative: a flat pad under the habitat, rolling ground beyond
// it, bowl craters with raised rims on the Moon, long dunes on Mars; no terrain in orbit. Heights in metres,
// x/z in scene metres around the habitat centre. Not a survey of any real site.

export type Crater = { x: number; z: number; r: number; depth: number };
export function craters(seed: number, extent: number, pad: number, count = 18): Crater[] {
  const rnd = prng(seed), out: Crater[] = [];
  for (let i = 0; i < count * 4 && out.length < count; i++) {
    const a = rnd() * Math.PI * 2, d = pad * 1.6 + rnd() * (extent - pad * 1.6), r = 2 + rnd() * extent * 0.08;
    const c = { x: Math.cos(a) * d, z: Math.sin(a) * d, r, depth: r * (0.15 + rnd() * 0.1) };
    if (Math.hypot(c.x, c.z) - c.r > pad * 1.3) out.push(c);
  }
  return out;
}

export function terrainHeight(kind: Surroundings, x: number, z: number, pad: number, list: Crater[] = []): number {
  if (kind === "orbit") return 0;
  const d = Math.hypot(x, z);
  const blend = Math.min(1, Math.max(0, (d - pad) / (pad * 0.6))); // 0 on the pad, 1 beyond its apron
  if (blend === 0) return 0;
  let h = kind === "earth"
    ? 0.8 * Math.sin(x * 0.03 + 0.4) * Math.cos(z * 0.025) + 0.3 * Math.sin(x * 0.11 - z * 0.07) // gentle grassland (M16)
    : kind === "mars"
    ? 1.2 * Math.sin(x * 0.07 + z * 0.02) + 0.5 * Math.sin(x * 0.19 - z * 0.11) + 0.25 * Math.sin(z * 0.37)
    : 0.6 * Math.sin(x * 0.05 + 1.3) * Math.cos(z * 0.045) + 0.25 * Math.sin(x * 0.21 + z * 0.17);
  for (const c of list) {
    const q = Math.hypot(x - c.x, z - c.z) / c.r;
    if (q < 1) h -= c.depth * (1 - q * q); // bowl
    else if (q < 1.4) h += c.depth * 0.35 * Math.sin(((q - 1) / 0.4) * Math.PI); // rim
  }
  return h * blend;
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
export type Rock = { x: number; z: number; s: number; flat: number; ry: number };
export const ROCK_COUNT: Record<Surroundings, number> = { lunar: 260, mars: 300, earth: 70, orbit: 0 };
export function rocks(kind: Surroundings, seed: number, extent: number, pad: number, list: Crater[] = []): Rock[] {
  const rnd = prng(seed), out: Rock[] = [];
  for (let i = 0; i < ROCK_COUNT[kind] * 3 && out.length < ROCK_COUNT[kind]; i++) {
    const a = rnd() * Math.PI * 2, d = pad * 1.15 + Math.pow(rnd(), 0.7) * (extent - pad * 1.15), x = Math.cos(a) * d, z = Math.sin(a) * d;
    if (list.some((c) => Math.hypot(x - c.x, z - c.z) < c.r * 0.8)) continue; // not in crater floors
    out.push({ x, z, s: (0.12 + rnd() * rnd() * 0.9) * (1 + d / extent), flat: 0.45 + rnd() * 0.4, ry: rnd() * Math.PI * 2 });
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
