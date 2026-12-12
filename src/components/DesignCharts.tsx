import type { Analysis, Row } from "../design/analysis";
import { CURRENT_ID } from "../design/analysis";
import { formatValue, OBJECTIVE, type ObjectiveId } from "../design/objectives";
import { compareOn } from "../design/pareto";

// Design Intelligence charts (SVG, no dependencies). Status is shown by marker shape and text, not colour alone:
// ● feasible on the frontier, ○ feasible but dominated, ✕ infeasible, ◆ current design (reference).

export const SERIES: Record<string, string> = { A: "#46c6ff", B: "#a78bfa", C: "#2dd4bf", D: "#f0abfc", [CURRENT_ID]: "#8d9bb8" };
const colour = (id: string) => SERIES[id] ?? "#8d9bb8";

function niceTicks(lo: number, hi: number, n = 4): number[] {
  if (hi - lo < 1e-9) { const pad = Math.max(1, Math.abs(lo) * 0.1); lo -= pad; hi += pad; }
  const raw = (hi - lo) / n, mag = 10 ** Math.floor(Math.log10(raw)), step = [1, 2, 2.5, 5, 10].map((k) => k * mag).find((k) => k >= raw)!;
  const out: number[] = [];
  const first = Math.floor(lo / step + 1e-9), last = Math.ceil(hi / step - 1e-9); // ticks always enclose [lo, hi]
  for (let k = first; k <= Math.max(last, first + 1); k++) out.push(+(k * step).toPrecision(12));
  return out;
}

function Marker({ row, x, y, selected }: { row: Row; x: number; y: number; selected: boolean }) {
  const c = colour(row.id), status = row.pareto?.status;
  const ring = selected ? <circle cx={x} cy={y} r={11} className="dc-sel" /> : null;
  if (row.id === CURRENT_ID) return <g>{ring}<path d={`M${x} ${y - 7}L${x + 7} ${y}L${x} ${y + 7}L${x - 7} ${y}Z`} fill="none" stroke={c} strokeWidth={2} /></g>;
  if (status === "infeasible") return <g>{ring}<path d={`M${x - 6} ${y - 6}L${x + 6} ${y + 6}M${x + 6} ${y - 6}L${x - 6} ${y + 6}`} stroke={c} strokeWidth={2.5} /></g>;
  return <g>{ring}<circle cx={x} cy={y} r={6.5} fill={status === "frontier" ? c : "var(--bg)"} stroke={c} strokeWidth={2} /></g>;
}

