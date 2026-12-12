import { Children, createElement, isValidElement, type ReactElement, type ReactNode } from "react";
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
    expect(html).toMatch(/role="tab"[^>]*aria-selected="true"[^>]*>Validation</); // the audit panel, renamed in the UI simplification
  });

  it("the Optimize panel offers step-by-step suggestions and alternative layouts as sub-tabs", async () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = memoryStorage();
    const { App } = await import("./App");
    const html = renderToString(createElement(App));
    expect(html).toMatch(/role="tab"[^>]*id="opt-tab-suggestions"[^>]*aria-selected="true"/);
    expect(html).toMatch(/id="opt-tab-alternatives"[^>]*>Alternative layouts</);
    expect(html).toMatch(/<div role="tabpanel" aria-labelledby="opt-tab-alternatives" hidden="">/);
  });

  it("3D is the default view; the 2D editor stays one toggle away", async () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = memoryStorage();
    const { App } = await import("./App");
    const html = renderToString(createElement(App));
    expect(html).toMatch(/<button class="btn small active" aria-pressed="true">3D<\/button>/);
    expect(html).toMatch(/aria-pressed="false">2D plan<\/button>/);
    expect(html).toMatch(/<div class="canvas-2d" hidden="">/); // 2D editor stays mounted (same layout data), just hidden
    expect(html).toMatch(/Loading 3D view/); // the Three.js chunk loads lazily on first render
  });

  it("the route table is memoized (no re-render per drag move)", async () => {
    const { RouteAnalysis } = await import("./components/RouteAnalysis");
    expect((RouteAnalysis as unknown as { $$typeof: symbol }).$$typeof).toBe(Symbol.for("react.memo"));
  });
});

describe("Life support tab (M12, server-rendered)", () => {
  it("the life-support dashboard (Life Support workspace) is mounted and hidden until chosen", async () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = memoryStorage();
    const { App } = await import("./App");
    const html = renderToString(createElement(App));
    expect(html).toMatch(/<span class="nav-label">Life Support<\/span>/);
    expect(html).toMatch(/<section[^>]*ls-panel[^>]*hidden=""[^>]*aria-label="Life support"/);
  });
  it("the dashboard shows the model's readings, thresholds, systems and the not-certified note", async () => {
    const { LifeSupportPanel } = await import("./components/LifeSupportPanel");
    const { demoScenario } = await import("./domain/sample");
    const ls = await import("./sim/lifeSupport");
    const h = ls.habitatOf(demoScenario("2026-01-01T00:00:00.000Z"));
    // A breached cabin after 12 h: the panel must show the unsafe pressure the model computes.
    const st = ls.advance({ ...ls.initialState(h, 12), events: { breach: true, powerFailure: false, releasing: false } }, h, "orbit", 12 * 3600);
    const rs = ls.readings(st, h, "orbit");
    const fake = { habitat: h, state: st, readings: rs, status: ls.overall(rs), hour: ls.hourOf(st), rates: ls.ratesPerHour(st, h, "orbit"), forecasts: ls.hoursToUnsafe(st, h, "orbit"), running: false, setRunning: () => {}, speed: 60, setSpeed: () => {}, history: [], resetNote: null, toggleSystem: () => {}, setSetpoint: () => {}, setEvent: () => {}, releaseO2: () => {}, setHour: () => {}, reset: () => {} } as unknown as import("./sim/useLifeSupport").LifeSupport;
    const html = renderToString(createElement(LifeSupportPanel, { ls: fake, env: "orbit" }));
    const p = rs.find((r) => r.key === "pressure")!;
    expect(p.status).toBe("unsafe");
    expect(html).toContain(`${p.value} kPa`);
    expect(html).toMatch(/Unsafe/);
    expect(html).toMatch(/CO₂ scrubber/);
    expect(html).toMatch(/Release emergency O₂/);
    expect(html).toMatch(/not a certified life-support model/);
  });
});

