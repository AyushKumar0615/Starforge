import { describe, expect, it } from "vitest";
import { auditInputKey } from "./domain/audit";
import { CORE } from "./domain/modules";
import { demoBuilding, demoScenario } from "./domain/sample";
import type { HabitatScenario } from "./domain/types";
import { evaluationKey } from "./optimize/cache";
import { stressKey } from "./safety/stressTest";

// D-11 — A NEW SCENARIO FIELD MUST NOT ARRIVE UNKEYED.
// Three stale-key functions decide whether a saved result still describes the layout on screen. A field that
// changes the layout but is missing from one of them makes that result silently wrong: it keeps the old
// numbers and is never marked stale. Nothing catches it — not the compiler, not any behavioural test, because
// the result looks fine until someone checks it against the layout by hand.
//
// So every field of HabitatScenario is classified here. Adding one to the type is a COMPILE ERROR in this
// file until somebody decides which keys it belongs in, and the test below then proves it reaches them.
type Key = "audit" | "stress" | "evaluation";
const FIELDS: Record<keyof HabitatScenario, Key[] | string> = {
  crewSize: ["audit", "stress", "evaluation"],
  habitat: ["audit", "stress", "evaluation"],
  exits: ["audit", "stress", "evaluation"],
  zones: ["audit", "stress", "evaluation"],
  // The stress test runs a fixed window (STRESS.durationDays), not the mission length, so its result does
  // not depend on it.
  missionDurationDays: ["audit", "evaluation"],
  // D-039: the optimizer's cache key omits the other storeys on purpose — it only moves rooms on one floor.
  building: ["audit", "stress"],
  // Only the optimizer reads the per-layout trip table; the audit and the stress test do not.
  dailyTrips: ["evaluation"],
  // suman: the optional curved pressure shell changes usable volume, egress cells and the hull rules.
  hull: ["audit", "stress", "evaluation"],
  // M24 merge: the module fields reach the audit only. runAudit audits the whole project, and
  // buildingAudit branches on `modules` and reads `moduleConnections` and `coreIsolated`. The stress test
  // and the optimizer are handed one module already flattened to a plain layout (App.tsx `routeSource` /
  // `optimizationFloor`), so a change to the module topology cannot reach their inputs except through the
  // `zones`, `habitat` and `building` of that flattened layout, which are keyed above.
  modules: ["audit"],
  moduleConnections: ["audit"],
  coreIsolated: ["audit"],
  id: "identity, not geometry: a copy of a layout is the same layout to audit",
  name: "presentation only; M20 notes that renaming a layout must not invalidate its result",
  createdAt: "presentation only",
  updatedAt: "presentation only",
};

// One change per field that a stale-key check must notice.
const CHANGE: Record<string, (s: HabitatScenario) => HabitatScenario> = {
  crewSize: (s) => ({ ...s, crewSize: s.crewSize + 1 }),
  missionDurationDays: (s) => ({ ...s, missionDurationDays: s.missionDurationDays + 30 }),
  habitat: (s) => ({ ...s, habitat: { ...s.habitat, width: s.habitat.width + 1 } }),
  exits: (s) => ({ ...s, exits: [{ ...s.exits[0], width: s.exits[0].width + 0.5 }] }),
  zones: (s) => ({ ...s, zones: s.zones.map((z, i) => (i ? z : { ...z, rect: { ...z.rect, x: z.rect.x + 1 } })) }),
  building: (s) => ({ ...s, building: { floors: [{ id: "upper", name: "Upper deck", elevation: 3, clearHeight: 2.2, width: 12, length: 8, zones: [] }], connections: [] } }),
  dailyTrips: (s) => ({ ...s, dailyTrips: [{ a: "sleep", b: "hygiene", perCrewPerDay: 9 }] }),
  // Turning a single-hull layout into a one-module project: the audit takes its modular path from here on.
  modules: (s) => ({ ...s, modules: [{ id: CORE, name: "Core", kind: "habitation", position: { x: 0, y: 0 }, habitat: s.habitat, exits: s.exits, zones: s.zones }] }),
  moduleConnections: (s) => ({ ...s, moduleConnections: [{ id: "c1", from: CORE, to: "lab", kind: "corridor", width: 1.4, height: 2.1, state: "closed" }] }),
  coreIsolated: (s) => ({ ...s, coreIsolated: true }),
  hull: (s) => ({ ...s, hull: { kind: "cylinder", diameter: 4.3 } as HabitatScenario["hull"] }),
};

describe("stale keys cover every scenario field (D-11)", () => {
  const base = demoScenario("t");
  const of = { audit: auditInputKey, stress: (s: HabitatScenario) => stressKey(s), evaluation: (s: HabitatScenario) => evaluationKey(s) };

  it("every field is classified, and the classification is not empty", () => {
    const keyed = Object.entries(FIELDS).filter(([, v]) => Array.isArray(v));
    expect(keyed.length).toBeGreaterThan(0);
    for (const [field] of keyed) expect(CHANGE[field], `no change case written for "${field}"`).toBeTypeOf("function");
  });

  for (const [field, which] of Object.entries(FIELDS)) {
    if (!Array.isArray(which)) continue;
    it(`changing ${field} invalidates exactly ${which.join(", ")}`, () => {
      const changed = CHANGE[field](base);
      for (const [name, key] of Object.entries(of)) {
        const differs = key(changed) !== key(base);
        expect(differs, `${field} should ${which.includes(name as Key) ? "" : "not "}change the ${name} key`).toBe(which.includes(name as Key));
      }
    });
  }

  // M24: the egress emergency scenarios (safety/scenarios.ts) read building.connections to decide which
  // vertical link to block, so a saved stress result depends on them. The `building` case above changes the
  // storeys; this pins the narrower edit — same floors, same rooms, one stair removed — because that is the
  // one that would leave a stale "Way out of the habitat" block showing routes that no longer exist.
  it("removing a stair invalidates a saved stress result, even with every room untouched", () => {
    const deck = demoBuilding("t");
    const stairs = deck.building!.connections.filter((c) => c.kind === "stair" || c.kind === "ladder");
    expect(stairs.length).toBeGreaterThan(0);
    const fewer: HabitatScenario = { ...deck, building: { ...deck.building!, connections: deck.building!.connections.filter((c) => c.id !== stairs[0].id) } };
    expect(JSON.stringify(fewer.zones)).toBe(JSON.stringify(deck.zones)); // nothing but the link changed
    expect(stressKey(fewer)).not.toBe(stressKey(deck));
    expect(auditInputKey(fewer)).not.toBe(auditInputKey(deck));
  });

  it("renaming or re-creating a layout invalidates nothing", () => {
    const renamed: HabitatScenario = { ...base, id: "other", name: "Copy of demo", createdAt: "2020-01-01T00:00:00.000Z", updatedAt: "2020-01-02T00:00:00.000Z" };
    for (const key of Object.values(of)) expect(key(renamed)).toBe(key(base));
  });
});
