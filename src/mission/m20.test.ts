import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToString } from "react-dom/server";
import { ASSUMPTIONS } from "../domain/assumptions";
import { allZones } from "../domain/building";
import { demoBuilding, demoScenario } from "../domain/sample";
import { advanceMission, applyAction, createMission, crewNode, netOf, opsStart, roomStates, type Mission, type MissionState, type Ops } from "./mission";
import { activityOf } from "./crew";
import { missionProblems } from "./missionStore";
import { representativeRooms, runStressTest, STRESS, stressKey, windowFor, type StressResult } from "../safety/stressTest";
import { StressTestPanel } from "../components/StressTestPanel";
import { hourOf } from "../sim/lifeSupport";
import { perfIt } from "../testing/perf";

// M20 STRESS TEST HARDENING (docs/M20_HARDENING.md): one block per fix.
const T = "2026-01-01T00:00:00.000Z", H = 3600;
const ok = (r: StressResult) => { if (!r.ok) throw new Error(r.reason); return r; };
const single = demoScenario(T), deck = demoBuilding(T);
const OPS: Ops = { shifts: "staggered", resupplyDays: 0, failures: false, spares: 4, autoRepair: false, spatial: true, physics: true };
const make = (kind: Mission["emergency"]["kind"], o: Partial<Ops> = {}, layout = single, zoneId?: string): Mission =>
  createMission({ id: "m20", name: "m20", layout, destination: "lunar", crew: 4, durationDays: 5, emergency: { kind, atHour: 1, ...(zoneId ? { zoneId } : {}) }, seed: 1, now: T, ops: { ...OPS, ...o } });
const at = (m: Mission, hours: number) => advanceMission(m, m.state, opsStart(m) + hours * H);
const sleepRoom = single.zones.find((z) => z.type === "sleep")!.id;
const singleRun = ok(runStressTest(single)); // shared: one default run of the single-storey demo
const typesRun = ok(runStressTest(deck, { mode: "types" })); // shared: per-room-type run of the 3-deck demo

describe("M20 fix 1: crew loss no longer freezes the simulation", () => {
  it("without the flag the mission still ends at crew loss (existing behaviour)", () => {
    const s = at(make("fire", {}, single, sleepRoom), 12);
    expect(s.outcome).toBe("failed");
    expect(s.crewLostAt ?? null).toBeNull();
  });
  it("with continueAfterLoss the loss is recorded once and room conditions keep changing", () => {
    const m = make("fire", { continueAfterLoss: true }, single, sleepRoom);
    const s1 = at(m, 12), s2 = advanceMission(m, s1, 6 * H);
    expect(s1.outcome).toBe("running");
    expect(s1.crewLostAt).not.toBeNull();
    expect(s2.crewLostAt).toBe(s1.crewLostAt);
    expect(s2.log.filter((l) => l.text.startsWith("Crew lost")).length).toBe(1);
    const temp = (s: MissionState) => roomStates({ ...m, state: s }).map((r) => r.values.temp);
    expect(temp(s2)).not.toEqual(temp(s1)); // physics keeps evolving after the loss
  });
  it("the stress test reports when the crew was lost and keeps scoring rooms afterwards", () => {
    const f = singleRun.scenarios.find((s) => s.kind === "fire")!;
    expect(f.impact.crewLost).toBe(true);
    expect(f.impact.crewLostH).toBeGreaterThan(0);
    expect(f.impact.crewLostH).toBeLessThan(windowFor("fire"));
    expect(f.recommendations.some((t) => /simulated crew is lost after/.test(t))).toBe(true);
  });
});

