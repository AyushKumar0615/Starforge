import { describe, expect, it } from "vitest";
import { auditBuilding } from "../domain/buildingAudit";
import { demoBuilding, demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, ZoneType } from "../domain/types";
import { AuditClient, BACKGROUND_ROOMS, handleAuditRequest, needsBackground, type AuditReply, type AuditRequest, type AuditWorkerLike } from "./auditClient";
import { benchIt } from "../testing/bench";

const T = "2026-01-01T00:00:00.000Z";
const now = new Date(T);
const types: ZoneType[] = ["sleep", "hygiene", "food", "work", "storage", "exercise", "medical"];
const rooms = (p: string, n = 200): HabitatZone[] => Array.from({ length: n }, (_, i) => ({ id: `${p}z${i}`, type: types[i % 7], name: `Z${i}`, rect: { x: 2 + (i % 20) * 2.5 + 0.5 * (i % 2), y: 2 + Math.floor(i / 20) * 5.5, width: 1.5, length: 2 }, door: { side: "south", offset: 0.75 } }));
const tower = (n: number): HabitatScenario => {
  const ids = ["ground", ...Array.from({ length: n - 1 }, (_, i) => `f${i + 1}`)];
  return { ...demoScenario(T), habitat: { shape: "rectangle", width: 60, length: 60, clearHeight: 3 }, exits: [{ id: "e", position: { x: 0, y: 30 }, width: 1 }], crewSize: 40, zones: rooms("g"),
    building: { floors: ids.slice(1).map((id, i) => ({ id, name: `L${i + 1}`, elevation: 3.4 * (i + 1), clearHeight: 3, width: 60, length: 60, zones: rooms(id) })), connections: [{ id: "s", name: "Stair", kind: "stair", rect: { x: 0.25, y: 0.25, width: 1.5, length: 1.5 }, floorIds: ids }] } };
};
// An in-process worker: runs the real handler asynchronously (structured clone simulated with JSON).
class FakeWorker implements AuditWorkerLike {
  onmessage: ((e: { data: AuditReply }) => void) | null = null;
  onerror: ((e: unknown) => void) | null = null;
  terminated = false;
  constructor(private mode: "ok" | "crash" | "silent" = "ok") {}
  postMessage(m: AuditRequest) {
    const copy = JSON.parse(JSON.stringify(m)) as AuditRequest;
    setTimeout(() => {
      if (this.terminated || this.mode === "silent") return;
      if (this.mode === "crash") { this.onerror?.(new Error("boom")); return; }
      this.onmessage?.({ data: JSON.parse(JSON.stringify(handleAuditRequest(copy))) });
    }, 0);
  }
  terminate() { this.terminated = true; }
}

describe("background audit (M11)", () => {
  it("small layouts are audited synchronously, exactly as before", async () => {
    const s = demoBuilding(T);
    expect(needsBackground(s)).toBe(false);
    let made = 0;
    const o = await new AuditClient(() => { made++; return new FakeWorker(); }).run(s, now);
    expect(made).toBe(0);
    expect(o).toMatchObject({ kind: "done", viaWorker: false });
    if (o.kind === "done") expect(o.result).toEqual(auditBuilding(s, undefined, now));
  });
  it("large buildings go to the worker; the result equals a main-thread audit", async () => {
    const s = tower(2);
    expect(needsBackground(s)).toBe(true);
    expect(BACKGROUND_ROOMS).toBeLessThan(400);
    const o = await new AuditClient(() => new FakeWorker()).run(s, now);
    expect(o).toMatchObject({ kind: "done", viaWorker: true });
    if (o.kind === "done") expect(o.result).toEqual(JSON.parse(JSON.stringify(auditBuilding(s, undefined, now))));
  }, 30_000);
  it("a newer request supersedes an older one; the older reply is ignored", async () => {
    const c = new AuditClient(() => new FakeWorker());
    const first = c.run(tower(2), now), second = c.run(tower(2), now);
    expect(await first).toEqual({ kind: "superseded" });
    expect((await second).kind).toBe("done");
  }, 30_000);
  it("falls back to the main thread when the worker crashes, cannot start, or goes silent", async () => {
    const crash = await new AuditClient(() => new FakeWorker("crash")).run(tower(2), now);
    expect(crash).toMatchObject({ kind: "done", viaWorker: false, fallbackReason: "background audit crashed" });
    const none = await new AuditClient(() => { throw new Error("no workers"); }).run(tower(2), now);
    expect(none).toMatchObject({ kind: "done", viaWorker: false, fallbackReason: "background audit unavailable in this browser" });
    const silent = await new AuditClient(() => new FakeWorker("silent"), 50).run(tower(2), now);
    expect(silent).toMatchObject({ kind: "done", viaWorker: false, fallbackReason: "background audit timed out" });
  }, 60_000);
  benchIt("benchmark: main-thread time of a 10 × 200 audit vs the worker path (main thread only posts and receives)", async () => {
    const s = tower(10);
    let t = performance.now();
    auditBuilding(s, undefined, now);
    const sync = performance.now() - t;
    const c = new AuditClient(() => new FakeWorker());
    t = performance.now();
    const p = c.run(s, now);
    const blocked = performance.now() - t; // time before run() returns control to the page
    await p;
    expect(blocked).toBeLessThan(sync);
    console.log(`10 storeys × 200 rooms audit: main thread ${sync.toFixed(0)} ms blocking; worker path blocks ${blocked.toFixed(1)} ms before returning`);
  }, 60_000);
});
