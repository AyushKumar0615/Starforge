import * as THREE from "three";

// PROCEDURAL PBR SURFACE DETAIL (M17). No downloaded textures: every surface texture is generated here from
// deterministic, tileable noise, once per kind (cached for the session). Each texture packs, per texel:
//   R, G: tangent-space normal (x, y) from a height field;  B: albedo variation;  A: roughness variation
// (0.5 = no change). The instanced architecture is made of scaled unit boxes, whose UVs stretch with the
// instance scale, so the detail is applied with WORLD-SPACE TRIPLANAR mapping (a small shader patch): every
// wall, panel and plate gets the same real-world texel size whatever its box size. Illustrative look only;
// nothing here changes geometry, colliders or any check.

export type DetailKind = "panel" | "hull" | "floor" | "brushed" | "carbon" | "fabric" | "plastic" | "slab" | "regolith" | "sand" | "grass";
// tile: metres per texture repeat; normal / albedo / rough: shader strengths; size: texels per side.
export const DETAIL: Record<DetailKind, { tile: number; normal: number; albedo: number; rough: number; size: number }> = {
  panel: { tile: 2.4, normal: 0.55, albedo: 0.18, rough: 0.35, size: 256 }, // interior wall panels 1.2 × 0.6 m with seams and fasteners
  hull: { tile: 2.0, normal: 0.4, albedo: 0.18, rough: 0.4, size: 256 }, // quilted multi-layer insulation blanket over hull panels
  floor: { tile: 1.2, normal: 0.7, albedo: 0.2, rough: 0.4, size: 256 }, // 0.6 m anti-slip deck plates with raised studs
  brushed: { tile: 0.6, normal: 0.25, albedo: 0.12, rough: 0.6, size: 128 }, // brushed aluminium / steel
  carbon: { tile: 0.12, normal: 0.45, albedo: 0.35, rough: 0.4, size: 128 }, // carbon-fibre 2×2 twill
  fabric: { tile: 0.08, normal: 0.5, albedo: 0.2, rough: 0.15, size: 64 }, // woven upholstery
  plastic: { tile: 0.8, normal: 0.12, albedo: 0.08, rough: 0.3, size: 64 }, // moulded composite, fine grain
  slab: { tile: 3.0, normal: 0.35, albedo: 0.25, rough: 0.2, size: 128 }, // sintered regolith slab
  regolith: { tile: 4.5, normal: 0.58, albedo: 0.32, rough: 0.18, size: 256 }, // lunar regolith with pits and pebbles
  sand: { tile: 5.0, normal: 0.8, albedo: 0.3, rough: 0.1, size: 256 }, // Martian sand with wind ripples
  grass: { tile: 3.0, normal: 0.6, albedo: 0.45, rough: 0.1, size: 256 }, // grassland
};

