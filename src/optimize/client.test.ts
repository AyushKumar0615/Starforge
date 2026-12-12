import { describe, expect, it } from "vitest";
import { addFloor, GROUND_ID, removeFloor, updateFloor, upsertConnection } from "../domain/building";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import { scenarioProblems } from "../domain/validate";
import { EvaluationCache } from "./cache";
import { isStale, OptimizerClient, type WorkerLike } from "./client";
import { ALL_MOVES } from "./moves";
import { createHandler, type FromWorker, type ToWorker } from "./protocol";
import { optimize } from "./search";
import { perfIt } from "../testing/perf";

const T = "2026-01-01T00:00:00.000Z";
const opts = { ...ALL_MOVES, preset: "balanced" as const };

type Mode = "ok" | "silent" | "crash-on-first-progress" | "throws-on-post";
// In-process stand-in for a Web Worker: runs the real handler asynchronously and copies every message
// with structuredClone, exactly like the browser does at a worker boundary.
class FakeWorker implements WorkerLike {
  onmessage: WorkerLike["onmessage"] = null;
  onerror: WorkerLike["onerror"] = null;
  onmessageerror: WorkerLike["onmessageerror"] = null;
  terminated = false;
  posted: ToWorker[] = [];
  constructor(private handler = createHandler(new EvaluationCache()), private mode: Mode = "ok") {}
  postMessage(m: ToWorker) {
    if (this.mode === "throws-on-post") throw new Error("DataCloneError");
    const copy = structuredClone(m);
    this.posted.push(copy);
    setTimeout(() => {
      if (this.mode === "silent" || this.terminated) return;
      this.handler(copy, (out: FromWorker) => {
        if (this.terminated) return;
        if (this.mode === "crash-on-first-progress" && out.type === "progress") { this.terminated = true; this.onerror?.({ message: "worker crashed" }); return; }
        this.onmessage?.({ data: structuredClone(out) });
      });
    }, 0);
  }
  terminate() { this.terminated = true; }
}

describe("worker client: normal runs", () => {
  it("returns the same suggestions as a direct run, streams steps and reports progress", async () => {
    const client = new OptimizerClient(() => new FakeWorker());
    const progress: number[] = [], streamed: number[] = [];
    const o = await client.run(demoScenario(T), opts, { onProgress: (p) => progress.push(p.evaluations), onStep: (_s, i) => streamed.push(i) });
    expect(o.kind).toBe("done");
    if (o.kind !== "done") return;
    const direct = optimize(demoScenario(T), opts);
    expect(o.result.steps.map((s) => s.move)).toEqual(direct.steps.map((s) => s.move));
    expect(o.viaWorker).toBe(true);
    expect(o.recommendations.length).toBe(direct.steps.length);
    expect(streamed).toEqual(direct.steps.map((_s, i) => i));
    expect(progress.length).toBeGreaterThan(3);
    expect(progress).toEqual([...progress].sort((a, b) => a - b)); // monotonic
    expect(client.running).toBe(false);
  });

  it("marks results stale when the layout changes (but not when only the name changes)", async () => {
    const s = demoScenario(T);
    const o = await new OptimizerClient(() => new FakeWorker()).run(s, opts);
    expect(isStale(o, s)).toBe(false);
    expect(isStale(o, { ...s, name: "Renamed layout" })).toBe(false);
    expect(isStale(o, { ...s, zones: s.zones.map((z, i) => (i ? z : { ...z, rect: { ...z.rect, x: z.rect.x + 0.5 } })) })).toBe(true);
    expect(isStale(o, { ...s, crewSize: 5 })).toBe(true);
  });

  // M23 (B1): the search is single-storey, but a run must not look current after the building changes.
  it("marks results stale when a storey or a connection is added", async () => {
    const s = demoScenario(T);
    const o = await new OptimizerClient(() => new FakeWorker()).run(s, opts);
    const withFloor = addFloor(s, "f1");
    expect(isStale(o, withFloor)).toBe(true);
    expect(isStale(o, upsertConnection(withFloor, { id: "c1", name: "Stair", kind: "stair", floorIds: [GROUND_ID, "f1"], rect: { x: 1, y: 1, width: 1.5, length: 3 } }))).toBe(true);
    expect(isStale(o, removeFloor(withFloor, "f1"))).toBe(false); // back to the layout it ran on
    // Renaming the ground storey is the only rename possible while the optimizer is available (it is
    // switched off for multi-storey layouts), and a rename must never invalidate a valid run.
    expect(isStale(o, updateFloor(s, GROUND_ID, { name: "Deck A" }))).toBe(false);
  });
});

