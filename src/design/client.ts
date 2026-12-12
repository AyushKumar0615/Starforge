import type { HabitatScenario } from "../domain/types";
import { generateDesigns, generationKey, type GenerationResult, type Progress } from "./generate";
import type { FromDesignWorker, ToDesignWorker } from "./protocol";
import type { DesignRequirements } from "./requirements";

// DESIGN CLIENT (main thread). Same contract as the optimizer client:
// - one run at a time; a new run cancels the previous one; every message carries a runId and messages from
//   older runs are ignored;
// - cancel() terminates the worker at once (resolves "cancelled"); the next run starts a fresh worker;
// - results are cached by their complete input fingerprint (layout + every requirement + assumptions +
//   budget), so an identical request returns instantly and a changed one can never get a stale result;
// - if the worker cannot start, crashes or goes silent, generation runs in the page with the same budget
//   (same, deterministic result; the page may pause) and the outcome says so.

export type DesignWorkerLike = {
  postMessage(m: ToDesignWorker): void;
  terminate(): void;
  onmessage: ((e: { data: FromDesignWorker }) => void) | null;
  onerror: ((e: unknown) => void) | null;
};

export type DesignOutcome =
  | { kind: "done"; result: GenerationResult; viaWorker: boolean; fromCache: boolean; fallbackReason?: string }
  | { kind: "cancelled" }
  | { kind: "failed"; message: string };

const defaultFactory = (): DesignWorkerLike => new Worker(new URL("./worker.ts", import.meta.url), { type: "module" }) as unknown as DesignWorkerLike;

export class DesignClient {
  private worker: DesignWorkerLike | null = null;
  private runId = 0;
  private active: { runId: number; finish: (o: DesignOutcome) => void } | null = null;
  private cache = new Map<string, GenerationResult>();
  constructor(private factory: () => DesignWorkerLike = defaultFactory, private watchdogMs = 60_000, private maxCached = 8) {}

  get running() { return this.active !== null; }

  generate(base: HabitatScenario, requirements: DesignRequirements, onProgress?: (p: Progress) => void, workBudget?: number): Promise<DesignOutcome> {
    this.cancel();
    const key = generationKey(base, requirements, undefined, workBudget);
    const hit = this.cache.get(key);
    if (hit) return Promise.resolve({ kind: "done", result: hit, viaWorker: true, fromCache: true });
    const runId = ++this.runId;
    return new Promise<DesignOutcome>((resolve) => {
      let timer: ReturnType<typeof setTimeout> | undefined;
      const finish = (o: DesignOutcome) => {
        if (this.active?.runId !== runId) return;
        clearTimeout(timer);
        this.active = null;
        if (o.kind === "done") this.remember(key, o.result);
        resolve(o);
      };
      this.active = { runId, finish };
      const inline = (reason: string) => {
        this.discardWorker();
        try {
          const result = generateDesigns(base, requirements, { onProgress, workBudget });
          finish({ kind: "done", result: { ...result, notes: [...result.notes, `The background worker was unavailable (${reason}); candidates were generated in the page.`] }, viaWorker: false, fromCache: false, fallbackReason: reason });
        } catch (e) { finish({ kind: "failed", message: e instanceof Error ? e.message : String(e) }); }
      };
      const arm = () => { clearTimeout(timer); timer = setTimeout(() => inline(`no response for ${Math.round(this.watchdogMs / 1000)} s`), this.watchdogMs); };
      let w: DesignWorkerLike;
      try { w = this.worker ??= this.factory(); } catch (e) { inline(`could not start: ${e instanceof Error ? e.message : String(e)}`); return; }
      w.onmessage = (e) => {
        const m = e.data;
        if (this.active?.runId !== runId || m.runId !== runId) return; // stale
        arm();
        if (m.type === "progress") onProgress?.(m.progress);
        else if (m.type === "done") finish({ kind: "done", result: m.result, viaWorker: true, fromCache: false });
        else if (m.type === "cancelled") finish({ kind: "cancelled" });
        else finish({ kind: "failed", message: m.message });
      };
      w.onerror = (e) => { if (this.active?.runId === runId) inline(`crashed: ${(e as { message?: string })?.message ?? "unknown error"}`); };
      arm();
      try { w.postMessage({ type: "generate", runId, base, requirements, workBudget }); }
      catch (e) { inline(`could not receive the layout: ${e instanceof Error ? e.message : String(e)}`); }
    });
  }

  // Stops the current run at once (terminates the worker); it resolves as "cancelled".
  cancel() {
    const a = this.active;
    if (!a) return;
    this.discardWorker();
    a.finish({ kind: "cancelled" });
  }

  cached(base: HabitatScenario, requirements: DesignRequirements, workBudget?: number) { return this.cache.get(generationKey(base, requirements, undefined, workBudget)) ?? null; }
  dispose() { this.cancel(); this.discardWorker(); }

  private remember(key: string, r: GenerationResult) {
    this.cache.delete(key);
    this.cache.set(key, r);
    while (this.cache.size > this.maxCached) this.cache.delete(this.cache.keys().next().value!);
  }
  private discardWorker() {
    if (!this.worker) return;
    this.worker.onmessage = this.worker.onerror = null;
    try { this.worker.terminate(); } catch { /* already gone */ }
    this.worker = null;
  }
}
