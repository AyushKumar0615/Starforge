import { useMemo, useState } from "react";
import { ASSUMPTIONS, type Assumptions } from "../domain/assumptions";
import { round } from "../domain/geometry";
import type { HabitatScenario } from "../domain/types";
import { bestIndex, checkAlternative, COMPARE_ROWS, dedupe, diffLayouts, exploreSpec, MAX_ALTERNATIVES, PRESET_SPECS, type Alternative, type ZoneChange } from "../optimize/alternatives";
import { isStale, type OptimizerClient } from "../optimize/client";
import { evaluateFull, type Evaluation } from "../optimize/constraints";
import { SUGGESTION_DISCLAIMER } from "../optimize/explain";
import type { MoveOptions } from "../optimize/moves";
import type { Progress } from "../optimize/search";
import type { PreviewData } from "./OptimizePanel";
import { PlanThumb } from "./PlanThumb";

type Props = {
  assumptions?: Assumptions; // M21: the active thresholds
  visible: boolean;
  scenario: HabitatScenario;
  dragging: boolean;
  moves: MoveOptions;
  client: () => OptimizerClient;
  otherRunning: boolean; // the step-by-step search shares the worker: one search at a time
  onRunningChange: (running: boolean) => void;
  previewId: string | null;
  onPreview: (p: PreviewData | null) => void;
  onOpen: (alt: Alternative) => boolean; // false if the user kept the current layout (unsaved-changes prompt)
};

const LETTERS = "ABCD";
const fmt = (v: number | null, unit = "") => (v === null ? "—" : `${round(v)}${unit ? " " + unit : ""}`);
const STATUS = { complete: "complete", "partial-budget": "partial (work budget used)", "partial-time": "partial (5 s safety limit)", cancelled: "cancelled" } as const;

