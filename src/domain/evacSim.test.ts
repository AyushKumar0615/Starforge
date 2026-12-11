import { describe, expect, it } from "vitest";
import { ASSUMPTIONS } from "./assumptions";
import { analyseBuildingEgress } from "./buildingEgress";
import { agentAt, crewRooms, drillProgress, drillScenario, EXTRA_EXIT_ID, NO_HAZARDS, planDrill } from "./evacSim";
import { demoBuilding, demoScenario } from "./sample";

describe("evacuation drill (P0)", () => {
  it("uses the engine's routes: each agent walks its room's route and starts inside the room", () => {
    const s = demoScenario("t");
    const eg = analyseBuildingEgress(s);
    const p = planDrill(s, NO_HAZARDS, eg);
    expect(p.agents).toHaveLength(s.crewSize);
    for (const a of p.agents) {
      const route = eg.floors.get("ground")!.routes.find((r) => r.zoneId === a.zoneId)!;
      expect(a.legs[0].points.slice(1)).toEqual(route.points); // engine path, unchanged
      const z = s.zones.find((q) => q.id === a.zoneId)!;
      expect(a.start.x).toBeGreaterThanOrEqual(z.rect.x); expect(a.start.x).toBeLessThanOrEqual(z.rect.x + z.rect.width);
      expect(a.walkS).toBeGreaterThanOrEqual(route.timeS);
      expect(a.startS).toBeGreaterThanOrEqual(ASSUMPTIONS.responseTime);
      expect(a.exitId).toBe("exit-1");
      expect(a.diverted).toBe(false);
    }
    expect(p.completionS).not.toBeNull();
    // The queue model is never slower than the audit's conservative group estimate.
    expect(p.completionS!).toBeLessThanOrEqual(p.engineEstimateS!);
  });

  it("queues crew at an exit: one person per exitHeadway seconds", () => {
    const p = planDrill({ ...demoScenario("t"), crewSize: 8 });
    const outs = p.agents.map((a) => a.outS).sort((a, b) => a - b);
    for (let i = 1; i < outs.length; i++) expect(outs[i] - outs[i - 1]).toBeGreaterThanOrEqual(ASSUMPTIONS.exitHeadway - 1e-9);
  });

  it("blocking the only exit traps everyone; a what-if exit gives alternative routes", () => {
    const s = demoScenario("t");
    const blocked = planDrill(s, { ...NO_HAZARDS, blockedExits: ["exit-1"] });
    expect(blocked.stranded).toBe(s.crewSize);
    expect(blocked.completionS).toBeNull();
    expect(blocked.agents.every((a) => agentAt(a, 1e6).phase === "stranded")).toBe(true);
    const alt = planDrill(s, { blockedExits: ["exit-1"], blockedConnections: [], extraExit: "east" });
    expect(alt.stranded).toBe(0);
    expect(alt.agents.every((a) => a.exitId === EXTRA_EXIT_ID && a.diverted)).toBe(true);
    expect(alt.exitUse.find((u) => u.id === "exit-1")!.blocked).toBe(true);
    // The layout itself is never changed.
    expect(s.exits).toHaveLength(1);
    expect(drillScenario(s, { blockedExits: ["exit-1"], blockedConnections: [], extraExit: "east" }).exits.map((e) => e.id)).toEqual([EXTRA_EXIT_ID]);
  });

  it("multi-storey: crew on every deck, routes go down the stair; blocking it traps the upper decks", () => {
    const s = demoBuilding("t");
    const rooms = crewRooms(s).slice(0, 3).map((z) => z.id);
    expect(new Set(rooms.map((id) => id.slice(0, 2))).size).toBe(3); // ground, deck 1, deck 2
    const p = planDrill(s);
    const up = p.agents.filter((a) => a.floorId !== "ground");
    expect(up.length).toBeGreaterThan(0);
    for (const a of up) expect(a.legs[a.legs.length - 1].floorId).toBe("ground");
    const noStair = planDrill(s, { ...NO_HAZARDS, blockedConnections: ["c-stair"] });
    expect(noStair.agents.filter((a) => a.floorId !== "ground").every((a) => a.exitId === null)).toBe(true);
    expect(noStair.agents.filter((a) => a.floorId === "ground").every((a) => a.exitId !== null)).toBe(true);
    const sc = noStair.scenario.building!.connections.find((c) => c.id === "c-stair")!;
    expect(sc.kind).toBe("shaft"); // still takes floor space
  });

  it("progress counts and phases over time", () => {
    const p = planDrill(demoScenario("t"));
    expect(drillProgress(p, 0)).toMatchObject({ out: 0, waiting: 4, total: 4 });
    expect(drillProgress(p, p.completionS!)).toMatchObject({ out: 4, frac: 1 });
    const a = p.agents[0];
    expect(agentAt(a, (a.startS + a.arriveS) / 2).phase).toBe("moving");
  });
});
