import { radialAngle, radialPoint } from "./envelope";
import { axisHeight, type Hull, type HullKind } from "./hull";
import type { HabitatScenario, HabitatZone, Side, ZoneType } from "./types";

// REAL-WORLD-INSPIRED EXAMPLE HABITATS. Each one is a complete layout inside a curved hull, laid out so the
// rooms fit the shell and the crew can walk to the exit. Sizes are rounded public figures (see HULL_SOURCES);
// room plans and crew numbers are illustrative, not taken from any real mission.

const z = (id: string, type: ZoneType, name: string, x: number, y: number, width: number, length: number, side: Side): HabitatZone =>
  ({ id, type, name, rect: { x, y, width, length }, door: { side, offset: (side === "north" || side === "south" ? width : length) / 2 } });

export type HullExample = { kind: HullKind; label: string; summary: string; make: (now?: string) => HabitatScenario };

// ISS-class rigid cylinder, 4.4 m inside diameter, 12 m long. The flat deck spans the 4 m chord; a 1 m
// aisle runs down the middle and racks/rooms line both sides, as in ISS modules.
function cylinderModule(now = new Date().toISOString()): HabitatScenario {
  const hull: Hull = { kind: "cylinder", diameter: 4.4 };
  return {
    id: "example-cylinder-" + now, name: "Example — Rigid cylinder module (ISS-class)", crewSize: 3, missionDurationDays: 180,
    habitat: { shape: "rectangle", width: 12, length: 4, clearHeight: 2.4 }, hull,
    exits: [{ id: "exit-1", position: { x: 0, y: 2 }, width: 1 }],
    zones: [
      z("cy-hygiene", "hygiene", "Hygiene", 0, 0, 2, 1.5, "south"),
      z("cy-storage", "storage", "Stowage racks", 2, 0, 3.6, 1.5, "south"),
      z("cy-sleep", "sleep", "Crew quarters", 6, 0, 6, 1.5, "south"),
      z("cy-exercise", "exercise", "Exercise", 0, 2.5, 2, 1.5, "north"),
      z("cy-food", "food", "Galley", 3, 2.5, 3, 1.5, "north"),
      z("cy-work", "work", "Science racks", 6.5, 2.5, 3, 1.5, "north"),
      z("cy-medical", "medical", "Medical", 10, 2.5, 2, 1.5, "north"),
    ],
    createdAt: now, updatedAt: now,
  };
}

// Three 6 m cylinder modules joined end to end. Every joint is a bulkhead with a 1.3 m hatch.
function linkedModules(now = new Date().toISOString()): HabitatScenario {
  const hull: Hull = { kind: "modules", diameter: 4.4, modules: 3, hatchWidth: 1.3 };
  return {
    id: "example-modules-" + now, name: "Example — Three linked modules (station string)", crewSize: 4, missionDurationDays: 180,
    habitat: { shape: "rectangle", width: 18, length: 4, clearHeight: 2.4 }, hull,
    exits: [{ id: "exit-1", position: { x: 0, y: 2 }, width: 1 }],
    zones: [
      // Module 1: node with hygiene, exercise and stowage
      z("lm-hygiene", "hygiene", "Hygiene", 0, 0, 2, 1.5, "south"),
      z("lm-storage", "storage", "Stowage", 2.5, 0, 3.5, 1.5, "south"),
      z("lm-exercise", "exercise", "Exercise", 1.5, 2.5, 2.5, 1.5, "north"),
      // Module 2: laboratory and galley
      z("lm-work", "work", "Laboratory", 6, 0, 3, 1.5, "south"),
      z("lm-medical", "medical", "Medical", 9.5, 0, 2.5, 1.5, "south"),
      z("lm-food", "food", "Galley", 6, 2.5, 3, 1.5, "north"),
      z("lm-storage2", "storage", "Lab stowage", 9.5, 2.5, 2.5, 1.5, "north"),
      // Module 3: habitation
      z("lm-sleep", "sleep", "Crew quarters A", 12, 0, 6, 1.5, "south"),
      z("lm-sleep2", "sleep", "Crew quarters B", 12.5, 2.5, 3.5, 1.5, "north"),
    ],
    createdAt: now, updatedAt: now,
  };
}

