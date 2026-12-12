import { createElement } from "react";
import { renderToString } from "react-dom/server";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { HabitatCanvas } from "../components/HabitatCanvas";
import { analyseEgress } from "../domain/egress";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario } from "../domain/types";
import { applyStructure } from "./applyScene";
import { buildStructure, defaultWallSettings, partBounds } from "./structure";

// Phase 5: entrances are tagged in the 3D model so a click (or hover) can name them, and passage openings
// to other modules are drawn and selectable on the 2D plan.
const T = "2026-01-01T00:00:00.000Z";
const build = (s: HabitatScenario) => buildStructure(s, defaultWallSettings(s));

describe("3D picking of entrances", () => {
  it("every entrance's door and sign carry its id, on rectangular and cylindrical hulls", () => {
    for (const shape of ["rectangle", "cylinder"] as const) {
      const base = demoScenario(T);
      const s: HabitatScenario = shape === "rectangle" ? base : { ...base, habitat: { ...base.habitat, shape, width: 10, length: 10 }, zones: [], exits: [{ id: "x1", width: 1, position: { x: 0, y: 5 } }] };
      const st = build(s);
      for (const e of s.exits) {
        const tagged = st.parts.filter((p) => p.exitId === e.id);
        expect(tagged.map((p) => p.layer).sort(), shape).toEqual(["doors", "lighting"]);
        // Its outline box spans the opening's width.
        const b = partBounds(st, (p) => p.exitId === e.id)!;
        expect(Math.max(b.size.x, b.size.z)).toBeGreaterThanOrEqual(e.width - 1e-9);
      }
    }
  });

  it("the built 3D mesh reports the entrance id for those instances, so pickAt can name the entrance", () => {
    const s = demoScenario(T);
    const built = applyStructure(build(s));
    const found = new Set<string>();
    built.group.traverse((o) => {
      const m = o as THREE.InstancedMesh;
      if (!m.isInstancedMesh) return;
      for (let i = 0; i < m.count; i++) { const p = built.pick(m, i); if (p?.exitId) found.add(p.exitId); }
    });
    expect([...found]).toEqual(s.exits.map((e) => e.id));
    built.dispose();
  });

  it("partBounds returns null when nothing matches", () => {
    expect(partBounds(build(demoScenario(T)), (p) => p.exitId === "none")).toBeNull();
  });
});

describe("2D plan: module passages", () => {
  it("draws each passage opening, selectable with a name, and marks the selected one", () => {
    const s = demoScenario(T);
    const props = { scenario: s, selectedId: null, highlightIds: [], flaggedIds: new Set<string>(), egress: analyseEgress(s), showRoutes: false, snap: false,
      onSelect: () => {}, onRectChange: () => {}, onRecordRect: () => {}, onDelete: () => {} };
    const html = renderToString(createElement(HabitatCanvas, { ...props, passages: [{ id: "hall", name: "Lab", width: 1.2, position: { x: s.habitat.width, y: 3 } }],
      onSelectPassage: () => {}, selectedExitId: "hall" } as never));
    expect(html).toContain('aria-label="Passage to Lab: inspect"');
    expect(html).toMatch(/class="exit-g passage-g selected"/);
    expect(renderToString(createElement(HabitatCanvas, props as never))).not.toContain("passage-g");
  });
});
