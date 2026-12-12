import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GUIDE_SEEN_KEY, GuideDialog, guideSeen, markGuideSeen } from "./GuideDialog";

const kv = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v) }; };

describe("first-run guide", () => {
  it("shows until dismissed, then stays dismissed", () => {
    const s = kv();
    expect(guideSeen(s)).toBe(false);
    markGuideSeen(s);
    expect(guideSeen(s)).toBe(true);
    expect(s.getItem(GUIDE_SEEN_KEY)).toBe("1");
  });
  it("never nags when storage is blocked", () => {
    expect(guideSeen({ getItem: () => { throw new Error("blocked"); } })).toBe(true);
    expect(() => markGuideSeen({ setItem: () => { throw new Error("full"); } })).not.toThrow();
  });
  it("lists the five start-here steps and a glossary; renders nothing when closed", () => {
    const html = renderToString(createElement(GuideDialog, { open: true, onClose: () => {}, onAction: () => {} }));
    for (const b of ["Show the 3D view", "Run the audit", "Start the drill", "Open Optimize", "Open the 2D editor"]) expect(html).toContain(b);
    expect(html).toContain("What do these words mean?");
    expect(renderToString(createElement(GuideDialog, { open: false, onClose: () => {}, onAction: () => {} }))).toBe("");
  });
});