describe("Mission tab (M13, server-rendered)", () => {
  it("mission operations (Safety & Simulation workspace) are mounted and hidden until chosen; with no mission it offers the creation form", async () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = memoryStorage();
    const { App } = await import("./App");
    const html = renderToString(createElement(App));
    expect(html).toMatch(/<section[^>]*m-panel[^>]*hidden=""[^>]*aria-label="Mission control"/);
    expect(html).toMatch(/Create mission/);
  });
  it("an active mission in a breach shows its clock, simulated crew health, objectives, the repair action and the event log", async () => {
    const { MissionPanel } = await import("./components/MissionPanel");
    const { createMission, advanceMission, opsStart, missionMarkers, phaseAt, habitatFor } = await import("./mission/mission");
    const { readings, overall } = await import("./sim/lifeSupport");
    const { demoBuilding } = await import("./domain/sample");
    const layout = demoBuilding("2026-01-01T00:00:00.000Z");
    const m0 = createMission({ id: "m", name: "Breach drill", layout, destination: "lunar", crew: 6, durationDays: 3, emergency: { kind: "breach", atHour: 1 }, seed: 1, now: "2026-01-01T00:00:00.000Z" });
    const m = { ...m0, state: advanceMission(m0, m0.state, opsStart(m0) + 2 * 3600) };
    const rs = readings(m.state.ls!, habitatFor(m), "lunar");
    const runner = { missions: [m], notice: undefined, setNotice: () => {}, active: m, view: { phase: phaseAt(m, m.state.t), readings: rs, status: overall(rs), rates: null, forecasts: {}, markers: missionMarkers(m) }, running: false, setRunning: () => {}, speed: 3600, setSpeed: () => {}, dirty: false, evacuationS: 40, create: () => {}, open: () => {}, close: () => {}, save: () => {}, duplicate: () => {}, restart: () => {}, remove: () => {}, act: () => {} } as unknown as import("./mission/useMission").MissionRunner;
    const html = renderToString(createElement(MissionPanel, { mission: runner, layout, onOpenLayout: () => {} }));
    expect(html).toMatch(/Breach drill/);
    expect(html).toMatch(/T\+3d 11:00/);
    expect(html).toMatch(/simulated exposure score, not a medical model/);
    expect(html).toMatch(/Seal hull breach \(2 h\)/);
    expect(html).toMatch(/Recover from the hull breach within 24 h/);
    expect(html).toMatch(/Hull breach: cabin air is leaking/);
    expect(html).toMatch(/Evacuate crew(<!-- -->)? \(~40 s\)/);
  });
  it("M14: an operations mission shows its crew, supplies, the 48 h forecast, ranked advice and the report downloads", async () => {
    const { MissionPanel } = await import("./components/MissionPanel");
    const { createMission, advanceMission, opsStart, missionMarkers, phaseAt, habitatFor } = await import("./mission/mission");
    const { forecast, advise } = await import("./mission/advisor");
    const { readings, overall } = await import("./sim/lifeSupport");
    const { demoBuilding } = await import("./domain/sample");
    const layout = demoBuilding("2026-01-01T00:00:00.000Z");
    const m0 = createMission({ id: "m", name: "Ops drill", layout, destination: "lunar", crew: 6, durationDays: 3, emergency: { kind: "breach", atHour: 1 }, seed: 1, now: "2026-01-01T00:00:00.000Z", ops: { shifts: "staggered", resupplyDays: 0, failures: false, spares: 4 } });
    const m = { ...m0, state: advanceMission(m0, m0.state, opsStart(m0) + 2 * 3600) };
    const rs = readings(m.state.ls!, habitatFor(m), "lunar");
    const adv = advise(m, m.state, { maxSteps: 1 });
    const runner = { missions: [m], notice: undefined, setNotice: () => {}, active: m, view: { phase: phaseAt(m, m.state.t), readings: rs, status: overall(rs), rates: null, forecasts: {}, markers: missionMarkers(m) }, running: false, setRunning: () => {}, speed: 3600, setSpeed: () => {}, dirty: false, evacuationS: 40, outlook: forecast(m, m.state, 48), advice: { id: "m", base: m.state, result: adv, busy: false, done: adv.evaluated, stale: false }, runAdvisor: () => {}, clearAdvice: () => {}, applyAdvice: () => {}, create: () => {}, open: () => {}, close: () => {}, save: () => {}, duplicate: () => {}, restart: () => {}, remove: () => {}, act: () => {} } as unknown as import("./mission/useMission").MissionRunner;
    const html = renderToString(createElement(MissionPanel, { mission: runner, layout, onOpenLayout: () => {}, onLocate: () => {} }));
    expect(html).toMatch(/Commander 1/);
    expect(html).toMatch(/group B/);
    expect(html).toMatch(/Spare repair kits/);
    expect(html).toMatch(/Forecast \(next 48 h/);
    expect(html).toMatch(/Crew lost at T\+|Lowest crew health/);
    expect(html).toMatch(/<b>Seal the hull breach<\/b>/);
    expect(html).toMatch(/vs doing nothing/);
    expect(html).toMatch(/Download report \(Markdown\)/);
  });
  it("M18: a physics mission shows experiments (breach, airlock hatches, power), vent units, a watched room and live equipment output", async () => {
    const { MissionPanel } = await import("./components/MissionPanel");
    const { createMission, advanceMission, applyAction, opsStart, missionMarkers, phaseAt, habitatFor, roomStates, airLinks, airFlows } = await import("./mission/mission");
    const { logistics } = await import("./mission/logistics");
    const { readings, overall } = await import("./sim/lifeSupport");
    const { demoBuilding } = await import("./domain/sample");
    const layout = demoBuilding("2026-01-01T00:00:00.000Z");
    const m0 = createMission({ id: "p", name: "Physics lab", layout, destination: "lunar", crew: 4, durationDays: 3, emergency: { kind: "none", atHour: 1 }, seed: 1, now: "2026-01-01T00:00:00.000Z", ops: { shifts: "staggered", resupplyDays: 0, failures: false, spares: 4, spatial: true, physics: true } });
    const s1 = advanceMission(m0, m0.state, opsStart(m0) + 3600);
    const m = { ...m0, state: applyAction(m0, s1, { type: "vent", ref: layout.zones[0].id }) };
    const rs = readings(m.state.ls!, habitatFor(m), "lunar");
    const runner = { missions: [m], notice: undefined, setNotice: () => {}, active: m, view: { phase: phaseAt(m, m.state.t), readings: rs, status: overall(rs), rates: null, forecasts: {}, markers: missionMarkers(m), rooms: roomStates(m), links: airLinks(m), flows: airFlows(m), logistics: logistics(m, m.state) }, running: false, setRunning: () => {}, speed: 3600, setSpeed: () => {}, dirty: false, evacuationS: 40, outlook: null, outlookInfo: null, advice: null, runAdvisor: () => {}, clearAdvice: () => {}, applyAdvice: () => {}, create: () => {}, open: () => {}, close: () => {}, save: () => {}, duplicate: () => {}, restart: () => {}, remove: () => {}, act: () => {} } as unknown as import("./mission/useMission").MissionRunner;
    const html = renderToString(createElement(MissionPanel, { mission: runner, layout, onOpenLayout: () => {}, onLocate: () => {} }));
    for (const t of [/Experiments/, />Disable ventilation</, />Disable CO₂ scrubber</, />Disable thermal control</, />Cut power generation</, />Simulate hull breach</, />Open outer</, />Open inner</, />Mark baseline</, /Vent off<\/span>/, />Vent on</, /Airlock 1/, /O₂ made [0-9.]+ kg\/h/, /cold plates [0-9.]+ kW/, /Air through /]) expect(html).toMatch(t);
  });
  it("M15: a room-level mission shows its rooms (isolate, shelter), logistics with priorities and per-room advice", async () => {
    const { MissionPanel } = await import("./components/MissionPanel");
    const { createMission, advanceMission, opsStart, missionMarkers, phaseAt, habitatFor, roomStates, airLinks } = await import("./mission/mission");
    const { forecast, advise } = await import("./mission/advisor");
    const { logistics } = await import("./mission/logistics");
    const { readings, overall } = await import("./sim/lifeSupport");
    const { demoBuilding } = await import("./domain/sample");
    const layout = demoBuilding("2026-01-01T00:00:00.000Z");
    const m0 = createMission({ id: "m", name: "Spatial drill", layout, destination: "lunar", crew: 6, durationDays: 3, emergency: { kind: "fire", atHour: 1 }, seed: 1, now: "2026-01-01T00:00:00.000Z", ops: { shifts: "staggered", resupplyDays: 0, failures: false, spares: 4, spatial: true } });
    const m = { ...m0, state: advanceMission(m0, m0.state, opsStart(m0) + 3600 + 60) };
    const rs = readings(m.state.ls!, habitatFor(m), "lunar");
    const adv = advise(m, m.state, { maxSteps: 1 });
    const runner = { missions: [m], notice: undefined, setNotice: () => {}, active: m, view: { phase: phaseAt(m, m.state.t), readings: rs, status: overall(rs), rates: null, forecasts: {}, markers: missionMarkers(m), rooms: roomStates(m), links: airLinks(m), logistics: logistics(m, m.state) }, running: false, setRunning: () => {}, speed: 3600, setSpeed: () => {}, dirty: false, evacuationS: 40, outlook: forecast(m, m.state, 48), outlookInfo: { live: false, at: m.state.t, viaWorker: false, ms: 0 }, advice: { id: "m", base: m.state, result: adv, busy: false, done: adv.evaluated, stale: false }, runAdvisor: () => {}, clearAdvice: () => {}, applyAdvice: () => {}, create: () => {}, open: () => {}, close: () => {}, save: () => {}, duplicate: () => {}, restart: () => {}, remove: () => {}, act: () => {} } as unknown as import("./mission/useMission").MissionRunner;
    const html = renderToString(createElement(MissionPanel, { mission: runner, layout, onOpenLayout: () => {}, onLocate: () => {} }));
    expect(html).toMatch(/Rooms <span/);
    expect(html).toMatch(/Ground deck circulation/);
    expect(html).toMatch(/>Isolate</);
    expect(html).toMatch(/>Shelter</);
    expect(html).toMatch(/Main stair hatches/);
    expect(html).toMatch(/Logistics/);
    expect(html).toMatch(/Water priority/);
    expect(html).toMatch(/Airborne contaminants/);
    expect(html).toMatch(/Expected: /);
    expect(html).toMatch(/Other first steps considered/);
  });

  // M23: running the audit used to wipe a stress-test result that was on screen. ResultsPanel returned a
  // different <aside> for "no result yet", which put `stress` at another position in the tree, so React
  // rebuilt StressTestPanel and the result it held was gone. Everything around `stress` must stay identical
  // in both states; then React keeps the same component instance.
  it("REGRESSION: the stress panel keeps its place whether or not an audit has run", async () => {
    const { ResultsPanel } = await import("./components/ResultsPanel");
    const { audit } = await import("./domain/audit");
    const { demoScenario } = await import("./domain/sample");
    const STRESS = createElement("div", { "data-testid": "stress" });
    // React decides what to keep by position among its siblings, so that is what this checks: the panel is
    // called directly and its children are compared. Rendering to HTML cannot see it (the markup around
    // `stress` is identical either way; only its index among the children moves).
    const children = (result: import("./domain/types").AuditResult | null) =>
      Children.toArray((ResultsPanel({
        routes: createElement("div", { "data-testid": "routes" }), stress: STRESS,
        result, stale: false, onRun: () => {}, onFinding: () => {}, activeFindingId: null,
      }) as ReactElement<{ children: ReactNode }>).props.children);
    const at = (list: ReturnType<typeof children>) => list.findIndex((c) => isValidElement(c) && (c.props as Record<string, unknown>)["data-testid"] === "stress");
    const empty = children(null);
    const withResult = children(audit(demoScenario("2026-01-01T00:00:00.000Z"), undefined, new Date("2026-01-01T00:00:00.000Z")));
    expect(at(empty)).toBeGreaterThanOrEqual(0);
    expect(at(withResult)).toBe(at(empty)); // same slot → React keeps the same StressTestPanel instance
    expect(withResult.length).toBe(empty.length); // and the same number of siblings around it
  });
});

