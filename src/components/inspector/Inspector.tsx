// Contextual engineering inspector (docs/EXPERIENCE_2_PLAN.md §5). It shows facts about the selected object
// taken from engine results computed elsewhere (egress, volume, structural, pressure, audit). It computes
// no engineering values of its own except reading them for the selected object; values the model does not
// provide are omitted rather than shown as placeholders.
import type { ReactNode } from "react";
import { ASSUMPTIONS } from "../../domain/assumptions";
import { allZones, floorInfo } from "../../domain/building";
import { exitWall, type EgressAnalysis } from "../../domain/egress";
import { emergencyExit } from "../../domain/envelope";
import { area } from "../../domain/geometry";
import { modulesOf, moduleScenario } from "../../domain/modules";
import { roomLoadKgM2, type structuralSafety } from "../../domain/structuralSafety";
import type { Finding, HabitatScenario } from "../../domain/types";
import { storeyVolumes } from "../../domain/volume";
import type { pressureSafety } from "../../sim/pressureSafety";
import { StatusPill, Term, type Tone } from "../../ui/primitives";

export type Selection = { kind: "room"; id: string } | { kind: "exit"; id: string } | { kind: "passage"; id: string } | null;
export type Engineering = { structure: ReturnType<typeof structuralSafety>; pressure: ReturnType<typeof pressureSafety> };

const fmt = (n: number, d = 1) => n.toLocaleString(undefined, { maximumFractionDigits: d });
const SEV: Record<Finding["severity"], Tone> = { error: "critical", warning: "warn", info: "info" };
const UNREACHABLE = { "no-exit": "There is no exit on this storey and no connection to one", "door-blocked": "Its door is blocked", "door-locked": "Its door is locked", "no-path": "No walkable path reaches an exit" } as const;

function Facts({ rows }: { rows: [ReactNode, ReactNode][] }) {
  return <dl className="facts">{rows.map(([k, v], i) => <div key={i}><dt>{k}</dt><dd>{v}</dd></div>)}</dl>;
}
function Section({ title, children }: { title: string; children: ReactNode }) {
  return <section className="insp-section"><h3>{title}</h3>{children}</section>;
}
function FindingList({ findings, onFinding, empty }: { findings: Finding[]; onFinding: (f: Finding) => void; empty: string }) {
  if (!findings.length) return <p className="hint">{empty}</p>;
  return <ul className="insp-findings">{findings.map((f) => <li key={f.id}>
    <button className="link-row" onClick={() => onFinding(f)} title={f.message}><StatusPill tone={SEV[f.severity]}>{f.ruleId}</StatusPill><span>{f.title}</span></button>
  </li>)}</ul>;
}
const auditNote = (audit: { findings: Finding[]; stale: boolean } | null) => !audit ? "Run the habitat audit to list findings here." : audit.stale ? "The audit is out of date; run it again for current findings." : null;

type Common = {
  project: HabitatScenario; view: HabitatScenario; moduleId: string; floorId: string; egress: EgressAnalysis; engineering: Engineering;
  audit: { findings: Finding[]; stale: boolean } | null; onFinding: (f: Finding) => void;
};

