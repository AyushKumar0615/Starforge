import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { Finding } from "../domain/types";
import { ErrorOverlay3D } from "./ErrorOverlay3D";

const f = (id: string, title: string): Finding => ({ id, ruleId: "GEO-02", severity: "error", category: "geometry", title, message: "", affectedZoneIds: [], recommendation: "" });
const html = (problems: string[], findings: Finding[]) => renderToString(createElement(ErrorOverlay3D, { errors: { problems, findings }, onFinding: () => {} }));

describe("Red error layer on the 3D view", () => {
  it("is absent when the layout has no errors", () => {
    expect(html([], [])).toBe("");
  });
  it("names a single error in its label", () => {
    const h = html([], [f("a", "Galley overlaps Lab")]);
    expect(h).toContain("error-overlay-3d");
    expect(h).toContain("Galley overlaps Lab");
  });
  it("counts several errors, and calls invalid data an invalid layout", () => {
    expect(html([], [f("a", "A"), f("b", "B"), f("c", "C")])).toContain("3 errors");
    expect(html(["missing id"], [])).toContain("Invalid layout");
  });
});
