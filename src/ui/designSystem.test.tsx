import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "../domain/assumptions";
import { GLOSSARY } from "./glossary";
import { DialogHeader, EmptyState, Kbd, StatusPill, TableWrap, Term } from "./primitives";

// Raw stylesheet text through Vite (the project has no Node type definitions).
const raw = import.meta.glob("../styles/*.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>;
const sheets = Object.entries(raw).map(([path, css]) => ({ f: path.split("/").pop()!, css }));
const entry = (import.meta.glob("../styles.css", { query: "?raw", import: "default", eager: true }) as Record<string, string>)["../styles.css"];

describe("design system: stylesheets use tokens", () => {
  it("the stylesheet text is really loaded (guards against Vitest's empty CSS stubs)", () => {
    expect(sheets.length).toBe(8);
    for (const { f, css } of sheets) expect(css.length, f).toBeGreaterThan(200);
  });

  it("the entry imports every layer in cascade order", () => {
    const order = [...entry.matchAll(/@import "\.\/styles\/([a-z]+)\.css"/g)].map((m) => m[1]);
    expect(order).toEqual(["tokens", "base", "controls", "components", "shell", "workspaces", "habiterra", "responsive"]);
    expect(sheets.map((s) => s.f).sort()).toEqual(order.map((o) => `${o}.css`).sort());
  });

  it("colours are defined only as tokens (white and the door highlight are the only literals)", () => {
    const allowed = new Set(["#fff", "#e9f6ff"]);
    for (const { f, css } of sheets.filter((s) => s.f !== "tokens.css")) {
      const literals = [...css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)].map((m) => m[0].toLowerCase()).filter((c) => !allowed.has(c));
      expect(literals, f).toEqual([]);
    }
  });

  it("interface font sizes use the type scale (only the logo and icon glyph sizes are literal)", () => {
    for (const { f, css } of sheets.filter((s) => s.f !== "tokens.css")) {
      const literal = [...css.matchAll(/font-size: ?([0-9.]+)px/g)].map((m) => m[1]).filter((v) => !["16", "22"].includes(v));
      expect(literal, f).toEqual([]);
    }
  });

  it("the semantic colour tokens exist", () => {
    const tokens = sheets.find((s) => s.f === "tokens.css")!.css;
    for (const t of ["--accent", "--safe", "--caution", "--unsafe", "--fs-2xs", "--fs-xl", "--radius", "--shadow-2", "--sidebar-w", "--z-tooltip"]) expect(tokens).toContain(`${t}:`);
  });
});

describe("design system: primitives", () => {
  it("StatusPill states its status in text and carries the tone class", () => {
    expect(renderToString(createElement(StatusPill, { tone: "critical", children: "Not ready" }))).toBe('<span class="pill critical">Not ready</span>');
  });

  it("Term exposes its definition as a tooltip linked with aria-describedby", () => {
    const html = renderToString(createElement(Term, { term: "keepClear" }));
    const id = html.match(/aria-describedby="([^"]+)"/)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`role="tooltip" id="${id}"`);
    expect(html).toContain("Exit keep-clear");
    expect(html).toContain(`${ASSUMPTIONS.exitClearanceDepth} m deep`);
  });

  it("glossary definitions quote the configured assumptions, not copies of them", () => {
    expect(GLOSSARY.bottleneck.text).toContain(`${ASSUMPTIONS.minPassageWidth} m`);
    expect(GLOSSARY.groupEstimate.text).toContain(`${ASSUMPTIONS.evacuationTarget} s`);
    expect(GLOSSARY.egress.text).toContain(`${ASSUMPTIONS.gridStep} m grid`);
  });

  it("DialogHeader names the dialog and has a labelled close button; TableWrap scrolls; Kbd and EmptyState render", () => {
    const head = renderToString(createElement(DialogHeader, { id: "x-title", title: "Saved layouts", onClose: () => {} }));
    expect(head).toContain('<h2 id="x-title">Saved layouts</h2>');
    expect(head).toContain('aria-label="Close"');
    expect(renderToString(createElement(TableWrap, { label: "Routes", children: "t" }))).toBe('<div class="table-wrap" role="region" aria-label="Routes" tabindex="0">t</div>');
    expect(renderToString(createElement(Kbd, null, "K"))).toBe('<kbd class="kbd">K</kbd>');
    expect(renderToString(createElement(EmptyState, { title: "Nothing yet" }))).toContain('<p class="empty-title">Nothing yet</p>');
  });
});