// Tileable value noise: lattice of `period` cells per unit, hashed with the seed (same result everywhere).
const hash = (i: number, j: number, seed: number) => { let h = (i * 374761393 + j * 668265263 + seed * 2246822519) | 0; h = Math.imul(h ^ (h >>> 13), 1274126177); return ((h ^ (h >>> 16)) >>> 0) / 4294967296; };
const smooth = (t: number) => t * t * (3 - 2 * t);
// Hash of a cell on an n × n grid that wraps (so cell-based patterns tile).
const hw = (i: number, j: number, n: number, seed: number) => hash(((i % n) + n) % n, ((j % n) + n) % n, seed);
export function vnoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period, y = v * period, i = Math.floor(x), j = Math.floor(y), fx = smooth(x - i), fy = smooth(y - j);
  const m = (k: number) => ((k % period) + period) % period;
  const a = hash(m(i), m(j), seed), b = hash(m(i + 1), m(j), seed), c = hash(m(i), m(j + 1), seed), d = hash(m(i + 1), m(j + 1), seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
// Anisotropic variant (different lattice periods along u and v), for brushed streaks.
export function vnoiseA(u: number, v: number, pu: number, pv: number, seed: number): number {
  const x = u * pu, y = v * pv, i = Math.floor(x), j = Math.floor(y), fx = smooth(x - i), fy = smooth(y - j);
  const mi = (k: number) => ((k % pu) + pu) % pu, mj = (k: number) => ((k % pv) + pv) % pv;
  const a = hash(mi(i), mj(j), seed), b = hash(mi(i + 1), mj(j), seed), c = hash(mi(i), mj(j + 1), seed), d = hash(mi(i + 1), mj(j + 1), seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}
export function fbm(u: number, v: number, period: number, octaves: number, seed: number): number {
  let s = 0, amp = 0.5, norm = 0;
  for (let o = 0; o < octaves; o++) { s += amp * vnoise(u, v, period << o, seed + o * 17); norm += amp; amp *= 0.5; }
  return s / norm;
}
const groove = (d: number, w: number) => (d < w ? 1 - smooth(d / w) : 0); // 1 at a seam centre → 0 at its edge
const frac = (x: number) => x - Math.floor(x);

// Height (0…1), albedo (≈0.5 ± …) and roughness (≈0.5 ± …) at (u, v) in [0, 1).
type Sample = [h: number, albedo: number, rough: number];
const SAMPLERS: Record<DetailKind, (u: number, v: number) => Sample> = {
  panel: (u, v) => {
    const cu = u * 2, cv = v * 4, pu = frac(cu), pv = frac(cv); // 2 × 4 panels per tile (1.2 m × 0.6 m)
    const seam = Math.max(groove(Math.min(pu, 1 - pu), 0.012), groove(Math.min(pv, 1 - pv), 0.025));
    const fx = Math.hypot(Math.min(pu, 1 - pu) * 1.2 - 0.05, Math.min(pv, 1 - pv) * 0.6 - 0.05); // fasteners 5 cm in from each corner (m)
    const bolt = fx < 0.012 ? 0.6 : 0;
    const panelShade = hash(Math.floor(cu) % 2, Math.floor(cv) % 4, 3) - 0.5, grain = fbm(u, v, 16, 3, 5) - 0.5;
    return [0.7 - 0.6 * seam + bolt * 0.3 + grain * 0.05, 0.5 + panelShade * 0.12 + grain * 0.15 - seam * 0.25, 0.5 + panelShade * 0.2 + grain * 0.2];
  },
  hull: (u, v) => {
    const a = frac((u + v) * 5), b = frac((u - v) * 5); // diamond quilting stitches
    const stitch = Math.max(groove(Math.min(a, 1 - a), 0.04), groove(Math.min(b, 1 - b), 0.04));
    const pu = frac(u * 2), seam = groove(Math.min(pu, 1 - pu), 0.01); // blanket edges every metre
    const crinkle = Math.abs(fbm(u, v, 8, 3, 9) - 0.5) * 2; // soft blanket wrinkles (fine noise aliases at grazing angles)
    return [0.75 - 0.3 * stitch - 0.5 * seam + crinkle * 0.08, 0.5 + (crinkle - 0.5) * 0.15 - seam * 0.3, 0.5 + (crinkle - 0.5) * 0.4];
  },
  floor: (u, v) => {
    const pu = frac(u * 2), pv = frac(v * 2), seam = Math.max(groove(Math.min(pu, 1 - pu), 0.015), groove(Math.min(pv, 1 - pv), 0.015));
    const su = frac(u * 24), sv = frac(v * 24), stud = Math.hypot(su - 0.5, sv - 0.5) < 0.22 ? 0.25 : 0; // anti-slip studs
    const wear = fbm(u, v, 8, 4, 13) - 0.5, plate = hw(Math.floor(u * 2), Math.floor(v * 2), 2, 21) - 0.5;
    return [0.6 - 0.55 * seam + stud, 0.5 + wear * 0.3 + plate * 0.12 - seam * 0.35, 0.5 + wear * 0.4 - stud * 0.3];
  },
  brushed: (u, v) => {
    const streak = vnoiseA(u, v, 2, 128, 31) * 0.7 + vnoiseA(u, v, 4, 32, 33) * 0.3; // long streaks along u
    return [0.5 + (streak - 0.5) * 0.3, 0.5 + (streak - 0.5) * 0.35, 0.5 + (streak - 0.5) * 0.8];
  },
  carbon: (u, v) => {
    const n = 8, i = Math.floor(u * n), j = Math.floor(v * n), along = (i + j) % 4 < 2; // 2×2 twill
    const f = along ? frac(v * n) : frac(u * n), tow = Math.sin(f * Math.PI);
    return [0.3 + 0.6 * tow, along ? 0.62 : 0.38, along ? 0.4 : 0.6];
  },
  fabric: (u, v) => {
    const n = 16, over = (Math.floor(u * n) + Math.floor(v * n)) % 2 === 0, f = over ? frac(u * n) : frac(v * n);
    const fuzz = fbm(u, v, 8, 2, 41) - 0.5;
    return [0.4 + 0.5 * Math.sin(f * Math.PI) + fuzz * 0.1, 0.5 + (over ? 0.06 : -0.06) + fuzz * 0.2, 0.5 + fuzz * 0.2];
  },
  plastic: (u, v) => { const g = fbm(u, v, 8, 3, 51) - 0.5; return [0.5 + g * 0.3, 0.5 + g * 0.2, 0.5 + g * 0.4]; },
  slab: (u, v) => { const g = fbm(u, v, 6, 4, 61) - 0.5, pit = vnoise(u, v, 64, 63) > 0.86 ? -0.25 : 0; return [0.55 + g * 0.5 + pit, 0.5 + g * 0.5, 0.5 + g * 0.4]; },
  regolith: (u, v) => {
    const g = fbm(u, v, 4, 5, 71) - 0.5, fine = vnoise(u, v, 128, 73) - 0.5;
    // Small pits (micro-craters) and pebbles on a hashed grid.
    const ci = Math.floor(u * 12), cj = Math.floor(v * 12), cx = (ci + 0.2 + 0.6 * hw(ci, cj, 12, 75)) / 12, cy = (cj + 0.2 + 0.6 * hw(ci, cj, 12, 76)) / 12;
    const r = Math.hypot(u - cx, (v - cy) * (0.8 + 0.4 * hw(ci, cj, 12, 70))) * 12;
    const radius = 0.16 + 0.22 * hw(ci, cj, 12, 74);
    const pit = hw(ci, cj, 12, 77) > 0.71 ? (r < radius ? -0.28 * (1 - r / radius) ** 2 : r < radius + 0.09 ? 0.04 : 0) : 0;
    const pebble = hw(Math.floor(u * 48), Math.floor(v * 48), 48, 79) > 0.93 ? 0.35 : 0;
    return [0.5 + g * 0.6 + fine * 0.15 + pit + pebble, 0.5 + g * 0.6 + fine * 0.2 + pebble * 0.4 + pit * 0.3, 0.5 + fine * 0.3];
  },
  sand: (u, v) => {
    const warp = fbm(u, v, 4, 3, 81) - 0.5, ripple = Math.sin((v * 40 + warp * 6) * Math.PI * 2) * 0.5 + 0.5; // wind ripples
    const g = fbm(u, v, 8, 4, 83) - 0.5, rock = hw(Math.floor(u * 40), Math.floor(v * 40), 40, 85) > 0.95 ? 0.3 : 0;
    return [0.5 + ripple * 0.25 + g * 0.3 + rock, 0.5 + g * 0.5 + ripple * 0.08 - rock * 0.4, 0.5 + g * 0.3];
  },
  grass: (u, v) => {
    const blades = vnoise(u * 4, v, 256, 91), patch = fbm(u, v, 4, 4, 93) - 0.5, soil = fbm(u, v, 16, 2, 95) > 0.68 ? 1 : 0;
    return [0.4 + blades * 0.5 - soil * 0.2, 0.5 + patch * 0.7 + (blades - 0.5) * 0.3 - soil * 0.25, 0.5 + (blades - 0.5) * 0.3];
  },
};

export const sampleDetail = (kind: DetailKind, u: number, v: number): Sample => SAMPLERS[kind](u, v);

// Pure generator: RGBA bytes, `size` × `size`, tileable in both directions.
export function detailData(kind: DetailKind, size = DETAIL[kind].size): Uint8Array {
  const f = SAMPLERS[kind], h = new Float32Array(size * size), out = new Uint8Array(size * size * 4);
  const alb = new Float32Array(size * size), rgh = new Float32Array(size * size);
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const [hh, a, r] = f(x / size, y / size); h[y * size + x] = hh; alb[y * size + x] = a; rgh[y * size + x] = r; }
  const at = (x: number, y: number) => h[((y + size) % size) * size + ((x + size) % size)];
  const k = size / 16; // bump: height slope per texel → normal tilt
  const b = (v: number) => Math.max(0, Math.min(255, Math.round(v * 255)));
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) {
    const dx = (at(x + 1, y) - at(x - 1, y)) * k, dy = (at(x, y + 1) - at(x, y - 1)) * k, n = Math.hypot(dx, dy, 1), i = (y * size + x) * 4;
    out[i] = b((-dx / n) * 0.5 + 0.5); out[i + 1] = b((-dy / n) * 0.5 + 0.5); out[i + 2] = b(alb[y * size + x]); out[i + 3] = b(rgh[y * size + x]);
  }
  return out;
}