/** Engineering facts for the selected room, shown under its editable properties. */
export function RoomFacts({ id, project, view, moduleId, floorId, egress, engineering, audit, onFinding }: Common & { id: string }) {
  const z = view.zones.find((x) => x.id === id);
  if (!z) return null;
  const a = area(z.rect), load = roomLoadKgM2(z), limit = ASSUMPTIONS.safety.roomLoadLimitKgM2;
  const route = egress.routes.find((r) => r.zoneId === id);
  const why = egress.unreachable.get(id);
  const group = engineering.pressure.zones.find((g) => g.roomIds.includes(id));
  const modules = modulesOf(project);
  const layout = moduleScenario(project, modules.find((m) => m.id === moduleId) ?? modules[0]);
  const findings = audit && !audit.stale ? audit.findings.filter((f) => f.affectedZoneIds.includes(id)) : [];
  const via = route?.via ? layout.building?.connections.find((c) => c.id === route.via)?.name ?? null : null;
  return <div className="insp-facts" aria-label={`Engineering facts for ${z.name}`}>
    <Section title="Space">
      <Facts rows={[
        ["Footprint", `${fmt(z.rect.width)} × ${fmt(z.rect.length)} m · ${fmt(a)} m²`],
        ["Volume", `${fmt(a * view.habitat.clearHeight)} m³ (clear height ${fmt(view.habitat.clearHeight, 2)} m)`],
        ["Storey", floorInfo(layout, floorId).name],
        ...(z.crewExcluded ? [["Crew volume", "Excluded (equipment or storage only)"] as [string, string]] : []),
      ]} />
    </Section>
    <Section title="Evacuation">
      {route ? <Facts rows={[
        ["Route", <StatusPill tone={route.status === "clear" ? "ok" : "warn"}>{route.status === "clear" ? "Clear" : "Narrow section"}</StatusPill>],
        ["Distance to exit", `${fmt(route.distanceM)} m${via ? ` via ${via}` : ""}`],
        ["Walking time", `${fmt(route.timeS, 0)} s (estimate)`],
        ...(route.narrowCells.length ? [[<Term term="bottleneck">Bottleneck cells</Term>, `${route.narrowCells.length} below ${ASSUMPTIONS.minPassageWidth} m clear width`] as [ReactNode, ReactNode]] : []),
      ]} /> : <p className="insp-alert">{why ? UNREACHABLE[why] : "No evacuation route was found"}. The room cannot reach an exit.</p>}
    </Section>
    <Section title="Floor loading">
      <Facts rows={[
        ["Equipment mass", z.equipmentKg ? `${fmt(z.equipmentKg, 0)} kg` : "None assigned"],
        ["Estimated load", <>{fmt(load, 0)} kg/m² <StatusPill tone={load > limit ? "warn" : "ok"}>{load > limit ? "Over" : "Within"} {limit} kg/m²</StatusPill></>],
      ]} />
      <p className="hint">Equipment mass plus the prototype occupied-floor allowance of {ASSUMPTIONS.safety.occupiedLoadKgM2} kg/m², over the room footprint (rule STR-10).</p>
    </Section>
    {group && <Section title="Pressure">
      <Facts rows={[[<Term term="pressureGroup" />, `Group ${group.id} · ${group.roomIds.length} room(s) in ${group.moduleIds.map((m) => modules.find((x) => x.id === m)?.name || m).join(", ")}${group.leakToExterior ? " · outer hatch open" : ""}`]]} />
    </Section>}
    <Section title="Findings">
      {auditNote(audit) ? <p className="hint">{auditNote(audit)}</p> : <FindingList findings={findings} onFinding={onFinding} empty="No audit findings affect this room." />}
    </Section>
  </div>;
}

