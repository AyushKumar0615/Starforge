import { forecast, type Outlook } from "./advisor";
import type { Mission } from "./mission";

// LIVE FORECAST (M15). While a mission runs, the 48 h forecast is recomputed in a Web Worker (same pure
// engine, plain data in and out) so playback never stalls. One request at a time: a request made while one is
// in flight is skipped (the next refresh asks again). If the worker cannot start or fails, it runs in the page.

export type ForecastRequest = { id: number; mission: Mission; hours: number };
export type ForecastReply = { id: number; ok: true; outlook: Outlook } | { id: number; ok: false; error: string };
export type ForecastWorkerLike = { postMessage(m: ForecastRequest): void; terminate(): void; onmessage: ((e: { data: ForecastReply }) => void) | null; onerror: ((e: unknown) => void) | null };
export type ForecastResult = { outlook: Outlook; at: number; viaWorker: boolean; ms: number };

export function handleForecast(r: ForecastRequest): ForecastReply {
  try { return { id: r.id, ok: true, outlook: forecast(r.mission, r.mission.state, r.hours) }; }
  catch (e) { return { id: r.id, ok: false, error: (e as Error).message }; }
}
const defaultFactory = (): ForecastWorkerLike | null => (typeof Worker === "undefined" ? null : (new Worker(new URL("./forecastWorker.ts", import.meta.url), { type: "module" }) as unknown as ForecastWorkerLike));

export class ForecastClient {
  private worker: ForecastWorkerLike | null = null;
  private broken = false;
  private seq = 0;
  private inFlight: { id: number; done: (r: ForecastResult) => void; m: Mission; hours: number; started: number } | null = null;
  constructor(private factory: () => ForecastWorkerLike | null = defaultFactory) {}
  get busy() { return !!this.inFlight; }
  // Returns false when a forecast is already running (nothing is queued).
  run(m: Mission, hours: number, done: (r: ForecastResult) => void): boolean {
    if (this.inFlight) return false;
    const started = performance.now();
    const local = () => done({ outlook: forecast(m, m.state, hours), at: m.state.t, viaWorker: false, ms: performance.now() - started });
    if (!this.broken) { try { this.worker ??= this.factory(); } catch { this.worker = null; } }
    if (!this.worker) { this.broken = true; local(); return true; }
    const id = ++this.seq, w = this.worker;
    this.inFlight = { id, done, m, hours, started };
    const fail = () => { const f = this.inFlight; this.inFlight = null; this.broken = true; this.worker?.terminate(); this.worker = null; if (f) f.done({ outlook: forecast(f.m, f.m.state, f.hours), at: f.m.state.t, viaWorker: false, ms: performance.now() - f.started }); };
    w.onmessage = (e) => {
      const f = this.inFlight;
      if (!f || e.data.id !== f.id) return;
      if (!e.data.ok) { fail(); return; }
      this.inFlight = null;
      f.done({ outlook: e.data.outlook, at: f.m.state.t, viaWorker: true, ms: performance.now() - f.started });
    };
    w.onerror = fail;
    w.postMessage({ id, mission: m, hours });
    return true;
  }
  dispose() { this.inFlight = null; this.worker?.terminate(); this.worker = null; }
}