describe("Simpler navigation (2026-12-12)", () => {
  it("opens in the editor, not Mission Control, with tooltips on tabs and no intro paragraph", async () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = memoryStorage();
    const { App } = await import("./App");
    const html = renderToString(createElement(App));
    expect(html).not.toMatch(/class="app mission-console"/);
    expect(html).not.toMatch(/class="tab-intro"/);
    expect(html).toMatch(/class="btn ghost guide-btn"[^>]*>\? Help</);
    expect(html).toMatch(/role="tab"[^>]*title="Score the layout and see exit routes">Validation</);
  });
});

describe("Design Intelligence (server-rendered)", () => {
  it("offers a Design Intelligence workspace whose panel is mounted but hidden", async () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = memoryStorage();
    const { App } = await import("./App");
    const html = renderToString(createElement(App));
    expect(html).toMatch(/<button class="nav-item" title="Design Intelligence — [^"]+">[\s\S]*?<span class="nav-label">Design Intelligence<\/span>/);
    expect(html).toMatch(/<li class="now"><b>1<\/b>Define mission<\/li>/); // three-stage workflow
    expect(html).toMatch(/<aside class="panel right di" hidden=""[^>]*aria-label="Design Intelligence"/);
    expect(html).toMatch(/Generate candidate designs/);
    expect(html).not.toMatch(/class="di-banner"/); // no candidate preview unless the user asks for one
  });
});