/** Nothing selected: the module (or habitat) being edited, with its entrances and passages to inspect. */
export function HabitatFacts({ project, view, moduleId, floorId, engineering, audit, onFinding, onSelect }: Common & { onSelect: (s: Selection) => void }) {
  const modules = modulesOf(project);
  const m = modules.find((x) => x.id === moduleId) ?? modules[0];
  const layout = moduleScenario(project, m);
  const storeys = storeyVolumes(layout);
  const gross = storeys.reduce((t, r) => t + r.gross, 0), accessible = storeys.reduce((t, r) => t + r.accessible, 0);
  const floor = engineering.structure.floors.find((f) => f.moduleId === m.id && f.floorId === floorId);
  const limit = ASSUMPTIONS.safety.floorLoadLimitKgM2;
  const group = engineering.pressure.zones.find((g) => g.moduleIds.includes(m.id));
  const passages = (project.moduleConnections ?? []).filter((c) => c.from === m.id || c.to === m.id);
  const name = (id: string) => modules.find((x) => x.id === id)?.name || id;
  const findings = audit && !audit.stale ? audit.findings.filter((f) => (f.location?.moduleId === m.id && !f.affectedZoneIds.length) || !!f.affectedModuleIds?.includes(m.id)) : [];
  const h = view.habitat;
  return <div className="insp-facts" aria-label={`${m.name} overview`}>
    <Section title={modules.length > 1 ? `Module · ${m.name}` : "Habitat"}>
      <Facts rows={[
        ["Hull", h.shape === "cylinder" ? `Cylinder ⌀ ${fmt(h.width)} m × ${fmt(h.length)} m` : `${fmt(h.width)} × ${fmt(h.length)} m`],
        ["Clear height", `${fmt(h.clearHeight, 2)} m`],
        ["Storeys", String(storeys.length)],
        ["Rooms", String(allZones(layout).length)],
        ["Internal volume", `${fmt(gross)} m³ gross · ${fmt(accessible)} m³ crew-accessible`],
        ["Per crew member", `${fmt(accessible / Math.max(1, project.crewSize))} m³ (crew ${project.crewSize})`],
        ...(modules.length > 1 ? [["Module type", m.kind] as [string, string]] : []),
      ]} />
    </Section>
    {floor && <Section title={`Floor loading · ${floor.name}`}>
      <Facts rows={[
        ["Average load", <>{fmt(floor.loadKgM2, 0)} kg/m² <StatusPill tone={floor.loadKgM2 > limit ? "critical" : "ok"}>{floor.loadKgM2 > limit ? "Over" : "Within"} {limit} kg/m²</StatusPill></>],
        ["Equipment", `${fmt(floor.equipmentKg, 0)} kg on ${fmt(floor.occupiedM2)} m² occupied`],
        ["Support points", h.supports === undefined ? "Unspecified" : String(h.supports.length)],
      ]} />
    </Section>}
    {group && <Section title="Pressure">
      <Facts rows={[[<Term term="pressureGroup" />, `Group ${group.id} · ${group.roomIds.length} room(s)${group.moduleIds.length > 1 ? ` · shared with ${group.moduleIds.filter((x) => x !== m.id).map(name).join(", ")}` : ""}${group.leakToExterior ? " · outer hatch open" : ""}`]]} />
    </Section>}
    <Section title={`Entrances (${layout.exits.length})`}>
      {layout.exits.length ? <ul className="insp-list">{layout.exits.map((e, i) => <li key={e.id}><button className="link-row" onClick={() => onSelect({ kind: "exit", id: e.id })}>
        <span>{e.kind === "airlock" ? "Airlock" : "Entrance"} {i + 1}</span><span className="hint">{exitWall(e, h.width, h.length)} · {fmt(e.width, 2)} m{emergencyExit(e) ? " · emergency exit" : ""}</span></button></li>)}</ul>
        : <p className="insp-alert">No entrances: no room can reach an exit.</p>}
    </Section>
    {passages.length > 0 && <Section title={`Passages (${passages.length})`}>
      <ul className="insp-list">{passages.map((c) => <li key={c.id}><button className="link-row" onClick={() => onSelect({ kind: "passage", id: c.id })}>
        <span>{name(c.from)} ↔ {name(c.to)}</span><span className="hint">{c.kind} · {c.state}</span></button></li>)}</ul>
    </Section>}
    <Section title="Findings">
      {auditNote(audit) ? <p className="hint">{auditNote(audit)}</p> : <FindingList findings={findings} onFinding={onFinding} empty="No module-level findings." />}
    </Section>
  </div>;
}

