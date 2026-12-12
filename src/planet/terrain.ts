// REAL LUNAR TERRAIN (M26, pure). Decodes the bundled LOLA south-pole tiles (public/terrain, prepared by
// scripts/terrain/prepare_lola_sites.py from Barker et al. 2026, USGS ARD, CC0) and answers terrain questions.
// Grid convention: cell (i, j) = row i from the grid-north (+y) edge, column j from the west (-x) edge; local
// coordinates (x, y) in metres from the tile's top-left corner, x east (+column), y SOUTH (+row).

export type SiteMeta = {
  id: string; name: string; usgsId: string; file: string; n: number; cellM: number; minHeightM: number; heightStepM: number; slopeStepDeg: number;
  gridTopLeftM: [number, number]; centre: { lat: number; lon: number }; shareUnder5deg: number; reliefM: number;
  wide?: { file: string; n: number; cellM: number; minHeightM: number; heightStepM: number; gridTopLeftM: [number, number] }; // whole USGS model at 80 m, for horizons
};
export type SitesFile = { source: string; licence: string; radiusM: number; projection: string; prepared: string; sites: SiteMeta[] };
// `wide`: coarse context around the tile; (ox, oy) = position of the tile's top-left corner inside it (m east, m south).
export type Wide = { n: number; cell: number; h: Float32Array; ox: number; oy: number };
export type Terrain = { meta: SiteMeta; n: number; cell: number; h: Float32Array; slope: Float32Array; wide?: Wide };

export function decodeWide(meta: SiteMeta, buf: ArrayBuffer): Wide {
  const w = meta.wide;
  if (!w) throw new Error(`${meta.id}: no wide model`);
  if (buf.byteLength !== w.n * w.n * 2) throw new Error(`${meta.id}: expected ${w.n * w.n * 2} wide bytes, got ${buf.byteLength}`);
  const dv = new DataView(buf), h = new Float32Array(w.n * w.n);
  for (let k = 0; k < h.length; k++) h[k] = w.minHeightM + dv.getUint16(k * 2, true) * w.heightStepM;
  return { n: w.n, cell: w.cellM, h, ox: meta.gridTopLeftM[0] - w.gridTopLeftM[0], oy: w.gridTopLeftM[1] - meta.gridTopLeftM[1] };
}
function wideHeight(w: Wide, x: number, y: number): number | null { // tile-local metres
  const fx = (x + w.ox) / w.cell - 0.5, fy = (y + w.oy) / w.cell - 0.5, j = Math.floor(fx), i = Math.floor(fy);
  if (j < 0 || i < 0 || j + 1 >= w.n || i + 1 >= w.n) return null;
  const dj = fx - j, di = fy - i, at = (a: number, b: number) => w.h[a * w.n + b];
  return (at(i, j) * (1 - dj) + at(i, j + 1) * dj) * (1 - di) + (at(i + 1, j) * (1 - dj) + at(i + 1, j + 1) * dj) * di;
}

export function decodeTerrain(meta: SiteMeta, buf: ArrayBuffer): Terrain {
  const n = meta.n, cells = n * n;
  if (buf.byteLength !== cells * 3) throw new Error(`${meta.id}: expected ${cells * 3} bytes, got ${buf.byteLength}`);
  const dv = new DataView(buf), h = new Float32Array(cells), slope = new Float32Array(cells);
  for (let k = 0; k < cells; k++) h[k] = meta.minHeightM + dv.getUint16(k * 2, true) * meta.heightStepM;
  const s8 = new Uint8Array(buf, cells * 2, cells);
  for (let k = 0; k < cells; k++) slope[k] = s8[k] * meta.slopeStepDeg;
  return { meta, n, cell: meta.cellM, h, slope };
}

