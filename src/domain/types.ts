// Units: metres. Origin is the habitat's top-left corner; x grows right, y grows down.
// A Rect's (x, y) is its top-left corner.

export type ZoneType = "sleep" | "exercise" | "hygiene" | "food" | "work" | "medical" | "storage";

export const ZONE_TYPES: ZoneType[] = ["sleep", "exercise", "hygiene", "food", "work", "medical", "storage"];

export type Point = { x: number; y: number };
export type Rect = { x: number; y: number; width: number; length: number };

export type Side = "north" | "south" | "east" | "west";
// Door centre is `offset` metres along `side`, measured from its left end (north/south) or top end (east/west).
export type Door = { side: Side; offset: number };

// `door` is optional for backward compatibility: zones saved before doors existed are treated as
// accessible from any side (and flagged with EGR-05).
// `locked` (optional): the optimizer must never move, rotate, swap, re-door or delete this zone.
export type HabitatZone = { id: string; type: ZoneType; name: string; rect: Rect; notes?: string; door?: Door; locked?: boolean };

// One-way walking trips per crew member per day between two zone types. USER-CONFIGURABLE ASSUMPTION,
// not researched human-factors data. Used only for the optimizer's daily-walking metric.
export type DailyTrip = { a: ZoneType; b: ZoneType; perCrewPerDay: number };

// position = centre of the exit opening, on the habitat boundary.
export type Exit = { id: string; position: Point; width: number };

export type HabitatScenario = {
  id: string;
  name: string;
  crewSize: number;
  missionDurationDays: number;
  habitat: { shape: "rectangle"; width: number; length: number; clearHeight: number };
  exits: Exit[];
  zones: HabitatZone[];
  dailyTrips?: DailyTrip[]; // per-layout copy of the trip table; absent = ASSUMPTIONS.dailyTrips
  createdAt: string;
  updatedAt: string;
};

export type Severity = "error" | "warning" | "info";
export type Category = "geometry" | "space" | "adjacency" | "noise" | "egress";

export type Finding = {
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
export type Route = { zoneId: string; points: Point[]; status: RouteStatus; distanceM: number; timeS: number; narrowCells: Rect[] };

export type AuditResult = {
  overallStatus: "safe" | "caution" | "unsafe";
  score: number;
  scoreBreakdown: Array<{ category: Category; label: string; score: number; maxScore: number; explanation: string }>;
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
