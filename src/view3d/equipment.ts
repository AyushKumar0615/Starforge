import type { LsState, Status } from "../sim/lifeSupport";
import { itemBounds, type Structure } from "./structure";

// HABITAT EQUIPMENT (M12, pure). Furniture that is wired to the life-support simulation:
// - Life-support unit: V switches the O2 generator and CO2 scrubber together; its status light shows them.
// - Technical rack: V switches the ventilation fans; its light shows them.
// - Emergency kit: V releases emergency O2 from the reserve; its light blinks red while releasing.
// Lights are the furniture's own light parts (recoloured per instance), so nothing extra is drawn.

export type EquipmentAction = "life-support" | "fans" | "release-o2";
// M13: failed equipment is repaired instead of switched; the emergency kit in a burning room is its extinguisher.
export const EQUIPMENT: Record<string, { action: EquipmentAction; verb: (s: LsState, ctx?: { fireHere?: boolean }) => string }> = {
  "Life-support unit": { action: "life-support", verb: (s) => ((s.failed ?? []).some((k) => k === "o2Generator" || k === "scrubber") ? "repair life support" : s.systems.o2Generator && s.systems.scrubber ? "switch life support off" : "switch life support on") },
  "Technical rack": { action: "fans", verb: (s) => ((s.failed ?? []).includes("fans") ? "repair ventilation" : s.systems.fans ? "switch ventilation off" : "switch ventilation on") },
  "Emergency kit": { action: "release-o2", verb: (s, ctx) => (ctx?.fireHere ? "use the extinguisher (fire suppression)" : s.reserveO2Kg > 0 ? (s.events.releasing ? "releasing emergency O₂…" : "release emergency O₂") : "emergency O₂ reserve empty") },
};
export const zoneOfItem = (itemId: string) => itemId.slice(0, itemId.lastIndexOf(":"));
export type Equipment = { itemId: string; label: string; x: number; z: number; y: number };
export const EQUIP_REACH = 1.5;

export function equipmentOf(st: Structure): Equipment[] {
  const seen = new Set<string>(), out: Equipment[] = [];
  for (const p of st.parts) {
    if (!p.itemId || !p.label || !EQUIPMENT[p.label] || seen.has(p.itemId)) continue;
    seen.add(p.itemId);
    const b = itemBounds(st, p.itemId)!;
    out.push({ itemId: p.itemId, label: p.label, x: b.centre.x, z: b.centre.z, y: b.centre.y });
  }
  return out;
}
export function nearestEquipment(list: Equipment[], p: { x: number; z: number }): Equipment | null {
  let best: Equipment | null = null, bd = EQUIP_REACH;
  for (const e of list) { const d = Math.hypot(e.x - p.x, e.z - p.z); if (d <= bd) { bd = d; best = e; } }
  return best;
}

const active = (s: LsState, k: keyof LsState["systems"]) => s.systems[k] && !s.shed.includes(k) && !s.failed?.includes(k);
// Status-light colour of a piece of equipment for the current simulation state.
export function statusColor(label: string, s: LsState, overall: Status): string | null {
  if (label === "Life-support unit") {
    if (overall === "unsafe") return "#ef4444";
    const a = active(s, "o2Generator"), b = active(s, "scrubber");
    return a && b ? "#34d399" : a || b ? "#fbbf24" : "#4b5563";
  }
  if (label === "Technical rack") return active(s, "fans") ? "#38bdf8" : "#4b5563";
  if (label === "Emergency kit") return s.events.releasing ? "#ff2d2d" : s.reserveO2Kg > 0 ? "#fca5a5" : "#4b5563";
  return null;
}
