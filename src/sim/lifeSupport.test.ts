import { describe, expect, it } from "vitest";
import { demoBuilding, demoScenario } from "../domain/sample";
import { advance, atmosphereFactor, batteryCapacity, generationKW, meanSunlight, solarPeakKW, nominalLoadKW, habitatOf, hoursToUnsafe, initialState, LS, outsideTempC, overall, pressures, ratesPerHour, readings, step, type LsState } from "./lifeSupport";
import { benchIt } from "../testing/bench";

const T = "2026-01-01T00:00:00.000Z";
const h = habitatOf(demoScenario(T)); // 12 × 8 × 2.4 m, 4 crew
const DAY = 86400;
const R = 8.314;
const kPaPerKg = (kg: number, molar: number, s: LsState) => ((kg / molar) * R * (s.tempC + 273.15)) / h.volumeM3 / 1000;
const off = (s: LsState, ...k: (keyof LsState["systems"])[]) => ({ ...s, systems: { ...s.systems, ...Object.fromEntries(k.map((x) => [x, false])) } });

describe("life-support model (M12): habitat and initial state", () => {
  it("habitat volume, floor and hull area come from the storeys", () => {
    expect(h).toMatchObject({ crew: 4, volumeM3: 12 * 8 * 2.4, floorAreaM2: 96 });
    const b = habitatOf(demoBuilding(T));
    expect(b.volumeM3).toBeCloseTo(3 * 12 * 8 * 2.4, 9);
    expect(b.crew).toBe(6);
  });
  it("starts at sea-level air, 22 °C, everything nominal", () => {
    const s = initialState(h);
    const p = pressures(s, h);
    expect(p.total).toBeCloseTo(101.3, 6);
    expect(p.o2).toBeCloseTo(21.3, 6);
    expect(overall(readings(s, h, "orbit"))).toBe("nominal");
  });
});

describe("life-support model (M12): mass balances", () => {
  const s0 = initialState(h, 12);
  it("with every system on, a day in orbit keeps O2 at its target and CO2 well below caution", () => {
    const s = advance(s0, h, "orbit", DAY);
    const p = pressures(s, h);
    expect(p.o2).toBeGreaterThan(21.0);
    expect(p.co2).toBeLessThan(0.5);
    expect(overall(readings(s, h, "orbit"))).not.toBe("unsafe");
  });
  it("O2 generator off: O2 falls by the crew's consumption (4 × 0.84 kg/day)", () => {
    const s = advance(off(s0, "o2Generator"), h, "orbit", DAY);
    expect((s0.n.o2 - s.n.o2) * 0.032).toBeCloseTo(4 * LS.o2PerCrewKgDay, 6); // kg, independent of temperature
  });
  it("CO2 scrubber off: CO2 rises by the crew's production (4 × 1.0 kg/day)", () => {
    const s = advance(off(s0, "scrubber"), h, "orbit", DAY);
    expect(pressures(s, h).co2 - pressures(s0, h).co2).toBeCloseTo(kPaPerKg(4 * LS.co2PerCrewKgDay, 0.044, s), 1);
  });
  it("without ventilation the scrubber removes less CO2", () => {
    const a = advance(s0, h, "orbit", DAY), b = advance(off(s0, "fans"), h, "orbit", DAY);
    expect(pressures(b, h).co2).toBeGreaterThan(pressures(a, h).co2);
  });
  it("electrolysis uses 1.125 kg of water per kg of O2; the recycler returns 85 % of crew water use", () => {
    const noRec = off(s0, "recycler");
    // Start below target so the generator runs at a known rate.
    const lowO2 = { ...noRec, n: { ...noRec.n, o2: noRec.n.o2 * 0.9 } };
    const a = step(lowO2, h, "orbit", 60);
    const madeKg = (a.n.o2 - lowO2.n.o2) * 0.032 + (4 * LS.o2PerCrewKgDay * 60) / DAY;
    const crewWater = (4 * LS.waterPerCrewKgDay * 60) / DAY;
    expect(lowO2.waterKg - a.waterKg).toBeCloseTo(crewWater + madeKg * LS.waterPerKgO2, 6);
    const r = step(off(s0, "o2Generator"), h, "orbit", 60), nr = step(off(s0, "o2Generator", "recycler"), h, "orbit", 60);
    expect(r.waterKg - nr.waterKg).toBeCloseTo(crewWater * LS.recyclerRecovery, 9);
  });
  it("hull breach: every gas leaks exponentially (5 %/h); cabin pressure turns caution then unsafe", () => {
    const b = { ...s0, events: { ...s0.events, breach: true } };
    const hour = advance(off(b, "o2Generator", "scrubber"), h, "orbit", 3600);
    expect(hour.n.n2 / s0.n.n2).toBeCloseTo(Math.exp(-0.05), 6);
    const later = advance(b, h, "orbit", 10 * 3600);
    expect(readings(later, h, "orbit").find((r) => r.key === "pressure")!.status).toBe("unsafe");
  });
  it("emergency O2 release raises O2 from the reserve and stops at the target", () => {
    const lowO2 = { ...s0, systems: { ...s0.systems, o2Generator: false }, n: { ...s0.n, o2: s0.n.o2 * 0.8 }, events: { ...s0.events, releasing: true } };
    const s = advance(lowO2, h, "orbit", 1800);
    expect(pressures(s, h).o2).toBeGreaterThan(pressures(lowO2, h).o2 + 3);
    expect(s.reserveO2Kg).toBeLessThan(lowO2.reserveO2Kg);
    const done = advance(s, h, "orbit", 3600);
    expect(done.events.releasing).toBe(false);
  });
});

