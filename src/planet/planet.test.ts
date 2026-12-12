import { describe, expect, it } from "vitest";
import sites from "../../public/terrain/sites.json";
import { earthPositions, shareAbove, sunPath } from "./sky";
import { decodeTerrain, DEFAULT_CONSTRAINTS, findPads, heightAt, hornSlope, horizon, padStats, shareUnder, type SiteMeta, type Terrain } from "./terrain";

const N = 64, CELL = 10;
const meta = (n = N): SiteMeta => ({ id: "t", name: "Test", usgsId: "T", file: "", n, cellM: CELL, minHeightM: 100, heightStepM: 0.05, slopeStepDeg: 0.25, gridTopLeftM: [0, 0], centre: { lat: -89.5, lon: 0 }, shareUnder5deg: 0, reliefM: 0 });
// Synthetic terrain from a height function of local (x east, y south) metres; slope layer from Horn.
function make(f: (x: number, y: number) => number): Terrain {
  const h = new Float32Array(N * N), slope = new Float32Array(N * N);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) h[i * N + j] = f((j + 0.5) * CELL, (i + 0.5) * CELL);
  const t: Terrain = { meta: meta(), n: N, cell: CELL, h, slope };
  for (let i = 1; i < N - 1; i++) for (let j = 1; j < N - 1; j++) slope[i * N + j] = hornSlope(t, i, j);
  for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) if (i === 0 || j === 0 || i === N - 1 || j === N - 1) slope[i * N + j] = slope[Math.min(N - 2, Math.max(1, i)) * N + Math.min(N - 2, Math.max(1, j))];
  return t;
}
const tan = (d: number) => Math.tan((d * Math.PI) / 180);

describe("M26 terrain decoding", () => {
  it("decodes heights and slopes from the tile format", () => {
    const n = 4, buf = new ArrayBuffer(n * n * 3), dv = new DataView(buf);
    for (let k = 0; k < n * n; k++) { dv.setUint16(k * 2, k * 20, true); new Uint8Array(buf)[n * n * 2 + k] = k; }
    const t = decodeTerrain(meta(n), buf);
    expect(t.h[5]).toBeCloseTo(100 + 5 * 20 * 0.05, 4);
    expect(t.slope[7]).toBeCloseTo(7 * 0.25, 6);
    expect(() => decodeTerrain(meta(n), new ArrayBuffer(10))).toThrow();
  });
  it("bundled site list has five CC0 sites with matching sizes", () => {
    expect(sites.licence).toBe("CC0-1.0");
    expect(sites.sites.length).toBe(5);
    for (const s of sites.sites) expect(s.wide?.n).toBeGreaterThan(100);
    for (const s of sites.sites) { expect(s.n).toBe(256); expect(s.centre.lat).toBeLessThan(-84); expect(s.centre.lat).toBeGreaterThan(-90); }
  });
});

describe("M26 terrain analysis", () => {
  const plane = make((x) => x * tan(3));
  it("Horn slope of a 3° plane is 3°", () => expect(hornSlope(plane, 10, 10)).toBeCloseTo(3, 3));
  it("bilinear height reproduces a plane", () => expect(heightAt(plane, 123, 77)).toBeCloseTo(123 * tan(3), 3));
  it("pad on a plane: zero roughness, relief = width × slope, balanced cut and fill", () => {
    const p = padStats(plane, 300, 300, 40, 20);
    expect(p.roughnessM).toBeLessThan(0.01);
    expect(p.reliefM).toBeCloseTo(30 * tan(3), 0); // cell centres span 30 m of the 40 m pad
    expect(Math.abs(p.cutM3 - p.fillM3)).toBeLessThan(5);
    expect(p.maxSlopeDeg).toBeCloseTo(3, 0);
  });
  it("finds pads only on the flat part and ranks the flattest first", () => {
    const t = make((x, y) => (x < 300 ? 0 : (x - 300) * tan(15)) + 0.2 * Math.sin(y / 30));
    const pads = findPads(t, 10, 10, DEFAULT_CONSTRAINTS, 3);
    expect(pads.length).toBeGreaterThan(0);
    for (const p of pads) { expect(p.cx + p.w / 2).toBeLessThanOrEqual(320); expect(p.maxSlopeDeg).toBeLessThanOrEqual(DEFAULT_CONSTRAINTS.maxSlopeDeg); }
    expect(shareUnder(t, 5)).toBeGreaterThan(0.4);
    expect(findPads(make((x) => x * tan(12)), 10, 10, DEFAULT_CONSTRAINTS).length).toBe(0);
  });
  it("horizon sees a far ridge only through the wide model", () => {
    const t = make(() => 0);
    const wn = 40, wc = 80, wh = new Float32Array(wn * wn);
    for (let i = 0; i < wn; i++) for (let j = 0; j < wn; j++) wh[i * wn + j] = i < 4 ? 400 : 0; // a 400 m ridge ~1.2 km north of the tile
    expect(horizon(t, 320, 320, 1737400, 4)[0]).toBeLessThan(0);
    const withWide = { ...t, wide: { n: wn, cell: wc, h: wh, ox: 1280, oy: 1280 } };
    expect(horizon(withWide, 320, 320, 1737400, 4)[0]).toBeGreaterThan(5);
  });
  it("horizon: flat ground dips slightly (curvature); a ridge to grid north raises it", () => {
    const flat = horizon(make(() => 0), 320, 320, 1737400, 8);
    for (const a of flat) expect(a).toBeLessThan(0);
    const ridge = horizon(make((_x, y) => (y < 100 ? 50 : 0)), 320, 500, 1737400, 8);
    expect(ridge[0]).toBeGreaterThan(5); // looking north towards the ridge
    expect(ridge[4]).toBeLessThan(0); // looking south
  });
});

describe("M26 sky geometry", () => {
  it("near the pole the Sun skims the horizon at about its declination", () => {
    const p = sunPath(-89.9, 0, -1.54, 36);
    for (const s of p) { expect(s.elevDeg).toBeGreaterThan(1.3); expect(s.elevDeg).toBeLessThan(1.7); }
    const winter = sunPath(-89.9, 0, 1.54, 36);
    for (const s of winter) expect(s.elevDeg).toBeLessThan(0);
  });
  it("the Sun goes once around the horizon in one lunar day", () => {
    const az = sunPath(-88, 40, 0, 8).map((s) => s.azDeg);
    expect(new Set(az.map((a) => Math.round(a / 45))).size).toBeGreaterThanOrEqual(7);
  });
  it("Earth stays low near the pole and is higher on the near-side limb", () => {
    const pole = earthPositions(-89.9, 0).map((p) => p.elevDeg);
    expect(Math.max(...pole)).toBeLessThan(8); expect(Math.min(...pole)).toBeGreaterThan(-8);
    const limb = earthPositions(-84, 0).map((p) => p.elevDeg), far = earthPositions(-84, 180).map((p) => p.elevDeg);
    expect(Math.max(...limb)).toBeGreaterThan(Math.max(...far));
  });
  it("shareAbove counts points over the horizon profile", () => {
    expect(shareAbove([{ azDeg: 0, elevDeg: 1 }, { azDeg: 180, elevDeg: 1 }], [0, 0, 5, 0])).toBe(0.5);
  });
});
