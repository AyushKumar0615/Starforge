import { describe, expect, it } from "vitest";
import { demoBuilding, demoScenario } from "../domain/sample";
import { allRooms, buildCommands, type CommandContext } from "./appCommands";
import { filterCommands, type Command } from "./commands";
import { nextStage, workflowStages, type WorkflowInput } from "./workflow";
import { WORKSPACE_TAB, WORKSPACES, workspaceOf } from "./workspaces";

const base: WorkflowInput = {
  crew: 4, days: 30, habitatProblems: [], rooms: 7, emptyStoreys: [],
  audit: { exists: false, stale: false, errors: 0, warnings: 0 }, design: { generated: false, stale: false }, compared: false,
  simulation: { emergency: false, drill: false, mission: false, problems: [] }, readiness: { status: null, current: false }, saved: { everSaved: false, dirty: true },
};
const status = (i: Partial<WorkflowInput>) => Object.fromEntries(workflowStages({ ...base, ...i }).map((s) => [s.id, s.status]));

describe("workflow indicator: statuses come only from state", () => {
  it("a fresh unsaved design: the first three stages are done, the audit is next", () => {
    const stages = workflowStages(base);
    expect(stages.map((s) => s.n)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(status({})).toEqual({ mission: "done", habitat: "done", layout: "done", evaluate: "todo", generate: "todo", compare: "todo", simulate: "todo", readiness: "todo", save: "attention" });
    expect(nextStage(stages)?.id).toBe("evaluate");
  });

  it("habitat problems, empty storeys and missing rooms need attention with the reason", () => {
    const s = workflowStages({ ...base, habitatProblems: ["exit 2 overlaps exit 1"], emptyStoreys: ["Upper deck"] });
    expect(s[1]).toMatchObject({ status: "attention", detail: "exit 2 overlaps exit 1" });
    expect(s[2]).toMatchObject({ status: "attention", detail: "No rooms on Upper deck" });
    expect(status({ rooms: 0 }).layout).toBe("todo");
  });

  it("the audit stage: errors or a stale audit need attention; warnings alone complete it", () => {
    expect(status({ audit: { exists: true, stale: false, errors: 2, warnings: 1 } }).evaluate).toBe("attention");
    expect(status({ audit: { exists: true, stale: true, errors: 0, warnings: 0 } }).evaluate).toBe("attention");
    expect(workflowStages({ ...base, audit: { exists: true, stale: false, errors: 0, warnings: 3 } })[3]).toMatchObject({ status: "done", detail: "No errors, 3 warnings" });
  });

  it("design, simulation, readiness and save follow their sources", () => {
    expect(status({ design: { generated: true, stale: true } }).generate).toBe("attention");
    expect(status({ design: { generated: true, stale: false }, compared: true })).toMatchObject({ generate: "done", compare: "done" });
    expect(status({ simulation: { emergency: true, drill: false, mission: false, problems: [] } }).simulate).toBe("done");
    expect(status({ simulation: { emergency: true, drill: false, mission: false, problems: ["2 room(s) cut off"] } }).simulate).toBe("attention");
    expect(status({ readiness: { status: "READY", current: true } }).readiness).toBe("done");
    expect(status({ readiness: { status: "NOT READY", current: true } }).readiness).toBe("attention");
    expect(status({ readiness: { status: "READY", current: false } }).readiness).toBe("todo"); // reviewed for an older design
    expect(status({ readiness: { status: "AWAITING AUDIT", current: true } }).readiness).toBe("todo");
    expect(status({ saved: { everSaved: true, dirty: false } }).save).toBe("done");
  });

  it("every stage links to a workspace (or the layouts dialog); nothing is gated", () => {
    for (const { target } of workflowStages(base)) expect(target === "layouts" || WORKSPACES.some((w) => w.id === target.workspace)).toBe(true);
  });
});

describe("workspaces", () => {
  it("map from the console flag, twin focus and tab", () => {
    expect(workspaceOf(true, false, "audit")).toBe("overview");
    expect(workspaceOf(true, true, "audit")).toBe("twin");
    expect(workspaceOf(false, false, "inspect")).toBe("designer");
    expect(workspaceOf(false, false, "optimize")).toBe("designer");
    for (const [ws, tab] of Object.entries(WORKSPACE_TAB)) expect(workspaceOf(false, false, tab)).toBe(ws);
  });
});

describe("command palette", () => {
  const cmd = (id: string, title: string, group = "Actions", extra: Partial<Command> = {}): Command => ({ id, title, group, run: () => {}, ...extra });
  const list = [cmd("a", "Run habitat audit"), cmd("b", "Save design", "File", { disabled: "No unsaved changes" }), cmd("c", "Galley", "Search · Rooms", { keywords: "room food" }), cmd("d", "Audit history", "Other")];

  it("an empty query lists commands but not search results", () => {
    expect(filterCommands(list, "").map((c) => c.id)).toEqual(["a", "b", "d"]);
  });
  it("every word must match title, group or keywords; title-prefix matches rank first; disabled rank last", () => {
    expect(filterCommands(list, "audit").map((c) => c.id)).toEqual(["d", "a"]);
    expect(filterCommands(list, "room food").map((c) => c.id)).toEqual(["c"]);
    expect(filterCommands(list, "save").map((c) => c.id)).toEqual(["b"]);
  });

  const ctx = (over: Partial<CommandContext> = {}): CommandContext => ({
    workspace: "designer", go: () => {},
    file: { newLayout: () => {}, loadDemo: () => {}, layouts: () => {}, floors: () => {}, save: () => {}, canSave: false, exportCurrent: () => {} },
    edit: { undo: () => {}, undoLabel: null, redo: () => {}, redoLabel: null, addRoom: () => {}, canAdd: true, previewing: false },
    view: { mode: "2d", setMode: () => {}, routes: true, toggleRoutes: () => {}, twinModes: ["Overview", "Power"], setTwinMode: () => {}, resetCamera: () => {} },
    analysis: { runAudit: () => {}, auditing: false },
    sim: { lifeRunning: false, toggleLife: () => {}, mission: null, toggleMission: () => {} },
    search: { rooms: allRooms(demoScenario("2026-01-01T00:00:00.000Z")), selectRoom: () => {}, findings: [], findingsStale: false, showFinding: () => {}, modules: [], selectModule: () => {} },
    ...over,
  });

  it("commands that cannot run say why", () => {
    const by = (id: string, c = ctx()) => buildCommands(c).find((x) => x.id === id)!;
    expect(by("file:save").disabled).toBe("No unsaved changes");
    expect(by("edit:undo").disabled).toBe("Nothing to undo");
    expect(by("sim:mission").disabled).toBe("No open mission");
    expect(by("edit:add:food", ctx({ edit: { ...ctx().edit, previewing: true } })).disabled).toBe("Exit the candidate preview to edit");
    expect(by("an:audit", ctx({ analysis: { runAudit: () => {}, auditing: true } })).disabled).toBe("The audit is running");
  });

  it("commands call the handlers they were given", () => {
    const calls: string[] = [];
    const c = buildCommands(ctx({ go: (w) => calls.push(`go ${w}`), analysis: { runAudit: () => calls.push("audit"), auditing: false } }));
    c.find((x) => x.id === "go:twin")!.run();
    c.find((x) => x.id === "an:audit")!.run();
    expect(calls).toEqual(["go twin", "audit"]);
  });

  it("room search covers every room on every storey", () => {
    const b = demoBuilding("2026-01-01T00:00:00.000Z");
    const rooms = allRooms(b);
    expect(rooms.length).toBeGreaterThan(b.zones.length); // the demo building has rooms on upper decks too
    expect(new Set(rooms.map((r) => r.floorName)).size).toBeGreaterThan(1);
  });
});
