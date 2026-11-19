import type { HabitatScenario, HabitatZone, Rect } from "./domain/types";

// Undo stores inverse operations, not whole-scenario snapshots, so undoing one zone edit never
// reverts unrelated edits made since (scenario form, other zones).
export type UndoEntry =
  | { kind: "delete"; zone: HabitatZone; index: number }
  | { kind: "add"; zoneId: string; name: string }
  | { kind: "rect"; zoneId: string; name: string; rect: Rect };

export const UNDO_LIMIT = 100;

export const pushUndo = (stack: UndoEntry[], e: UndoEntry): UndoEntry[] => [...stack, e].slice(-UNDO_LIMIT);

export function undoLabel(e: UndoEntry): string {
  return e.kind === "delete" ? `Undo delete ${e.zone.name}` : e.kind === "add" ? `Undo add ${e.name}` : `Undo move/resize ${e.name}`;
}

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
  }
}

export const sameRect = (a: Rect, b: Rect) => a.x === b.x && a.y === b.y && a.width === b.width && a.length === b.length;
