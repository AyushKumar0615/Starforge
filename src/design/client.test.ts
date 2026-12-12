import { describe, expect, it } from "vitest";
import { demoScenario } from "../domain/sample";
import { EvaluationCache } from "../optimize/cache";
import { DesignClient, type DesignWorkerLike } from "./client";
import { generateDesigns } from "./generate";
import { createDesignHandler, type FromDesignWorker, type ToDesignWorker } from "./protocol";
import { defaultRequirements } from "./requirements";

const T = "2026-01-01T00:00:00.000Z";
type Mode = "ok" | "silent" | "crash" | "throws-on-post";
// In-process stand-in for a Web Worker: runs the real handler asynchronously with structuredClone at the boundary.
class FakeWorker implements DesignWorkerLike {
  onmessage: DesignWorkerLike["onmessage"] = null;
  onerror: DesignWorkerLike["onerror"] = null;
  terminated = false;
  posted: ToDesignWorker[] = [];
  constructor(private mode: Mode = "ok", private handler = createDesignHandler(new EvaluationCache())) {}
  postMessage(m: ToDesignWorker) {
    if (this.mode === "throws-on-post") throw new Error("DataCloneError");
    const copy = structuredClone(m);
    this.posted.push(copy);
    setTimeout(() => {
      if (this.terminated || this.mode === "silent") return;
      if (this.mode === "crash") { this.onerror?.({ message: "boom" }); return; }
      this.handler(copy, (out: FromDesignWorker) => { if (!this.terminated) this.onmessage?.({ data: structuredClone(out) }); });
    }, 0);
  }
  terminate() { this.terminated = true; }
}

describe("design worker protocol and client", () => {
  const base = demoScenario(T), req = defaultRequirements(base);
  const direct = generateDesigns(base, req);

  it("worker results equal a direct run, with progress", async () => {
    const progress: string[] = [];
    const o = await new DesignClient(() => new FakeWorker()).generate(base, req, (p) => progress.push(p.stage));
    expect(o.kind).toBe("done");
    if (o.kind !== "done") return;
    expect(JSON.stringify(o.result)).toBe(JSON.stringify(direct));
    expect(o.viaWorker).toBe(true);
    expect(progress).toContain("search");
    expect(progress.at(-1)).toBe("select");
  });

  it("an identical request is served from the fingerprint cache; a changed one is not", async () => {
    let made = 0;
    const client = new DesignClient(() => { made++; return new FakeWorker(); });
    await client.generate(base, req);
    const again = await client.generate(base, req);
    expect(again.kind === "done" && again.fromCache).toBe(true);
    const changed = await client.generate(base, { ...req, seed: 3 });
    expect(changed.kind === "done" && changed.fromCache).toBe(false);
    const moved = await client.generate({ ...base, zones: base.zones.map((z, i) => (i ? z : { ...z, rect: { ...z.rect, x: z.rect.x + 0.5 } })) }, req);
    expect(moved.kind === "done" && moved.fromCache).toBe(false);
    expect(made).toBe(1);
  }, 30_000); // runs generation several times; slow on shared CI machines

  it("cancel resolves at once, terminates the worker and ignores later messages", async () => {
    let w!: FakeWorker;
    const client = new DesignClient(() => (w = new FakeWorker()));
    const p = client.generate(base, req);
    client.cancel();
    expect((await p).kind).toBe("cancelled");
    expect(w.terminated).toBe(true);
    expect(client.running).toBe(false);
    const next = await client.generate(base, req); // a fresh worker
    expect(next.kind).toBe("done");
  });

  it("a new run supersedes the previous one", async () => {
    const client = new DesignClient(() => new FakeWorker());
    const first = client.generate(base, req);
    const second = client.generate(base, { ...req, seed: 2 });
    expect((await first).kind).toBe("cancelled");
    expect((await second).kind).toBe("done");
  });

  it("the in-worker cancel message stops a handler between evaluations", () => {
    const handler = createDesignHandler();
    const out: FromDesignWorker[] = [];
    let sent = false;
    handler({ type: "generate", runId: 1, base, requirements: req }, (m) => {
      out.push(m);
      if (!sent && m.type === "progress" && m.progress.stage === "search") { sent = true; handler({ type: "cancel", runId: 1 }, () => {}); }
    });
    expect(out.at(-1)!.type).toBe("cancelled");
  });

  it("falls back to the page when the worker crashes, cannot receive, or is silent — with the same result", async () => {
    for (const mode of ["crash", "throws-on-post", "silent"] as Mode[]) {
      const o = await new DesignClient(() => new FakeWorker(mode), 30).generate(base, req);
      expect(o.kind).toBe("done");
      if (o.kind !== "done") continue;
      expect(o.viaWorker).toBe(false);
      expect(o.fallbackReason).toBeTruthy();
      expect(JSON.stringify(o.result.candidates)).toBe(JSON.stringify(direct.candidates));
    }
  }, 30_000); // three fallback modes, each a full generation

  it("reports invalid requirements as a failure without changing anything", async () => {
    const o = await new DesignClient(() => new FakeWorker()).generate(base, { ...req, crewSize: 0 });
    expect(o.kind).toBe("failed");
  });
});