export function ParetoChart({ analysis, x, y, selected, onSelect }: { analysis: Analysis; x: ObjectiveId; y: ObjectiveId; selected: string | null; onSelect: (id: string) => void }) {
  const W = 500, H = 300, m = { l: 56, r: 16, t: 14, b: 46 };
  const ox = OBJECTIVE[x], oy = OBJECTIVE[y];
  const pts = analysis.rows.map((r) => ({ r, vx: r.evaluation.raw[x], vy: r.evaluation.raw[y] }));
  const shown = pts.filter((p): p is typeof p & { vx: number; vy: number } => p.vx !== null && p.vy !== null);
  const missing = pts.filter((p) => p.vx === null || p.vy === null).map((p) => p.r.id === CURRENT_ID ? "current" : p.r.id);
  if (!shown.length) return <p className="empty">No design has both measurements.</p>;
  const tx = niceTicks(Math.min(...shown.map((p) => p.vx)), Math.max(...shown.map((p) => p.vx)));
  const ty = niceTicks(Math.min(...shown.map((p) => p.vy)), Math.max(...shown.map((p) => p.vy)));
  const sx = (v: number) => m.l + ((v - tx[0]) / (tx.at(-1)! - tx[0])) * (W - m.l - m.r);
  const sy = (v: number) => H - m.b - ((v - ty[0]) / (ty.at(-1)! - ty[0])) * (H - m.t - m.b);
  // 2-objective projection frontier among FEASIBLE candidates only (dashed). Not the N-objective frontier.
  const feasible = shown.filter((p) => p.r.id !== CURRENT_ID && p.r.evaluation.feasible);
  const items = feasible.map((p) => ({ id: p.r.id, feasible: true, values: p.r.evaluation.raw }));
  const nd2 = feasible.filter((p) => !items.some((o) => { if (o.id === p.r.id) return false; const c = compareOn(o, { id: p.r.id, feasible: true, values: p.r.evaluation.raw }, [x, y]); return c.comparable.length === 2 && !c.qBetter.length && c.pBetter.length; }))
    .sort((p, q) => p.vx - q.vx);
  const bestCorner = { x: ox.direction === "max" ? W - m.r : m.l, y: oy.direction === "max" ? m.t : H - m.b };
  return (
    <figure className="dc-figure">
      <svg viewBox={`0 0 ${W} ${H}`} className="dc-chart" role="img" aria-label={`Trade-off between ${ox.label} and ${oy.label} for ${shown.length} designs`}>
        <rect x={bestCorner.x - (ox.direction === "max" ? 70 : 0)} y={bestCorner.y - (oy.direction === "max" ? 0 : 26)} width={70} height={26} className="dc-best" />
        <text x={bestCorner.x + (ox.direction === "max" ? -6 : 6)} y={bestCorner.y + (oy.direction === "max" ? 16 : -9)} textAnchor={ox.direction === "max" ? "end" : "start"} className="dc-best-label">better {ox.direction === "max" ? (oy.direction === "max" ? "↗" : "↘") : (oy.direction === "max" ? "↖" : "↙")}</text>
        {tx.map((v) => <g key={`x${v}`}><line x1={sx(v)} x2={sx(v)} y1={m.t} y2={H - m.b} className="dc-grid" /><text x={sx(v)} y={H - m.b + 15} textAnchor="middle" className="dc-tick">{+v.toFixed(3)}</text></g>)}
        {ty.map((v) => <g key={`y${v}`}><line x1={m.l} x2={W - m.r} y1={sy(v)} y2={sy(v)} className="dc-grid" /><text x={m.l - 6} y={sy(v) + 4} textAnchor="end" className="dc-tick">{+v.toFixed(3)}</text></g>)}
        <text x={(m.l + W - m.r) / 2} y={H - 8} textAnchor="middle" className="dc-axis">{ox.label}{ox.unit && ox.unit !== "/100" ? ` (${ox.unit})` : ""} — {ox.direction === "max" ? "higher" : "lower"} is better</text>
        <text transform={`translate(14 ${(m.t + H - m.b) / 2}) rotate(-90)`} textAnchor="middle" className="dc-axis">{oy.short}{oy.unit && oy.unit !== "/100" ? ` (${oy.unit})` : ""} — {oy.direction === "max" ? "higher" : "lower"} better</text>
        {nd2.length > 1 && <polyline points={nd2.map((p) => `${sx(p.vx)},${sy(p.vy)}`).join(" ")} className="dc-front" />}
        {shown.map((p) => (
          <g key={p.r.id} className="dc-point" onClick={() => p.r.id !== CURRENT_ID && onSelect(p.r.id)} role={p.r.id === CURRENT_ID ? undefined : "button"} tabIndex={p.r.id === CURRENT_ID ? undefined : 0}
            onKeyDown={(e) => { if ((e.key === "Enter" || e.key === " ") && p.r.id !== CURRENT_ID) { e.preventDefault(); onSelect(p.r.id); } }}
            aria-label={`${p.r.label}: ${formatValue(ox, p.vx)}, ${formatValue(oy, p.vy)}, ${p.r.pareto?.status ?? "reference"}`}>
            <Marker row={p.r} x={sx(p.vx)} y={sy(p.vy)} selected={selected === p.r.id} />
            <text x={sx(p.vx) + 10} y={sy(p.vy) - 8} className="dc-label" fill={colour(p.r.id)}>{p.r.id === CURRENT_ID ? "Current" : p.r.id}</text>
            <title>{`${p.r.label}\n${ox.short}: ${formatValue(ox, p.vx)}\n${oy.short}: ${formatValue(oy, p.vy)}\n${p.r.pareto ? p.r.pareto.reason : "Reference: the design as it is now."}`}</title>
          </g>
        ))}
      </svg>
      <figcaption className="hint">
        2-objective projection. Filled ● = on the Pareto frontier across all {analysis.objectives.length} selected objectives; hollow ○ = dominated; ✕ = infeasible (never on the frontier); ◆ = current design. The dashed line joins designs not dominated on these two axes only — a point off it can still lead on another objective.
        {missing.length ? ` Not plotted (measurement unavailable): ${missing.join(", ")}.` : ""}
      </figcaption>
    </figure>
  );
}

