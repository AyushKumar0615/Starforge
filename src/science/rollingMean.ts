// Rolling mean used by the Evidence tab (V2 6004 judges CO₂ on a one-hour average).

// Highest trailing-window mean of a series (t in s, sorted). A run shorter than the window returns the mean
// of the whole run and says so (`complete: false`): an averaged limit cannot be fully judged on it.
export function maxRollingMean(series: { t: number; v: number }[], windowS: number): { value: number; complete: boolean } {
  const xs = series.filter((p) => Number.isFinite(p.t) && Number.isFinite(p.v));
  if (!xs.length) return { value: NaN, complete: false };
  if (!(windowS > 0) || xs.length === 1) return { value: windowS > 0 ? xs[0].v : Math.max(...xs.map((p) => p.v)), complete: !(windowS > 0) };
  // Trapezoidal integral over a sliding window [t - windowS, t].
  const span = xs[xs.length - 1].t - xs[0].t;
  if (span < windowS) return { value: integral(xs, xs[0].t, xs[xs.length - 1].t) / Math.max(span, 1e-9), complete: false };
  let best = -Infinity;
  for (const p of xs) if (p.t - xs[0].t >= windowS) best = Math.max(best, integral(xs, p.t - windowS, p.t) / windowS);
  return { value: best, complete: true };
}
function integral(xs: { t: number; v: number }[], a: number, b: number): number {
  let s = 0;
  for (let i = 1; i < xs.length; i++) {
    const t0 = Math.max(a, xs[i - 1].t), t1 = Math.min(b, xs[i].t);
    if (t1 <= t0) continue;
    const at = (t: number) => xs[i - 1].v + ((xs[i].v - xs[i - 1].v) * (t - xs[i - 1].t)) / (xs[i].t - xs[i - 1].t || 1);
    s += ((at(t0) + at(t1)) / 2) * (t1 - t0);
  }
  return s;
}
