"""Prepare bundled lunar south-pole terrain tiles for HABITERRA (M26).

Source: Barker et al. (2026), Lunar south polar digital terrain models from LOLA, USGS Astrogeology
Analysis Ready Data, doi:10.5066/P13YV93V, licence CC0-1.0.
  https://astrogeo-ard.s3.us-west-2.amazonaws.com/moon/lro/lola/barker_south_pole_dems/<SITE>/<SITE>.tif
  (5 m/px Cloud-Optimised GeoTIFF, heights in m above the 1737.4 km IAU_2015 sphere, south polar stereographic)

For each site this script:
  1. reads the USGS slope layer at 40 m to find the 2.56 km window with the most ground at or below 5 degrees;
  2. reads that window's heights and slopes, averaged to 10 m cells (256 x 256);
  3. writes public/terrain/<id>.bin: little-endian uint16 heights (0.05 m steps above the tile minimum), then
     uint8 USGS slopes (0.25 degree steps), row 0 = grid north (+y) edge, column 0 = west (-x) edge;
  4. writes public/terrain/<id>-wide.bin: the whole USGS model averaged to 80 m (uint16 heights, 0.1 m steps above
     its minimum), so the horizon check sees ridges up to about 10 km away instead of only the 2.56 km tile;
  5. writes public/terrain/sites.json with the tile's grid position, centre latitude/longitude and provenance.
Usage:  pip install rasterio numpy ; python scripts/terrain/prepare_lola_sites.py
"""
import json, math, os, sys
import numpy as np
import rasterio
from rasterio.enums import Resampling
from rasterio.windows import Window

BASE = "https://astrogeo-ard.s3.us-west-2.amazonaws.com/moon/lro/lola/barker_south_pole_dems"
SITES = [("Site04", "shackleton-rim", "Shackleton rim"), ("Site01", "connecting-ridge", "Connecting ridge"),
         ("SL2", "de-gerlache-rim", "de Gerlache rim"), ("DM1", "amundsen-rim", "Amundsen rim"), ("Site23", "malapert-massif", "Malapert massif")]
CELL, N, R_MOON, WIDE = 10.0, 256, 1737400.0, 80.0
OUT = os.path.join(os.path.dirname(__file__), "..", "..", "public", "terrain")
os.environ.setdefault("GDAL_DISABLE_READDIR_ON_OPEN", "EMPTY_DIR")

def latlon(x, y):  # spherical south polar stereographic, scale 1 at the pole
    rho = math.hypot(x, y); c = 2 * math.atan(rho / (2 * R_MOON))
    return -90 + math.degrees(c), math.degrees(math.atan2(x, y)) % 360

def main():
    os.makedirs(OUT, exist_ok=True); meta = []
    for usgs, sid, name in SITES:
        with rasterio.open(f"/vsicurl/{BASE}/{usgs}/{usgs}_slope.tif") as s:
            k = 8  # 40 m
            coarse = s.read(1, out_shape=(s.height // k, s.width // k), resampling=Resampling.average)
            ok = np.where(np.isfinite(coarse), (coarse <= 5).astype(float), 0.0)
            w = int(N * CELL / (s.res[0] * k))  # window size in coarse cells
            ii = np.cumsum(np.cumsum(np.pad(ok, ((1, 0), (1, 0))), 0), 1)
            score = ii[w:, w:] - ii[:-w, w:] - ii[w:, :-w] + ii[:-w, :-w]
            r0, c0 = np.unravel_index(np.argmax(score), score.shape)
            row, col = int(r0 * k), int(c0 * k); size = int(N * CELL / s.res[0])
            win = Window(col, row, size, size)
            slope = s.read(1, window=win, out_shape=(N, N), resampling=Resampling.average)
            transform = s.window_transform(win)
        with rasterio.open(f"/vsicurl/{BASE}/{usgs}/{usgs}.tif") as d:
            h = d.read(1, window=win, out_shape=(N, N), resampling=Resampling.average)
            wn = int(round(d.width * d.res[0] / WIDE)); wide = d.read(1, out_shape=(wn, wn), resampling=Resampling.average)
            wide_tl = (d.transform.c, d.transform.f)
        if not np.isfinite(wide).all(): wide = np.where(np.isfinite(wide), wide, np.nanmin(wide))
        w0 = float(wide.min()); wq = np.round((wide - w0) / 0.1)
        with open(os.path.join(OUT, f"{sid}-wide.bin"), "wb") as f: f.write(wq.astype("<u2").tobytes())
        if not (np.isfinite(h).all() and np.isfinite(slope).all()): sys.exit(f"{usgs}: window has missing data")
        h0 = float(h.min()); q = np.round((h - h0) / 0.05)
        if q.max() > 65535: sys.exit(f"{usgs}: relief too large for uint16")
        with open(os.path.join(OUT, f"{sid}.bin"), "wb") as f:
            f.write(q.astype("<u2").tobytes()); f.write(np.clip(np.round(slope / 0.25), 0, 255).astype("u1").tobytes())
        x0, y0 = transform.c, transform.f  # top-left corner (grid metres)
        cx, cy = x0 + N * CELL / 2, y0 - N * CELL / 2
        lat, lon = latlon(cx, cy)
        meta.append({"id": sid, "name": name, "usgsId": usgs, "file": f"terrain/{sid}.bin", "n": N, "cellM": CELL,
                     "minHeightM": round(h0, 2), "heightStepM": 0.05, "slopeStepDeg": 0.25,
                     "gridTopLeftM": [round(x0, 1), round(y0, 1)], "centre": {"lat": round(lat, 4), "lon": round(lon, 3)},
                     "wide": {"file": f"terrain/{sid}-wide.bin", "n": int(wn), "cellM": WIDE, "minHeightM": round(w0, 2), "heightStepM": 0.1, "gridTopLeftM": [round(wide_tl[0], 1), round(wide_tl[1], 1)]},
                     "shareUnder5deg": round(float((slope <= 5).mean()), 3), "reliefM": round(float(h.max() - h0), 1)})
        print(sid, meta[-1]["centre"], meta[-1]["shareUnder5deg"], meta[-1]["reliefM"])
    with open(os.path.join(OUT, "sites.json"), "w") as f:
        json.dump({"source": "Barker, M. K., et al. (2026). Lunar south polar digital terrain models from LOLA. USGS Astrogeology Analysis Ready Data. https://doi.org/10.5066/P13YV93V",
                   "licence": "CC0-1.0", "radiusM": R_MOON, "projection": "IAU_2015:30135 south polar stereographic (sphere R = 1737.4 km)",
                   "prepared": "scripts/terrain/prepare_lola_sites.py: 2.56 km window with the most ground at or below 5 degrees (USGS slope layer at 40 m), averaged to 10 m; whole model at 80 m for horizons",
                   "sites": meta}, f, indent=1)

if __name__ == "__main__": main()
