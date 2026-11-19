import type { HabitatScenario, HabitatZone, ZoneType } from "./types";

const z = (id: string, type: ZoneType, name: string, x: number, y: number, width: number, length: number): HabitatZone => ({ id, type, name, rect: { x, y, width, length } });

// Demo scenario with three intentional issues: Storage overlaps Lab / work (GEO-02),
// Exercise touches Lab / work (NOISE-01) and Medical bay intrudes on the exit clearance (EGR-02).
// A 2 m corridor runs along y = 3..5 between the top and bottom rows.
export function demoScenario(now = new Date().toISOString()): HabitatScenario {
  return {
    id: "demo-" + now,
    name: "Demo — Lunar outpost (with issues)",
    crewSize: 4,
    missionDurationDays: 180,
    habitat: { shape: "rectangle", width: 12, length: 8, clearHeight: 2.4 },
    exits: [{ id: "exit-1", position: { x: 0, y: 4 }, width: 1 }],
    zones: [
      z("z-hygiene", "hygiene", "Hygiene", 0, 0, 2.5, 2.5),
      z("z-food", "food", "Galley", 4, 0, 3, 2.5),
      z("z-sleep", "sleep", "Crew quarters", 8, 0, 4, 3),
      z("z-medical", "medical", "Medical bay", 1, 4, 2, 2),
      z("z-storage", "storage", "Storage", 3, 5, 2.5, 3),
      z("z-work", "work", "Lab / work", 5, 5, 3, 3),
      z("z-exercise", "exercise", "Exercise", 8, 5, 3, 3),
    ],
    createdAt: now,
    updatedAt: now,
  };
}