/** A selected exterior entrance or airlock. Its fields are edited in Entrances (left column). */
export function ExitFacts({ id, project, moduleId, audit, onFinding, onBack }: Common & { id: string; onBack: () => void }) {
  const modules = modulesOf(project);
  const layout = moduleScenario(project, modules.find((m) => m.id === moduleId) ?? modules[0]);
  const i = layout.exits.findIndex((e) => e.id === id), e = layout.exits[i];
  if (!e) return null;
  const h = layout.habitat;
  // Exit-geometry rules (EGR-02 keep-clear, EGR-03 width) do not record which opening they refer to. With a
  // single opening they can only be about it; with several they are listed for the module, and labelled so.
  const EXIT_RULES = ["EGR-02", "EGR-03"];
  const fresh = audit && !audit.stale ? audit.findings : [];
  const own = fresh.filter((f) => f.evidence && Object.values(f.evidence).includes(e.id));
  const moduleWide = fresh.filter((f) => EXIT_RULES.includes(f.ruleId) && !own.includes(f));
  const single = layout.exits.length === 1;
  const findings = single ? [...own, ...moduleWide] : own;
  return <div className="insp-facts" aria-label={`Entrance ${i + 1}`}>
    <div className="panel-head"><h2>{e.kind === "airlock" ? "Airlock" : "Entrance"} {i + 1}</h2><button className="btn small ghost" onClick={onBack}>Back</button></div>
    <Section title="Opening">
      <Facts rows={[
        ["Wall", exitWall(e, h.width, h.length)],
        ["Position", `(${fmt(e.position.x, 2)}, ${fmt(e.position.y, 2)}) m`],
        ["Clear width", `${fmt(e.width, 2)} m${e.height ? ` × ${fmt(e.height, 2)} m high` : ""}`],
        ["Type", e.kind === "airlock" ? "Airlock" : "Entrance"],
        ["State", e.state ?? "open"],
        ["Emergency exit", emergencyExit(e) ? "Yes" : "No"],
        ...(e.hatches ? [["Hatches", `inner ${e.hatches.inner ? "open" : "closed"} · outer ${e.hatches.outer ? "open" : "closed"}`] as [string, string]] : []),
        [<Term term="keepClear" />, `${ASSUMPTIONS.exitClearanceDepth} m deep in front of the opening`],
      ]} />
      <p className="hint">Edit this opening in <b>Entrances</b> in the left column.</p>
    </Section>
    <Section title="Findings">
      {auditNote(audit) ? <p className="hint">{auditNote(audit)}</p> : <FindingList findings={findings} onFinding={onFinding} empty={single ? "No audit findings concern this opening." : "No audit findings name this opening."} />}
    </Section>
    {!single && moduleWide.length > 0 && !auditNote(audit) && <Section title="Exit findings in this module">
      <p className="hint">The keep-clear and exit-width rules (EGR-02, EGR-03) do not record which of the {layout.exits.length} openings they concern.</p>
      <FindingList findings={moduleWide} onFinding={onFinding} empty="" />
    </Section>}
  </div>;
}

/** A selected module passage (corridor, airlock or door between modules). Edited in Modules. */
export function PassageFacts({ id, project, engineering, audit, onFinding, onBack }: Common & { id: string; onBack: () => void }) {
  const c = project.moduleConnections?.find((x) => x.id === id);
  if (!c) return null;
  const modules = modulesOf(project);
  const name = (m: string) => modules.find((x) => x.id === m)?.name || m;
  const boundary = engineering.pressure.boundaries.find((b) => b.link.ref === c.id && b.from !== b.to);
  const findings = audit && !audit.stale ? audit.findings.filter((f) => (f.evidence && Object.values(f.evidence).includes(c.id)) || f.id.includes(c.id)) : [];
  return <div className="insp-facts" aria-label={`Passage ${name(c.from)} to ${name(c.to)}`}>
    <div className="panel-head"><h2>{name(c.from)} ↔ {name(c.to)}</h2><button className="btn small ghost" onClick={onBack}>Back</button></div>
    <Section title="Passage">
      <Facts rows={[
        ["Type", c.kind],
        ["Clear opening", `${fmt(c.width, 2)} × ${fmt(c.height, 2)} m`],
        ["State", c.state],
        ...(boundary ? [["Pressure boundary", boundary.state] as [string, string]] : []),
      ]} />
      <p className="hint">Change its type and state in <b>Modules</b> in the left column.</p>
    </Section>
    <Section title="Findings">
      {auditNote(audit) ? <p className="hint">{auditNote(audit)}</p> : <FindingList findings={findings} onFinding={onFinding} empty="No audit findings refer to this passage." />}
    </Section>
  </div>;
}
