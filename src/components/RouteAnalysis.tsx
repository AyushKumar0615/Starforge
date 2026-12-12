import { memo } from "react";
import { Term } from "../ui/primitives";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import type { EgressAnalysis } from "../domain/egress";
import type { HabitatScenario } from "../domain/types";

type Props = { scenario: HabitatScenario; egress: EgressAnalysis; dragging: boolean; selectedId: string | null; onSelect: (id: string) => void; assumptions?: Assumptions };

const REASON = { "door-blocked": "Door blocked", "door-locked": "Door locked", "no-path": "No route", "no-exit": "No exit" } as const;

// Live route table: recalculated after each completed edit (not during a drag).
// Memoized: during a drag App passes the frozen scenario and the same egress, so the table does not
// re-render on every pointer move.
export const RouteAnalysis = memo(function RouteAnalysis({ scenario, egress, dragging, selectedId, onSelect, assumptions }: Props) {
  const a = assumptions ?? ASSUMPTIONS; // M21: the active thresholds
  const byId = new Map(egress.routes.map((r) => [r.zoneId, r]));
  const rows = [...scenario.zones].sort((p, q) => (byId.get(q.id)?.distanceM ?? Infinity) - (byId.get(p.id)?.distanceM ?? Infinity));
  const ev = egress.evacuation;
  const restricted = egress.routes.filter((r) => r.status === "restricted").length;
  return (
    <section className="routes-panel" aria-label="Evacuation route analysis">
      <h3>Evacuation routes {dragging && <span className="hint">(updates on release)</span>}</h3>
      {!scenario.zones.length ? <p className="empty">Add zones to see their routes to the exit.</p> : (
        <>
          <div className="route-summary">
            <div><span className="k">Longest walk</span><span className="v">{ev.longestRouteM} m · {Math.round(ev.longestTimeS)} s</span></div>
            <div><span className="k"><Term term="groupEstimate" /></span><span className="v">{ev.groupEstimateS === null ? "n/a" : `${Math.round(ev.groupEstimateS)} s`}</span></div>
            <div><span className="k">Routes</span><span className="v">{egress.routes.length - restricted} clear · {restricted} narrow · {egress.unreachable.size} none</span></div>
          </div>
          <table className="route-table">
            <thead><tr><th>Zone</th><th>Distance</th><th>Walk</th><th>Status</th></tr></thead>
            <tbody>
              {rows.map((z) => {
                const r = byId.get(z.id);
                const why = egress.unreachable.get(z.id);
                const status = r ? (r.status === "clear" ? "Clear" : "Narrow") : why ? REASON[why] : "—";
                return (
                  <tr key={z.id} className={z.id === selectedId ? "sel" : ""} onClick={() => onSelect(z.id)} tabIndex={0} onKeyDown={(e) => e.key === "Enter" && onSelect(z.id)} aria-label={`${z.name}: ${status}${r ? `, ${r.distanceM} metres, ${Math.round(r.timeS)} seconds` : ""}`}>
                    <td>{z.name}{!z.door && <span className="tag muted" title="No door set: any side assumed">any side</span>}</td>
                    <td className="mono">{r ? `${r.distanceM} m` : "—"}</td>
                    <td className="mono">{r ? `${Math.round(r.timeS)} s` : "—"}</td>
                    <td><span className={`rstat ${r ? r.status : "none"}`}>{status}</span></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
          <p className="hint">
            <b>Walk</b> = one person walking the route alone at {a.walkingSpeed} m/s: a theoretical minimum.{" "}
            <b>Group estimate</b> = {a.responseTime} s response + longest walk + (crew − 1) × {a.exitHeadway} s exit queue
            {ev.groupEstimateS === null ? " (not available while any zone has no route)" : ""}. It is an indicative planning figure, not a crowd simulation or a certified evacuation time.
          </p>
        </>
      )}
    </section>
  );
});
