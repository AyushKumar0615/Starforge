# Data Model

Use TypeScript types; adapt names as implementation evolves.

```ts
type ZoneType =
  | "sleep"
  | "exercise"
  | "hygiene"
  | "food"
  | "work"
  | "medical"
  | "storage";

type Point = { x: number; y: number };

type Rect = {
  x: number;       // top-left x in logical habitat units
  y: number;       // top-left y in logical habitat units
  width: number;
  length: number;  // vertical dimension; use consistently
};

type HabitatZone = {
  id: string;
  type: ZoneType;
  name: string;
  rect: Rect;
  notes?: string;
};

type HabitatScenario = {
  id: string;
  name: string;
  crewSize: number;
  missionDurationDays: number;
  habitat: {
    shape: "rectangle";
    width: number;
    length: number;
    clearHeight: number;
  };
  exits: Array<{ id: string; position: Point; width: number }>;
  zones: HabitatZone[];
  createdAt: string;
  updatedAt: string;
};

type Finding = {
  id: string;
  ruleId: string;
  severity: "error" | "warning" | "info";
  category: string;
  title: string;
  message: string;
  affectedZoneIds: string[];
  evidence?: Record<string, string | number | boolean>;
  recommendation: string;
};

type AuditResult = {
  overallStatus: "safe" | "caution" | "unsafe";
  score: number;
  scoreBreakdown: Array<{
    category: string;
    score: number;
    maxScore: number;
    explanation: string;
  }>;
  findings: Finding[];
  metrics: {
    totalFloorArea: number;
    occupiedArea: number;
    areaPerCrewMember: number;
    reachableZoneCount: number;
    totalZoneCount: number;
  };
  auditedAt: string;
};
```

## Validation

- IDs must be unique.
- Crew size and mission duration must be positive.
- Habitat dimensions must be positive.
- Zone width and length must be positive.
- Coordinates and dimensions must be finite numbers.
- Exit must be inside or on the habitat boundary according to the documented convention.
- Persisted records must be schema-versioned and validated when loaded.

## Zone doors (ORBITAL 2.0)

```ts
type Side = "north" | "south" | "east" | "west";
type Door = { side: Side; offset: number }; // door centre, metres from the left (north/south) or top (east/west) end of that side
type HabitatZone = { /* … */ door?: Door };   // optional: absent = any side (older layouts)
```
The door is a 1 m opening (`ASSUMPTIONS.doorWidth`). Its offset must be 0–100 m and is clamped to the side when used.

## Optimization fields (ORBITAL 2.1, optional)

```ts
type HabitatZone = { /* … */ locked?: boolean };  // optimizer must never move, rotate, swap, re-door or delete it
type DailyTrip = { a: ZoneType; b: ZoneType; perCrewPerDay: number };  // one-way trips per crew member per day
type HabitatScenario = { /* … */ dailyTrips?: DailyTrip[] };  // per-layout copy; absent = ASSUMPTIONS.dailyTrips
```
The daily-trip numbers are **user-configurable assumptions, not researched facts**. Validation:
- `a` and `b` must be two different zone types, and each pair may appear only once (in either order).
- `perCrewPerDay` must be 0–50.
- `locked` must be a boolean if present.
