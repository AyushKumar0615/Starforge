import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

// UI regression tests without a DOM library: the real App is rendered to HTML with react-dom/server
// (already a dependency). Interactive behaviour is covered by docs/UI_REGRESSION_CHECKLIST.md.

const memoryStorage = () => { const m = new Map<string, string>(); return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) }; };

describe("App shell (server-rendered)", () => {
  it("REGRESSION: both right-hand panels are mounted; only the inactive one is hidden", async () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = memoryStorage();
    const { App } = await import("./App");
    const html = renderToString(createElement(App));
    const panel = (tab: string) => html.match(new RegExp(`<aside[^>]*aria-labelledby="tab-${tab}"[^>]*>`))?.[0];
    // Unmounting the Optimize panel on a tab switch discarded results and cancelled a running search.
    expect(panel("audit")).toBeDefined();
    expect(panel("optimize")).toBeDefined();
    expect(panel("audit")).not.toMatch(/hidden/);
    expect(panel("optimize")).toMatch(/hidden=""/);
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Audit &amp; routes/);
  });

  it("the Optimize panel offers step-by-step suggestions and alternative layouts as sub-tabs", async () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = memoryStorage();
    const { App } = await import("./App");
    const html = renderToString(createElement(App));
    expect(html).toMatch(/role="tab"[^>]*id="opt-tab-suggestions"[^>]*aria-selected="true"/);
    expect(html).toMatch(/id="opt-tab-alternatives"[^>]*>Alternative layouts</);
    expect(html).toMatch(/<div role="tabpanel" aria-labelledby="opt-tab-alternatives" hidden="">/);
  });

  it("the route table is memoized (no re-render per drag move)", async () => {
    const { RouteAnalysis } = await import("./components/RouteAnalysis");
    expect((RouteAnalysis as unknown as { $$typeof: symbol }).$$typeof).toBe(Symbol.for("react.memo"));
  });
});
