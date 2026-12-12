import { useCallback, useEffect, useMemo, useState } from "react";
import { footprint, modulesOf } from "../domain/modules";
import type { HabitatScenario } from "../domain/types";
import { decodeTerrain, decodeWide, heightAt, padStats, type SitesFile, type Terrain } from "./terrain";

// M26 state: bundled site list, loaded tiles (cached), the chosen site and where the habitat is placed.
// Saved in its own localStorage key (orbital.site), outside the layout file, so layouts and their format are unchanged.
export type Placement = { siteId: string; cx: number; cy: number };
const KEY = "orbital.site";
const cache = new Map<string, Promise<Terrain>>();
const url = (p: string) => `${import.meta.env.BASE_URL ?? "/"}${p}`;
let sitesPromise: Promise<SitesFile> | null = null;
export const loadSites = () => (sitesPromise ??= fetch(url("terrain/sites.json")).then((r) => { if (!r.ok) throw new Error(`sites.json: HTTP ${r.status}`); return r.json() as Promise<SitesFile>; }));
export function loadTerrain(sites: SitesFile, id: string): Promise<Terrain> {
  const meta = sites.sites.find((s) => s.id === id);
  if (!meta) return Promise.reject(new Error(`Unknown site ${id}`));
  const get = (f: string) => fetch(url(f)).then((r) => { if (!r.ok) throw new Error(`${f}: HTTP ${r.status}`); return r.arrayBuffer(); });
  if (!cache.has(id)) cache.set(id, Promise.all([get(meta.file), meta.wide ? get(meta.wide.file).catch(() => null) : Promise.resolve(null)])
    .then(([b, w]) => ({ ...decodeTerrain(meta, b), ...(w ? { wide: decodeWide(meta, w) } : {}) })));
  const p = cache.get(id)!;
  p.catch(() => cache.delete(id));
  return p;
}
function readPlacement(): Placement | null {
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? "null");
    return v && typeof v.siteId === "string" && Number.isFinite(v.cx) && Number.isFinite(v.cy) ? { siteId: v.siteId, cx: v.cx, cy: v.cy } : null;
  } catch { return null; }
}

// Plan footprint of the whole project (all modules), metres.
export function projectFootprint(s: HabitatScenario): { w: number; l: number } {
  const rs = modulesOf(s).map(footprint);
  const x0 = Math.min(...rs.map((r) => r.x)), y0 = Math.min(...rs.map((r) => r.y)), x1 = Math.max(...rs.map((r) => r.x + r.width)), y1 = Math.max(...rs.map((r) => r.y + r.length));
  return { w: Math.max(1, x1 - x0), l: Math.max(1, y1 - y0) };
}

// Height (m) relative to the levelled pad for the 3D view: 0 on the pad, real terrain beyond a blend zone.
// Scene x = grid east, scene z = grid south, both centred on the pad.
export function sceneHeightFn(t: Terrain, p: Placement, padRadius: number) {
  const level = padStats(t, p.cx, p.cy, padRadius * 2, padRadius * 2).levelM;
  return (x: number, z: number) => {
    const d = Math.hypot(x, z), b = Math.min(1, Math.max(0, (d - padRadius) / (padRadius * 0.6))), s = b * b * (3 - 2 * b);
    return s === 0 ? 0 : s * (heightAt(t, p.cx + x, p.cy + z) - level);
  };
}

export function useSite() {
  const [sites, setSites] = useState<SitesFile | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [placement, setPlacementState] = useState<Placement | null>(readPlacement);
  const [placedTerrain, setPlacedTerrain] = useState<Terrain | null>(null);
  useEffect(() => { loadSites().then(setSites, (e) => setError(String(e?.message ?? e))); }, []);
  useEffect(() => {
    if (!sites || !placement) { setPlacedTerrain(null); return; }
    let live = true;
    loadTerrain(sites, placement.siteId).then((t) => live && setPlacedTerrain(t), (e) => { if (live) { setError(String(e?.message ?? e)); setPlacedTerrain(null); } });
    return () => { live = false; };
  }, [sites, placement?.siteId]); // eslint-disable-line react-hooks/exhaustive-deps
  const setPlacement = useCallback((p: Placement | null) => {
    setPlacementState(p);
    try { if (p) localStorage.setItem(KEY, JSON.stringify(p)); else localStorage.removeItem(KEY); } catch { /* storage full or blocked: placement lasts this session */ }
  }, []);
  const placed = useMemo(() => placedTerrain && placement && placedTerrain.meta.id === placement.siteId ? { terrain: placedTerrain, placement } : null, [placedTerrain, placement]);
  return { sites, error, placement, setPlacement, placed };
}
