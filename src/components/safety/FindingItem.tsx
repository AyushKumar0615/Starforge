import { floorInfo } from "../../domain/building";
import { modulesOf, moduleScenario } from "../../domain/modules";
import { categoryOf } from "../../domain/resilience";
import type { Finding, HabitatScenario, Severity } from "../../domain/types";
import { FindingExplanation } from "../findings/FindingExplanation";

export const severityLabel: Record<Severity, string> = { error: "Critical", warning: "Warning", info: "Informational" };
export const formatNumber = (n: number) => n.toLocaleString(undefined, { maximumFractionDigits: 2 });

/** One safety finding: rule, title, severity, category, location, message, evidence and recommended action. */
export function FindingItem({ f, project, roomName, onFinding }: { f: Finding; project: HabitatScenario; roomName: (id: string) => string; onFinding: (f: Finding) => void }) {
  const modules = modulesOf(project);
  const m = modules.find((m) => m.id === f.location?.moduleId);
  const location = m ? [m.name || m.id, f.location?.floorId ? floorInfo(moduleScenario(project, m), f.location.floorId).name : null].filter(Boolean).join(" · ")
    : f.affectedZoneIds.length ? f.affectedZoneIds.map(roomName).join(", ") : "Habitat";
  return <li className={`safety-finding ${f.severity}`}>
    <button className="btn small" onClick={() => onFinding(f)}>{f.ruleId} · {f.title}</button>
    <p className="hint">{severityLabel[f.severity]} · {categoryOf(f)} · {location}</p>
    <p>{f.message}</p>
    <p><b>Recommended action</b> {f.recommendation}</p>
    <FindingExplanation f={f} project={project} />
  </li>;
}
