import { describe, expect, it } from "vitest";
import { LS } from "../sim/lifeSupport";
import { demand, ISRU, plan, processesFor } from "./isru";

const base = { crew: 4, days: 180, evasPerWeek: 3, coverage: 1, waterProcess: null, o2Process: null };

describe("M30c ISRU planning (estimates)", () => {
  it("demand: breathing O₂ and recycler water makeup", () => {
    const d = demand(4, 0);
    expect(d.o2Parts[0].kg).toBeCloseTo(4 * LS.o2PerCrewKgDay, 9);
    expect(d.waterMakeupKgDay).toBeCloseTo(4 * LS.waterPerCrewKgDay * (1 - LS.recyclerRecovery), 9);
    expect(d.waterForO2KgDay).toBeCloseTo(d.o2KgDay * 9 / 8, 9);
  });
  it("no ISRU: everything carried; ice mining covers water + O₂ and digs soil by grade", () => {
    const none = plan("lunar", base);
    expect(none.plants).toHaveLength(0); expect(none.carriedWithIsruKg).toBeCloseTo(none.carriedNoIsruKg, 6);
    const ice = plan("lunar", { ...base, waterProcess: "polarIce" });
    expect(ice.carriedWithIsruKg).toBeCloseTo(0, 6);
    const r = ice.plants[0];
    expect(r.soilTDay).toBeCloseTo(r.productKgDay / 0.056 / 1000, 9);
    expect(r.kW).toBeGreaterThan(r.productKgDay * 10 / 24); // includes electrolysis
  });
  it("O₂ process plus water process split the work; half coverage carries half", () => {
    const both = plan("lunar", { ...base, waterProcess: "polarIce", o2Process: "ilmenite" });
    expect(both.plants).toHaveLength(2);
    expect(both.plants[1].productKgDay).toBeCloseTo(both.demand.waterMakeupKgDay, 9);
    const half = plan("mars", { ...base, o2Process: "moxie", coverage: 0.5 });
    expect(half.carriedWithIsruKg).toBeGreaterThan(0); expect(half.carriedWithIsruKg).toBeLessThan(half.carriedNoIsruKg);
    expect(processesFor("orbit")).toHaveLength(0);
    expect(ISRU.o2InWater).toBeCloseTo(0.8889, 3);
  });
});
