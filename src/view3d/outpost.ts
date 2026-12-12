import { BoxGeometry, Group, InstancedMesh, Matrix4, MeshStandardMaterial } from "three";
import { overlaps } from "../domain/geometry";
import type { Rect } from "../domain/types";

type Part = [x: number, y: number, z: number, width: number, height: number, length: number];
type Passage = { rect: Rect; height: number; alongX: boolean; open: boolean };

export function buildOutpost(modules: Rect[], equipment: { id: string; rect: Rect }[], passages: Passage[], surface: boolean, footprints: Rect[]) {
  const group = new Group();
  group.name = "Outpost foundations and docking";
  const pads: Part[] = [], steel: Part[] = [], blankets: Part[] = [], bulkheads: Part[] = [];
  const conduits: Part[] = [];
  const ground = -0.48;

  if (surface) {
    for (const r of modules) {
      const longX = r.width >= r.length;
      for (const x of [0.23, 0.77]) for (const z of [0.26, 0.74]) {
        const cx = r.x + r.width * x, cz = r.y + r.length * z;
        pads.push([cx, ground + 0.07, cz, 0.88, 0.14, 0.88]);
        steel.push([cx, -0.19, cz, 0.29, 0.34, 0.29]);
        steel.push([cx, -0.045, cz, longX ? 0.52 : 0.94, 0.16, longX ? 0.94 : 0.52]);
      }
    }
    for (const { id, rect: r } of equipment) {
      const x = r.x + r.width / 2, z = r.y + r.length / 2;
      const w = id.startsWith("unit:solar") ? 1.1 : r.width;
      const l = id.startsWith("unit:solar") ? 1.1 : r.length;
      pads.push([x, ground + 0.19, z, w, 0.38, l]);
      steel.push([x, -0.035, z, w + 0.08, 0.07, l + 0.08]);
      if (id.startsWith("airlock:")) continue;

      // Service conduits follow a clear, straight run to the nearest reachable hull face.
      const runs: Rect[] = [];
      const g = 0.14;
      for (const hull of footprints) {
        if (z > hull.y + g && z < hull.y + hull.length - g) {
          const edge = x < hull.x ? hull.x : hull.x + hull.width;
          runs.push({ x: Math.min(x, edge), y: z - g / 2, width: Math.abs(x - edge), length: g });
        }
        if (x > hull.x + g && x < hull.x + hull.width - g) {
          const edge = z < hull.y ? hull.y : hull.y + hull.length;
          runs.push({ x: x - g / 2, y: Math.min(z, edge), width: g, length: Math.abs(z - edge) });
        }
      }
      const run = runs.filter((candidate) => [...footprints, ...passages.map((p) => p.rect),
        ...equipment.filter((entry) => entry.id !== id).map((entry) => entry.rect)].every((obstacle) => !overlaps(candidate, obstacle)))
        .sort((a, b) => a.width + a.length - b.width - b.length)[0];
      if (run) conduits.push([run.x + run.width / 2, ground + 0.06, run.y + run.length / 2, run.width, 0.12, run.length]);
    }
  }
  for (const { rect: r, height: h, alongX, open } of passages) {
    const span = alongX ? r.width : r.length, clear = alongX ? r.length : r.width;
    const x = r.x + r.width / 2, z = r.y + r.length / 2;
    const plate = (parts: Part[], along: number, across: number, y: number, d: number, w: number, height: number) =>
      parts.push(alongX ? [x + along, y, z + across, d, height, w] : [x + across, y, z + along, w, height, d]);
    // Build the casing outside the logical clear width and height.
    if (span > 0.05) {
      plate(blankets, 0, 0, h + 0.065, span, clear + 0.26, 0.13);
      plate(steel, 0, 0, -0.10, span, clear + 0.24, 0.18);
      for (const side of [-1, 1]) plate(blankets, 0, side * (clear / 2 + 0.055), h / 2, span, 0.11, h);
    }
    for (const along of span > 0.6 ? [-span / 2, span / 2] : [0]) {
      plate(steel, along, 0, h + 0.11, 0.24, clear + 0.36, 0.18);
      for (const side of [-1, 1]) plate(steel, along, side * (clear / 2 + 0.10), h / 2, 0.24, 0.17, h + 0.18);
    }
    if (!open) plate(bulkheads, 0, 0, h / 2, 0.12, clear, h);
  }
  const geometry = new BoxGeometry(1, 1, 1);
  const matrix = new Matrix4();
  for (const [parts, color, roughness, metalness] of [
    [pads, "#595652", 0.95, 0],
    [steel, "#84919e", 0.38, 0.75],
    [conduits, "#343a3d", 0.65, 0.35],
    [blankets, "#ddd6c5", 0.74, 0.12],
    [bulkheads, "#806954", 0.46, 0.55],
  ] as const) {
    if (!parts.length) continue;
    const mesh = new InstancedMesh(geometry, new MeshStandardMaterial({ color, roughness, metalness }), parts.length);
    parts.forEach(([x, y, z, w, h, l], i) => {
      matrix.makeScale(w, h, l).setPosition(x, y, z);
      mesh.setMatrixAt(i, matrix);
    });
    mesh.castShadow = mesh.receiveShadow = true;
    group.add(mesh);
  }
  return {
    group,
    dispose: () => {
      geometry.dispose();
      for (const child of group.children) {
        const mesh = child as InstancedMesh<BoxGeometry, MeshStandardMaterial>;
        mesh.dispose();
        mesh.material.dispose();
      }
    },
  };
}
