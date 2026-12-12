import type { Hull } from "./hull";

// Units: metres. Origin is the habitat's top-left corner; x grows right, y grows down.
// A Rect's (x, y) is its top-left corner.

export type ZoneType = "sleep" | "exercise" | "hygiene" | "food" | "work" | "medical" | "storage";

export const ZONE_TYPES: ZoneType[] = ["sleep", "exercise", "hygiene", "food", "work", "medical", "storage"];

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; length: number };

export type Side = "north" | "south" | "east" | "west";
// Door centre is `offset` metres along `side`, measured from its left end (north/south) or top end (east/west).
// M11 (optional, backward compatible): `width` = clear opening width in metres (absent = ASSUMPTIONS.doorWidth);
// `state` = how the door behaves in an evacuation: "normal" (absent), "self-closing" (opens, adds a delay),
// "locked" (cannot be opened from inside without a key: the room has no evacuation route).
export type DoorState = "normal" | "self-closing" | OperationalState;
export type Door = { id?: string; height?: number; side: Side; offset: number; width?: number; state?: DoorState };

// `door` is optional for backward compatibility: zones saved before doors existed are treated as
// accessible from any side (and flagged with EGR-05).
// `locked` (optional): the optimizer must never move, rotate, swap, re-door or delete this zone.
export type HabitatZone = { id: string; type: ZoneType; name: string; rect: Rect; notes?: string; crewExcluded?: boolean; equipmentKg?: number; door?: Door; additionalDoors?: Door[]; locked?: boolean };

// One-way walking trips per crew member per day between two zone types. USER-CONFIGURABLE ASSUMPTION,
// not researched human-factors data. Used only for the optimizer's daily-walking metric.
export type DailyTrip = { a: ZoneType; b: ZoneType; perCrewPerDay: number };

// position = centre of the exit opening, on the habitat boundary.
export type OperationalState = "open" | "closed" | "locked" | "disabled" | "failed";
export type Exit = { id: string; position: Point; width: number; height?: number; emergency?: boolean; kind?: "entrance" | "airlock"; hatches?: { inner: boolean; outer: boolean }; state?: OperationalState };
export type Habitat = { shape: "rectangle" | "cylinder"; width: number; length: number; clearHeight: number; wallThickness?: number; floorPitch?: number; supports?: Point[] };

// MULTI-STOREY (M9). Optional and additive: a layout without `building` is a single-floor habitat exactly as
// before. The ground floor is always the top-level habitat/exits/zones (elevation 0, id GROUND_ID); `floors`
// holds the other storeys, which share the ground floor's origin (top-left corner) and units (metres).
export type ConnectionKind = "stair" | "elevator" | "ladder" | "shaft";
export type UtilityKind = "power" | "water" | "air" | "comms";
// elevation = height of the floor surface above the ground floor surface (m); may be negative (lower level).
export type Floor = { id: string; name: string; elevation: number; clearHeight: number; width: number; length: number; supports?: Point[]; zones: HabitatZone[] };
// A vertical connection has one footprint (rect) on every floor it serves; floorIds must be consecutive storeys.
export type VerticalConnection = { id: string; name: string; kind: ConnectionKind; rect: Rect; floorIds: string[]; utilities?: UtilityKind[] };
export type Building = { groundName?: string; floors: Floor[]; connections: VerticalConnection[] };

export const MODULE_KINDS = ["habitation", "laboratory", "medical", "greenhouse", "storage", "airlock", "life support"] as const;
export type ModuleKind = typeof MODULE_KINDS[number];
export type HabitatModule = Pick<HabitatScenario, "id" | "name" | "habitat" | "exits" | "zones" | "building"> & {
  kind: ModuleKind;
  position: Point;
  isolated?: boolean;
};
export type ModuleConnection = {
  id: string;
  from: string;
  to: string;
  kind: "corridor" | "airlock" | "door";
  width: number;
  height: number;
  state: OperationalState;
};

export type HabitatScenario = {
  id: string;
  name: string;
  crewSize: number;
  missionDurationDays: number;
  habitat: Habitat;
  exits: Exit[];
  zones: HabitatZone[];
  dailyTrips?: DailyTrip[]; // per-layout copy of the trip table; absent = ASSUMPTIONS.dailyTrips
  building?: Building; // M9: other storeys and vertical connections; absent = single floor
  modules?: HabitatModule[];
  moduleConnections?: ModuleConnection[];
  coreIsolated?: boolean;
  hull?: Hull; // curved pressure shell (cylinder, linked modules, inflatable, dome); absent = rectangular box
  createdAt: string;
  updatedAt: string;
};

export type Severity = "error" | "warning" | "info";
export type Category = "geometry" | "space" | "adjacency" | "noise" | "egress" | "structure";

export type SafetyCategory = "Structural Integrity" | "Pressure Integrity" | "Emergency Evacuation" | "Module Connectivity" | "Life Support";

export type Finding = {
  safetyCategory?: SafetyCategory;
  location?: { moduleId: string; floorId?: string; point?: Point };
  affectedModuleIds?: string[];
  id: string;
  ruleId: string;
  severity: Severity;
  category: Category;
  title: string;
  message: string;
  affectedZoneIds: string[];
  evidence?: Record<string, string | number | boolean>;
  recommendation: string;
};

export type RouteStatus = "clear" | "restricted";
// A computed evacuation route from a zone's door to the exit. `narrowCells` are grid cells on the
// path where the clear width is below minPassageWidth.
// `via` (M9): the vertical connection this floor's route leads to; distanceM then includes the rest of the
// way to the exterior exit (vertical travel and the walk on the other floors).
export type Route = { zoneId: string; points: Point[]; status: RouteStatus; distanceM: number; timeS: number; narrowCells: Rect[]; via?: string };

export type AuditResult = {
  overallStatus: "safe" | "caution" | "unsafe";
  score: number;
  scoreBreakdown: Array<{ category: Category; label: string; score: number; maxScore: number; explanation: string }>;
  // P0-1: the category sum before the unsafe cap, present only when the cap lowered the score.
  scoreCappedFrom?: number;
  findings: Finding[];
  metrics: {
    totalFloorArea: number;
    occupiedArea: number;
    areaPerCrewMember: number;
    volumePerCrewMember: number;
    reachableZoneCount: number;
    totalZoneCount: number;
  };
  routes: Route[];
  auditedAt: string;
};
