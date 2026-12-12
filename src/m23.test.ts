import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "./domain/assumptions";
import { auditInputKey } from "./domain/audit";
import { allZones, floorsOf } from "./domain/building";
import { auditBuilding } from "./safety/buildingAudit";
import { demoBuilding, demoScenario } from "./domain/sample";
import { advanceMission, applyAction, createMission, missionStatus, opsStart, roomStates, type MissionAction, type ScenarioKind } from "./mission/mission";
import { missionProblems } from "./mission/missionStore";
import { buildAuditReport, roomRisks } from "./report/auditReport";
import { reportMarkdown } from "./report/markdown";
import { reportPdf } from "./report/pdf";
import { DEFAULT_THRESHOLDS, FIELDS, setPath, store, toAssumptions, validateThresholds } from "./thresholds";

// M23 INTEGRATION AND REGRESSION (docs/M23_INTEGRATION.md).
const T = "2026-01-01T00:00:00.000Z", NOW = new Date(T);
const single = demoScenario(T), deck = demoBuilding(T);
const hasNaN = (o: unknown) => JSON.stringify(o, (_k, v) => (typeof v === "number" && Number.isNaN(v) ? "__NaN__" : v)).includes("__NaN__");

describe("audit staleness follows content, not name or timestamps", () => {
  it("rename, save (new updatedAt) and id do not change the key; geometry, crew, mission length, exits and storeys do", () => {
    const k = auditInputKey(deck);
    expect(auditInputKey({ ...deck, name: "Renamed", id: "x", updatedAt: "2030-01-01T00:00:00Z" })).toBe(k);
    const z = deck.zones[0];
    for (const changed of [
      { ...deck, crewSize: deck.crewSize + 1 }, { ...deck, missionDurationDays: 99 },
      { ...deck, zones: [{ ...z, rect: { ...z.rect, x: z.rect.x + 0.5 } }, ...deck.zones.slice(1)] },
      { ...deck, exits: [] }, { ...deck, building: undefined },
    ]) expect(auditInputKey(changed)).not.toBe(k);
  });
});

describe("regressions found in the M23 sweep", () => {
  it("ACC-01 reports the effective door width, not 'undefined', for doors using the default width", () => {
    const a = toAssumptions(setPath(DEFAULT_THRESHOLDS, "layout.accessibleDoorWidth", 2));
    const acc = auditBuilding(single, a, NOW).findings.filter((f) => f.ruleId === "ACC-01");
    expect(acc.length).toBeGreaterThan(0);
    for (const f of acc) {
      expect(f.message + JSON.stringify(f.evidence)).not.toMatch(/undefined/);
      expect(f.evidence?.doorWidthM).toBeTypeOf("number");
    }
  });
  it("every threshold at its minimum and maximum: audit and report have no NaN or undefined", () => {
    let n = 0;
    for (const f of FIELDS) for (const v of [f.min, f.max]) {
      const t = setPath(DEFAULT_THRESHOLDS, f.path, store(f, v));
      if (validateThresholds(t).errors.length) continue; // an invalid set cannot be saved
      const a = toAssumptions(t), audit = auditBuilding(single, a, NOW);
      expect(hasNaN(audit), f.path).toBe(false);
      expect(reportMarkdown(buildAuditReport({ layout: single, audit, assumptions: a, thresholds: t, auditStale: false, generatedAt: T })), f.path).not.toMatch(/NaN|undefined/);
      n++;
    }
    expect(n).toBeGreaterThan(40);
  });
});

describe("emergency scenarios × sites × actions (M18 model) stay finite and storable", () => {
  const kinds: ScenarioKind[] = ["none", "breach", "power", "o2", "malfunction", "fire", "contamination"];
  for (const layout of [single, deck]) for (const destination of ["lunar", "mars"] as const) it(`${layout.name} on ${destination}`, () => {
    for (const kind of kinds) {
      const m = createMission({ id: "m", name: "m", layout, destination, crew: 4, durationDays: 2, emergency: { kind, atHour: 2 }, seed: 3, now: T,
        ops: { shifts: "staggered", resupplyDays: 0, failures: true, spares: 4, autoRepair: false, spatial: true, physics: true, evacTransit: true } });
      let s = advanceMission(m, m.state, opsStart(m) + 3 * 3600);
      const z = layout.zones[1].id, acts: MissionAction[] = [{ type: "repair", target: "breach" }, { type: "suppress-fire" }, { type: "isolate", ref: z }, { type: "shelter", zoneId: z }, { type: "evacuate" }, { type: "return" }];
      for (const a of acts) s = applyAction(m, s, a);
      s = advanceMission(m, s, 20 * 3600);
      const mm = { ...m, state: s };
      expect(hasNaN(s), kind).toBe(false);
      expect(hasNaN(roomStates(mm)), kind).toBe(false);
      missionStatus(mm);
      expect(missionProblems(JSON.parse(JSON.stringify(mm))), kind).toEqual([]);
    }
  }, 120000);
});

describe("report plan drawing (addresses an M22 limitation)", () => {
  const audit = auditBuilding(deck, ASSUMPTIONS, NOW), r = buildAuditReport({ layout: deck, audit, assumptions: ASSUMPTIONS, thresholds: DEFAULT_THRESHOLDS, auditStale: false, generatedAt: T });
  const plans = r.sections.flatMap((s) => s.blocks).filter((b) => b.kind === "plan");
  it("one plan per storey, every room drawn with its report risk, exits on the ground deck only", () => {
    expect(plans).toHaveLength(floorsOf(deck).length);
    const risk = new Map(roomRisks(deck, audit, ASSUMPTIONS).map((k) => [k.zoneId, k.risk]));
    const drawn = plans.flatMap((p) => (p.kind === "plan" ? p.rooms : []));
    expect(drawn).toHaveLength(allZones(deck).length);
    expect(drawn.filter((d) => d.risk === "unsafe").length).toBe([...risk.values()].filter((v) => v === "unsafe").length);
    expect(plans.map((p) => (p.kind === "plan" ? p.exits.length : 0))).toEqual([deck.exits.length, 0, 0]);
  });
  it("the PDF draws it and the Markdown points to it", () => {
    let s = ""; for (const b of reportPdf(r)) s += String.fromCharCode(b);
    expect(s).toMatch(/0\.96 0\.7 0\.7 rg .* re B/); // an Unsafe room filled and outlined
    expect(s).toMatch(/0\.2 0\.65 0\.35 rg .* re f/); // the exit
    expect(reportMarkdown(r)).toMatch(/_Plan of Ground deck: .*\(drawing in the PDF version\)_/);
  });
});