const cache = new Map<DetailKind, THREE.DataTexture>();
export function detailTexture(kind: DetailKind): THREE.DataTexture {
  const hit = cache.get(kind);
  if (hit) return hit;
  const size = DETAIL[kind].size, t = new THREE.DataTexture(detailData(kind, size), size, size, THREE.RGBAFormat);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
  t.colorSpace = THREE.NoColorSpace; // data, not colour
  t.name = `detail:${kind}`;
  t.needsUpdate = true;
  cache.set(kind, t);
  return t;
}

// SHADER PATCH (pure string edit, tested against Three.js's own shaders). Inserts the triplanar sample after the
// colour, roughness and normal steps of the standard / physical material. Returns null if an anchor is missing.
const VERT_DECL = "varying vec3 vTpPos;\nvarying vec3 vTpNrm;";
const VERT_MAIN = `
vec4 tpP = vec4( transformed, 1.0 );
vec3 tpN = objectNormal;
#ifdef USE_INSTANCING
tpP = instanceMatrix * tpP;
tpN = mat3( instanceMatrix ) * tpN;
#endif
vTpPos = ( modelMatrix * tpP ).xyz;
vTpNrm = normalize( mat3( modelMatrix ) * tpN );`;
const FRAG_DECL = `uniform sampler2D tpMap;
uniform float tpScale;
uniform vec3 tpStrength;
varying vec3 vTpPos;
varying vec3 vTpNrm;
vec3 tpPert;
vec4 tpSample() {
  vec3 w = pow( abs( normalize( vTpNrm ) ), vec3( 4.0 ) );
  w /= ( w.x + w.y + w.z + 1e-5 );
  vec3 p = vTpPos * tpScale;
  vec4 a = texture2D( tpMap, p.zy );
  vec4 b = texture2D( tpMap, p.xz );
  vec4 c = texture2D( tpMap, p.xy );
  vec2 na = a.rg * 2.0 - 1.0, nb = b.rg * 2.0 - 1.0, nc = c.rg * 2.0 - 1.0;
  tpPert = vec3( 0.0, na.y, na.x ) * w.x + vec3( nb.x, 0.0, nb.y ) * w.y + vec3( nc.x, nc.y, 0.0 ) * w.z;
  return a * w.x + b * w.y + c * w.z;
}`;
export function patchShader(vs: string, fs: string): { vs: string; fs: string } | null {
  const anchors: [string, string, "v" | "f"][] = [
    ["#include <common>", "#include <common>\n" + VERT_DECL, "v"],
    ["#include <worldpos_vertex>", "#include <worldpos_vertex>" + VERT_MAIN, "v"],
    ["#include <common>", "#include <common>\n" + FRAG_DECL, "f"],
    ["#include <color_fragment>", "#include <color_fragment>\nvec4 tpS = tpSample();\ndiffuseColor.rgb *= 1.0 + ( tpS.b - 0.5 ) * 2.0 * tpStrength.y;", "f"],
    ["#include <roughnessmap_fragment>", "#include <roughnessmap_fragment>\nroughnessFactor = clamp( roughnessFactor * ( 1.0 + ( tpS.a - 0.5 ) * 2.0 * tpStrength.z ), 0.04, 1.0 );", "f"],
    ["#include <normal_fragment_maps>", "#include <normal_fragment_maps>\nnormal = normalize( normal + tpStrength.x * ( viewMatrix * vec4( tpPert, 0.0 ) ).xyz );", "f"],
  ];
  let v = vs, f = fs;
  for (const [a, b, which] of anchors) {
    const src = which === "v" ? v : f;
    if (!src.includes(a)) return null;
    if (which === "v") v = src.replace(a, b); else f = src.replace(a, b);
  }
  return { vs: v, fs: f };
}

