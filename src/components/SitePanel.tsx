import { useEffect, useMemo, useRef, useState } from "react";
import type { HabitatScenario } from "../domain/types";
import { earthPositions, LIBRATION_LAT, shareAbove, SUN_DECLINATION_MAX, sunPath } from "../planet/sky";
import { DEFAULT_CONSTRAINTS, findPads, horizon, horizonReachM, meetsConstraints, padStats, shareUnder, type Constraints, type PadStats, type Terrain } from "../planet/terrain";
import { loadTerrain, projectFootprint, type Placement, type useSite } from "../planet/useSite";

// LUNAR SITE INTELLIGENCE (M26). Real LOLA terrain at five south-pole sites: suitability against the user's
// constraints, candidate pads, per-pad terrain statistics, a tile-only Sun/Earth horizon check, and placement of
// the habitat on the real terrain in 3D.
type Props = { site: ReturnType<typeof useSite>; project: HabitatScenario; onPlace: (p: Placement) => void };
const REGOLITH_T_PER_M3 = 1.5; // bulk density of disturbed regolith ≈ 1.5 g/cm³ (order of magnitude from Apollo-era measurements; varies 1.3–1.9)

type Eval = { pad: PadStats; sun: { summer: number; winter: number }; earth: number; hz: number[] };
function evaluate(t: Terrain, pad: PadStats, radiusM: number): Eval {
  const hz = horizon(t, pad.cx, pad.cy, radiusM, 72);
  const { lat, lon } = t.meta.centre;
  return { pad, hz, sun: { summer: shareAbove(sunPath(lat, lon, -SUN_DECLINATION_MAX), hz), winter: shareAbove(sunPath(lat, lon, SUN_DECLINATION_MAX), hz) }, earth: shareAbove(earthPositions(lat, lon), hz) };
}
const pct = (v: number) => `${Math.round(v * 100)} %`;

