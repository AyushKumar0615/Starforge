import type { Leg } from "../domain/buildingEgress";
import { CORE, connectionGeometry, footprint, MAX_MODULES, moduleGraph, modulesOf, removeModule } from "../domain/modules";
import { MODULE_KINDS, type HabitatScenario, type ModuleConnection, type ModuleKind, type OperationalState } from "../domain/types";
import { blankScenario, newId } from "../scenarioOps";
import { NumberField } from "./NumberField";
import { useState } from "react";

type Props = { scenario: HabitatScenario; affectedModules?: string[]; selected: string; route?: Leg[]; onSelect: (id: string) => void; onChange: (s: HabitatScenario) => boolean };

export function ModulesPanel({ scenario: s, affectedModules, selected, route, onSelect, onChange }: Props) {
  const [kind, setKind] = useState<ModuleKind>("laboratory");
  const [target, setTarget] = useState("");
  const [connectionKind, setConnectionKind] = useState<ModuleConnection["kind"]>("corridor");
  const modules = modulesOf(s), graph = moduleGraph(s);
  const current = modules.find((m) => m.id === selected) ?? modules[0];
  const connections = s.moduleConnections ?? [];
  const changeEdges = (moduleConnections: ModuleConnection[]) => onChange({ ...s, moduleConnections });
  const add = () => {
    const { id, habitat } = blankScenario();
    const right = Math.max(...modules.map(footprint).map((m) => m.x + m.width));
    const module = { id, habitat, name: `${kind[0].toUpperCase()}${kind.slice(1)} ${modules.length}`, kind, position: { x: right + 3, y: current.position.y + (current.habitat.length - habitat.length) / 2 }, zones: [], exits: [] };
    if (onChange({ ...s, modules: [...s.modules ?? [], module] })) onSelect(id);
  };
  const edit = (patch: Partial<typeof current>) => onChange({ ...s, modules: s.modules?.map((m) => m.id === current.id ? { ...m, ...patch } : m) });
  const linked = (id: string) => connections.some((c) => [c.from, c.to].includes(id) && [c.from, c.to].includes(current.id));
  const options = modules.filter((m) => m.id !== current.id && !linked(m.id));
  const to = options.find((m) => m.id === target) ?? options[0];
  const shapes = modules.map(footprint);
  const x = Math.min(...shapes.map((r) => r.x)), y = Math.min(...shapes.map((r) => r.y));
  const right = Math.max(...shapes.map((r) => r.x + r.width)), bottom = Math.max(...shapes.map((r) => r.y + r.length));
  const itinerary = [...new Set(route?.map((leg) => leg.moduleId))].flatMap((id) => modules.filter((m) => m.id === id));
  const routePoints = itinerary.length > 1 ? route!.flatMap((leg) => {
    const module = modules.find((m) => m.id === leg.moduleId)!;
    return leg.points.map((point) => `${point.x + module.position.x},${point.y + module.position.y}`);
  }) : [];
  return <section className="module-settings">
    <h2>Modules</h2>
    {modules.length > 1 && <svg className="module-map" viewBox={`${x - 1} ${y - 1} ${right - x + 2} ${bottom - y + 2}`} aria-label="Module connection overview" role="img">
      {connections.map((c) => {
        const g = connectionGeometry(modules, c);
        return g && <line key={c.id} x1={g.from.point.x} y1={g.from.point.y} x2={g.to.point.x} y2={g.to.point.y} stroke={graph.edges.includes(c) ? "#34d399" : "#fb7185"} strokeWidth={c.width} />;
      })}
      {modules.map((m, i) => {
        const { x, y } = m.position, { width, length, shape } = m.habitat;
        const fill = m.id === current.id ? "#245378" : "#182536";
        const stroke = affectedModules?.includes(m.id) ? "#fb7185" : graph.disconnected.includes(m.id) || m.isolated ? "#fbbf24" : "#64cdee";
        return <g key={m.id} onClick={() => onSelect(m.id)}>
          <title>{m.name}{affectedModules?.includes(m.id) ? " · emergency affected" : ""}</title>
          {shape === "cylinder" ? <circle cx={x + width / 2} cy={y + length / 2} r={width / 2} fill={fill} stroke={stroke} strokeWidth={0.15} />
            : <rect x={x} y={y} width={width} height={length} fill={fill} stroke={stroke} strokeWidth={0.15} />}
          <text x={x + width / 2} y={y + length / 2} textAnchor="middle" dominantBaseline="middle" fontSize={1} fill="white">{i + 1}</text>
        </g>;
      })}
      {routePoints.length > 1 && <polyline aria-label="Full evacuation route across modules" points={routePoints.join(" ")} fill="none" stroke="#fdf0a4" strokeWidth={0.2} strokeLinejoin="round" pointerEvents="none" />}
    </svg>}
    {routePoints.length > 1 && <p className="hint">Evacuation route · {itinerary.map((module) => module.name).join(" → ")} → emergency exit</p>}
    <label className="field">Edit module<select value={current.id} onChange={(e) => onSelect(e.target.value)}>
      {modules.map((m, i) => <option key={m.id} value={m.id}>{i + 1}. {m.name || "Untitled"}{m.isolated ? " · isolated" : graph.disconnected.includes(m.id) ? " · disconnected" : ""}</option>)}
    </select></label>
    <div className="row2">
      <label className="field">New module type<select value={kind} onChange={(e) => setKind(e.target.value as ModuleKind)}>
        {MODULE_KINDS.map((k) => <option key={k}>{k}</option>)}
      </select></label>
      <button className="btn small" disabled={modules.length >= MAX_MODULES} onClick={add}>Add module</button>
    </div>
    {current.id !== CORE && <div className="row2">
      <NumberField label="Module X" value={current.position.x} unit="m" min={-1000} max={1000} onCommit={(x) => edit({ position: { ...current.position, x } })} />
      <NumberField label="Module Y" value={current.position.y} unit="m" min={-1000} max={1000} onCommit={(y) => edit({ position: { ...current.position, y } })} />
    </div>}
    {modules.length > 1 && <label className="toggle"><input type="checkbox" checked={!!current.isolated} onChange={(e) => current.id === CORE ? onChange({ ...s, coreIsolated: e.target.checked }) : edit({ isolated: e.target.checked })} /> Isolate module</label>}
    {to && <div className="row2">
      <label className="field">Connect to<select value={to.id} onChange={(e) => setTarget(e.target.value)}>{options.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select></label>
      <label className="field">Passage type<select value={connectionKind} onChange={(e) => setConnectionKind(e.target.value as ModuleConnection["kind"])}>{["corridor", "airlock", "door"].map((k) => <option key={k}>{k}</option>)}</select></label>
      <button className="btn small" onClick={() => changeEdges([...connections, { id: newId(), from: current.id, to: to.id, width: 1.2, height: Math.min(2, current.habitat.clearHeight, to.habitat.clearHeight), state: "open", kind: connectionKind }])}>Connect modules</button>
    </div>}
    {connections.filter((c) => c.from === selected || c.to === selected).map((c) => {
      const other = modules.find((m) => m.id === (c.from === selected ? c.to : c.from));
      const patch = (change: Partial<ModuleConnection>) => changeEdges(connections.map((e) => e === c ? { ...c, ...change } : e));
      return <details key={c.id}>
        <summary>{other?.name} · {c.kind} · {c.state}{graph.bridges.includes(c.id) ? " · single link" : ""}</summary>
        <NumberField label="Passage width" value={c.width} unit="m" min={0.1} max={10} onCommit={(width) => patch({ width })} />
        <NumberField label="Passage height" value={c.height} unit="m" min={0.1} max={20} onCommit={(height) => patch({ height })} />
        <label className="field">Passage state<select value={c.state} onChange={(e) => patch({ state: e.target.value as OperationalState })}>
          {["open", "closed", "locked", "disabled", "failed"].map((state) => <option key={state}>{state}</option>)}
        </select></label>
        <button className="btn small" onClick={() => changeEdges(connections.filter((edge) => edge !== c))}>Disconnect</button>
      </details>;
    })}
    {current.id !== CORE && <button className="btn danger small" onClick={() => {
      if (confirm(`Delete ${current.name}, its storeys, zones, entrances, and connections?`) && onChange(removeModule(s, current.id))) onSelect(CORE);
    }}>Delete module</button>}
  </section>;
}