// Gives a standard / physical material triplanar surface detail of `kind`. The texture and strengths are
// uniforms, so materials of different kinds share one shader program and the ground can switch kind in place.
export function withDetail<M extends THREE.MeshStandardMaterial>(m: M, kind: DetailKind, gain = 1): M {
  const d = DETAIL[kind];
  const uniforms = { tpMap: { value: detailTexture(kind) as THREE.Texture }, tpScale: { value: 1 / d.tile }, tpStrength: { value: new THREE.Vector3(d.normal * gain, d.albedo * gain, d.rough * gain) } };
  m.userData.detail = { kind, uniforms };
  m.onBeforeCompile = (shader) => {
    const p = patchShader(shader.vertexShader, shader.fragmentShader);
    if (!p) return; // unknown shader version: render without detail rather than fail
    shader.vertexShader = p.vs; shader.fragmentShader = p.fs;
    Object.assign(shader.uniforms, uniforms);
  };
  m.customProgramCacheKey = () => "tp-detail";
  return m;
}
// Switch an already patched material to another kind (ground per planet) without recompiling.
export function setDetail(m: THREE.Material, kind: DetailKind, gain = 1) {
  const u = m.userData.detail?.uniforms;
  if (!u) return;
  const d = DETAIL[kind];
  u.tpMap.value = detailTexture(kind); u.tpScale.value = 1 / d.tile; u.tpStrength.value.set(d.normal * gain, d.albedo * gain, d.rough * gain);
  m.userData.detail.kind = kind;
}

