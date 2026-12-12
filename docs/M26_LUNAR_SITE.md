# M26 — Lunar site selection on real terrain

**Site** tab. Five lunar south-pole sites with real LOLA laser-altimeter terrain: Shackleton rim, Connecting ridge, de Gerlache rim, Amundsen rim, Malapert massif.

What it does
- Shaded relief map (2.56 × 2.56 km, 10 m cells). Red = steeper than your slope limit.
- Your constraints: max slope, max relief on the pad, apron around the habitat. The habitat footprint comes from the layout (all modules).
- Up to five candidate pads that meet the constraints, ranked by levelling earthwork. Click the map to test any spot.
- Per pad: slope (mean, max), relief, roughness (RMS from a best-fit plane), cut/fill to level it and regolith mass moved, and an upper bound on how much of the lunar day the Sun clears the local horizon (summer and winter) and how many Earth libration positions clear it.
- Compare all sites in one table.
- **Place habitat here (3D)** puts the habitat on the levelled pad with the real terrain around it in the 3D view (lunar surface). The placement is saved in its own browser key (`orbital.site`); layout files are unchanged.

Data
- Barker, M. K., et al. (2026). Lunar south polar digital terrain models from LOLA. USGS Astrogeology Analysis Ready Data. doi:10.5066/P13YV93V. Licence CC0-1.0.
- `scripts/terrain/prepare_lola_sites.py` downloads windows from the public AWS bucket and writes `public/terrain/` (10 m tile + whole model at 80 m for horizons + `sites.json`). Total ≈ 1.5 MB, loaded only when the Site tab or a placement needs it.
- Check: the app's own slope (Horn's method on the bundled heights) agrees with the USGS slope layer within a median 0.1–0.3° per site.

Measured / derived / not modelled
- Measured: heights, slopes.
- Derived: pad statistics, earthwork, regolith mass (1.5 t/m³, literature order of magnitude).
- Geometry only: Sun and Earth vs horizon use terrain up to ~8–10 km away; farther ridges can block more, so results are upper bounds. Sun declination ±1.54°, Earth libration extremes, no ephemeris dates.
- Not modelled: real illumination maps, temperature, ice, dust, boulders under 10 m, plume effects. The power model still uses the non-polar lunar day.

Code: `src/planet/` (terrain.ts, sky.ts, useSite.ts, planet.test.ts), `src/components/SitePanel.tsx`, 3D hook `siteTerrain` in `src/view3d/Habitat3DView.tsx`.
