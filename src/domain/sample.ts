import type { HabitatScenario, HabitatZone, Side, ZoneType } from "./types";

// Each zone gets a centred door on `side`, facing the corridor.
const z = (id: string, type: ZoneType, name: string, x: number, y: number, width: number, length: number, side: Side): HabitatZone => ({ id, type, name, rect: { x, y, width, length }, door: { side, offset: (side === "north" || side === "south" ? width : length) / 2 } });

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
      z("z-hygiene", "hygiene", "Hygiene", 0, 0, 2.5, 2.5, "south"),
      z("z-food", "food", "Galley", 4, 0, 3, 2.5, "south"),
      z("z-sleep", "sleep", "Crew quarters", 8, 0, 4, 3, "south"),
      z("z-medical", "medical", "Medical bay", 1, 4, 2, 2, "north"),
      z("z-storage", "storage", "Storage", 3, 5, 2.5, 3, "north"),
      z("z-work", "work", "Lab / work", 5, 5, 3, 3, "north"),
      z("z-exercise", "exercise", "Exercise", 8, 5, 3, 3, "north"),
    ],
    createdAt: now,
    updatedAt: now,
  };
}

// M9 demo: three storeys sharing one stair, an elevator, an escape ladder between the upper decks and a
// utility riser. The ground floor is the single-floor demo above (with its intentional issues).
export function demoBuilding(now = new Date().toISOString()): HabitatScenario {
  const g = demoScenario(now);
  return {
    ...g,
    id: "demo-building-" + now,
    name: "Demo — Three-deck outpost",
    crewSize: 6,
    missionDurationDays: 365,
    building: {
      groundName: "Ground deck",
      floors: [
        { id: "deck-1", name: "Habitation deck", elevation: 2.8, clearHeight: 2.4, width: 12, length: 8, zones: [
          z("d1-sleep-a", "sleep", "Quarters A", 0, 0, 2.8, 3, "south"),
          z("d1-sleep-b", "sleep", "Quarters B", 4, 0, 4, 3, "south"),
          z("d1-hygiene", "hygiene", "Hygiene 2", 8, 0, 3, 3, "south"),
          z("d1-storage", "storage", "Stores", 0, 5, 3, 3, "north"),
          z("d1-exercise", "exercise", "Gym", 3.5, 5, 3, 3, "north"),
        ] },
        { id: "deck-2", name: "Lab deck", elevation: 5.6, clearHeight: 2.4, width: 12, length: 8, zones: [
          z("d2-work", "work", "Geology lab", 0, 0, 2.8, 3, "south"),
          z("d2-medical", "medical", "Clinic", 4, 0, 3, 3, "south"),
          z("d2-storage", "storage", "Sample store", 0, 5, 3, 3, "north"),
          z("d2-work2", "work", "Control room", 3.5, 5, 3, 3, "north"),
          z("d2-food", "food", "Hydroponics", 7, 5, 3.5, 3, "north"),
        ] },
      ],
      connections: [
        { id: "c-stair", name: "Main stair", kind: "stair", rect: { x: 11, y: 3, width: 1, length: 2 }, floorIds: ["ground", "deck-1", "deck-2"] },
        { id: "c-lift", name: "Cargo lift", kind: "elevator", rect: { x: 11, y: 5.5, width: 1, length: 1.5 }, floorIds: ["ground", "deck-1", "deck-2"] },
        { id: "c-ladder", name: "Escape ladder", kind: "ladder", rect: { x: 7.5, y: 3.5, width: 1, length: 1 }, floorIds: ["deck-1", "deck-2"] },
        { id: "c-riser", name: "Service riser", kind: "shaft", rect: { x: 3, y: 0.2, width: 0.8, length: 0.8 }, floorIds: ["ground", "deck-1", "deck-2"], utilities: ["power", "water", "air", "comms"] },
      ],
    },
  };
}