// SOLAR CELLS (colour texture for the array wings; real UVs, not triplanar): monocrystalline cells with silver
// bus bars and a light frame gap, `cols` × `rows` cells per wing.
export function solarCellData(cols: number, rows: number, px = 16): Uint8Array {
  const w = cols * px, h = rows * px, out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const cx = x % px, cy = y % px, i = (y * w + x) * 4;
    const gap = cx === 0 || cy === 0, bus = !gap && (cx === Math.floor(px / 3) || cx === Math.floor((2 * px) / 3)), finger = !gap && cy % 4 === 2;
    const shade = 0.9 + 0.1 * hash(Math.floor(x / px), Math.floor(y / px), 101);
    const c = gap ? [200, 205, 215] : bus ? [170, 175, 185] : finger ? [40, 55, 105] : [18 * shade, 30 * shade, 78 * shade];
    out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
  }
  return out;
}

// EARTH from space (equirectangular colour): oceans, continents from fractal noise, ice caps, clouds.
export function earthData(w = 256, h = 128): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h, lat = Math.abs(v - 0.5) * 2, i = (y * w + x) * 4;
    const land = fbm(u, v, 4, 5, 111) + (lat > 0.75 ? 0.08 : 0) > 0.56, ice = lat > 0.86;
    const cloud = fbm(u, v, 8, 4, 113) > 0.6;
    const dry = fbm(u, v, 8, 3, 115);
    const c = cloud || ice ? [236, 240, 246] : land ? (dry > 0.55 ? [150, 128, 88] : [64, 110, 58]) : [16 + 20 * (1 - lat), 52 + 30 * (1 - lat), 120 + 30 * (1 - lat)];
    out[i] = c[0]; out[i + 1] = c[1]; out[i + 2] = c[2]; out[i + 3] = 255;
  }
  return out;
}
// MOON / PHOBOS surface (equirectangular colour): highlands with darker maria and crater speckle.
export function moonData(w = 128, h = 64, seed = 121): Uint8Array {
  const out = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const u = x / w, v = y / h, i = (y * w + x) * 4, mare = fbm(u, v, 3, 4, seed) > 0.58, speck = vnoise(u, v, 64, seed + 1) > 0.8;
    const b = (mare ? 0.55 : 0.85) * (speck ? 1.12 : 1) * (0.9 + 0.2 * fbm(u, v, 16, 2, seed + 2));
    out[i] = out[i + 1] = out[i + 2] = Math.min(255, Math.round(b * 235)); out[i + 3] = 255;
  }
  return out;
}
export function colourTexture(data: Uint8Array, w: number, h: number): THREE.DataTexture {
  const t = new THREE.DataTexture(data, w, h, THREE.RGBAFormat);
  t.colorSpace = THREE.SRGBColorSpace; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 4;
  t.wrapS = THREE.RepeatWrapping;
  t.needsUpdate = true;
  return t;
}
