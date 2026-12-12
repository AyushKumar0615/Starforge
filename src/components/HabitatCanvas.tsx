import { useId } from "react";
import { blocksDoor, contains, radialAngle } from "../domain/envelope";
import { useRef, type KeyboardEvent, type PointerEvent } from "react";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { doorSegment, exitClearance, exitWall, roomDoors, type EgressAnalysis } from "../domain/egress";
import { round } from "../domain/geometry";
import type { HabitatScenario, HabitatZone, Point, Rect, Route, VerticalConnection } from "../domain/types";
import { sameRect } from "../undo";
import { ZONE_META } from "../zoneMeta";
import { HullOverlay } from "./HullOverlay";

type Props = {
  assumptions?: Assumptions; // M21: active thresholds (exit keep-clear depth)
  scenario: HabitatScenario;
  showSupports?: boolean;
  concernPoint?: Point;
  safetyRoutes?: Route[];
  lostRouteIds?: string[];
  pressureZoneIds?: string[];
  selectedId: string | null;
  highlightIds: string[];
  flaggedIds: Set<string>;
  egress: EgressAnalysis;
  showRoutes: boolean;
  snap: boolean;
  onSelect: (id: string | null) => void;
  onRectChange: (id: string, rect: Rect) => void;
  onRecordRect: (id: string, before: Rect) => void; // once per completed move/resize, for undo
  onDragActive: (active: boolean) => void;
  // Optimizer preview: proposed zone versions (ghosts) and the routes the layout would have.
  preview?: { from: HabitatZone[]; to: HabitatZone[]; routes: Route[]; valid: boolean } | null;
  onDelete: (id: string) => void;
  connections?: VerticalConnection[]; // M9: stairs, elevators, ladders and shafts on this storey (edited in Floors…)
  // Experience 2.0: exits can be selected for the inspector (click, or Tab + Enter).
  selectedExitId?: string | null;
  onSelectExit?: (id: string) => void;
  /** Openings of passages to other modules, drawn on this module's wall; selectable like entrances. */
  passages?: { id: string; name: string; width: number; position: { x: number; y: number } }[];
  onSelectPassage?: (id: string) => void;
};
const CONN_CODE = { stair: "STAIR", elevator: "LIFT", ladder: "LADDER", shaft: "SHAFT" } as const;

const M = 1.2; // margin around the habitat, metres
const STEP = ASSUMPTIONS.gridStep;

