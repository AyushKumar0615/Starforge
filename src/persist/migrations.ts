import { ZONE_META } from "../zoneMeta";

// Versioned migrations for stored layouts and layout files ("orbital-layouts" format).
//
// Every format change adds exactly one step { from: n, to: n + 1 } to MIGRATIONS and bumps SCHEMA_VERSION in
// storage.ts. Data of any older version is taken through every later step in order, so a version-1 record goes
// 1 → 2 → 3 → … and no step ever has to know about versions other than its own `from`.
// A step receives one raw scenario (unknown: old data is not trusted) and returns the upgraded scenario.
// It must never throw and must return its input unchanged (the same object) when there is nothing to do.
export type Migration = { from: number; to: number; describe: string; up: (scenario: unknown, ctx: MigrationContext) => unknown };
export type MigrationContext = { newId: () => string };

const isObj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null && !Array.isArray(v);
const blank = (v: unknown) => typeof v === "string" && v.trim() === "";
const padded = (v: unknown) => typeof v === "string" && v !== v.trim();

// Every zone list of a layout: the ground floor, each storey, and the same inside each module.
function zoneLists(s: Record<string, any>): unknown[][] {
  const ofPart = (p: Record<string, any>): unknown[][] => [
    Array.isArray(p.zones) ? p.zones : [],
    ...(isObj(p.building) && Array.isArray(p.building.floors) ? p.building.floors.map((f: any) => (isObj(f) && Array.isArray(f.zones) ? f.zones : [])) : []),
  ];
  return [...ofPart(s), ...(Array.isArray(s.modules) ? s.modules.filter(isObj).flatMap(ofPart) : [])];
}

// Rebuilds the layout with `fix` applied to every zone, sharing unchanged parts.
function mapZones(s: Record<string, any>, fix: (z: Record<string, any>) => Record<string, any>) {
  const list = (zs: unknown) => (Array.isArray(zs) ? zs.map((z) => (isObj(z) ? fix(z) : z)) : zs);
  const part = (p: Record<string, any>) => ({
    ...p,
    ...(Array.isArray(p.zones) ? { zones: list(p.zones) } : {}),
    ...(isObj(p.building) && Array.isArray(p.building.floors) ? { building: { ...p.building, floors: p.building.floors.map((f: any) => (isObj(f) ? { ...f, zones: list(f.zones) } : f)) } } : {}),
  });
  return { ...part(s), ...(Array.isArray(s.modules) ? { modules: s.modules.map((m: any) => (isObj(m) ? part(m) : m)) } : {}) };
}

// Trims zone ids and names. A blank name becomes the zone type's label; a blank id, or one that collides with
// another zone once trimmed, gets a fresh unique id. Returns the input itself when every zone is already clean.
export function normalizeZoneText<T>(scenario: T, newId: () => string): T {
  if (!isObj(scenario)) return scenario;
  const zones = zoneLists(scenario).flat().filter(isObj);
  if (!zones.some((z) => blank(z.id) || blank(z.name) || padded(z.id) || padded(z.name))) return scenario;
  const taken = new Set(zones.map((z) => (typeof z.id === "string" ? z.id : "")).filter((id) => id && !padded(id)));
  const fresh = () => { let id = newId(); while (taken.has(id)) id = newId(); taken.add(id); return id; };
  return mapZones(scenario, (z) => {
    const patch: Record<string, unknown> = {};
    if (typeof z.name === "string" && z.name !== z.name.trim()) patch.name = z.name.trim();
    if (blank(z.name)) patch.name = (ZONE_META as Record<string, { label: string } | undefined>)[z.type]?.label ?? "Zone";
    if (blank(z.id)) patch.id = fresh();
    else if (padded(z.id)) { const t = z.id.trim(); patch.id = taken.has(t) ? fresh() : (taken.add(t), t); }
    return Object.keys(patch).length ? { ...z, ...patch } : z;
  }) as T;
}

// Older builds and hand-made files could hold dates that Date.parse accepts but strict ISO 8601 does not
// ("2026-01-05", "Jan 5 2026"). Rewrites any parseable date in toISOString form; unparseable values stay as
// they are so validation still reports them.
export function normalizeDates<T>(scenario: T): T {
  if (!isObj(scenario)) return scenario;
  const fix = (v: unknown) => {
    if (typeof v !== "string") return v;
    const t = Date.parse(v);
    return Number.isFinite(t) ? new Date(t).toISOString() : v;
  };
  const createdAt = fix(scenario.createdAt), updatedAt = fix(scenario.updatedAt);
  return createdAt === scenario.createdAt && updatedAt === scenario.updatedAt ? scenario : ({ ...scenario, createdAt, updatedAt } as T);
}

export const MIGRATIONS: readonly Migration[] = [
  { from: 1, to: 2, describe: "multi-module fields added; all optional, so no field changes", up: (s) => s },
  {
    from: 2, to: 3,
    describe: "zone ids and names must be non-blank and trimmed; createdAt/updatedAt must be strict ISO 8601",
    up: (s, ctx) => normalizeDates(normalizeZoneText(s, ctx.newId)),
  },
];

export const OLDEST_VERSION = MIGRATIONS[0].from;
export const LATEST_VERSION = MIGRATIONS[MIGRATIONS.length - 1].to;

// The ordered steps that take `from` to `to`, or null when `from` is not a version this build knows.
export function migrationPath(from: unknown, to: number = LATEST_VERSION): Migration[] | null {
  if (typeof from !== "number" || !Number.isInteger(from) || from < OLDEST_VERSION || from > to) return null;
  const path: Migration[] = [];
  for (let v = from; v < to; v++) {
    const step = MIGRATIONS.find((m) => m.from === v);
    if (!step || step.to !== v + 1) return null;
    path.push(step);
  }
  return path;
}

// Runs the scenarios of a version-`from` record or file through every step up to `to`.
export function migrateScenarios(from: unknown, scenarios: unknown[], ctx: MigrationContext, to: number = LATEST_VERSION): unknown[] | null {
  const path = migrationPath(from, to);
  if (!path) return null;
  return scenarios.map((s) => path.reduce((acc, step) => step.up(acc, ctx), s));
}
