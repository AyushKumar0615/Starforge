// Workspace model of the application shell (docs/EXPERIENCE_2_PLAN.md §2–3).
// A workspace is derived from three pieces of state: whether the console (3D twin) layout is shown, whether
// the twin has the full width, and the active panel tab. Panels of other workspaces stay mounted (hidden),
// so switching never cancels a search, a generation or a running simulation.
import { useRef, useState } from "react";

export type Tab = "inspect" | "audit" | "optimize" | "safety" | "emergency" | "life" | "mission" | "design" | "reports" | "site";
export type Workspace = "overview" | "designer" | "intelligence" | "reports" | "twin" | "safety" | "emergency" | "life" | "missionsim";
export type WorkspaceGroup = "Mission" | "Engineering";

export const DESIGNER_TABS = ["inspect", "audit", "optimize", "site"] as const satisfies readonly Tab[];
export const TAB_LABEL: Record<Tab, string> = { inspect: "Properties", audit: "Validation", optimize: "Optimize", safety: "Safety", emergency: "Emergency", life: "Life support", mission: "Mission ops", design: "Design", reports: "Reports", site: "Site" };

export type WorkspaceInfo = { id: Workspace; group: WorkspaceGroup; label: string; short: string; hint: string; icon: string };
export const WORKSPACES: WorkspaceInfo[] = [
  { id: "overview", group: "Mission", label: "Mission Overview", short: "Overview", icon: "overview", hint: "Readiness, system health, attention items and recent designs" },
  { id: "designer", group: "Mission", label: "Habitat Designer", short: "Designer", icon: "designer", hint: "Edit the habitat plan, validate and optimize it" },
  { id: "intelligence", group: "Mission", label: "Design Intelligence", short: "Intelligence", icon: "intelligence", hint: "Generate, compare and choose candidate designs" },
  { id: "reports", group: "Mission", label: "Mission Reports", short: "Reports", icon: "reports", hint: "Habitat engineering report and mission reports, as Markdown or printable HTML" },
  { id: "twin", group: "Engineering", label: "Digital Twin", short: "Twin", icon: "twin", hint: "The 3D habitat with visualization modes and overlays" },
  { id: "safety", group: "Engineering", label: "Safety & Structural", short: "Safety", icon: "safety", hint: "Safety findings, floor loading and supports, pressure networks" },
  { id: "emergency", group: "Engineering", label: "Emergency Simulation", short: "Emergency", icon: "emergency", hint: "Emergency comparison and timed drills: fire, pressure loss, blocked exits and passages" },
  { id: "life", group: "Engineering", label: "Life Support", short: "Life", icon: "life", hint: "Atmosphere, power, water and thermal sandbox simulation" },
  { id: "missionsim", group: "Engineering", label: "Mission Simulation", short: "Missions", icon: "mission", hint: "Create and run missions: crew, logistics, forecasts and reports" },
];
export const WORKSPACE_GROUPS: WorkspaceGroup[] = ["Mission", "Engineering"];
export const workspaceInfo = (id: Workspace) => WORKSPACES.find((w) => w.id === id)!;

/** The tab that each single-panel workspace shows. */
export const WORKSPACE_TAB: Partial<Record<Workspace, Tab>> = { intelligence: "design", reports: "reports", safety: "safety", emergency: "emergency", life: "life", missionsim: "mission" };

export function workspaceOf(consoleView: boolean, twinFocus: boolean, tab: Tab): Workspace {
  if (consoleView) return twinFocus ? "twin" : "overview";
  if (tab === "design") return "intelligence";
  if (tab === "reports") return "reports";
  if (tab === "safety") return "safety";
  if (tab === "emergency") return "emergency";
  if (tab === "life") return "life";
  if (tab === "mission") return "missionsim";
  return "designer";
}

/**
 * Workspace and tab state. `onTabChange` runs before every tab change (App uses it to end a Design
 * Intelligence preview when leaving that workspace). The designer remembers its last sub-tab.
 */
export function useWorkspaceState(onTabChange: (next: Tab) => void) {
  const [consoleView, setConsoleView] = useState(false);
  const [twinFocus, setTwinFocus] = useState(false);
  const [tab, setTabState] = useState<Tab>("audit");
  const lastDesignerTab = useRef<Tab>("audit");
  const setTab = (t: Tab) => {
    onTabChange(t);
    if ((DESIGNER_TABS as readonly Tab[]).includes(t)) lastDesignerTab.current = t;
    setTabState(t);
  };
  return { consoleView, setConsoleView, twinFocus, setTwinFocus, tab, setTab, lastDesignerTab, workspace: workspaceOf(consoleView, twinFocus, tab) };
}