export function SitePanel({ site, project, onPlace }: Props) {
  const { sites, error, placement } = site;
  const [siteId, setSiteId] = useState<string>(placement?.siteId ?? "connecting-ridge");
  const [terrain, setTerrain] = useState<Terrain | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [c, setC] = useState<Constraints>(DEFAULT_CONSTRAINTS);
  const [chosen, setChosen] = useState<{ cx: number; cy: number } | null>(placement?.siteId === siteId ? { cx: placement.cx, cy: placement.cy } : null);
  const [compare, setCompare] = useState<{ id: string; name: string; share: number; pads: number; best: PadStats | null }[] | null>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const fp = projectFootprint(project), W = fp.w + 2 * c.apronM, L = fp.l + 2 * c.apronM;

  useEffect(() => {
    if (!sites) return;
    let live = true; setTerrain(null); setLoadError(null);
    loadTerrain(sites, siteId).then((t) => live && setTerrain(t), (e) => live && setLoadError(String(e?.message ?? e)));
    return () => { live = false; };
  }, [sites, siteId]);
  const pads = useMemo(() => terrain ? findPads(terrain, fp.w, fp.l, c, 5) : [], [terrain, fp.w, fp.l, c]);
  const radius = sites?.radiusM ?? 1737400;
  const current = useMemo(() => {
    if (!terrain) return null;
    const at = chosen ?? (pads[0] ? { cx: pads[0].cx, cy: pads[0].cy } : null);
    return at ? evaluate(terrain, padStats(terrain, at.cx, at.cy, W, L), radius) : null;
  }, [terrain, chosen, pads, W, L, radius]);

  // Map: hillshade + red where slope exceeds the limit + candidate pads.
  useEffect(() => {
    const cv = canvas.current;
    if (!cv || !terrain) return;
    const n = terrain.n, ctx = cv.getContext("2d");
    if (!ctx) return;
    const img = ctx.createImageData(n, n), h = terrain.h, cell = terrain.cell;
    const az = (315 * Math.PI) / 180, alt = (45 * Math.PI) / 180;
    for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
      const z = (di: number, dj: number) => h[Math.min(n - 1, Math.max(0, i + di)) * n + Math.min(n - 1, Math.max(0, j + dj))];
      const dx = (z(0, 1) - z(0, -1)) / (2 * cell), dy = (z(-1, 0) - z(1, 0)) / (2 * cell);
      const slope = Math.atan(Math.hypot(dx, dy)), aspect = Math.atan2(dy, -dx);
      const shade = Math.max(0, Math.cos(alt) * Math.cos(slope) + Math.sin(alt) * Math.sin(slope) * Math.cos(az - Math.PI / 2 - aspect));
      const k = (i * n + j) * 4, v = 40 + 200 * shade, bad = terrain.slope[i * n + j] > c.maxSlopeDeg;
      img.data[k] = bad ? Math.min(255, v * 0.55 + 110) : v * 0.85; img.data[k + 1] = bad ? v * 0.45 : v * 0.95; img.data[k + 2] = bad ? v * 0.4 : v * 0.85; img.data[k + 3] = 255;
    }
    ctx.putImageData(img, 0, 0);
    ctx.lineWidth = 1.5; ctx.font = "bold 11px sans-serif";
    const ring = (x: number, y: number, r: number) => { ctx.beginPath(); ctx.arc(x, y, r, 0, 2 * Math.PI); ctx.stroke(); };
    pads.forEach((p, k) => {
      const x = p.cx / cell, y = p.cy / cell, r = Math.max(5, Math.hypot(p.w, p.l) / 2 / cell);
      ctx.strokeStyle = "#0b1220"; ctx.lineWidth = 3; ring(x, y, r); ctx.strokeStyle = "#4ade80"; ctx.lineWidth = 1.5; ring(x, y, r);
      ctx.fillStyle = "#0b1220"; ctx.fillText(String(k + 1), x + r + 2, y + 4); ctx.fillStyle = "#4ade80"; ctx.fillText(String(k + 1), x + r + 1, y + 3);
    });
    if (current) { const x = current.pad.cx / cell, y = current.pad.cy / cell; ctx.strokeStyle = "#0b1220"; ctx.lineWidth = 4; ring(x, y, 8); ctx.strokeStyle = "#38bdf8"; ctx.lineWidth = 2; ring(x, y, 8); }
  }, [terrain, pads, c.maxSlopeDeg, current, W, L]);

  const runCompare = async () => {
    if (!sites) return;
    setCompare(await Promise.all(sites.sites.map(async (s) => {
      try { const t = await loadTerrain(sites, s.id); const ps = findPads(t, fp.w, fp.l, c, 3); return { id: s.id, name: s.name, share: shareUnder(t, c.maxSlopeDeg), pads: ps.length, best: ps[0] ?? null }; }
      catch { return { id: s.id, name: s.name, share: NaN, pads: 0, best: null }; }
    })));
  };
  const click = (e: React.MouseEvent<HTMLCanvasElement>) => {
    if (!terrain) return;
    const r = e.currentTarget.getBoundingClientRect(), size = terrain.n * terrain.cell;
    setChosen({ cx: ((e.clientX - r.left) / r.width) * size, cy: ((e.clientY - r.top) / r.height) * size });
  };
  const num = (k: keyof Constraints, min: number, max: number, step: number) => (
    <label className="field"><span className="field-label">{k === "maxSlopeDeg" ? "Max slope (°)" : k === "maxReliefM" ? "Max relief on pad (m)" : "Apron around habitat (m)"}</span>
      <input type="number" min={min} max={max} step={step} value={c[k]} onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v) && v >= min && v <= max) { setC({ ...c, [k]: v }); setCompare(null); } }} /></label>
  );
  const meta = sites?.sites.find((s) => s.id === siteId);
  const placedHere = placement?.siteId === siteId && current && Math.abs(placement.cx - current.pad.cx) < 1 && Math.abs(placement.cy - current.pad.cy) < 1;
  const ok = current ? meetsConstraints(current.pad, c) : false;

  return (
    <section className="panel m26-site" aria-labelledby="site-title">
      <h2 id="site-title">Lunar site</h2>
      {error ? <p className="error-box">Could not load the terrain list: {error}</p> : !sites ? <p className="hint">Loading lunar terrain…</p> : <>
        <p className="m21-ref">Real terrain: LOLA south-pole elevation models (Barker et al. 2026, USGS, CC0), 2.56 km × 2.56 km per site at 10 m.</p>
        <div className="m21-profiles" role="radiogroup" aria-label="Site">
          {sites.sites.map((s) => <button key={s.id} role="radio" aria-checked={s.id === siteId} className={`btn small${s.id === siteId ? "" : " ghost"}`} onClick={() => { setSiteId(s.id); setChosen(placement?.siteId === s.id ? { cx: placement.cx, cy: placement.cy } : null); }}>{s.name}</button>)}
        </div>
        <div className="m26-fields">{num("maxSlopeDeg", 1, 30, 0.5)}{num("maxReliefM", 0.5, 50, 0.5)}{num("apronM", 0, 50, 1)}</div>
        {loadError ? <p className="error-box">{loadError}</p> : !terrain ? <p className="hint">Loading {meta?.name}…</p> : <>
          <canvas ref={canvas} width={terrain.n} height={terrain.n} className="m26-map" onClick={click} role="img"
            aria-label={`Shaded relief of ${meta?.name}. Red: slope above ${c.maxSlopeDeg}°. Green rings: candidate pads. Blue ring: selected spot. Click to choose a spot.`} />
          <p className="m21-ref">{meta?.centre.lat.toFixed(2)}°, {meta?.centre.lon.toFixed(1)}°E · grid north up · red = steeper than {c.maxSlopeDeg}° · {pct(shareUnder(terrain, c.maxSlopeDeg))} of the tile is within the limit · click the map to try any spot.</p>
          <p className="m21-ref">Habitat footprint {fp.w.toFixed(1)} × {fp.l.toFixed(1)} m, pad with apron {W.toFixed(0)} × {L.toFixed(0)} m. {pads.length ? `${pads.length} candidate pad(s), least earthwork first:` : "No pad in this tile meets the constraints."}</p>
          {pads.length > 0 && <div className="m21-profiles">{pads.map((p, k) => <button key={k} className={`btn small${current && current.pad.cx === p.cx && current.pad.cy === p.cy ? "" : " ghost"}`} onClick={() => setChosen({ cx: p.cx, cy: p.cy })}>Pad {k + 1}</button>)}</div>}
          {current && <div className="m19-detail">
            <strong>{chosen && !pads.some((p) => p.cx === chosen.cx && p.cy === chosen.cy) ? "Chosen spot" : "Pad"}</strong> · <span className={`verdict ${ok ? "pass" : "fail"}`}>{ok ? "meets your constraints" : current.pad.insideTile ? "outside your constraints" : "partly outside the tile"}</span>
            <table className="m19-table"><tbody>
              <tr><td>Slope on pad (measured)</td><td>mean {current.pad.meanSlopeDeg}°, max {current.pad.maxSlopeDeg}°</td></tr>
              <tr><td>Relief / roughness</td><td>{current.pad.reliefM} m / {current.pad.roughnessM} m RMS from a plane</td></tr>
              <tr><td>Levelling earthwork (derived)</td><td>{current.pad.cutM3} m³ cut, {current.pad.fillM3} m³ fill ≈ {Math.round((current.pad.cutM3 + current.pad.fillM3) * REGOLITH_T_PER_M3)} t regolith moved</td></tr>
              <tr><td>Sun above local horizon (upper bound)</td><td>{pct(current.sun.summer)} of the lunar day in southern summer, {pct(current.sun.winter)} in winter</td></tr>
              <tr><td>Earth above local horizon (upper bound)</td><td>{pct(current.earth)} of libration positions</td></tr>
            </tbody></table>
            <button className="btn small" disabled={!current.pad.insideTile || !!placedHere} onClick={() => onPlace({ siteId, cx: current.pad.cx, cy: current.pad.cy })}>{placedHere ? "Habitat placed here" : "Place habitat here (3D)"}</button>
            {placement && <button className="btn small ghost" onClick={() => site.setPlacement(null)}>Remove from terrain</button>}
          </div>}
          <button className="btn small ghost" onClick={runCompare}>Compare all sites</button>
          {compare && <table className="m19-table"><thead><tr><th>Site</th><th>≤ {c.maxSlopeDeg}°</th><th>Pads</th><th>Best pad earthwork</th></tr></thead>
            <tbody>{compare.map((r) => <tr key={r.id}><td><button className="linkish" onClick={() => setSiteId(r.id)}>{r.name}</button></td><td>{Number.isFinite(r.share) ? pct(r.share) : "—"}</td><td>{r.pads}</td><td>{r.best ? `${r.best.cutM3 + r.best.fillM3} m³, max ${r.best.maxSlopeDeg}°` : "none"}</td></tr>)}</tbody></table>}
          <details className="m26-notes"><summary>What is measured, derived and not modelled</summary><ul>
            <li><b>Measured:</b> heights and slopes from LOLA laser altimetry (USGS slope layer; the app's own slope agrees within a median 0.1–0.3°).</li>
            <li><b>Derived:</b> pad statistics, earthwork (level pad at the mean height), regolith mass at {REGOLITH_T_PER_M3} t/m³ (literature order of magnitude, varies 1.3–1.9).</li>
            <li><b>Geometry only:</b> Sun and Earth vs the local horizon use terrain up to about {(horizonReachM(terrain) / 1000).toFixed(0)} km away (10 m tile, then the 80 m model). Ridges farther away can block more, so these are upper bounds. Sun declination ±{SUN_DECLINATION_MAX}°, Earth libration ±{LIBRATION_LAT}° (extremes, no dates).</li>
            <li><b>Not modelled:</b> real illumination maps, surface temperature, water ice, dust, boulders smaller than 10 m, landing plume effects. The power model still uses a non-polar day/night cycle.</li>
          </ul></details>
        </>}
      </>}
    </section>
  );
}