describe("worker client: cancellation and stale messages", () => {
  it("cancel stops at once, keeps the steps received so far, and ignores later messages", async () => {
    let worker!: FakeWorker;
    const client = new OptimizerClient(() => (worker = new FakeWorker()));
    let steps = 0;
    const o = await client.run(demoScenario(T), opts, { onStep: () => { if (++steps === 2) client.cancel(); } });
    expect(o.kind).toBe("cancelled");
    if (o.kind === "cancelled") expect(o.steps.length).toBe(2);
    expect(worker.terminated).toBe(true);
    expect(steps).toBe(2); // nothing delivered after the cancel
  });

  it("starting a new run cancels the old one; the old run's messages never reach the new run", async () => {
    const client = new OptimizerClient(() => new FakeWorker());
    const firstSteps: number[] = [];
    const first = client.run(demoScenario(T), opts, { onStep: (_s, i) => firstSteps.push(i) });
    const second = client.run(demoScenario(T), { ...opts, preset: "circulation" });
    expect((await first).kind).toBe("cancelled");
    const o = await second;
    expect(o.kind).toBe("done");
    expect(firstSteps).toEqual([]);
    if (o.kind === "done") expect(o.result.preset).toBe("circulation");
  });
});

describe("worker client: failures fall back without breaking anything", () => {
  const ok = (o: Awaited<ReturnType<OptimizerClient["run"]>>) => {
    expect(o.kind).toBe("done");
    if (o.kind !== "done") throw new Error(o.kind);
    expect(o.viaWorker).toBe(false);
    expect(o.result.notes.join()).toMatch(/background worker was unavailable/);
    expect(scenarioProblems(o.result.final.scenario)).toEqual([]);
    return o;
  };
  it("worker cannot be created → runs in the page", async () => {
    const o = ok(await new OptimizerClient(() => { throw new Error("Worker is not defined"); }).run(demoScenario(T), opts));
    expect(o.fallbackReason).toMatch(/could not start: Worker is not defined/);
    expect(o.result.final.metrics.errors).toBe(0); // small layout: the reduced budget is still enough
  });
  it("worker crashes mid-run → runs in the page", async () => {
    ok(await new OptimizerClient(() => new FakeWorker(undefined, "crash-on-first-progress")).run(demoScenario(T), opts));
  });
  it("worker goes silent → watchdog → runs in the page", async () => {
    const o = ok(await new OptimizerClient(() => new FakeWorker(undefined, "silent"), 50).run(demoScenario(T), opts));
    expect(o.fallbackReason).toMatch(/no response/);
  });
  it("posting to the worker fails → runs in the page", async () => {
    ok(await new OptimizerClient(() => new FakeWorker(undefined, "throws-on-post")).run(demoScenario(T), opts));
  });
  it("an optimizer error is reported as failed (not retried), and the client keeps working", async () => {
    const client = new OptimizerClient(() => new FakeWorker());
    const bad = await client.run({ ...demoScenario(T), zones: null } as unknown as HabitatScenario, opts);
    expect(bad.kind).toBe("failed");
    expect((await client.run(demoScenario(T), opts)).kind).toBe("done");
  });
  it("the fallback budget is capped", async () => {
    const o = ok(await new OptimizerClient(() => { throw new Error("no"); }).run(demoScenario(T), { ...opts, workBudget: 10_000_000 }));
    expect(o.result.workUsed).toBeLessThanOrEqual(500_000);
  });
});

describe("200-zone layout through the worker protocol", () => {
  const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
  const zones: HabitatZone[] = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
  const big: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones };

  // M23: the wall-clock safety cutoff is lifted so both runs do the same, work-bounded search whatever the machine
  // load; "partial-time" would otherwise make the result depend on CPU speed.
  const fixed = { ...opts, deadlineMs: 600_000 };
  it("runs, reports progress, returns valid cloneable results; a second run reuses the cache and gives the same answer", async () => {
    const cache = new EvaluationCache(), worker = new FakeWorker(createHandler(cache));
    const client = new OptimizerClient(() => worker);
    const progress: number[] = [];
    const first = await client.run(big, fixed, { onProgress: (p) => progress.push(p.workUsed) });
    expect(first.kind).toBe("done");
    if (first.kind !== "done") return;
    expect(["partial-budget", "complete"]).toContain(first.result.status);
    expect(progress.length).toBeGreaterThan(5);
    expect(scenarioProblems(first.result.final.scenario)).toEqual([]);
    const hitsBefore = cache.hits;
    const second = await client.run(big, fixed);
    if (second.kind !== "done") throw new Error(second.kind);
    expect(second.result.steps.map((s) => s.move)).toEqual(first.result.steps.map((s) => s.move));
    expect(second.result.evaluations).toBe(first.result.evaluations); // same work counted (the cache never changes results)
    expect(cache.size).toBeGreaterThan(0);
    expect(cache.hits - hitsBefore).toBe(cache.size); // every evaluation the bounded cache kept is reused by the second run
  }, 120_000);
  perfIt("a second run with the cache is faster than a cold run (same work)", async () => {
    // cold: a fresh cache each time; warm: the cache filled by a previous identical run. Best of 2 each, alternating.
    let cold = Infinity, warm = Infinity;
    for (let r = 0; r < 2; r++) {
      const cache = new EvaluationCache(), client = new OptimizerClient(() => new FakeWorker(createHandler(cache)));
      let t = performance.now(); const a = await client.run(big, fixed); cold = Math.min(cold, performance.now() - t);
      t = performance.now(); const b = await client.run(big, fixed); warm = Math.min(warm, performance.now() - t);
      expect(a.kind === "done" && b.kind === "done").toBe(true);
    }
    console.log(`200 zones via worker protocol: cold ${Math.round(cold)} ms, warm ${Math.round(warm)} ms (×${(warm / cold).toFixed(2)})`);
    expect(warm).toBeLessThan(cold * 0.85); // measured ×0.70 (about a third of the evaluations come from the bounded cache)
  }, 120_000);

  it("can be cancelled mid-run", async () => {
    const client = new OptimizerClient(() => new FakeWorker());
    let n = 0;
    const o = await client.run(big, opts, { onProgress: () => { if (++n === 3) client.cancel(); } });
    expect(o.kind).toBe("cancelled");
  }, 20000);
});

