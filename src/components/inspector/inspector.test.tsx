import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "../../domain/assumptions";
import { analyseEgress } from "../../domain/egress";
import { auditBuilding } from "../../domain/buildingAudit";
import { CORE } from "../../domain/modules";
import { demoScenario } from "../../domain/sample";
import { roomLoadKgM2, structuralSafety } from "../../domain/structuralSafety";
import type { HabitatScenario } from "../../domain/types";
import { pressureSafety } from "../../sim/pressureSafety";
import { ExitFacts, HabitatFacts, PassageFacts, RoomFacts } from "./Inspector";

const NOW = "2026-01-01T00:00:00.000Z";
const common = (s: HabitatScenario, auditIt = true) => ({
  project: s, view: s, moduleId: CORE, floorId: "ground", egress: analyseEgress(s),
  engineering: { structure: structuralSafety(s), pressure: pressureSafety(s) },
  audit: auditIt ? { findings: auditBuilding(s).findings, stale: false } : null, onFinding: () => {},
});
const text = (html: string) => html.replace(/<!-- -->/g, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ");

describe("contextual inspector (engine facts for the selection)", () => {
  it("a room shows its footprint, volume, evacuation route and load exactly as the engines compute them", () => {
    const s = demoScenario(NOW);
    const c = common(s);
    const route = c.egress.routes[0];
    const z = s.zones.find((x) => x.id === route.zoneId)!;
    const t = text(renderToString(createElement(RoomFacts, { ...c, id: z.id })));
    expect(t).toContain(`${z.rect.width} × ${z.rect.length} m`);
    expect(t).toContain(`${(z.rect.width * z.rect.length * s.habitat.clearHeight).toLocaleString(undefined, { maximumFractionDigits: 1 })} m³`);
    expect(t).toContain(`${route.distanceM.toLocaleString(undefined, { maximumFractionDigits: 1 })} m`);
    expect(t).toContain(`${Math.round(roomLoadKgM2(z))} kg/m²`);
    expect(t).toContain(`${ASSUMPTIONS.safety.roomLoadLimitKgM2} kg/m²`);
  });

  it("lists only the audit findings that affect the room, and says when the audit is missing or stale", () => {
    const s = demoScenario(NOW);
    const c = common(s);
    const finding = c.audit!.findings.find((f) => f.affectedZoneIds.length)!;
    const html = renderToString(createElement(RoomFacts, { ...c, id: finding.affectedZoneIds[0] }));
    expect(html).toContain(finding.title);
    expect(text(renderToString(createElement(RoomFacts, { ...c, audit: null, id: s.zones[0].id })))).toContain("Run the habitat audit");
    expect(text(renderToString(createElement(RoomFacts, { ...c, audit: { ...c.audit!, stale: true }, id: s.zones[0].id })))).toContain("out of date");
  });

  it("a room with no route says why, instead of showing a distance", () => {
    const s = demoScenario(NOW);
    const blocked = { ...s, exits: [] };
    const t = text(renderToString(createElement(RoomFacts, { ...common(blocked, false), id: s.zones[0].id })));
    expect(t).toMatch(/cannot reach an exit/);
    expect(t).not.toMatch(/Distance to exit/);
  });

  it("the room's load is the value rule STR-10 uses", () => {
    const s = demoScenario(NOW);
    const heavy = { ...s, zones: s.zones.map((z, i) => (i === 0 ? { ...z, equipmentKg: 9000 } : z)) };
    const str10 = structuralSafety(heavy).findings.find((f) => f.ruleId === "STR-10")!;
    expect(str10.evidence?.loadKgM2).toBeCloseTo(roomLoadKgM2(heavy.zones[0]), 1);
  });

  it("with nothing selected: hull, volume, entrances and passages, each selectable", () => {
    const s = demoScenario(NOW);
    const t = text(renderToString(createElement(HabitatFacts, { ...common(s), onSelect: () => {} })));
    expect(t).toContain(`${s.habitat.width} × ${s.habitat.length} m`);
    expect(t).toContain(`Entrances (${s.exits.length})`);
    expect(t).toMatch(/m³ gross/);
  });

  it("an entrance and a module passage show their recorded state; nothing is invented for missing data", () => {
    const s = demoScenario(NOW);
    const exit = text(renderToString(createElement(ExitFacts, { ...common(s), id: s.exits[0].id, onBack: () => {} })));
    expect(exit).toContain(`${s.exits[0].width} m`);
    expect(exit).toContain(`${ASSUMPTIONS.exitClearanceDepth} m deep`);
    // The demo's single exit: the keep-clear finding (EGR-02) can only be about it, so it is listed.
    expect(exit).toMatch(/EGR-02/);
    // With two exits the audit cannot say which one EGR-02 concerns: it is listed separately and labelled.
    const two = { ...s, exits: [...s.exits, { id: "east", position: { x: s.habitat.width, y: 2 }, width: 1 }] };
    const twoText = text(renderToString(createElement(ExitFacts, { ...common(two), id: "east", onBack: () => {} })));
    expect(twoText).toMatch(/No audit findings name this opening/);
    expect(twoText).toMatch(/Exit findings in this module[\s\S]*do not record which of the 2 openings/);
    const modular: HabitatScenario = { ...s, modules: [{ id: "lab", name: "Lab", kind: "laboratory", position: { x: s.habitat.width + 2, y: 0 }, habitat: s.habitat, zones: [], exits: [] }],
      moduleConnections: [{ id: "hall", from: CORE, to: "lab", kind: "corridor", width: 1.2, height: 2, state: "closed" }] };
    const p = text(renderToString(createElement(PassageFacts, { ...common(modular, false), id: "hall", onBack: () => {} })));
    expect(p).toContain("1.2 × 2 m");
    expect(p).toContain("closed");
    expect(p).toMatch(/Pressure boundary closed/);
    expect(renderToString(createElement(PassageFacts, { ...common(modular, false), id: "missing", onBack: () => {} }))).toBe("");
  });
});
