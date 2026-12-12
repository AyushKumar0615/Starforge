// SUN AND EARTH FROM A LUNAR SOUTH-POLE SITE (M26, pure geometry). Directions are returned in the terrain tile's
// grid frame (azimuth 0 = grid north/+y, clockwise) so they can be compared with the tile horizon.
// Simplifications, stated in the panel: the Sun's declination on the Moon stays within ±1.54° (lunar axial tilt);
// Earth's optical libration moves the sub-Earth point within ±6.7° latitude and ±7.9° longitude (extremes used);
// Earth's topocentric parallax is included (mean distance 384 400 km). No ephemeris dates.

const D2R = Math.PI / 180, R2D = 180 / Math.PI;
export type SkyPoint = { azDeg: number; elevDeg: number };
type V3 = [number, number, number];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const unit = (latDeg: number, lonDeg: number): V3 => [Math.cos(latDeg * D2R) * Math.cos(lonDeg * D2R), Math.cos(latDeg * D2R) * Math.sin(lonDeg * D2R), Math.sin(latDeg * D2R)];

function frame(latDeg: number, lonDeg: number) {
  const la = latDeg * D2R, lo = lonDeg * D2R;
  const up: V3 = unit(latDeg, lonDeg), east: V3 = [-Math.sin(lo), Math.cos(lo), 0], north: V3 = [-Math.sin(la) * Math.cos(lo), -Math.sin(la) * Math.sin(lo), Math.cos(la)];
  // In south polar stereographic (x = ρ sin λ, y = ρ cos λ): local north points away from the pole, east along +λ.
  const northGrid = [Math.sin(lo), Math.cos(lo)], eastGrid = [Math.cos(lo), -Math.sin(lo)];
  return { up, east, north, northGrid, eastGrid };
}
function toSky(dir: V3, f: ReturnType<typeof frame>): SkyPoint {
  const z = dot(dir, f.up), e = dot(dir, f.east), n = dot(dir, f.north);
  const gx = e * f.eastGrid[0] + n * f.northGrid[0], gy = e * f.eastGrid[1] + n * f.northGrid[1];
  return { azDeg: ((Math.atan2(gx, gy) * R2D) + 360) % 360, elevDeg: Math.asin(Math.max(-1, Math.min(1, z))) * R2D };
}

export const SUN_DECLINATION_MAX = 1.54, LIBRATION_LAT = 6.7, LIBRATION_LON = 7.9;
// Sun positions over one lunar day (subsolar longitude swept 0–360°) at a fixed declination.
export function sunPath(latDeg: number, lonDeg: number, declinationDeg: number, steps = 72): SkyPoint[] {
  const f = frame(latDeg, lonDeg);
  return Array.from({ length: steps }, (_, k) => toSky(unit(declinationDeg, (k / steps) * 360), f));
}
// Earth positions at the libration extremes (and centre), with parallax.
export function earthPositions(latDeg: number, lonDeg: number, moonRadiusM = 1737400): SkyPoint[] {
  const f = frame(latDeg, lonDeg), D = 384_400_000, site = f.up.map((v) => v * moonRadiusM) as V3, out: SkyPoint[] = [];
  for (const bl of [-LIBRATION_LAT, 0, LIBRATION_LAT]) for (const bo of [-LIBRATION_LON, 0, LIBRATION_LON]) {
    const e = unit(bl, bo).map((v) => v * D) as V3, d: V3 = [e[0] - site[0], e[1] - site[1], e[2] - site[2]], m = Math.hypot(...d);
    out.push(toSky([d[0] / m, d[1] / m, d[2] / m], f));
  }
  return out;
}
// Share of sky points that clear a horizon profile (bins over 360°). Sun: its centre must be above the horizon.
export function shareAbove(points: SkyPoint[], hz: number[]): number {
  if (!points.length) return 0;
  const bins = hz.length;
  return points.filter((p) => p.elevDeg > hz[Math.round((p.azDeg / 360) * bins) % bins]).length / points.length;
}