const clampI = (t: Terrain, i: number) => Math.max(0, Math.min(t.n - 1, i));
export const heightCell = (t: Terrain, i: number, j: number) => t.h[clampI(t, i) * t.n + clampI(t, j)];
// Bilinear height at local (x east, y south) metres; cell centres at (j + 0.5, i + 0.5) × cell.
export function heightAt(t: Terrain, x: number, y: number): number {
  const fj = x / t.cell - 0.5, fi = y / t.cell - 0.5, j = Math.floor(fj), i = Math.floor(fi), dj = fj - j, di = fi - i;
  return (heightCell(t, i, j) * (1 - dj) + heightCell(t, i, j + 1) * dj) * (1 - di) + (heightCell(t, i + 1, j) * (1 - dj) + heightCell(t, i + 1, j + 1) * dj) * di;
}
// Slope (degrees) from the heights by Horn's method — used to cross-check the USGS slope layer.
export function hornSlope(t: Terrain, i: number, j: number): number {
  const z = (di: number, dj: number) => heightCell(t, i + di, j + dj);
  const dzdx = ((z(-1, 1) + 2 * z(0, 1) + z(1, 1)) - (z(-1, -1) + 2 * z(0, -1) + z(1, -1))) / (8 * t.cell);
  const dzdy = ((z(1, -1) + 2 * z(1, 0) + z(1, 1)) - (z(-1, -1) + 2 * z(-1, 0) + z(-1, 1))) / (8 * t.cell);
  return (Math.atan(Math.hypot(dzdx, dzdy)) * 180) / Math.PI;
}

// Footprint statistics for a habitat pad centred at (cx, cy), size w × l plus an apron, axis-aligned with the grid.
export type PadStats = {
  cx: number; cy: number; w: number; l: number; cells: number;
  meanSlopeDeg: number; maxSlopeDeg: number; reliefM: number; roughnessM: number; levelM: number;
  cutM3: number; fillM3: number; insideTile: boolean;
};
export function padStats(t: Terrain, cx: number, cy: number, w: number, l: number): PadStats {
  const c = t.cell, j0 = Math.floor((cx - w / 2) / c), j1 = Math.ceil((cx + w / 2) / c) - 1, i0 = Math.floor((cy - l / 2) / c), i1 = Math.ceil((cy + l / 2) / c) - 1;
  const insideTile = j0 >= 0 && i0 >= 0 && j1 < t.n && i1 < t.n;
  const hs: number[] = [], xs: number[] = [], ys: number[] = [];
  let sum = 0, mx = 0, sMean = 0;
  for (let i = Math.max(0, i0); i <= Math.min(t.n - 1, i1); i++) for (let j = Math.max(0, j0); j <= Math.min(t.n - 1, j1); j++) {
    const v = t.h[i * t.n + j], s = t.slope[i * t.n + j];
    hs.push(v); xs.push((j + 0.5) * c - cx); ys.push((i + 0.5) * c - cy); sum += v; sMean += s; mx = Math.max(mx, s);
  }
  const k = hs.length || 1, level = sum / k;
  // Least-squares plane h = a + b x + d y (x, y centred) → roughness = RMS residual.
  let sxx = 0, syy = 0, sxy = 0, sxh = 0, syh = 0;
  for (let q = 0; q < hs.length; q++) { const dh = hs[q] - level; sxx += xs[q] ** 2; syy += ys[q] ** 2; sxy += xs[q] * ys[q]; sxh += xs[q] * dh; syh += ys[q] * dh; }
  const det = sxx * syy - sxy * sxy, b = det ? (sxh * syy - syh * sxy) / det : 0, d = det ? (syh * sxx - sxh * sxy) / det : 0;
  let rss = 0, cut = 0, fill = 0;
  for (let q = 0; q < hs.length; q++) { const r = hs[q] - level - b * xs[q] - d * ys[q]; rss += r * r; const dz = hs[q] - level; if (dz > 0) cut += dz; else fill -= dz; }
  const r2 = (v: number, p = 2) => Math.round(v * 10 ** p) / 10 ** p;
  return { cx, cy, w, l, cells: hs.length, meanSlopeDeg: r2(sMean / k, 1), maxSlopeDeg: r2(mx, 1), reliefM: r2(hs.length ? Math.max(...hs) - Math.min(...hs) : 0, 1),
    roughnessM: r2(Math.sqrt(rss / k)), levelM: r2(level, 1), cutM3: Math.round(cut * c * c), fillM3: Math.round(fill * c * c), insideTile };
}

