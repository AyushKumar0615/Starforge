import type { ReactElement } from "react";
import { axisHeight, bulkheads, HULL_LABEL, isRound, STANDING_HEADROOM } from "../domain/hull";
import type { HabitatScenario } from "../domain/types";

// 2D plan overlay for a curved hull (drawn under the rooms): the shell outline, the floor outside a round
// shell (shaded, unusable), strips with less than standing headroom, and module bulkheads with their hatch.
// Inline styles keep it self-contained. `s` is the floor view being edited (its own width × length).
export function HullOverlay({ scenario: s }: { scenario: HabitatScenario }) {
  const h = s.hull;
  if (!h) return null;
  const { width: W, length: L } = s.habitat;
  const line = { fill: "none", stroke: "#7dd3fc", strokeWidth: 0.07 } as const;
  const shade = { fill: "url(#hull-outside)" } as const;
  const low = { fill: "#f59e0b", fillOpacity: 0.12, stroke: "#f59e0b", strokeOpacity: 0.5, strokeWidth: 0.025, strokeDasharray: "0.12 0.1" } as const;
  // Text is sized in metres: shrink it on small plans (a 3 m capsule) so it stays inside the drawing.
  const text = { fill: "#7dd3fc", fontSize: Math.min(0.32, Math.max(0.14, Math.min(W, L) * 0.045)), fontWeight: 600 } as const;
  const ground = s.exits.length > 0; // upper storeys of a building have no exterior exit
  const label = `${HULL_LABEL[h.kind]} · Ø ${h.diameter} m${h.microgravity ? " · 0 g" : ""}`;
  const out: ReactElement[] = [];
  if (isRound(h)) {
    const rx = W / 2, ry = L / 2;
    // On a circular footprint the plan already ends at the circle; only a round shell on a square deck needs shading.
    if (s.habitat.shape !== "cylinder") out.push(<path key="outside" d={`M0,0 H${W} V${L} H0 Z M${W / 2 - rx},${L / 2} a${rx},${ry} 0 1,0 ${2 * rx},0 a${rx},${ry} 0 1,0 ${-2 * rx},0 Z`} fillRule="evenodd" style={shade} />);
    out.push(<ellipse key="shell" cx={W / 2} cy={L / 2} rx={rx} ry={ry} style={line} />);
    if (h.microgravity) {
      // 0 g: the shell wall itself is a work and stowage surface (dashed band just inside the shell).
      const k = Math.max(0, 1 - 0.45 / (h.diameter / 2));
      out.push(<ellipse key="zg" cx={W / 2} cy={L / 2} rx={rx * k} ry={ry * k} style={{ fill: "none", stroke: "#a78bfa", strokeWidth: 0.04, strokeDasharray: "0.15 0.12" }} />);
    }
    if (h.kind === "dome" && ground) {
      const r = Math.sqrt(Math.max(0, (h.diameter / 2) ** 2 - STANDING_HEADROOM ** 2)), k = r / (h.diameter / 2);
      out.push(<path key="low" d={`M${W / 2 - rx},${L / 2} a${rx},${ry} 0 1,0 ${2 * rx},0 a${rx},${ry} 0 1,0 ${-2 * rx},0 Z M${W / 2 - rx * k},${L / 2} a${rx * k},${ry * k} 0 1,0 ${2 * rx * k},0 a${rx * k},${ry * k} 0 1,0 ${-2 * rx * k},0 Z`} fillRule="evenodd" style={low} />);
    }
  } else {
    out.push(<line key="n" x1={0} y1={0} x2={W} y2={0} style={line} />, <line key="s" x1={0} y1={L} x2={W} y2={L} style={line} />);
    if (ground) {
      const R = h.diameter / 2, ay = axisHeight(h, L), need = STANDING_HEADROOM - ay;
      const d = need <= 0 ? R : Math.sqrt(Math.max(0, R * R - need * need)); // |y − L/2| up to d has standing headroom
      if (d < L / 2) out.push(<rect key="ln" x={0} y={0} width={W} height={L / 2 - d} style={low} />, <rect key="ls" x={0} y={L / 2 + d} width={W} height={L / 2 - d} style={low} />);
      const b = bulkheads(h, W, L);
      for (const x of b.xs)
        out.push(
          <g key={`b${x}`}>
            <line x1={x} y1={0} x2={x} y2={b.hatch[0]} style={{ ...line, strokeWidth: 0.12 }} />
            <line x1={x} y1={b.hatch[1]} x2={x} y2={L} style={{ ...line, strokeWidth: 0.12 }} />
            <text x={x} y={L + 0.4} textAnchor="middle" style={{ ...text, fontSize: 0.24 }}>bulkhead · hatch {Math.round((b.hatch[1] - b.hatch[0]) * 100) / 100} m</text>
          </g>,
        );
    }
  }
  return (
    <g className="hull-overlay" pointerEvents="none" aria-label={`${label}. Shaded floor is outside the shell; amber floor has less than ${STANDING_HEADROOM} m headroom.`}>
      <defs>
        <pattern id="hull-outside" width="0.3" height="0.3" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
          <rect width="0.3" height="0.3" fill="#020617" fillOpacity={0.75} />
          <line x1="0" y1="0" x2="0" y2="0.3" stroke="#475569" strokeWidth={0.05} />
        </pattern>
      </defs>
      {out}
      <text x={isRound(h) ? W / 2 : W} y={L + 0.75} textAnchor={isRound(h) ? "middle" : "end"} style={text}>{label}</text>
    </g>
  );
}