describe("M20 fix 2: power and O₂ failures have meaningful impact", () => {
  // Power failure on Mars (24 h store): on the Moon the store is sized for the 14.8-day night (450 h, approved
  // P0 change), so a 2-day failure is ridden through without shedding (checked below).
  const marsRun = ok(runStressTest(single, { destination: "mars" }));
  const p = marsRun.scenarios.find((s) => s.kind === "power")!, o = singleRun.scenarios.find((s) => s.kind === "o2")!;
  it("they run for the longer window", () => {
    expect(windowFor("power")).toBe(STRESS.slowWindowH);
    expect(windowFor("o2")).toBe(STRESS.slowWindowH);
    expect(windowFor("breach")).toBe(STRESS.windowH);
  });
  it("unmitigated power failure sheds every system and makes rooms unsafe; repairing restores it", () => {
    expect(p.impact.shed.length).toBe(5);
    expect(p.status).toBe("unsafe");
    expect(p.impact.end.temp).toBeGreaterThan(30);
    expect(p.response!.score).toBeGreaterThan(p.score);
    expect(p.recommendations.some((t) => /Load shedding switched off/.test(t))).toBe(true);
  });
  it("on the Moon the night-sized store rides through the power failure window", () => {
    const lp = singleRun.scenarios.find((s) => s.kind === "power")!;
    expect(lp.impact.shed.length).toBe(0);
    expect(lp.impact.batteryPct).toBeLessThan(0);
  });
  it("unmitigated O₂ generator failure lowers O₂, uses water and projects when O₂ becomes unsafe", () => {
    expect(o.impact.end.o2).toBeLessThan(19.5);
    expect(o.impact.waterKg).toBeLessThan(-100);
    expect(o.impact.projectedH.o2).toBeGreaterThan(0);
    expect(o.recommendations.some((t) => /O₂ would reach its unsafe limit/.test(t))).toBe(true);
  });
});

describe("M20 fix 3: emergencies tested in several rooms", () => {
  const r = typesRun;
  it("one room per zone type (up to the limit), each a distinct type", () => {
    const reps = representativeRooms(deck), types = reps.map((x) => allZones(deck).find((z) => z.id === x.zoneId)!.type);
    expect(reps.length).toBe(Math.min(STRESS.maxLocations, new Set(allZones(deck).map((z) => z.type)).size));
    expect(new Set(types).size).toBe(types.length);
    expect(r.mode).toBe("types");
  });
  it("every room-based scenario lists all tested rooms and reports the worst one", () => {
    for (const s of r.scenarios.filter((x) => x.locations.length)) {
      expect(s.locations).toHaveLength(representativeRooms(deck).length);
      const w = s.locations[0];
      expect(s.target!.zoneId).toBe(w.zoneId);
      expect(s.score).toBe(w.score);
      expect(s.locations.every((l, i) => i === 0 || l.score > s.locations[i - 1].score || (l.score === s.locations[i - 1].score && l.responseScore >= s.locations[i - 1].responseScore))).toBe(true);
    }
    expect(r.scenarios.filter((s) => s.kind === "power" || s.kind === "o2").every((s) => s.locations.length === 0)).toBe(true);
  });
  it("a chosen room changes where the emergency happens and the outcome of the response", () => {
    const a = singleRun, b = ok(runStressTest(single, { zoneId: single.zones.find((z) => z.type === "storage")!.id })); // the default room is the sleep room
    expect(a.scenarios[0].target!.zoneId).not.toBe(b.scenarios[0].target!.zoneId);
    expect(a.scenarios.find((s) => s.kind === "contamination")!.rooms).not.toEqual(b.scenarios.find((s) => s.kind === "contamination")!.rooms);
  });
});

describe("M20 fix 4: stale results by content", () => {
  it("renaming or re-creating an identical layout does not make a result stale", () => {
    const k = stressKey(single);
    expect(stressKey({ ...single, name: "Renamed", notes: "x" } as typeof single)).toBe(k);
    expect(stressKey(JSON.parse(JSON.stringify(single)))).toBe(k);
  });
  it("any change the test depends on does", () => {
    const k = stressKey(single), z = single.zones[0];
    expect(stressKey({ ...single, zones: [{ ...z, rect: { ...z.rect, x: z.rect.x + 0.5 } }, ...single.zones.slice(1)] })).not.toBe(k);
    expect(stressKey({ ...single, crewSize: single.crewSize + 1 })).not.toBe(k);
    expect(stressKey({ ...single, exits: [{ ...single.exits[0], width: 2 }] })).not.toBe(k);
    expect(stressKey(single, { destination: "mars" })).not.toBe(k);
    expect(stressKey(single, { mode: "types" })).not.toBe(k);
    expect(stressKey(single, { zoneId: z.id })).not.toBe(k);
  });
});

