import type { HabitatScenario } from "../domain/types";
import { ZONE_META } from "../zoneMeta";

// Small read-only plan for comparisons. Zones carry their type code, not only colour.
export function PlanThumb({ scenario: s }: { scenario: HabitatScenario }) {
  const { width: W, length: L } = s.habitat;
  return (
    <svg className="thumb" viewBox={`-0.3 -0.3 ${W + 0.6} ${L + 0.6}`} role="img" aria-label={`Plan of ${s.zones.length} zones in a ${W} by ${L} metre habitat`}>
      <rect x={0} y={0} width={W} height={L} className="thumb-floor" />
      {s.zones.map((z) => (
        <g key={z.id}>
          <rect x={z.rect.x} y={z.rect.y} width={z.rect.width} height={z.rect.length} style={{ fill: ZONE_META[z.type].color }} className="thumb-zone" />
          {s.zones.length <= 30 && Math.min(z.rect.width, z.rect.length) >= 1.5 && <text x={z.rect.x + z.rect.width / 2} y={z.rect.y + z.rect.length / 2 + 0.2} textAnchor="middle" className="thumb-code">{ZONE_META[z.type].code}</text>}
        </g>
      ))}
      {s.exits.map((e) => <circle key={e.id} cx={e.position.x} cy={e.position.y} r={0.35} className="thumb-exit" />)}
    </svg>
  );
}
