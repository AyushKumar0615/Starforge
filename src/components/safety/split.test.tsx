import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { demoScenario } from "../../domain/sample";
import { structuralSafety } from "../../domain/structuralSafety";
import { pressureSafety } from "../../sim/pressureSafety";
import { EmergencyPanel } from "../EmergencyPanel";
import { SafetyPanel } from "../SafetyPanel";
import { MissionBrief } from "../mission-control/MissionBrief";

const s = demoScenario("2026-01-01T00:00:00.000Z");
const noop = () => {};

describe("Safety & Structural and Emergency Simulation (split, nothing removed)", () => {
  it("Safety keeps findings, floor loading and pressure networks, and points to Emergency Simulation", () => {
    const html = renderToString(createElement(SafetyPanel, { project: s, view: s, moduleId: "core", floorId: "ground", result: null, stale: false, running: false,
      onRun: noop, onFinding: noop, onEmergency: noop, onSupports: () => true, engineering: { structure: structuralSafety(s), pressure: pressureSafety(s) } }));
    for (const t of ["Run safety analysis", "Floor loading and supports", "Pressure networks", "Open Emergency Simulation"]) expect(html).toContain(t);
    expect(html).not.toContain("Compare emergency");
  });

  it("Emergency Simulation holds the comparison and the timed drill, driven by one emergency setup", () => {
    const html = renderToString(createElement(EmergencyPanel, { hidden: false, project: s, moduleId: "core", selectedId: null, comparison: null,
      onCompare: noop, onClearComparison: noop, onFinding: noop, onDrillOverlay: noop, onLocateRoom: noop, onShow3D: noop }));
    expect(html).toContain('aria-label="Emergency Simulation"');
    for (const t of ["Emergency condition", "Compare emergency", "Timed drill"]) expect(html).toContain(t);
    expect(html.indexOf("Compare emergency")).toBeLessThan(html.indexOf("Timed drill"));
  });

  it("the mission brief on Mission Overview reports the design's own values", () => {
    const html = renderToString(createElement(MissionBrief, { project: s, env: "lunar", onEdit: noop })).replace(/<!-- -->/g, "");
    expect(html).toContain(`${s.crewSize} · ${s.missionDurationDays} d`);
    expect(html).toContain(`1 module · 1 storey · ${s.zones.length} rooms`);
    expect(html).toContain("Edit in Habitat Designer");
  });
});
