import { describe, expect, it } from "vitest";
import { doorSegment } from "../domain/egress";
import { demoScenario } from "../domain/sample";
import type { HabitatScenario, HabitatZone, Side } from "../domain/types";
import { ALL_MOVES, applyMove, generateMoves, rotateZone } from "./moves";

const T = "2026-01-01T00:00:00.000Z";
const deepFreeze = <V,>(o: V): V => { Object.values(o as object).forEach((v) => v && typeof v === "object" && deepFreeze(v)); return Object.freeze(o); };
const z = (id: string, x: number, y: number, w: number, l: number, side: Side = "south", offset?: number, locked?: boolean): HabitatZone => ({ id, type: "storage", name: id, rect: { x, y, width: w, length: l }, door: { side, offset: offset ?? (side === "north" || side === "south" ? w : l) / 2 }, ...(locked ? { locked } : {}) });
const hab = (zones: HabitatZone[]): HabitatScenario => ({ ...demoScenario(T), zones });

describe("rotate (90° clockwise about the centre)", () => {
  it("swaps width and length, keeps area, stays on the grid", () => {
    const r = rotateZone(z("a", 2, 2, 3, 2)).rect;
    expect(r).toEqual({ x: 2.5, y: 1.5, width: 2, length: 3 }); // centre (3.5, 3) kept
    const odd = rotateZone(z("b", 2, 2, 2.5, 3)).rect; // centre (3.25, 3.5) → snapped
    expect([odd.width, odd.length]).toEqual([3, 2.5]);
    for (const v of [odd.x, odd.y]) expect((v / 0.5) % 1).toBe(0);
  });

  it("turns the door with the zone: the door midpoint rotates 90° about the centre", () => {
    for (const side of ["north", "east", "south", "west"] as Side[])
      for (const offset of [0.5, 1, 1.5]) {
        const before = z("a", 4, 4, 3, 2, side, offset); // centre (5.5, 5): rotation keeps it exactly
        const after = rotateZone(before);
        const mid = (zz: HabitatZone) => { const [p, q] = doorSegment(zz.rect, zz.door!); return { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 }; };
        const m0 = mid(before), m1 = mid(after);
        // (dx, dy) → (−dy, dx) for a 90° clockwise turn in screen coordinates (y down)
        expect(m1.x - 5.5).toBeCloseTo(-(m0.y - 5), 9);
        expect(m1.y - 5).toBeCloseTo(m0.x - 5.5, 9);
      }
  });

  it("four rotations return the original zone (grid-compatible centre)", () => {
    let a = z("a", 4, 4, 3, 2, "west", 0.5);
    for (let i = 0; i < 4; i++) a = rotateZone(a);
    expect(a).toEqual(z("a", 4, 4, 3, 2, "west", 0.5));
  });
});

describe("applyMove", () => {
  const s = deepFreeze(hab([z("a", 0, 0, 2, 2), z("b", 6, 0, 2, 2, "west"), z("c", 0, 5, 3, 2)]));
  it("never mutates its input", () => {
    for (const m of generateMoves(s, ALL_MOVES)) expect(() => applyMove(s, m)).not.toThrow();
  });
  it("move: exact position, nothing else changes", () => {
    const n = applyMove(s, { kind: "move", zoneId: "a", x: 1, y: 2.5 });
    expect(n.zones[0]).toEqual({ ...s.zones[0], rect: { ...s.zones[0].rect, x: 1, y: 2.5 } });
    expect(n.zones.slice(1)).toEqual(s.zones.slice(1));
  });
  it("door: only the door changes", () => {
    const n = applyMove(s, { kind: "door", zoneId: "b", door: { side: "north", offset: 0.5 } });
    expect(n.zones[1]).toEqual({ ...s.zones[1], door: { side: "north", offset: 0.5 } });
  });
  it("swap: centres exchanged, each keeps size, door, id, type and list position; swapping twice restores", () => {
    const n = applyMove(s, { kind: "swap", zoneIds: ["a", "b"] });
    expect(n.zones.map((x) => x.id)).toEqual(["a", "b", "c"]);
    expect(n.zones[0]).toEqual({ ...s.zones[0], rect: { ...s.zones[0].rect, x: 6, y: 0 } });
    expect(n.zones[1]).toEqual({ ...s.zones[1], rect: { ...s.zones[1].rect, x: 0, y: 0 } });
    expect(applyMove(n, { kind: "swap", zoneIds: ["a", "b"] })).toEqual(s);
  });
  it("swap of different sizes aligns centres on the grid", () => {
    const n = applyMove(s, { kind: "swap", zoneIds: ["a", "c"] }); // 2×2 ↔ 3×2 (area ratio 1.5, allowed by applyMove)
    expect(n.zones[0].rect).toMatchObject({ x: 0.5, y: 5 }); // c centre (1.5, 6) − (1, 1)
    expect(n.zones[2].rect).toMatchObject({ x: -0.5, y: 0 }); // a centre (1, 1) − (1.5, 1): half outside the habitat
    // applyMove is purely mechanical; generateMoves never proposes this swap (and the gate would reject it).
    expect(generateMoves(s, ALL_MOVES).some((m) => m.kind === "swap" && m.zoneIds.join() === "a,c")).toBe(false);
  });
});

describe("generateMoves", () => {
  const s = hab([z("a", 0, 0, 2, 2), z("b", 6, 0, 2, 2, "west"), z("c", 0, 5, 3, 2), z("lock", 9, 5, 2, 2, "north", undefined, true)]);
  it("is deterministic", () => expect(generateMoves(s, ALL_MOVES)).toEqual(generateMoves(s, ALL_MOVES)));
  it("never includes locked zones, not even as a swap partner", () => {
    for (const m of generateMoves(s, ALL_MOVES)) expect(JSON.stringify(m)).not.toContain('"lock"');
  });
  it("respects the allowed-move switches", () => {
    const kinds = (o: Partial<typeof ALL_MOVES>) => new Set(generateMoves(s, { allowMove: false, allowDoor: false, allowRotate: false, allowSwap: false, ...o }).map((m) => m.kind));
    expect(kinds({})).toEqual(new Set());
    expect(kinds({ allowDoor: true })).toEqual(new Set(["door"]));
    expect(kinds({ allowRotate: true })).toEqual(new Set(["rotate"]));
    expect(kinds({ allowSwap: true })).toEqual(new Set(["swap"]));
  });
  it("every generated move keeps all zones inside the habitat and on the grid; swaps listed once", () => {
    const moves = generateMoves(s, ALL_MOVES);
    for (const m of moves)
      for (const zz of applyMove(s, m).zones) {
        const r = zz.rect;
        expect(r.x >= 0 && r.y >= 0 && r.x + r.width <= 12 && r.y + r.length <= 8).toBe(true);
        expect(((r.x / 0.5) % 1) + ((r.y / 0.5) % 1)).toBe(0);
      }
    const swaps = moves.filter((m) => m.kind === "swap").map((m) => (m as { zoneIds: string[] }).zoneIds.join("+"));
    expect(new Set(swaps).size).toBe(swaps.length);
    expect(swaps).toContain("a+b");
    expect(swaps).not.toContain("b+a");
  });
  it("focus limits which zones get moves", () => {
    expect(new Set(generateMoves(s, ALL_MOVES, new Set(["c"])).filter((m) => m.kind !== "swap").map((m) => (m as { zoneId: string }).zoneId))).toEqual(new Set(["c"]));
  });
});