// TransHab-class expandable module, 8.2 m diameter, two decks joined by a stair.
function inflatableModule(now = new Date().toISOString()): HabitatScenario {
  const D = 8.2;
  const hull: Hull = { kind: "inflatable", diameter: D, wallHeight: 6 };
  return {
    id: "example-inflatable-" + now, name: "Example — Inflatable module, two decks (TransHab-class)", crewSize: 4, missionDurationDays: 90,
    habitat: { shape: "cylinder", width: D, length: D, clearHeight: 2.5 }, hull,
    exits: [{ id: "exit-1", position: { x: 0, y: D / 2 }, width: 1 }],
    zones: [
      z("in-hygiene", "hygiene", "Hygiene", 1.5, 1, 1.5, 2.5, "south"),
      z("in-storage", "storage", "Stowage", 3, 1, 1.8, 2.5, "south"),
      z("in-food", "food", "Galley & wardroom", 4.8, 1, 1.9, 2.5, "south"),
      z("in-exercise", "exercise", "Exercise", 1.5, 4.5, 3, 2.5, "north"),
    ],
    building: {
      groundName: "Lower deck",
      floors: [{ id: "in-deck-2", name: "Upper deck", elevation: 2.9, clearHeight: 2.5, width: D, length: D, zones: [
        z("in-sleep-a", "sleep", "Quarters A", 1.5, 1, 2.5, 2.5, "south"),
        z("in-sleep-b", "sleep", "Quarters B", 4, 1, 2.7, 2.5, "south"),
        z("in-work", "work", "Workstation", 1.5, 4.5, 1.8, 2.5, "north"),
        z("in-medical", "medical", "Medical", 3.3, 4.5, 1.7, 2.5, "north"),
      ] }],
      connections: [{ id: "in-stair", name: "Central stair", kind: "stair", rect: { x: 5, y: 4.5, width: 1.5, length: 2.5 }, floorIds: ["ground", "in-deck-2"] }],
    },
    createdAt: now, updatedAt: now,
  };
}

// 12 m surface dome (lunar or Mars outpost concept). A 2 m central hall runs from the airlock.
function surfaceDome(now = new Date().toISOString()): HabitatScenario {
  const hull: Hull = { kind: "dome", diameter: 12 };
  return {
    id: "example-dome-" + now, name: "Example — 12 m surface dome", crewSize: 4, missionDurationDays: 150,
    habitat: { shape: "cylinder", width: 12, length: 12, clearHeight: 2.6 }, hull,
    exits: [{ id: "exit-1", position: { x: 0, y: 6 }, width: 1 }],
    zones: [
      z("do-exercise", "exercise", "Exercise", 1.6, 2.2, 2.8, 2.8, "south"),
      z("do-hygiene", "hygiene", "Hygiene", 4.4, 2.2, 2, 2.8, "south"),
      z("do-storage", "storage", "Stowage", 6.4, 2.2, 2.4, 2.8, "south"),
      z("do-food", "food", "Galley", 8.8, 2.2, 1.6, 2.8, "south"),
      z("do-sleep", "sleep", "Crew quarters", 1.6, 7, 4, 2.8, "north"),
      z("do-work", "work", "Lab / work", 5.6, 7, 2.4, 2.8, "north"),
      z("do-medical", "medical", "Medical", 8, 7, 2.4, 2.8, "north"),
    ],
    createdAt: now, updatedAt: now,
  };
}