export function HabitatCanvas({ assumptions, passages = [], onSelectPassage, scenario, selectedId, highlightIds, flaggedIds, egress, showRoutes, snap, onSelect, onRectChange, onRecordRect, onDragActive, onDelete, preview, showSupports, concernPoint, safetyRoutes, lostRouteIds, pressureZoneIds, connections = [], selectedExitId, onSelectExit }: Props) {
  const { width: W, length: L, shape, wallThickness = 0.18 } = scenario.habitat;
  const circular = shape === "cylinder";
  const clip = useId();
  const boundary = (className: string, extra = 0) => circular
    ? <circle cx={W / 2} cy={L / 2} r={W / 2 + extra} className={className} />
    : <rect x={-extra} y={-extra} width={W + 2 * extra} height={L + 2 * extra} className={className} />;
  const svg = useRef<SVGSVGElement>(null);
  const drag = useRef<{ id: string; mode: "move" | "resize"; start: Point; rect: Rect } | null>(null);

  // The one place screen pixels become habitat metres.
  const toMetres = (e: { clientX: number; clientY: number }): Point => {
    const m = svg.current!.getScreenCTM()!.inverse();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m);
    return { x: p.x, y: p.y };
  };
  const q = (v: number) => (snap ? Math.round(v / STEP) * STEP : round(v, 2));
  const clampMove = (r: Rect): Rect => ({ ...r, x: Math.min(Math.max(q(r.x), 0), Math.max(0, W - r.width)), y: Math.min(Math.max(q(r.y), 0), Math.max(0, L - r.length)) });
  const clampSize = (r: Rect): Rect => ({ ...r, width: Math.min(Math.max(q(r.width), STEP), W - r.x), length: Math.min(Math.max(q(r.length), STEP), L - r.y) });

  const startDrag = (e: PointerEvent, id: string, mode: "move" | "resize", rect: Rect) => {
    e.stopPropagation();
    drag.current = { id, mode, start: toMetres(e), rect };
    // Capture keeps the drag alive outside the zone, but it throws if the pointer is already gone (a very
    // fast tap, a cancelled touch). Move, up and cancel are on the SVG root, so the drag works without it.
    try { (e.currentTarget as Element).setPointerCapture(e.pointerId); } catch { /* drag continues uncaptured */ }
    onDragActive(true);
    onSelect(id);
  };
  const onMove = (e: PointerEvent) => {
    const d = drag.current;
    if (!d) return;
    const p = toMetres(e);
    const dx = p.x - d.start.x, dy = p.y - d.start.y;
    onRectChange(d.id, d.mode === "move" ? clampMove({ ...d.rect, x: d.rect.x + dx, y: d.rect.y + dy }) : clampSize({ ...d.rect, width: d.rect.width + dx, length: d.rect.length + dy }));
  };
  const endDrag = () => {
    const d = drag.current;
    drag.current = null;
    if (d) onDragActive(false);
    const z = d && scenario.zones.find((z) => z.id === d.id);
    if (d && z && !sameRect(z.rect, d.rect)) onRecordRect(d.id, d.rect);
  };
  const onKey = (e: KeyboardEvent, id: string, r: Rect) => {
    const dir: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    if (e.key === "Delete" || e.key === "Backspace") { e.preventDefault(); onDelete(id); return; }
    if (e.key === "Escape") { onSelect(null); return; }
    const v = dir[e.key];
    if (!v) return;
    e.preventDefault();
    const [dx, dy] = v.map((n) => n * STEP);
    const next = e.shiftKey ? clampSize({ ...r, width: r.width + dx, length: r.length + dy }) : clampMove({ ...r, x: r.x + dx, y: r.y + dy });
    if (sameRect(next, r)) return;
    onRecordRect(id, r);
    onRectChange(id, next);
  };

  const grid = [];
  for (let x = 0; x <= W + 1e-9; x += STEP) grid.push(<line key={"x" + x} x1={x} y1={0} x2={x} y2={L} className={Math.abs(x % 1) < 1e-9 ? "grid major" : "grid"} />);
  for (let y = 0; y <= L + 1e-9; y += STEP) grid.push(<line key={"y" + y} x1={0} y1={y} x2={W} y2={y} className={Math.abs(y % 1) < 1e-9 ? "grid major" : "grid"} />);
  const ticks = [];
  for (let x = 0; x <= W; x += 1) ticks.push(<text key={"tx" + x} x={x} y={-0.35} className="tick" textAnchor="middle">{x}</text>);
  for (let y = 0; y <= L; y += 1) ticks.push(<text key={"ty" + y} x={-0.3} y={y + 0.12} className="tick" textAnchor="end">{y}</text>);
  const label = 0.32;

  return (
    <svg ref={svg} className="canvas" viewBox={`${-M} ${-M} ${W + 2 * M} ${L + 2 * M}`} preserveAspectRatio="xMidYMid meet" style={{ aspectRatio: `${W + 2 * M} / ${L + 2 * M}` }}
      role="application" aria-label={`Habitat floor plan, ${W} by ${L} metres. Select a zone, then use arrow keys to move it, Shift+arrows to resize, Delete to remove.`}
      onPointerMove={onMove} onPointerUp={endDrag} onPointerCancel={endDrag} onPointerDown={() => onSelect(null)}>
      <defs><clipPath id={clip}>{boundary("floor")}</clipPath>
        <marker id="arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="5" markerHeight="5" orient="auto-start-reverse">
          <path d="M0,0 L10,5 L0,10 z" className="arrow-head" />
        </marker>
        <pattern id="bhatch" width="0.2" height="0.2" patternUnits="userSpaceOnUse" patternTransform="rotate(-45)">
          <line x1="0" y1="0" x2="0" y2="0.2" className="bhatch" />
        </pattern>
        <pattern id="hatch" width="0.25" height="0.25" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <line x1="0" y1="0" x2="0" y2="0.25" className="hatch" />
        </pattern>
      </defs>
      {boundary("boundary hull-outline", wallThickness)}
      {boundary("floor")}
      <g clipPath={`url(#${clip})`}>{grid}</g>
      {ticks}
      <text x={W + 0.15} y={-0.35} className="tick">m</text>
      {boundary("boundary")}
      <HullOverlay scenario={scenario} />

      {scenario.exits.map((e) => {
        const c = exitClearance(e, W, L, assumptions, shape); // M24 merge: active thresholds (M21) and the hull shape
        const vertical = ["west", "east"].includes(exitWall(e, W, L));
        const h = e.width / 2;
        const angle = radialAngle(scenario.habitat, e.position);
        const dx = circular ? -Math.sin(angle) * h : vertical ? 0 : h;
        const dy = circular ? Math.cos(angle) * h : vertical ? h : 0;
        const n = scenario.exits.indexOf(e) + 1;
        return (
          <g key={e.id} className={`exit-g${selectedExitId === e.id ? " selected" : ""}`}
            {...(onSelectExit ? { role: "button", tabIndex: 0, "aria-label": `${e.kind === "airlock" ? "Airlock" : "Entrance"} ${n}: inspect`, "aria-pressed": selectedExitId === e.id,
              onPointerDown: (ev: React.PointerEvent) => { ev.stopPropagation(); onSelectExit(e.id); },
              onKeyDown: (ev: React.KeyboardEvent) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onSelectExit(e.id); } } } : {})}>
            {onSelectExit && <line className="exit-hit" x1={e.position.x - dx} y1={e.position.y - dy} x2={e.position.x + dx} y2={e.position.y + dy} />}
            <rect x={c.x} y={c.y} width={c.width} height={c.length} fill="url(#hatch)" className="clearance" />
            <line className="exit" style={{ stroke: blocksDoor(e.state) ? "#fb7185" : e.kind === "airlock" ? "#c084fc" : undefined }}
              x1={e.position.x - dx} y1={e.position.y - dy} x2={e.position.x + dx} y2={e.position.y + dy} />
            <text className="exit-label" x={e.position.x + (e.position.x === 0 ? -0.25 : e.position.x === W ? 0.25 : 0)} y={e.position.y + (e.position.y === 0 ? -0.25 : e.position.y === L ? 0.5 : 0.12)} textAnchor={e.position.x === 0 ? "end" : e.position.x === W ? "start" : "middle"}>{e.emergency === false ? e.kind === "airlock" ? "AIRLOCK" : "ENTRY" : "EXIT"}</text>
          </g>
        );
      })}

      {passages.map((p) => {
        const vertical = ["west", "east"].includes(exitWall({ id: p.id, width: p.width, position: p.position }, W, L));
        const angle = radialAngle(scenario.habitat, p.position), h = p.width / 2;
        const dx = circular ? -Math.sin(angle) * h : vertical ? 0 : h, dy = circular ? Math.cos(angle) * h : vertical ? h : 0;
        const on = selectedExitId === p.id;
        return <g key={p.id} className={`exit-g passage-g${on ? " selected" : ""}`}
          {...(onSelectPassage ? { role: "button", tabIndex: 0, "aria-label": `Passage to ${p.name}: inspect`, "aria-pressed": on,
            onPointerDown: (ev: React.PointerEvent) => { ev.stopPropagation(); onSelectPassage(p.id); },
            onKeyDown: (ev: React.KeyboardEvent) => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); onSelectPassage(p.id); } } } : {})}>
          <title>{`Passage to ${p.name}, ${p.width} m wide`}</title>
          {onSelectPassage && <line className="exit-hit" x1={p.position.x - dx} y1={p.position.y - dy} x2={p.position.x + dx} y2={p.position.y + dy} />}
          <line className="passage" x1={p.position.x - dx} y1={p.position.y - dy} x2={p.position.x + dx} y2={p.position.y + dy} />
        </g>;
      })}

      {connections.map((c) => (
        <g key={c.id} className={`vconn vconn-${c.kind}`} aria-label={`${c.name} (${c.kind})`}>
          <title>{`${c.name}: ${c.kind}, ${c.rect.width} × ${c.rect.length} m`}</title>
          <rect x={c.rect.x} y={c.rect.y} width={c.rect.width} height={c.rect.length} />
          <text x={c.rect.x + c.rect.width / 2} y={c.rect.y + c.rect.length / 2 + 0.1} textAnchor="middle">{CONN_CODE[c.kind]}</text>
        </g>
      ))}

      {scenario.zones.map((z) => {
        const r = z.rect;
        const meta = ZONE_META[z.type];
        const sel = z.id === selectedId;
        const hl = highlightIds.includes(z.id);
        const small = r.width < 1.6 || r.length < 1.2;
        const lostRoute = lostRouteIds?.includes(z.id);
        const exposed = pressureZoneIds?.includes(z.id);
        const noRoute = lostRoute || (scenario.exits.length > 0 && !egress.reachable.has(z.id));
        const why = egress.unreachable.get(z.id);
        const door = egress.doors.get(z.id);
        return (
          <g key={z.id} className={`zone${sel ? " selected" : ""}${hl || lostRoute ? " highlight" : ""}${(flaggedIds.has(z.id) || (circular && !contains(scenario.habitat, z.rect))) ? " flagged" : ""}`}
            tabIndex={0} role="button" aria-pressed={sel} aria-label={`${z.name}, ${meta.label}, ${r.width} by ${r.length} metres at ${r.x}, ${r.y}${z.locked ? ", locked" : ""}${(flaggedIds.has(z.id) || (circular && !contains(scenario.habitat, z.rect))) ? ", has issues" : ""}`}
            onPointerDown={(e) => startDrag(e, z.id, "move", r)} onKeyDown={(e) => onKey(e, z.id, r)} onFocus={() => onSelect(z.id)}>
            <rect x={r.x} y={r.y} width={r.width} height={r.length} className="zone-rect" style={{ fill: meta.color }} />
            <rect x={r.x} y={r.y} width={r.width} height={r.length} className={`zone-outline${exposed ? " pressure-exposed" : ""}`} style={{ stroke: exposed ? "#fbbf24" : meta.color }} />
            <text x={r.x + 0.15} y={r.y + 0.42} className="zone-code">{meta.code}{z.locked ? " 🔒" : ""}</text>
            {!small && <text x={r.x + 0.15} y={r.y + 0.42 + label * 1.4} className="zone-name">{z.name.length > r.width * 4 ? z.name.slice(0, Math.floor(r.width * 4) - 1) + "…" : z.name}</text>}
            {!small && (!noRoute || r.width >= (why === "door-blocked" ? 4.2 : 3)) && <text x={r.x + 0.15} y={r.y + r.length - 0.18} className="zone-dims">{r.width} × {r.length} m</text>}
            {noRoute && <text x={r.x + r.width - 0.12} y={r.y + r.length - 0.18} className="no-route" textAnchor="end">{r.width >= 2.2 && why === "door-blocked" ? "DOOR BLOCKED" : r.width >= 2.2 && why === "door-locked" ? "DOOR LOCKED" : r.width >= 1.4 ? "NO ROUTE" : "✕"}</text>}
            {roomDoors(z).map((opening, index) => {
              const [a, b] = doorSegment(z.rect, opening);
              const inward = { north: [0, 1], south: [0, -1], east: [-1, 0], west: [1, 0] }[opening.side];
              return <g key={opening.id ?? index}>
                <title>Internal door · {opening.state ?? "open"}</title>
                <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className={`door${blocksDoor(opening.state) || door?.blocked ? " blocked" : ""}`} />
                <line x1={a.x} y1={a.y} x2={a.x + inward[0] * 0.22} y2={a.y + inward[1] * 0.22} className="door" />
              </g>;
            })}
            {sel && <rect x={r.x + r.width - 0.3} y={r.y + r.length - 0.3} width={0.45} height={0.45} className="handle" onPointerDown={(e) => startDrag(e, z.id, "resize", r)} aria-hidden />}
          </g>
        );
      })}

      {preview && (
        <g className={`preview${preview.valid ? "" : " invalid"}`} aria-label={preview.valid ? "Preview of the suggested change" : "Preview: this suggestion is not valid on the current layout"}>
          {preview.routes.map((rt) => <polyline key={rt.zoneId} points={rt.points.map((p) => `${p.x},${p.y}`).join(" ")} className={`preview-route ${rt.status}`} />)}
          {preview.to.map((z) => {
            const old = preview.from.find((f) => f.id === z.id);
            const c = (r: Rect) => ({ x: r.x + r.width / 2, y: r.y + r.length / 2 });
            const a = old ? c(old.rect) : null, b = c(z.rect);
            const d = z.door ? doorSegment(z.rect, z.door) : null;
            return (
              <g key={z.id}>
                <rect x={z.rect.x} y={z.rect.y} width={z.rect.width} height={z.rect.length} className="ghost" />
                {d && <line x1={d[0].x} y1={d[0].y} x2={d[1].x} y2={d[1].y} className="ghost-door" />}
                {a && (a.x !== b.x || a.y !== b.y) && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} className="ghost-arrow" markerEnd="url(#arrow)" />}
                <text x={z.rect.x + 0.12} y={z.rect.y + z.rect.length - 0.15} className="ghost-label">{preview.valid ? "PROPOSED" : "NOT VALID NOW"}</text>
              </g>
            );
          })}
        </g>
      )}
      {showRoutes && !preview && egress.bottlenecks.map((c) => <rect key={`b${c.x},${c.y}`} x={c.x} y={c.y} width={c.width} height={c.length} className="bottleneck" fill="url(#bhatch)" />)}
      {showRoutes && !preview && egress.routes.map((rt) => {
        const active = rt.zoneId === selectedId || highlightIds.includes(rt.zoneId);
        const p0 = rt.points[0];
        return (
          <g key={rt.zoneId} className={`route ${rt.status}${active ? " active" : ""}`}>
            <polyline points={rt.points.map((p) => `${p.x},${p.y}`).join(" ")} />
            <circle cx={p0.x} cy={p0.y} r={active ? 0.14 : 0.09} />
            {active && <text x={p0.x > W / 2 ? p0.x - 0.2 : p0.x + 0.2} y={p0.y - 0.2} textAnchor={p0.x > W / 2 ? "end" : "start"} className="route-label">{rt.distanceM} m · {Math.round(rt.timeS)} s{rt.status === "restricted" ? " · narrow" : ""}</text>}
          </g>
        );
      })}
      {showSupports && scenario.habitat.supports?.map((p, i) => <g key={i} pointerEvents="none">
        <circle cx={p.x} cy={p.y} r={0.14} className="support-point"><title>Support {i + 1}</title></circle>
      </g>)}
      {showSupports && concernPoint && <circle cx={concernPoint.x} cy={concernPoint.y} r={0.28} className="safety-concern" pointerEvents="none"><title>Selected structural concern</title></circle>}
      {safetyRoutes?.map((r) => <polyline key={r.zoneId} points={r.points.map((p) => `${p.x},${p.y}`).join(" ")} className="safety-alternate" aria-label="Alternate emergency route" />)}
    </svg>
  );
}