// Parallel coordinates over the selected objectives. Each axis is normalized within the comparison set
// (top = best value, bottom = worst; raw extremes printed at the ends). A missing value breaks the line.
export function ProfileChart({ analysis, selected, onSelect }: { analysis: Analysis; selected: string | null; onSelect: (id: string) => void }) {
  const ids = analysis.objectives;
  const W = 500, H = 260, m = { l: 18, r: 18, t: 34, b: 52 };
  if (ids.length < 2) return <p className="empty">Select at least two objectives.</p>;
  const ax = (i: number) => m.l + (i * (W - m.l - m.r)) / (ids.length - 1);
  const ay = (v: number) => H - m.b - v * (H - m.t - m.b);
  const ext = (id: ObjectiveId) => {
    const vs = analysis.rows.map((r) => r.evaluation.raw[id]).filter((v): v is number => v !== null);
    if (!vs.length) return { best: "n/a", worst: "n/a" };
    const o = OBJECTIVE[id], b = o.direction === "max" ? Math.max(...vs) : Math.min(...vs), w = o.direction === "max" ? Math.min(...vs) : Math.max(...vs);
    return { best: formatValue(o, b), worst: formatValue(o, w) };
  };
  return (
    <figure className="dc-figure">
      <svg viewBox={`0 0 ${W} ${H}`} className="dc-chart" role="img" aria-label="Normalized objective profile of each design">
        {ids.map((id, i) => { const e = ext(id); return (
          <g key={id}>
            <line x1={ax(i)} x2={ax(i)} y1={m.t} y2={H - m.b} className="dc-paxis" />
            <text x={ax(i)} y={m.t - 18} textAnchor={i === 0 ? "start" : i === ids.length - 1 ? "end" : "middle"} className="dc-tick">{e.best}</text>
            <text x={ax(i)} y={H - m.b + 13} textAnchor={i === 0 ? "start" : i === ids.length - 1 ? "end" : "middle"} className="dc-tick">{e.worst}</text>
            <text x={ax(i)} y={H - m.b + 30} textAnchor={i === 0 ? "start" : i === ids.length - 1 ? "end" : "middle"} className="dc-axis">{OBJECTIVE[id].short}</text>
          </g>); })}
        <text x={m.l} y={12} className="dc-tick">best in set ↑</text>
        {analysis.rows.map((r) => {
          const segs: string[][] = [[]];
          ids.forEach((id, i) => { const v = r.norm[id]; if (v === null || v === undefined) segs.push([]); else segs[segs.length - 1].push(`${ax(i)},${ay(v)}`); });
          const dim = selected && selected !== r.id;
          return (
            <g key={r.id} className="dc-point" opacity={dim ? 0.35 : 1} onClick={() => r.id !== CURRENT_ID && onSelect(r.id)}>
              {segs.filter((s) => s.length > 1).map((s, k) => <polyline key={k} points={s.join(" ")} fill="none" stroke={colour(r.id)} strokeWidth={selected === r.id ? 3 : 1.8} strokeDasharray={r.id === CURRENT_ID ? "5 4" : r.pareto?.status === "infeasible" ? "2 3" : undefined} />)}
              {ids.map((id, i) => { const v = r.norm[id]; return v === null || v === undefined ? null : <circle key={id} cx={ax(i)} cy={ay(v)} r={2.6} fill={colour(r.id)} />; })}
              <title>{r.label}</title>
            </g>
          );
        })}
      </svg>
      <figcaption className="hint">Each axis is scaled within this comparison: top = best value among the designs, bottom = worst (raw values printed). Dashed = current design; dotted = infeasible. A gap means the measurement is unavailable (never drawn as zero). Equal values on an axis all plot at the top.</figcaption>
    </figure>
  );
}