export type Constraints = { maxSlopeDeg: number; maxReliefM: number; apronM: number };
export const DEFAULT_CONSTRAINTS: Constraints = { maxSlopeDeg: 5, maxReliefM: 3, apronM: 10 };
export const meetsConstraints = (p: PadStats, c: Constraints) => p.insideTile && p.maxSlopeDeg <= c.maxSlopeDeg && p.reliefM <= c.maxReliefM;
export const shareUnder = (t: Terrain, maxSlopeDeg: number) => { let k = 0; for (const s of t.slope) if (s <= maxSlopeDeg) k++; return k / t.slope.length; };

// Candidate pads: centres on a step grid, kept when they meet the constraints, ranked by earthwork (cut + fill),
// then mean slope; non-overlapping. User-defined constraints decide what counts as suitable.
export function findPads(t: Terrain, w: number, l: number, c: Constraints, count = 5, stepM = 40): PadStats[] {
  const W = w + 2 * c.apronM, L = l + 2 * c.apronM, size = t.n * t.cell, out: PadStats[] = [];
  const all: PadStats[] = [];
  for (let cy = L / 2; cy <= size - L / 2; cy += stepM) for (let cx = W / 2; cx <= size - W / 2; cx += stepM) {
    const p = padStats(t, cx, cy, W, L);
    if (meetsConstraints(p, c)) all.push(p);
  }
  all.sort((a, b) => a.cutM3 + a.fillM3 - (b.cutM3 + b.fillM3) || a.meanSlopeDeg - b.meanSlopeDeg || a.cy - b.cy || a.cx - b.cx);
  for (const p of all) {
    if (out.every((q) => Math.abs(q.cx - p.cx) >= (W + q.w) / 2 || Math.abs(q.cy - p.cy) >= (L + q.l) / 2)) out.push(p);
    if (out.length >= count) break;
  }
  return out;
}

// Local horizon (degrees above the horizontal) in `bins` grid azimuths (0 = grid north/+y, clockwise), from an
// eye `eyeM` above the ground at (x, y), with the Moon's curvature: the 10 m tile first, then the 80 m wide model
// (when loaded) out to its edge, about 10 km. Ridges farther away are not seen.
export function horizon(t: Terrain, x: number, y: number, radiusM: number, bins = 72, eyeM = 2): number[] {
  const z0 = heightAt(t, x, y) + eyeM, size = t.n * t.cell, out: number[] = [];
  for (let b = 0; b < bins; b++) {
    const az = (b / bins) * 2 * Math.PI, dx = Math.sin(az), dy = -Math.cos(az); // grid north = −y (row 0)
    let best = -90;
    for (let d = t.cell; d < 1e6;) {
      const px = x + dx * d, py = y + dy * d, inTile = px >= 0 && py >= 0 && px <= size && py <= size;
      const hz = inTile ? heightAt(t, px, py) : t.wide ? wideHeight(t.wide, px, py) : null;
      if (hz === null) break;
      best = Math.max(best, (Math.atan2(hz - z0 - (d * d) / (2 * radiusM), d) * 180) / Math.PI);
      d += inTile ? t.cell : (t.wide?.cell ?? t.cell) / 2;
    }
    out.push(best);
  }
  return out;
}
export const horizonReachM = (t: Terrain) => t.wide ? Math.round((t.wide.n * t.wide.cell) / 2) : Math.round((t.n * t.cell) / 2);
