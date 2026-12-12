import type { Evidence } from "./readiness";

export function diagnose(item: Evidence) {
  const f = item.finding;
  const evidence = f?.evidence ? Object.entries(f.evidence).map(([label, value]) => ({ label, value })) : [];
  const cause = f?.ruleId === "PRE-01" && f.evidence?.state === "failed" ? "Failed pressure boundary"
    : f?.ruleId === "PRE-02" && f.evidence?.innerOpen && f.evidence?.outerOpen ? "Both hatches are open"
    : f?.ruleId === "EGR-02" && typeof f.evidence?.overlapM2 === "number" ? "A room overlaps the exit clearance area"
    : f?.ruleId === "GEO-02" && typeof f.evidence?.overlapM2 === "number" ? "Two room footprints overlap"
    : f?.ruleId === "MOD-02" ? "One traversable connection links two parts of the network" : undefined;
  return { cause, evidence, strength: cause ? "Direct model evidence" : "Cause undetermined",
    assumption: "Evidence strength describes the model inputs. It does not estimate the probability of a real fault.",
    action: item.action };
}

export type OperatorNote = { id: string; time: string; text: string; edited?: string };
export function readNotes(raw: string | null): OperatorNote[] {
  try {
    const value: unknown = JSON.parse(raw ?? "[]");
    return Array.isArray(value) ? value.filter((n): n is OperatorNote =>
      !!n && typeof n.id === "string" && typeof n.time === "string" && Number.isFinite(Date.parse(n.time)) && typeof n.text === "string") : [];
  } catch { return []; }
}
