// Builds the command palette's command list from handlers the application already has.
// Nothing here implements behaviour of its own; each `run` calls an existing App handler.
import type { Finding, HabitatScenario, ZoneType } from "../domain/types";
import { ZONE_TYPES } from "../domain/types";
import { floorsOf, floorScenario } from "../domain/building";
import { modulesOf, moduleScenario } from "../domain/modules";
import { ZONE_META } from "../zoneMeta";
import type { Command } from "./commands";
import { WORKSPACES, type Workspace } from "./workspaces";

export type RoomRef = { id: string; name: string; type: ZoneType; moduleId: string; moduleName: string; floorName: string };

/** Every room of every module and storey, for search. */
export function allRooms(project: HabitatScenario): RoomRef[] {
  const out: RoomRef[] = [];
  const modules = modulesOf(project);
  for (const m of modules) {
    const ms = moduleScenario(project, m);
    const floors = floorsOf(ms);
    for (const f of floors) for (const z of floorScenario(ms, f.id).zones)
      out.push({ id: z.id, name: z.name, type: z.type, moduleId: m.id, moduleName: modules.length > 1 ? m.name : "", floorName: floors.length > 1 ? f.name : "" });
  }
  return out;
}

export type CommandContext = {
  workspace: Workspace;
  go: (w: Workspace) => void;
  file: { newLayout: () => void; loadDemo: () => void; layouts: () => void; floors: () => void; save: () => void; canSave: boolean; exportCurrent: () => void };
  edit: { undo: () => void; undoLabel: string | null; redo: () => void; redoLabel: string | null; addRoom: (t: ZoneType) => void; canAdd: boolean; previewing: boolean };
  view: { mode: "2d" | "3d"; setMode: (m: "2d" | "3d") => void; routes: boolean; toggleRoutes: () => void; twinModes: readonly string[]; setTwinMode: (m: string) => void; resetCamera: () => void };
  analysis: { runAudit: () => void; auditing: boolean };
  sim: { lifeRunning: boolean; toggleLife: () => void; mission: { name: string; running: boolean } | null; toggleMission: () => void };
  search: { rooms: RoomRef[]; selectRoom: (r: RoomRef) => void; findings: Finding[]; findingsStale: boolean; showFinding: (f: Finding) => void; modules: { id: string; name: string }[]; selectModule: (id: string) => void };
};

const SEVERITY = { error: "Error", warning: "Warning", info: "Info" } as const;

export function buildCommands(c: CommandContext): Command[] {
  const list: Command[] = [];
  const add = (x: Command) => list.push(x);
  const previewNote = c.edit.previewing ? "Exit the candidate preview to edit" : undefined;

  for (const w of WORKSPACES) add({ id: `go:${w.id}`, group: "Go to", title: w.label, keywords: `${w.group} workspace ${w.short} ${w.hint}`, hint: c.workspace === w.id ? "Current" : undefined, run: () => c.go(w.id) });

  add({ id: "file:save", group: "File", title: "Save design", keywords: "store library", disabled: c.file.canSave ? undefined : "No unsaved changes", run: c.file.save });
  add({ id: "file:layouts", group: "File", title: "Open layouts…", keywords: "library open compare import export rename duplicate delete recent", run: c.file.layouts });
  add({ id: "file:export", group: "File", title: "Export current design as JSON", keywords: "download file transfer", run: c.file.exportCurrent });
  add({ id: "file:new", group: "File", title: "New layout", keywords: "blank empty create", run: c.file.newLayout });
  add({ id: "file:demo", group: "File", title: "Load demo layout", keywords: "sample example lunar outpost", run: c.file.loadDemo });
  add({ id: "file:floors", group: "File", title: "Floors and vertical connections…", keywords: "storeys stairs elevator ladder shaft deck multistorey", run: c.file.floors });

  add({ id: "edit:undo", group: "Edit", title: c.edit.undoLabel ?? "Undo", hint: "⌘Z", disabled: previewNote ?? (c.edit.undoLabel ? undefined : "Nothing to undo"), run: c.edit.undo });
  add({ id: "edit:redo", group: "Edit", title: c.edit.redoLabel ? `Redo ${c.edit.redoLabel.replace(/^Undo /, "")}` : "Redo", hint: "⌘⇧Z", disabled: previewNote ?? (c.edit.redoLabel ? undefined : "Nothing to redo"), run: c.edit.redo });
  for (const t of ZONE_TYPES) add({ id: `edit:add:${t}`, group: "Edit", title: `Add room: ${ZONE_META[t].label}`, keywords: `zone new ${t}`, disabled: previewNote ?? (c.edit.canAdd ? undefined : "Room limit reached on this storey"), run: () => c.edit.addRoom(t) });

  add({ id: "an:audit", group: "Analysis", title: "Run habitat audit", keywords: "validate check rules findings", disabled: c.analysis.auditing ? "The audit is running" : undefined, run: c.analysis.runAudit });
  add({ id: "view:2d", group: "View", title: "Show 2D plan", disabled: c.view.mode === "2d" && c.workspace !== "overview" && c.workspace !== "twin" ? "Already shown" : undefined, run: () => c.view.setMode("2d") });
  add({ id: "view:3d", group: "View", title: "Show 3D view", run: () => c.view.setMode("3d") });
  add({ id: "view:routes", group: "View", title: c.view.routes ? "Hide egress routes" : "Show egress routes", keywords: "evacuation paths overlay", run: c.view.toggleRoutes });
  for (const m of c.view.twinModes) add({ id: `twin:${m}`, group: "View", title: `Digital twin: ${m} mode`, keywords: "3d visualization", run: () => c.view.setTwinMode(m) });
  add({ id: "view:camera", group: "View", title: "Reset 3D camera", keywords: "fit view", run: c.view.resetCamera });

  add({ id: "sim:life", group: "Simulation", title: c.sim.lifeRunning ? "Pause life-support sandbox" : "Run life-support sandbox", keywords: "atmosphere oxygen power start", run: c.sim.toggleLife });
  add({ id: "sim:mission", group: "Simulation", title: c.sim.mission ? `${c.sim.mission.running ? "Pause" : "Run"} mission “${c.sim.mission.name}”` : "Run or pause the open mission", keywords: "mission clock start", disabled: c.sim.mission ? undefined : "No open mission", run: c.sim.toggleMission });

  for (const r of c.search.rooms) add({ id: `room:${r.id}`, group: "Search · Rooms", title: r.name, keywords: `room zone ${ZONE_META[r.type].label} ${r.moduleName} ${r.floorName}`,
    hint: [ZONE_META[r.type].label, r.moduleName, r.floorName].filter(Boolean).join(" · "), run: () => c.search.selectRoom(r) });
  for (const m of c.search.modules) add({ id: `module:${m.id}`, group: "Search · Modules", title: m.name, keywords: "module edit", run: () => c.search.selectModule(m.id) });
  for (const f of c.search.findings) add({ id: `finding:${f.id}`, group: "Search · Findings", title: f.title, keywords: `finding ${f.ruleId} ${f.category} ${f.message}`,
    hint: `${SEVERITY[f.severity]} · ${f.ruleId}${c.search.findingsStale ? " · out of date" : ""}`, run: () => c.search.showFinding(f) });
  return list;
}