// ROCKET SECTION. Skylab orbital workshop (1973): the third stage of a Saturn V rocket, fitted out on the
// ground as a two-deck home. 6.6 m diameter, about 270 m³ habitable (NASA). Lower deck = crew quarters
// (sleep, waste management, wardroom, experiment area, as on Skylab); upper deck = the tall forward
// compartment with experiments and stowage, open up to the forward dome. The decks are linked by a hatch
// in the grid floor (the crew floats through it). Real Skylab was entered through the forward dome; the
// app's exit checks need a hatch on the lowest deck, so a side hatch stands in for it. Room sizes are
// illustrative; diameter, deck count and volume are public figures.
function skylabStage(now = new Date().toISOString()): HabitatScenario {
  const D = 6.6;
  const hull: Hull = { kind: "rocket", diameter: D, wallHeight: 6.5, microgravity: true };
  const hatch = { x: 5.0, y: 3.25, width: 1, length: 1 }; // in the aisle, at its far end
  return {
    id: "example-rocket-" + now, name: "Rocket section — Skylab stage, two decks", crewSize: 3, missionDurationDays: 84,
    habitat: { shape: "cylinder", width: D, length: D, clearHeight: 2.1 }, hull,
    // Side hatch on the shell circle, opening onto the 1.5 m aisle (y 3–4.5 m).
    exits: [{ id: "exit-1", position: radialPoint({ shape: "cylinder", width: D, length: D, clearHeight: 2.1 }, Math.PI - Math.asin(0.45 / 3.3)), width: 1 }],
    zones: [
      z("sk-sleep", "sleep", "Sleep compartments", 1.15, 0.8, 3.6, 2.2, "south"),
      z("sk-work", "work", "Experiment area", 1.3, 4.5, 1.9, 1.4, "north"),
      z("sk-medical", "medical", "Medical experiments", 3.2, 4.5, 2.1, 1.4, "north"),
    ],
    building: {
      groundName: "Crew quarters (lower deck)",
      floors: [{ id: "sk-forward", name: "Forward compartment (upper deck)", elevation: 2.3, clearHeight: 2.5, width: D, length: D, zones: [
        z("sk-exercise", "exercise", "Bike & exercise", 1.15, 0.8, 2.05, 2.2, "south"),
        z("sk-food", "food", "Wardroom", 3.2, 0.8, 2.25, 2.2, "south"),
        z("sk-hygiene", "hygiene", "Waste management", 1.3, 4.5, 1.2, 1.4, "north"),
        z("sk-storage", "storage", "Stowage lockers", 2.5, 4.5, 2.8, 1.4, "north"),
      ] }],
      connections: [{ id: "sk-hatch", name: "Floor hatch (float through)", kind: "ladder", rect: hatch, floorIds: ["ground", "sk-forward"] }],
    },
    createdAt: now, updatedAt: now,
  };
}

// ISRO Gaganyaan crew module: outside about 3.5 m across and 3.58 m tall, 8 m³ for 3 crew, one level. The
// shell here is the inside of the pressure vessel, sized so its volume is about 8 m³ (3.0 m across, 2.6 m
// tall: estimated). A capsule is a ride, not a home: the audit shows it is far below the space target for
// living, which is why the crew moves into the stage.
function gaganyaanCapsule(now = new Date().toISOString()): HabitatScenario {
  const D = 3;
  const hull: Hull = { kind: "capsule", diameter: D, wallHeight: 2.6, topDiameter: 0.8, microgravity: true };
  return {
    id: "example-capsule-" + now, name: "Rocket section — Gaganyaan crew module", crewSize: 3, missionDurationDays: 3,
    habitat: { shape: "cylinder", width: D, length: D, clearHeight: 2.0 }, hull,
    exits: [{ id: "exit-1", position: { x: 0, y: D / 2 }, width: 1 }],
    zones: [
      z("gy-work", "work", "Crew seats & controls", 0.6, 0.3, 1.2, 0.7, "south"),
      z("gy-food", "food", "Food & water", 1.8, 0.3, 0.6, 0.7, "south"),
      z("gy-hygiene", "hygiene", "Waste bag", 0.6, 2, 0.5, 0.7, "north"),
      z("gy-storage", "storage", "Stowage", 1.1, 2, 1.3, 0.7, "north"),
    ],
    createdAt: now, updatedAt: now,
  };
}