export function AlternativesView({ assumptions = ASSUMPTIONS, visible, scenario, dragging, moves, client, otherRunning, onRunningChange, previewId, onPreview, onOpen }: Props) {
  const [alts, setAlts] = useState<Alternative[]>([]);
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState<{ index: number; total: number; p: Progress } | null>(null);
  const [nextSeed, setNextSeed] = useState(1);
  const [message, setMessage] = useState("");

  const stale = alts.length > 0 && isStale(alts[0], scenario, assumptions);
  const current = useMemo(() => (visible && alts.length ? evaluateFull(scenario, assumptions) : null), [visible, alts.length, scenario, assumptions]);
  const listed = dedupe(alts);
  const changes = useMemo(() => new Map(alts.map((a) => [a.spec.id, diffLayouts(scenario, a.final.scenario)])), [alts, scenario]);

  const generate = async (specs: typeof PRESET_SPECS, keep: Alternative[]) => {
    onPreview(null);
    setRunning(true); onRunningChange(true); setProgress(null); setMessage("");
    const o = await client().runAlternatives(scenario, specs, moves, { onProgress: (index, total, p) => setProgress({ index, total, p }), onAlternative: (alt) => setAlts((list) => [...list, alt]) }, assumptions !== ASSUMPTIONS ? assumptions : undefined);
    setRunning(false); onRunningChange(false);
    // Use the outcome as the source of truth (also covers the in-page fallback, which re-sends nothing).
    setAlts([...keep, ...o.alternatives]);
    setMessage(o.kind === "failed" ? `Generation failed: ${o.message}. Your layout is unchanged.` : o.kind === "cancelled" ? `Cancelled: kept ${o.alternatives.length} finished alternative(s).` : `${o.alternatives.length} alternative(s) generated. Nothing has been changed.${o.viaWorker ? "" : " Ran in the page (background worker unavailable)."}`);
  };
  const generateAll = () => { setAlts([]); setNextSeed(1); generate(PRESET_SPECS.slice(0, MAX_ALTERNATIVES), []); };
  const generateAnother = () => { const seed = nextSeed; setNextSeed(seed + 1); generate([exploreSpec(seed)], alts); };
  const remove = (id: string) => { if (previewId === `alt:${id}`) onPreview(null); setAlts((l) => l.filter((a) => a.spec.id !== id)); };

  const preview = (alt: Alternative) => {
    const pid = `alt:${alt.spec.id}`;
    if (previewId === pid) { onPreview(null); return; }
    const ids = new Set((changes.get(alt.spec.id) ?? []).map((c) => c.id));
    const check = checkAlternative(scenario, alt, assumptions);
    onPreview({ recId: pid, from: scenario.zones.filter((z) => ids.has(z.id)), to: alt.final.scenario.zones.filter((z) => ids.has(z.id)), routes: alt.final.egress.routes, valid: check.ok });
    if (window.matchMedia("(max-width: 1100px)").matches) document.querySelector(".stage")?.scrollIntoView({ block: "start" });
  };
  const open = (alt: Alternative) => {
    const check = checkAlternative(scenario, alt, assumptions); // fresh check at the moment of opening
    if (!check.ok) { setMessage(`Not opened: ${check.reasons.join("; ")}.`); return; }
    onPreview(null);
    if (onOpen(alt)) setMessage(`Opened “${alt.spec.label}” as a new unsaved layout. The previous layout was not changed; save this one to keep it.`);
  };

  const full = alts.length >= MAX_ALTERNATIVES;
  const busy = running || otherRunning || dragging;
  const evals: Evaluation[] = current ? [current, ...alts.map((a) => a.final)] : [];
  const changeCount = (alt: Alternative, f: (c: ZoneChange) => boolean) => (changes.get(alt.spec.id) ?? []).filter(f).length;

  return (
    <div className="alt-view" hidden={!visible}>
      <p className="hint">Whole alternative layouts: each is the end result of a full search from your current layout with a different goal, or a seeded variant. They are proposals only. Your layout and your saved layouts never change. Open one as a new unsaved layout to keep it.</p>
      <div className="alt-actions">
        <button className="btn primary" onClick={generateAll} disabled={busy || !Object.values(moves).some(Boolean)}>{alts.length ? "Regenerate alternatives" : "Generate alternatives"}</button>
        <button className="btn" onClick={generateAnother} disabled={busy || full || !alts.length}>Generate another variant</button>
      </div>
      {full && !running && <p className="hint">Showing the maximum of {MAX_ALTERNATIVES}. Remove one to generate another variant.</p>}
      {otherRunning && <p className="hint">The step-by-step search is running; alternatives can be generated when it finishes.</p>}
      {running && (
        <div className="opt-progress" role="status" aria-live="polite">
          <progress max={progress ? progress.total * progress.p.workBudget : 1} value={progress ? progress.index * progress.p.workBudget + progress.p.workUsed : 0} aria-label="Alternative generation progress" />
          <span>{progress ? `Alternative ${progress.index + 1} of ${progress.total} · ${progress.p.evaluations} layouts checked` : "Starting…"}</span>
          <button className="btn small" onClick={() => client().cancel()}>Cancel</button>
        </div>
      )}
      {message && <p className="opt-message" role="status" aria-live="polite">{message}</p>}
      {stale && (
        <div className="stale" role="alert">
          The layout changed since these alternatives were generated. They can be compared but not opened.
          <button className="btn small" onClick={generateAll} disabled={busy}>Regenerate</button>
        </div>
      )}

      {alts.length > 0 && (
        <>
          <p className="disclaimer">{SUGGESTION_DISCLAIMER}</p>
          <ol className="alt-cards">
            {listed.map(({ alt, sameAs }, i) => {
              const m = alt.final.metrics, a = alt.final.audit;
              const pid = `alt:${alt.spec.id}`;
              const list = changes.get(alt.spec.id) ?? [];
              return (
                <li key={alt.spec.id} className="alt-card">
                  <article aria-labelledby={`alt-${alt.spec.id}`}>
                    <div className="alt-head">
                      <span className="alt-letter" aria-hidden>{LETTERS[i]}</span>
                      <h4 id={`alt-${alt.spec.id}`}>{LETTERS[i]}. {alt.spec.label}</h4>
                    </div>
                    <PlanThumb scenario={alt.final.scenario} />
                    <p className="hint">Search {STATUS[alt.status]}{sameAs ? `. Same layout as “${sameAs}”.` : "."}</p>
                    <dl className="alt-kpis">
                      <dt>Score</dt><dd>{a.score}/100</dd>
                      <dt>Errors · warnings</dt><dd>{m.errors} · {m.warnings}</dd>
                      <dt>Longest evacuation</dt><dd>{fmt(m.evacuation.longestM, "m")}</dd>
                      <dt>Daily walking</dt><dd>{fmt(m.circulation.perCrewMPerDay, "m/day")}</dd>
                      <dt>Wasted floor</dt><dd>{fmt(m.space.wastedM2, "m²")}</dd>
                    </dl>
                    <details>
                      <summary>{list.length ? `${changeCount(alt, (c) => !!c.moved)} moved · ${changeCount(alt, (c) => !!c.door)} door changes · ${changeCount(alt, (c) => c.rotated)} rotated` : "No changes from the current layout"}</summary>
                      <ul className="alt-changes">
                        {list.map((c) => (
                          <li key={c.id}>{c.name}: {[c.moved && `moved ${round(Math.hypot(c.moved.dx, c.moved.dy))} m`, c.rotated && "rotated 90°", c.door && `door ${c.door.from} → ${c.door.to}`].filter(Boolean).join(", ")}</li>
                        ))}
                      </ul>
                    </details>
                    {alt.notes.map((n) => <p key={n} className="hint">{n}</p>)}
                    <div className="rec-actions">
                      <button className="btn small" aria-pressed={previewId === pid} onClick={() => preview(alt)} disabled={!list.length}>{previewId === pid ? "Hide preview" : "Preview"}</button>
                      <button className="btn small primary" onClick={() => open(alt)} disabled={stale || busy || !list.length}>Open as new layout</button>
                      <button className="btn small" onClick={() => remove(alt.spec.id)} disabled={running}>Remove</button>
                    </div>
                  </article>
                </li>
              );
            })}
          </ol>

          {current && (
            <section aria-labelledby="alt-compare">
              <h3 id="alt-compare">Compare with the current layout</h3>
              <div className="table-scroll">
                <table className="cmp-table metrics-table alt-table">
                  <thead><tr><th scope="col">Metric</th><th scope="col">Current</th>{alts.map((alt, i) => <th key={alt.spec.id} scope="col" title={alt.spec.label}>{LETTERS[i]}</th>)}</tr></thead>
                  <tbody>
                    {COMPARE_ROWS.map((r) => {
                      const best = bestIndex(r, evals);
                      return (
                        <tr key={r.label}>
                          <th scope="row">{r.label}{r.unit ? ` (${r.unit})` : ""} <span className={`mtype ${r.kind}`}>{r.kind === "M" ? "measured" : "estimate"}</span></th>
                          {evals.map((e, i) => <td key={i} className={`mono${best === i ? " best" : ""}`}>{fmt(r.get(e))}{best === i && <span className="sr-only"> (best)</span>}</td>)}
                        </tr>
                      );
                    })}
                    {(["moved", "door", "rotated"] as const).map((k) => (
                      <tr key={k}>
                        <th scope="row">{k === "moved" ? "Zones moved" : k === "door" ? "Doors changed" : "Zones rotated"}</th>
                        <td className="mono">0</td>
                        {alts.map((alt) => <td key={alt.spec.id} className="mono">{changeCount(alt, (c) => (k === "rotated" ? c.rotated : !!c[k]))}</td>)}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="hint">★ marks the best value in each row (including the current layout). <b>Measured</b>: geometry on the 0.5 m grid model. <b>Estimate</b>: also depends on assumed values. Neither is validated against a real habitat or crew.</p>
            </section>
          )}
        </>
      )}
    </div>
  );
}
