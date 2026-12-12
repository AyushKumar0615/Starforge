// Workflow indicator (docs/EXPERIENCE_2_PLAN.md §4). Every status is derived from application state; nothing
// is estimated or invented. Stages never gate access: each one is a shortcut to where that work is done.
import type { Workspace, Tab } from "./workspaces";

export type StageStatus = "done" | "attention" | "todo";
export type StageId = "mission" | "habitat" | "layout" | "evaluate" | "generate" | "compare" | "simulate" | "readiness" | "save";
export type Stage = { id: StageId; n: number; label: string; status: StageStatus; detail: string; target: { workspace: Workspace; tab?: Tab } | "layouts" };

export type WorkflowInput = {
  crew: number; days: number;
  habitatProblems: string[];
  rooms: number; emptyStoreys: string[];
  audit: { exists: boolean; stale: boolean; errors: number; warnings: number };
  design: { generated: boolean; stale: boolean };
  compared: boolean;
  simulation: { emergency: boolean; drill: boolean; mission: boolean; problems: string[] };
  readiness: { status: string | null; current: boolean };
  saved: { everSaved: boolean; dirty: boolean };
};

const plural = (n: number, w: string) => `${n} ${w}${n === 1 ? "" : "s"}`;

export function workflowStages(i: WorkflowInput): Stage[] {
  const s = (id: StageId, label: string, status: StageStatus, detail: string, target: Stage["target"]): Omit<Stage, "n"> => ({ id, label, status, detail, target });
  const sims = [i.simulation.emergency && "emergency comparison", i.simulation.drill && "timed drill", i.simulation.mission && "mission"].filter(Boolean) as string[];
  const list = [
    s("mission", "Define mission", i.crew >= 1 && i.days >= 1 ? "done" : "attention", `Crew ${i.crew}, ${plural(i.days, "day")}`, { workspace: "designer" }),
    s("habitat", "Configure habitat", i.habitatProblems.length ? "attention" : "done", i.habitatProblems[0] ?? "Hull, entrances and modules are valid", { workspace: "designer" }),
    s("layout", "Design layout", !i.rooms ? "todo" : i.emptyStoreys.length ? "attention" : "done",
      !i.rooms ? "No rooms placed yet" : i.emptyStoreys.length ? `No rooms on ${i.emptyStoreys.join(", ")}` : `${plural(i.rooms, "room")} placed`, { workspace: "designer", tab: "inspect" }),
    s("evaluate", "Evaluate constraints", !i.audit.exists ? "todo" : i.audit.stale || i.audit.errors ? "attention" : "done",
      !i.audit.exists ? "The audit has not been run" : i.audit.stale ? "The audit is out of date: the layout changed since it ran"
        : i.audit.errors ? `${plural(i.audit.errors, "error")}, ${plural(i.audit.warnings, "warning")}` : i.audit.warnings ? `No errors, ${plural(i.audit.warnings, "warning")}` : "No errors or warnings", { workspace: "designer", tab: "audit" }),
    s("generate", "Generate alternatives", !i.design.generated ? "todo" : i.design.stale ? "attention" : "done",
      !i.design.generated ? "No candidate designs generated" : i.design.stale ? "Candidates were generated for an earlier version of the design" : "Candidates generated for the current design", { workspace: "intelligence" }),
    s("compare", "Compare designs", i.compared ? "done" : "todo", i.compared ? "A candidate was previewed or applied in this session" : "No candidate previewed yet", { workspace: "intelligence" }),
    s("simulate", "Run simulations", !sims.length ? "todo" : i.simulation.problems.length ? "attention" : "done",
      !sims.length ? "No emergency comparison, drill or mission for this layout" : i.simulation.problems.length ? i.simulation.problems.join("; ") : `Ran: ${sims.join(", ")}`, { workspace: "emergency" }),
    s("readiness", "Review readiness", !i.readiness.status || !i.readiness.current || i.readiness.status === "AWAITING AUDIT" ? "todo" : i.readiness.status === "READY" ? "done" : "attention",
      !i.readiness.status ? "Readiness has not been reviewed" : !i.readiness.current ? `Last reviewed as ${i.readiness.status} for an earlier version of the design` : i.readiness.status, { workspace: "overview" }),
    s("save", "Save & export", i.saved.everSaved && !i.saved.dirty ? "done" : "attention", !i.saved.everSaved ? "Not saved" : i.saved.dirty ? "Unsaved changes" : "Saved", "layouts"),
  ];
  return list.map((x, k) => ({ ...x, n: k + 1 }));
}

/** The first stage that is not done: what the indicator calls the next step. */
export const nextStage = (stages: Stage[]) => stages.find((x) => x.status !== "done") ?? null;