describe("M20 fix 6: evacuation takes each person's route time", () => {
  const evacAfter = (transit: boolean) => {
    const m = make("contamination", { evacTransit: transit }, deck, deck.zones.find((z) => z.type === "sleep")!.id);
    const s0 = at(m, 1 + 10 / 60);
    return { m, s: applyAction(m, s0, { type: "evacuate" }) };
  };
  it("crew stay in their room until response time + their route's walking time + their place in the exit queue", () => {
    const { m, s } = evacAfter(true), tr = Object.values(s.transit!);
    expect(tr.length).toBe(s.crew!.length - Object.keys(s.stranded ?? {}).length);
    const delays = tr.map((x) => x.until - s.t).sort((a, b) => a - b);
    expect(delays[0]).toBeGreaterThanOrEqual(ASSUMPTIONS.responseTime);
    expect(delays[delays.length - 1]).toBeLessThan(ASSUMPTIONS.responseTime + 600);
    const node = (st: MissionState, i: number) => crewNode(m, st, st.crew![i], i, activityOf(st.crew![i], hourOf(st.ls!), st.evacuated, !!st.refuge), st.ls);
    expect(s.crew!.some((_, i) => node(s, i) >= 0)).toBe(true); // still inside right after the order
    const later = advanceMission(m, s, delays[delays.length - 1] + 20);
    expect(later.crew!.every((_, i) => node(later, i) < 0)).toBe(true); // everyone out
    expect(applyAction(m, later, { type: "return" }).transit).toEqual({});
  });
  it("without the flag (older missions) evacuation stays instantaneous", () => {
    const { m, s } = evacAfter(false);
    expect(s.transit).toBeUndefined();
    expect(s.crew!.every((c, i) => crewNode(m, s, c, i, "sheltering", s.ls) < 0 || s.stranded?.[c.id] !== undefined)).toBe(true);
  });
  it("transit exposure is real: crew walking out of a contaminated room take some harm instantaneous evacuation avoids", () => {
    const a = evacAfter(true), b = evacAfter(false);
    const sa = advanceMission(a.m, a.s, 600), sb = advanceMission(b.m, b.s, 600);
    expect(Math.min(...sa.crew!.map((c) => c.health))).toBeLessThanOrEqual(Math.min(...sb.crew!.map((c) => c.health)));
  });
  it("stored transit is validated; the network is unchanged by evacuation", () => {
    const { m, s } = evacAfter(true);
    expect(missionProblems({ ...m, state: s })).toEqual([]);
    expect(missionProblems({ ...m, state: { ...s, transit: { x: { node: "a", until: 1 } } } } as unknown as Mission)).toContain("invalid spatial mission state");
    expect(missionProblems({ ...m, ops: { ...m.ops!, evacTransit: "yes" } } as unknown as Mission)).toContain("invalid operations settings");
    expect(netOf(m).nodes.length).toBeGreaterThan(0);
  });
});

describe("M20 UI and performance", () => {
  it("the panel offers automatic, per-room-type and single-room locations", () => {
    const html = renderToString(createElement(StressTestPanel, { layout: deck, destination: "lunar", onHighlight: () => {}, onSelect: () => {} }));
    expect(html).toMatch(/Most-occupied room \(automatic\)/);
    expect(html).toMatch(/Each room type \(worst case\)/);
    expect(html).toMatch(/Crew quarters/);
  });
  perfIt("benchmark: per-room-type mode on the 3-deck demo", () => {
    const r = typesRun;
    console.log(`M20 bench: 3-deck demo, ${representativeRooms(deck).length} emergency rooms per room-based scenario: ${r.ms} ms`);
    expect(r.ms).toBeLessThan(60_000);
  });
});