describe("life-support model (M12): power and heat", () => {
  it("daylight charges the battery; at night it drains at the load", () => {
    const noon = initialState(h, 12), night = initialState(h, 0);
    expect(advance(noon, h, "orbit", 600).batteryKWh).toBeGreaterThan(noon.batteryKWh);
    expect(advance(night, h, "orbit", 600).batteryKWh).toBeLessThan(night.batteryKWh);
  });
  it("power failure with an empty battery sheds systems in order (recycler first, scrubber last) and restores them when power returns", () => {
    const s = { ...initialState(h, 12), batteryKWh: 0.01, events: { breach: false, powerFailure: true, releasing: false } };
    let x = s;
    for (let i = 0; i < 20; i++) x = step(x, h, "orbit");
    expect(x.shed.slice(0, 3)).toEqual(["recycler", "thermal", "fans"]);
    const restored = advance({ ...x, events: { ...x.events, powerFailure: false } }, h, "orbit", 4 * 3600);
    expect(restored.shed.length).toBeLessThan(x.shed.length);
  });
  it("thermal control holds the set point through a lunar night; without it the insulated cabin overheats from crew and equipment heat", () => {
    const night = initialState(h, 20); // 20:00 → night for the next 10 hours
    expect(outsideTempC("lunar", 22)).toBe(-150);
    const on = advance(night, h, "lunar", 6 * 3600), offT = advance(off(night, "thermal"), h, "lunar", 6 * 3600);
    expect(Math.abs(on.tempC - 22)).toBeLessThan(1.5);
    expect(offT.tempC).toBeGreaterThan(27); // caution: internal heat has nowhere to go
    expect(readings(offT, h, "lunar").find((r) => r.key === "temp")!.status).not.toBe("nominal");
  });
  it("Mars gets less sunlight than orbit, so its array is sized larger (surface sizing)", () => {
    expect(meanSunlight("mars") * atmosphereFactor("mars")).toBeLessThan(meanSunlight("orbit"));
    expect(solarPeakKW(h, "mars")).toBeGreaterThan(solarPeakKW(h, "orbit"));
    // per kW of array, Mars still generates less than orbit at noon
    const s = initialState(h, 12);
    expect(generationKW(s, h, "mars") / solarPeakKW(h, "mars")).toBeLessThan(generationKW(s, h, "orbit") / solarPeakKW(h, "orbit"));
  });
  it("surface sizing: a healthy lunar and Mars habitat stay within limits for 30 days", () => {
    for (const env of ["lunar", "mars"] as const) {
      let s = initialState(h, 6, env), tMax = -Infinity, bMin = Infinity;
      for (let i = 0; i < 30 * 24; i++) { s = advance(s, h, env, 3600); tMax = Math.max(tMax, s.tempC); bMin = Math.min(bMin, s.batteryKWh / batteryCapacity(h, env)); }
      expect(tMax).toBeLessThan(27); expect(bMin).toBeGreaterThan(0.2); expect(s.shed).toEqual([]);
    }
  }, 60000);
});

describe("life-support model (M12): readings, rates and forecasts", () => {
  it("rates and hours-to-unsafe agree with the balances (O2 generator off)", () => {
    const s = off(initialState(h, 12), "o2Generator");
    const r = ratesPerHour(s, h, "orbit");
    expect(r.o2KPa * 24).toBeCloseTo(-kPaPerKg(4 * LS.o2PerCrewKgDay, 0.032, s), 1);
    const hrs = hoursToUnsafe(s, h, "orbit").o2!;
    expect(hrs).toBeCloseTo((21.3 - 16) / -r.o2KPa, 0);
    expect(hoursToUnsafe(initialState(h, 12), h, "orbit").o2).toBeUndefined();
  });
  it("readings carry their thresholds; battery capacity scales with crew", () => {
    const rs = readings(initialState(h), h, "orbit");
    expect(rs.map((r) => r.key)).toEqual(["o2", "co2", "pressure", "temp", "water", "power", "ventilation"]);
    expect(rs[0].note).toMatch(/unsafe < 16/);
    expect(batteryCapacity(h)).toBeCloseTo(nominalLoadKW(h) * 24, 9); // sized for 24 h of nominal load
  });
  it("is deterministic; advance equals repeated steps", () => {
    const s = initialState(h, 9);
    let x = s;
    for (let i = 0; i < 36; i++) x = step(x, h, "lunar");
    expect(advance(s, h, "lunar", 360)).toEqual(x);
  });
  benchIt("benchmark: 30 simulated days in 10 s steps", () => {
    const t = performance.now();
    const s = advance(initialState(h), h, "lunar", 30 * DAY);
    const ms = performance.now() - t;
    expect(s.t).toBe(30 * DAY);
    expect(ms).toBeLessThan(5000);
    console.log(`life support: 30 days (259,200 steps) in ${ms.toFixed(0)} ms`);
  });
});
