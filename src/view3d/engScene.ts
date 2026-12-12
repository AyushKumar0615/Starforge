import * as THREE from "three";
import type { HabitatScenario } from "../domain/types";
import { allZones } from "../domain/building";
import { levelColor, type Overlay } from "../sim/engOverlays";
import { toScene } from "./coords";

// ENGINEERING OVERLAY LAYER (P1): a coloured floor tint and a value label per room for one overlay
// (sim/engOverlays.ts). Display only; the values and their source are in the overlay.
function tag(text: string, color: string): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 256; c.height = 72;
  const g = c.getContext("2d");
  if (g) {
    g.fillStyle = "rgba(8,12,20,0.85)"; g.fillRect(0, 0, 256, 72);
    g.fillStyle = color; g.fillRect(0, 0, 10, 72);
    g.fillStyle = "#f8fafc"; g.font = "bold 38px system-ui, sans-serif"; g.textAlign = "center"; g.textBaseline = "middle";
    g.fillText(text, 133, 38);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(1.2, 0.34, 1);
  s.renderOrder = 9;
  return s;
}

export class EngScene {
  readonly group = new THREE.Group();
  constructor(private scene: THREE.Scene) { this.group.name = "engineering-overlay"; scene.add(this.group); }

  set(s: HabitatScenario, o: Overlay, y: (floorId: string) => number) {
    this.clear();
    const zones = new Map(allZones(s).map((z) => [z.id, z]));
    for (const r of o.rooms) {
      const z = zones.get(r.zoneId);
      if (!z) continue;
      const col = levelColor(r.level);
      const c = toScene(s.habitat, { x: z.rect.x + z.rect.width / 2, y: z.rect.y + z.rect.length / 2 }, y(r.floorId));
      const tint = new THREE.Mesh(new THREE.PlaneGeometry(Math.max(0.1, z.rect.width - 0.1), Math.max(0.1, z.rect.length - 0.1)).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.75, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2 }));
      tint.position.set(c.x, c.y + 0.12, c.z);
      tint.renderOrder = 4;
      this.group.add(tint);
      const l = tag(r.text, col);
      l.position.set(c.x, c.y + 1.2, c.z);
      this.group.add(l);
    }
  }

  clear() {
    for (const o of [...this.group.children]) {
      o.removeFromParent();
      const m = o as THREE.Mesh; m.geometry?.dispose();
      const mat = m.material as THREE.Material & { map?: THREE.Texture }; mat?.map?.dispose(); mat?.dispose?.();
    }
  }
  dispose() { this.clear(); this.scene.remove(this.group); }
}