describe("alternatives through the worker protocol (M7)", () => {
  const specs = () => import("./alternatives").then((m) => ({ PRESET_SPECS: m.PRESET_SPECS, exploreSpec: m.exploreSpec, generateAlternative: m.generateAlternative }));

  it("streams one alternative per spec in order, with per-alternative progress, matching a direct run", async () => {
    const { PRESET_SPECS, generateAlternative } = await specs();
    const client = new OptimizerClient(() => new FakeWorker());
    const seenIdx: number[] = [], progressIdx = new Set<number>();
    const o = await client.runAlternatives(demoScenario(T), PRESET_SPECS, ALL_MOVES, { onAlternative: (_a, i) => seenIdx.push(i), onProgress: (i, total) => { progressIdx.add(i); expect(total).toBe(4); } });
    expect(o.kind).toBe("done");
    expect(seenIdx).toEqual([0, 1, 2, 3]);
    expect([...progressIdx].sort()).toEqual([0, 1, 2, 3]);
    const direct = generateAlternative(demoScenario(T), PRESET_SPECS[3], ALL_MOVES);
    expect(o.alternatives[3].moves).toEqual(direct.moves);
    expect(o.alternatives[3].final.scenario).toEqual(direct.final.scenario);
  });

  it("cancel after the first alternative keeps it; later messages are ignored", async () => {
    const { PRESET_SPECS } = await specs();
    const client = new OptimizerClient(() => new FakeWorker());
    let n = 0;
    const o = await client.runAlternatives(demoScenario(T), PRESET_SPECS, ALL_MOVES, { onAlternative: () => { if (++n === 1) client.cancel(); } });
    expect(o.kind).toBe("cancelled");
    expect(o.alternatives.length).toBe(1);
    expect(n).toBe(1);
  });

  it("worker failure → alternatives are generated in the page with a split, capped budget and a note", async () => {
    const { PRESET_SPECS } = await specs();
    const o = await new OptimizerClient(() => { throw new Error("no workers"); }).runAlternatives(demoScenario(T), PRESET_SPECS, ALL_MOVES);
    expect(o.kind).toBe("done");
    if (o.kind !== "done") return;
    expect(o.viaWorker).toBe(false);
    expect(o.alternatives).toHaveLength(4);
    for (const a of o.alternatives) expect(a.notes.join()).toMatch(/background worker was unavailable/);
  });

  it("a suggestions run started meanwhile supersedes the alternatives run (one search at a time)", async () => {
    const { PRESET_SPECS } = await specs();
    const client = new OptimizerClient(() => new FakeWorker());
    const alts = client.runAlternatives(demoScenario(T), PRESET_SPECS, ALL_MOVES);
    const run = client.run(demoScenario(T), opts);
    expect((await alts).kind).toBe("cancelled");
    expect((await run).kind).toBe("done");
  });

  it("200 zones: four preset alternatives through the protocol, all valid, with timing", async () => {
    const { PRESET_SPECS } = await specs();
    const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
    const zones: HabitatZone[] = Array.from({ length: 200 }, (_, i) => ({ id: `z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
    const big: HabitatScenario = { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones };
    const times: number[] = [];
    let last = performance.now();
    const o = await new OptimizerClient(() => new FakeWorker()).runAlternatives(big, PRESET_SPECS, ALL_MOVES, { onAlternative: () => { const n = performance.now(); times.push(Math.round(n - last)); last = n; } });
    if (o.kind !== "done") throw new Error(o.kind);
    expect(o.alternatives).toHaveLength(4);
    for (const a of o.alternatives) {
      expect(scenarioProblems(a.final.scenario)).toEqual([]);
      expect(["complete", "partial-budget", "partial-time"]).toContain(a.status);
    }
    console.log(`200 zones, 4 alternatives via worker protocol: ${times.join(" / ")} ms each; statuses ${o.alternatives.map((a) => a.status).join(", ")}`);
  }, 60000);
});
