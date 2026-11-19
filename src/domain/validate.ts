import { ZONE_TYPES } from "./types";

const num = (v: unknown): v is number => typeof v === "number" && Number.isFinite(v);
const pos = (v: unknown) => num(v) && v > 0;
const str = (v: unknown): v is string => typeof v === "string";
const obj = (v: unknown): v is Record<string, any> => typeof v === "object" && v !== null;

// Returns a list of problems; empty means the value is a valid HabitatScenario.
export function scenarioProblems(v: unknown): string[] {
  if (!obj(v)) return ["not an object"];
  const p: string[] = [];
  if (!str(v.id) || !v.id) p.push("missing id");
  if (!str(v.name)) p.push("missing name");
  if (!pos(v.crewSize) || !Number.isInteger(v.crewSize)) p.push("crew size must be a positive integer");
  if (!pos(v.missionDurationDays)) p.push("mission duration must be positive");
  const h = v.habitat;
  if (!obj(h) || h.shape !== "rectangle" || !pos(h.width) || !pos(h.length) || !pos(h.clearHeight)) p.push("invalid habitat dimensions");
  if (!Array.isArray(v.exits)) p.push("exits missing");
  else
    for (const e of v.exits) {
      if (!obj(e) || !str(e.id) || !pos(e.width) || !obj(e.position) || !num(e.position.x) || !num(e.position.y)) { p.push("invalid exit"); continue; }
      if (obj(h) && pos(h.width) && pos(h.length)) {
        const { x, y } = e.position;
        const onEdge = (x === 0 || x === h.width) ? y >= 0 && y <= h.length : (y === 0 || y === h.length) && x >= 0 && x <= h.width;
        if (!onEdge) p.push("exit must lie on the habitat boundary");
      }
    }
  if (!Array.isArray(v.zones)) p.push("zones missing");
  else {
    const ids = new Set<string>();
    for (const z of v.zones) {
      if (!obj(z) || !str(z.id) || !str(z.name) || !ZONE_TYPES.includes(z.type) || !obj(z.rect) || !num(z.rect.x) || !num(z.rect.y) || !pos(z.rect.width) || !pos(z.rect.length)) { p.push("invalid zone"); continue; }
      if (ids.has(z.id)) p.push(`duplicate zone id ${z.id}`);
      ids.add(z.id);
    }
  }
  return p;
}