export const HULL_EXAMPLES: HullExample[] = [
  { kind: "cylinder", label: "Rigid cylinder (ISS-class)", summary: "4.4 m × 12 m tube, 3 crew", make: cylinderModule },
  { kind: "modules", label: "Three-segment tube (ISS-style)", summary: "3 × 6 m segments, 1.3 m hatches, 4 crew", make: linkedModules },
  { kind: "inflatable", label: "Inflatable, two decks", summary: "8.2 m expandable module, 4 crew", make: inflatableModule },
  { kind: "dome", label: "Surface dome", summary: "12 m dome on the Moon or Mars, 4 crew", make: surfaceDome },
  { kind: "rocket", label: "Rocket section: Skylab stage", summary: "6.6 m rocket stage, 2 decks, 0 g, 3 crew", make: skylabStage },
  { kind: "capsule", label: "Rocket section: Gaganyaan capsule", summary: "ISRO crew module, 8 m³ for 3: too small to live in", make: gaganyaanCapsule },
];

// Puts the current layout inside a hull of the chosen kind, keeping every room where it is. Tubes keep the
// deck and get a diameter whose chord at floor level is about the deck's length (y extent); round hulls
// get a square deck of the larger side. Returns the new scenario (exits are kept on the deck edge).
export function fitHull(s: HabitatScenario, kind: HullKind | "box"): HabitatScenario {
  if (kind === "box") { const { hull: _h, ...rest } = s; return rest; }
  const { width: W, length: L } = s.habitat;
  if (kind === "cylinder" || kind === "modules") {
    const diameter = Math.round(Math.max(L / 0.9, 2.2) * 10) / 10;
    const hull: Hull = kind === "modules" ? { kind, diameter, modules: Math.min(6, Math.max(2, Math.round(W / 6))), hatchWidth: 1.3 } : { kind, diameter };
    // A horizontal tube lies on a flat rectangular deck.
    return { ...s, hull, habitat: { ...s.habitat, shape: "rectangle" } };
  }
  const D = Math.max(W, L);
  const top = Math.max(...[0, ...(s.building?.floors ?? []).map((f) => f.elevation + f.clearHeight)], s.habitat.clearHeight);
  const hull: Hull = kind === "dome" ? { kind, diameter: D }
    : kind === "rocket" ? { kind, diameter: D, wallHeight: Math.max(top + 1, 4), microgravity: true }
    : kind === "capsule" ? { kind, diameter: D, wallHeight: Math.max(s.habitat.clearHeight + 1, 3), topDiameter: Math.max(0.5, Math.round(D * 0.3 * 10) / 10), microgravity: true }
    : { kind, diameter: D, wallHeight: Math.max(s.habitat.clearHeight + 0.5, 3) };
  return roundDeck({ ...s, hull }, D);
}

// Round hulls (dome, inflatable) sit on the circular footprint (habitat shape "cylinder") of the shell's
// diameter. Exits keep their direction from the centre and move onto the new circle.
export function roundDeck(s: HabitatScenario, D: number): HabitatScenario {
  const habitat = { ...s.habitat, shape: "cylinder" as const, width: D, length: D };
  const exits = s.exits.map((e) => ({ ...e, width: Math.min(e.width, D), position: radialPoint(habitat, radialAngle(s.habitat, e.position)) }));
  return { ...s, hull: { ...s.hull!, diameter: D }, habitat, exits };
}

// Centre headroom of a tube hull (for the UI).
export const tubeCentreHeadroom = (h: Hull, L: number) => Math.round((axisHeight(h, L) + h.diameter / 2) * 100) / 100;
