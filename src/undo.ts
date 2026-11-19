import type { HabitatScenario, HabitatZone, Rect } from "./domain/types";

// Undo stores inverse operations, not whole-scenario snapshots, so undoing one zone edit never
// reverts unrelated edits made since (scenario form, other zones).
export type UndoEntry =
  | { kind: "delete"; zone: HabitatZone; index: number }
  | { kind: "add"; zoneId: string; name: string }
  | { kind: "rect"; zoneId: string; name: string; rect: Rect }
  // Snapshot of whole zones (null = the zone did not exist). Used for applied optimizer suggestions
  // (one step even when two zones change) and for every redo step.
  | { kind: "zones"; label: string; zones: { id: string; zone: HabitatZone | null; index: number }[] };

export const UNDO_LIMIT = 100;

export const pushUndo = (stack: UndoEntry[], e: UndoEntry): UndoEntry[] => [...stack, e].slice(-UNDO_LIMIT);

export function undoLabel(e: UndoEntry): string {
  return e.kind === "delete" ? `Undo delete ${e.zone.name}` : e.kind === "add" ? `Undo add ${e.name}` : e.kind === "rect" ? `Undo move/resize ${e.name}` : `Undo ${e.label}`;
}

export const affectedIds = (e: UndoEntry): string[] => (e.kind === "delete" ? [e.zone.id] : e.kind === "zones" ? e.zones.map((z) => z.id) : [e.zoneId]);

// Captures the current state of the given zones, so it can be restored later (undo of an apply, or redo).
export function snapshot(s: HabitatScenario, ids: string[], label: string): UndoEntry {
  return { kind: "zones", label, zones: ids.map((id) => { const index = s.zones.findIndex((z) => z.id === id); return { id, zone: index === -1 ? null : s.zones[index], index: index === -1 ? s.zones.length : index }; }) };
}

// The redo step for an undo entry: the state of its zones right now, before the undo is applied.
export const redoFor = (s: HabitatScenario, e: UndoEntry): UndoEntry => snapshot(s, affectedIds(e), undoLabel(e).replace(/^Undo /, ""));

// Returns the restored scenario and the zone to select (undefined = leave selection as is).
export function applyUndo(s: HabitatScenario, e: UndoEntry): { scenario: HabitatScenario; select?: string | null } {
  switch (e.kind) {
    case "delete": {
      if (s.zones.some((z) => z.id === e.zone.id)) return { scenario: s };
      const zones = [...s.zones];
      zones.splice(Math.min(e.index, zones.length), 0, e.zone);
      return { scenario: { ...s, zones }, select: e.zone.id };
    }
    case "add":
      return { scenario: { ...s, zones: s.zones.filter((z) => z.id !== e.zoneId) }, select: null };
    case "rect":
      if (!s.zones.some((z) => z.id === e.zoneId)) return { scenario: s };
      return { scenario: { ...s, zones: s.zones.map((z) => (z.id === e.zoneId ? { ...z, rect: e.rect } : z)) }, select: e.zoneId };
    case "zones": {
      let zones = s.zones;
      for (const item of e.zones) {
        const i = zones.findIndex((z) => z.id === item.id);
        if (item.zone === null) zones = zones.filter((z) => z.id !== item.id);
        else if (i !== -1) zones = zones.map((z) => (z.id === item.id ? item.zone! : z));
        else { zones = [...zones]; zones.splice(Math.min(item.index, zones.length), 0, item.zone); }
      }
      const present = e.zones.find((z) => z.zone !== null);
      return { scenario: { ...s, zones }, select: present ? present.id : null };
    }
  }
}

export const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.length === b.length;