describe("UI simplification: workspaces and progressive disclosure (server-rendered)", () => {
  const render = async () => {
    (globalThis as unknown as { localStorage: unknown }).localStorage = memoryStorage();
    const { App } = await import("./App");
    return renderToString(createElement(App));
  };

  it("the sidebar groups the nine workspaces under Mission and Engineering and marks the active one", async () => {
    const html = await render();
    const nav = html.match(/<nav class="sidebar" aria-label="Workspaces" id="sidebar">([\s\S]*?)<\/nav>/)?.[1] ?? "";
    const group = (g: string) => [...(nav.match(new RegExp(`id="nav-${g}">${g}</div>([\\s\\S]*?)(?:</div><div class="nav-|$)`))?.[1] ?? "").matchAll(/<span class="nav-label">([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(group("Mission")).toEqual(["Mission Overview", "Habitat Designer", "Design Intelligence", "Mission Reports"]);
    expect(group("Engineering")).toEqual(["Digital Twin", "Safety &amp; Structural", "Emergency Simulation", "Life Support", "Mission Simulation"]);
    // Before the mount effect switches to Mission Overview, the server render shows the designer.
    expect(nav.match(/aria-current="page"/g)).toHaveLength(1);
    expect(nav).toMatch(/aria-current="page"[^>]*>[\s\S]*?<span class="nav-label">Habitat Designer/);
    expect(html).toMatch(/data-workspace="designer"/);
    expect(html).not.toMatch(/class="ws-nav"/); // the old top-bar navigation is gone
  });

  it("the workflow indicator lists nine stages derived from state and none is locked", async () => {
    const html = await render();
    const wf = html.match(/<nav class="workflow" aria-label="Design workflow">([\s\S]*?)<\/nav>/)?.[1] ?? "";
    const labels = [...wf.matchAll(/<span class="wf-label">([^<]+)<\/span>/g)].map((m) => m[1]);
    expect(labels).toEqual(["Define mission", "Configure habitat", "Design layout", "Evaluate constraints", "Generate alternatives", "Compare designs", "Run simulations", "Review readiness", "Save &amp; export"]);
    expect(wf).not.toMatch(/disabled/);
    // Demo design before anything ran: mission, habitat and layout are done; the audit is next.
    expect(wf).toMatch(/aria-current="step" aria-label="Stage 4, Evaluate constraints: not started\. The audit has not been run"/);
    expect(wf).toMatch(/Stage 9, Save &amp; export: needs attention\. Not saved/);
  });

  it("the top bar offers search and commands with the ⌘K shortcut; the palette is closed", async () => {
    const html = await render();
    expect(html).toMatch(/<button class="palette-btn-open" aria-keyshortcuts="Meta\+K Control\+K"/);
    expect(html).toMatch(/<dialog class="dialog palette" aria-label="Search and commands">/);
    expect(html).not.toMatch(/role="option"/); // nothing is computed until the palette opens
  });

  it("the designer shows only its own sub-tabs; safety and simulation tabs are not mixed in", async () => {
    const html = await render();
    const bar = html.match(/<div class="tabs" role="tablist" aria-label="Designer panels">([\s\S]*?)<\/div>/)?.[1] ?? "";
    expect([...bar.matchAll(/role="tab"[^>]*>([^<]+)</g)].map((m) => m[1])).toEqual(["Properties", "Validation", "Optimize", "Site"]);
    expect(bar).not.toMatch(/Life support|Mission ops|>Safety</);
    expect(html.match(/role="tablist"/g)?.length).toBeGreaterThanOrEqual(1);
  });

  it("Properties (the selected-room inspector) is mounted and hidden until a room is chosen", async () => {
    const html = await render();
    expect(html).toMatch(/<aside class="panel right" role="tabpanel" aria-labelledby="tab-inspect" hidden="">/);
    expect(html).toMatch(/No room selected\./);
  });

  it("the editing column opens with Add zone and Habitat; Entrances and Modules are one click away", async () => {
    const html = await render();
    expect(html).toMatch(/<details class="disclosure" open=""><summary>Add zone<\/summary>/);
    expect(html).toMatch(/<details class="disclosure" open=""><summary>Habitat<\/summary>/);
    expect(html).toMatch(/<details class="disclosure"><summary>Entrances<span class="count">\d+<\/span><\/summary>/);
    expect(html).toMatch(/<details class="disclosure"><summary>Modules<\/summary>/);
    // Every zone type is still offered.
    const { ZONE_TYPES } = await import("./domain/types");
    expect(html.match(/class="palette-btn"/g)).toHaveLength(ZONE_TYPES.length);
  });

  it("secondary file actions live in the File menu; Save and Run audit stay on the bar", async () => {
    const html = await render();
    const menu = html.match(/<details class="menu">([\s\S]*?)<\/details>/)?.[1] ?? "";
    expect(menu).toMatch(/New layout/);
    expect(menu).toMatch(/Load demo/);
    expect(menu).toMatch(/Layouts…/);
    expect(html).toMatch(/<button class="btn" disabled="">Save<\/button>|<button class="btn">Save<\/button>/);
    expect(html).toMatch(/>Run audit<\/button>/);
  });

  it("the plan legend and reachability moved to a status bar under the canvas", async () => {
    const html = await render();
    expect(html).toMatch(/<div class="status-bar" aria-label="Plan legend and status">[\s\S]*Exit keep-clear[\s\S]*zones reach an exit/);
  });

  it("Validation leads with the audit, keeps routes open and the volume ledger one click away", async () => {
    const { ResultsPanel } = await import("./components/ResultsPanel");
    const html = renderToString(createElement(ResultsPanel, { routes: createElement("p", null, "ROUTES"), volume: createElement("p", null, "VOLUME"), result: null, stale: false, onRun: () => {}, onFinding: () => {}, activeFindingId: null }));
    expect(html.indexOf("Layout audit")).toBeLessThan(html.indexOf("ROUTES"));
    expect(html).toMatch(/<details class="disclosure" open=""><summary>Evacuation routes<\/summary><div class="disclosure-body"><p>ROUTES<\/p>/);
    expect(html).toMatch(/<details class="disclosure"><summary>Volume breakdown<\/summary><div class="disclosure-body"><p>VOLUME<\/p>/);
  });

  it("the zone inspector edits the selected room with every existing field", async () => {
    const { ZoneInspector } = await import("./components/ScenarioPanel");
    const { demoScenario } = await import("./domain/sample");
    const s = demoScenario("2026-01-01T00:00:00.000Z");
    const z = s.zones[0];
    const html = renderToString(createElement(ZoneInspector, { scenario: s, selectedId: z.id, onChange: () => {}, onRectChange: () => {}, onDelete: () => {} }));
    for (const t of [/Name/, /Type/, /Door side/, /Add internal door/, /Equipment mass/, /Exclude this compartment/, /Locked: the optimizer never changes this zone/, /Notes/, /Delete zone/]) expect(html).toMatch(t);
    expect(html).toContain(`value="${z.name}"`);
  });

  it("Mission Control offers quick access to the other workspaces and recent layouts", async () => {
    const { MissionControl, monitoringCoverage } = await import("./components/mission-control/MissionControl");
    const ls = await import("./sim/lifeSupport");
    const { demoScenario } = await import("./domain/sample");
    const s = demoScenario("2026-01-01T00:00:00.000Z");
    const h = ls.habitatOf(s);
    const st = ls.initialState(h, 12);
    const rs = ls.readings(st, h, "lunar");
    const sandbox = { habitat: h, state: st, readings: rs, status: ls.overall(rs), history: [], forecasts: {}, running: false } as unknown as import("./sim/useLifeSupport").LifeSupport;
    const html = renderToString(createElement(MissionControl, { project: s, audit: null, auditing: false, readings: rs, mission: null, rooms: [], sandbox, env: "lunar", running: false, drill: null, coverage: monitoringCoverage(s, []), selectedId: null,
      onRun: () => {}, onPlay: () => {}, onNavigate: () => {}, onFinding: () => {}, onSelectModule: () => {},
      workflows: [{ id: "designer", label: "Habitat Designer", hint: "" }, { id: "twin", label: "Digital Twin", hint: "" }], onWorkspace: () => {},
      recent: [{ ...s, name: "Saved base" }], currentId: "other", onOpenLayout: () => {}, onLibrary: () => {} }));
    expect(html).toMatch(/<nav class="mc-quick" aria-label="Quick access">/);
    expect(html).toMatch(/>Habitat Designer<\/button>/);
    expect(html).toMatch(/>Digital Twin<\/button>/);
    expect(html).toMatch(/>Saved base<\/button>/);
    expect(html).toMatch(/All layouts…/);
    // The main console panels are shown; telemetry and the forecast sit behind "More panels" (simpler navigation).
    for (const t of ["Mission status", "System health overview", "Anomaly insight", "Recommended actions"]) expect(html).toContain(t);
    expect(html).toMatch(/aria-expanded="false">More panels</);
  });
});
