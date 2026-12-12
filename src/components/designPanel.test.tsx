import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { CORE } from "../domain/modules";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario } from "../domain/types";
import { DesignPanel } from "./DesignPanel";
import { fieldError } from "./NumberField";

const s = demoScenario("2026-01-01T00:00:00.000Z");
const noop = () => {};
const panel = (project: HabitatScenario, over: Partial<Parameters<typeof DesignPanel>[0]> = {}) =>
  renderToString(createElement(DesignPanel, {
    hidden: false, project, destination: "lunar" as const, previewId: null, onPreview: noop, onStatus: noop,
    onApply: () => true, onSaveAsNew: noop, canRestore: false, onRestore: () => true, ...over,
  }));

// M24 browser walkthrough: a box showing a value the app has refused is the reason Design Intelligence
// may not generate. The rule behind that refusal is this one, so it is tested on its own.
describe("NumberField: what the app refuses to use", () => {
  it("rejects a value below the minimum, which is how crew 0 and a 1 m hull reach the panel", () => {
    expect(fieldError("0", { min: 1, integer: true })).toBe("Minimum 1");
    expect(fieldError("1", { min: 2 })).toBe("Minimum 2");
  });

  it("rejects empty, non-numeric, fractional-where-whole and over-maximum text", () => {
    expect(fieldError("", { min: 1 })).toBe("Enter a number");
    expect(fieldError("  ", { min: 1 })).toBe("Enter a number");
    expect(fieldError("abc", { min: 1 })).toBe("Enter a number");
    expect(fieldError("2.5", { integer: true })).toBe("Whole numbers only");
    expect(fieldError("99", { max: 60 })).toBe("Maximum 60");
  });

  it("accepts values on the boundary, so a valid edit is never withheld", () => {
    expect(fieldError("1", { min: 1, integer: true })).toBe("");
    expect(fieldError("60", { min: 2, max: 60 })).toBe("");
    expect(fieldError("2.4", { min: 1.8, max: 20 })).toBe("");
  });
});

describe("Design Intelligence panel", () => {
  it("offers no generate control for a modular project and says why", () => {
    const modular: HabitatScenario = {
      ...s,
      modules: [{ id: CORE, name: "Core", kind: "habitation", position: { x: 0, y: 0 }, habitat: s.habitat, exits: s.exits, zones: s.zones },
                { id: "lab", name: "Laboratory 1", kind: "laboratory", position: { x: 20, y: 0 }, habitat: s.habitat, exits: [], zones: [] }],
    };
    const html = panel(modular);
    expect(html).toContain("module topology is not varied");
    expect(html).not.toContain("Generate candidate designs");
  });

  it("offers generation for a single-module project", () => {
    expect(panel(s)).toContain("Generate candidate designs");
  });
});

// M24 browser walkthrough: the "candidate applied" note is dropped when the candidate is taken back out,
// and only then -- `onRestore` returns false when the user cancels the dialog, and the note has to stay.
describe("Design Intelligence: restoring the original design", () => {
  it("offers the restore button only while there is something to restore", () => {
    expect(panel(s, { canRestore: true })).toContain("Restore original design");
    expect(panel(s, { canRestore: false })).not.toContain("Restore original design");
  });

  it("asks the restore, rather than assuming it happened", () => {
    // The panel must read onRestore's answer: a restore the user cancels returns false and changes nothing.
    const restore: (() => boolean) = () => false;
    expect(panel(s, { canRestore: true, onRestore: restore })).toContain("A candidate was applied");
  });
});
