import * as THREE from "three";
import { allZones, floorOfZone, GROUND_ID } from "../domain/building";
import type { HabitatScenario } from "../domain/types";
import { toScene } from "./coords";

// ROOM LABELS (P3): name tags floating over the rooms (all rooms when switched on, the selected room always).
// Drawn on top of the architecture; display only.
function nameTag(text: string, selected: boolean): THREE.Sprite {
  const c = document.createElement("canvas");
  const g = c.getContext("2d");
  const font = `${selected ? 700 : 600} 40px system-ui, sans-serif`;
  let w = 300;
  if (g) { g.font = font; w = Math.ceil(g.measureText(text).width) + 40; }
  c.width = w; c.height = 64;
  if (g) {
    g.fillStyle = selected ? "rgba(8,47,73,0.95)" : "rgba(8,12,20,0.78)";
    g.beginPath(); g.roundRect?.(0, 0, w, 64, 14); if (!g.roundRect) g.rect(0, 0, w, 64); g.fill();
    if (selected) { g.strokeStyle = "#67e8f9"; g.lineWidth = 6; g.stroke(); }
    g.fillStyle = selected ? "#a5f3fc" : "#e5e7eb"; g.font = font; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, w / 2, 34);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  const h = selected ? 0.42 : 0.32;
  s.scale.set((h * w) / 64, h, 1);
  s.renderOrder = 12;
  return s;
}

export class RoomLabels {
  readonly group = new THREE.Group();
  constructor(private scene: THREE.Scene) { this.group.name = "room-labels"; scene.add(this.group); }
  set(s: HabitatScenario, y: (floorId: string) => number, height: number, selectedId: string | null, all: boolean, visible: (floorId: string) => boolean) {
    this.clear();
    for (const z of allZones(s)) {
      const sel = z.id === selectedId;
      if (!all && !sel) continue;
      const f = floorOfZone(s, z.id) ?? GROUND_ID;
      if (!visible(f)) continue;
      const c = toScene(s.habitat, { x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 }, y(f) + height + (sel ? 0.55 : 0.3));
      const t = nameTag(z.name, sel);
      t.position.set(c.x, c.y, c.z);
      this.group.add(t);
    }
  }
  clear() { for (const o of [...this.group.children]) { o.removeFromParent(); const m = (o as THREE.Sprite).material; m.map?.dispose(); m.dispose(); } }
  dispose() { this.clear(); this.scene.remove(this.group); }
}
