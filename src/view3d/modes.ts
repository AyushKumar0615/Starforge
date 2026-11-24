import type { Side } from "../domain/types";
import type { Layer } from "./structure";

// VIEW MODES (advanced 3D). Pure: a mode is a set of default layer visibilities plus how the shell is
// treated (cut away towards the camera, clipped by a section plane, or see-through). The user's own layer
// toggles override the mode's defaults until the mode changes.

export type ViewMode = "exterior" | "interior" | "cutaway" | "section" | "transparent" | "structural";
export const VIEW_MODES: ViewMode[] = ["exterior", "interior", "cutaway", "section", "transparent", "structural"];
export const MODE_LABELS: Record<ViewMode, string> = { exterior: "Exterior", interior: "Interior", cutaway: "Cutaway", section: "Section", transparent: "Transparent", structural: "Structural" };
export const MODE_HELP: Record<ViewMode, string> = {
  exterior: "Closed habitat: hull, roof and windows.",
  interior: "Roof and ceilings removed to look into every room.",
  cutaway: "Roof, ceilings and the hull walls facing the camera are removed.",
  section: "A vertical cutting plane slices the habitat; move it with the slider.",
  transparent: "Hull, roof, walls and ceilings are see-through.",
  structural: "Walls, doors, hull, columns and vertical connections; furniture and fittings hidden.",
};
export type Overlay = "routes" | "safety" | "analysis";
export const OVERLAYS: Overlay[] = ["routes", "safety", "analysis"];
export type LayerKey = Layer | Overlay;

export type ModeSpec = {
  layers: Record<LayerKey, boolean>;
  cutaway: boolean; // hide hull sides facing the camera
  section: boolean; // apply the section plane
  // Opacity for see-through materials (null = opaque).
  shellOpacity: number | null;
  wallOpacity: number | null;
};

const ALL: Record<LayerKey, boolean> = { vertical: true, utilities: true, floor: true, shell: true, roof: true, walls: true, doors: true, windows: true, ceilings: true, lighting: true, structure: true, furniture: true, routes: true, safety: true, analysis: true };

export function modeSpec(mode: ViewMode): ModeSpec {
  const base: ModeSpec = { layers: { ...ALL }, cutaway: false, section: false, shellOpacity: null, wallOpacity: null };
  switch (mode) {
    case "exterior": return base;
    case "interior": return { ...base, layers: { ...ALL, roof: false, ceilings: false } };
    case "cutaway": return { ...base, cutaway: true, layers: { ...ALL, roof: false, ceilings: false } };
    case "section": return { ...base, section: true };
    case "transparent": return { ...base, shellOpacity: 0.18, wallOpacity: 0.3 };
    case "structural": return { ...base, shellOpacity: 0.35, layers: { ...ALL, roof: false, ceilings: false, furniture: false, lighting: false, windows: false, analysis: false } };
  }
}

// Mode defaults with the user's overrides on top.
export function visibleLayers(mode: ViewMode, overrides: Partial<Record<LayerKey, boolean>>): Record<LayerKey, boolean> {
  return { ...modeSpec(mode).layers, ...overrides };
}

// Hull sides between the camera and the habitat (in scene coordinates, habitat centred on the origin):
// a side is cut away when the camera is beyond its outer face. Plan views from straight above cut nothing.
export function cutawaySides(camera: { x: number; z: number }, width: number, length: number): Side[] {
  const out: Side[] = [];
  if (camera.z < -length / 2) out.push("north");
  if (camera.z > length / 2) out.push("south");
  if (camera.x < -width / 2) out.push("west");
  if (camera.x > width / 2) out.push("east");
  return out;
}

// Section plane: keeps the part of the habitat with (axis coordinate) ≤ position, position as a 0–1
// fraction of the habitat extent along that axis. Returns the plane as normal + constant (Three.js form:
// points with normal·p + constant ≥ 0 are kept).
export function sectionPlane(axis: "x" | "z", fraction: number, width: number, length: number): { normal: [number, number, number]; constant: number } {
  const ext = axis === "x" ? width : length;
  const at = -ext / 2 + Math.min(Math.max(fraction, 0), 1) * ext;
  return { normal: axis === "x" ? [-1, 0, 0] : [0, 0, -1], constant: at };
}
