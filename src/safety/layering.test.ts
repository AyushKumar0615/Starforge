import { describe, expect, it } from "vitest";

// D-02 — THE ENGINE LAYERS MAY ONLY IMPORT DOWNWARD.
// domain (pure geometry and rules) → sim (physics) → mission (mission engine) → safety (scenario
// orchestration and stress suites). An upward import is not a build error in Vite: it becomes a cycle that
// shows up at runtime as an undefined export or a "cannot access before initialization" error, usually in a
// path no test covers. This test is the guard, and it is why `safety/` exists as its own directory: anything
// that reaches into sim or mission to drive a scenario belongs here, not in domain.
// Directories above these four (components, view3d, report, optimize, audit) may import any of them.
//
// Test files are exempt, and deliberately so: the rule keeps cycles out of the shipped bundle, and no test is
// in it. The milestone test files are named by milestone rather than by layer, so sim/m18.test.ts drives the
// mission engine and mission/m19.test.ts drives the stress test. Harmless.
// Read through Vite rather than node:fs because this project has no Node types (tsconfig types: vite/client).
const RANK: Record<string, number> = { domain: 0, sim: 1, mission: 2, safety: 3 };
const SOURCES = import.meta.glob("../**/*.{ts,tsx}", { query: "?raw", eager: true, import: "default" }) as Record<string, string>;
// Every source directory is flat, so a relative import is either "./x" (same directory) or "../<dir>/x".
// Vite normalizes a glob key in this test's own directory to "./stressTest.ts", hence the OWN fallback.
const OWN = "safety";
const dirOf = (path: string) => {
  const p = path.replace(/^\.\//, `${OWN}/`).replace(/^\.\.\//, "");
  return p.includes("/") ? p.split("/")[0] : OWN;
};
const targetDir = (from: string, spec: string) => (spec.startsWith("./") ? dirOf(from) : spec.split("/")[1]);

describe("engine layering (D-02)", () => {
  const shipped = Object.entries(SOURCES).filter(([p]) => !/\.test\.tsx?$/.test(p));

  it("no shipped file in domain, sim, mission or safety imports from a layer above it", () => {
    const upward: string[] = [];
    for (const [path, src] of shipped) {
      const from = RANK[dirOf(path)];
      if (from === undefined) continue;
      for (const m of src.matchAll(/(?:^|\n)\s*(?:import|export)[^;\n]*?from\s+"(\.[^"]+)"/g)) {
        const to = RANK[targetDir(path, m[1])];
        if (to !== undefined && to > from) upward.push(`${path} -> ${m[1]}`);
      }
    }
    expect(upward).toEqual([]);
  });

  it("the layers it guards all exist, so the test cannot pass by finding nothing", () => {
    const seen = new Set(shipped.map(([p]) => RANK[dirOf(p)]).filter((r) => r !== undefined));
    expect([...seen].sort()).toEqual([0, 1, 2, 3]);
    expect(shipped.length).toBeGreaterThan(40); // the glob actually matched the tree
  });
});
