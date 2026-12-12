import type { Assumptions } from "../domain/assumptions";
import { auditBuilding } from "../safety/buildingAudit";
import { allZones } from "../domain/building";
import type { AuditResult, HabitatScenario } from "../domain/types";

// BACKGROUND AUDIT (M11). Large buildings are audited in a Web Worker so the page never freezes; small
// layouts stay synchronous (instant, and exactly as before). The worker runs the same pure auditBuilding.
// - Only the latest request counts: a newer request supersedes an older one (its promise resolves "superseded").
// - Worker failure (cannot start, crashes, or silent past the watchdog) falls back to the main thread; the
//   outcome says so. Results are plain data (structured-cloned), identical to a main-thread run.

export type AuditRequest = { id: number; scenario: HabitatScenario; now: string; assumptions?: Assumptions }; // M21: active thresholds
export type AuditReply = { id: number; ok: true; result: AuditResult } | { id: number; ok: false; error: string };
export type AuditOutcome = { kind: "done"; result: AuditResult; viaWorker: boolean; fallbackReason?: string; ms: number } | { kind: "superseded" };
export type AuditWorkerLike = { postMessage(m: AuditRequest): void; terminate(): void; onmessage: ((e: { data: AuditReply }) => void) | null; onerror: ((e: unknown) => void) | null };

// Rooms above which the audit runs in the background (measured: 2 storeys × 200 rooms ≈ 45–160 ms,
// 5 × 200 ≈ 130–500 ms on the main thread; see TEST_PLAN).
export const BACKGROUND_ROOMS = 300;
export const WATCHDOG_MS = 30_000;
export const needsBackground = (s: HabitatScenario) => allZones(s).length > BACKGROUND_ROOMS;

export function handleAuditRequest(r: AuditRequest): AuditReply {
  try { return { id: r.id, ok: true, result: auditBuilding(r.scenario, r.assumptions, new Date(r.now)) }; }
  catch (e) { return { id: r.id, ok: false, error: (e as Error).message }; }
}

const defaultFactory = (): AuditWorkerLike => new Worker(new URL("./auditWorker.ts", import.meta.url), { type: "module" }) as unknown as AuditWorkerLike;

export class AuditClient {
  private worker: AuditWorkerLike | null = null;
  private seq = 0;
  private pending: { id: number; resolve: (o: AuditOutcome) => void; timer: ReturnType<typeof setTimeout>; started: number; scenario: HabitatScenario; now: Date } | null = null;
  constructor(private factory: () => AuditWorkerLike = defaultFactory, private watchdogMs = WATCHDOG_MS) {}

  run(s: HabitatScenario, now = new Date(), a?: Assumptions): Promise<AuditOutcome> {
    const started = performance.now();
    if (!needsBackground(s)) return Promise.resolve({ kind: "done", result: auditBuilding(s, a, now), viaWorker: false, ms: performance.now() - started });
    this.supersede();
    const id = ++this.seq;
    return new Promise((resolve) => {
      const fallback = (reason: string) => {
        if (this.pending?.id !== id) return;
        clearTimeout(this.pending.timer);
        this.pending = null;
        this.worker?.terminate(); this.worker = null;
        resolve({ kind: "done", result: auditBuilding(s, a, now), viaWorker: false, fallbackReason: reason, ms: performance.now() - started });
      };
      try { this.worker ??= this.factory(); } catch { this.pending = { id, resolve, timer: setTimeout(() => {}, 0), started, scenario: s, now }; fallback("background audit unavailable in this browser"); return; }
      const w = this.worker;
      w.onmessage = (e) => {
        const m = e.data;
        if (!this.pending || m.id !== this.pending.id) return; // stale reply from a superseded request
        if (!m.ok) { fallback(`background audit failed: ${m.error}`); return; }
        clearTimeout(this.pending.timer);
        this.pending = null;
        resolve({ kind: "done", result: m.result, viaWorker: true, ms: performance.now() - started });
      };
      w.onerror = () => fallback("background audit crashed");
      this.pending = { id, resolve, timer: setTimeout(() => fallback("background audit timed out"), this.watchdogMs), started, scenario: s, now };
      w.postMessage({ id, scenario: s, now: now.toISOString(), ...(a ? { assumptions: a } : {}) });
    });
  }
  private supersede() {
    if (!this.pending) return;
    clearTimeout(this.pending.timer);
    this.pending.resolve({ kind: "superseded" });
    this.pending = null;
  }
  dispose() { this.supersede(); this.worker?.terminate(); this.worker = null; }
}
