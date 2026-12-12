import { describe, expect, it } from "vitest";

// M24 — CONTRACT TESTS FOR THREE ENGINES THIS BRANCH DOES NOT HAVE.
// docs/M24_CONTRACTS.md records what ORBITAL will call in `src/domain/modules.ts`,
// `src/domain/moduleEgress.ts` and `src/sim/crewEvacuation.ts`. All three are on origin/main and the merge is
// on hold, so there is nothing here to run yet.
//
// This file does NOT fake them. It does three things that are useful while they are missing:
//   1. proves no replacement engine has been written under another name (the rule for M24),
//   2. proves the docs' "On this branch" column matches the file system, so the blocked state cannot go
//      stale silently — if someone lands the engines without updating the table, this fails and says so,
//   3. checks each contract's exported surface the moment the file appears, and stays skipped until then.
// A skipped test is reported as skipped, not as a pass: `npx vitest run src/safety/contracts.test.ts`
// prints the blocked count.

type Contract = { file: string; exports: string[] };
const CONTRACTS: Record<string, Contract> = {
  "C-1 module topology": { file: "../domain/modules.ts", exports: ["modulesOf", "moduleGraph", "connectionGeometry", "CORE", "MAX_MODULES", "moduleScenario", "passageOpenings"] },
  "C-2 egress across modules": { file: "../domain/moduleEgress.ts", exports: ["analyseModuleEgress"] },
  "C-3 queued group evacuation": { file: "../sim/crewEvacuation.ts", exports: ["planEvacuation"] },
};

// Lazy glob: a module that does not exist simply has no key, and nothing is imported unless it is there.
const lazy = import.meta.glob("../**/*.ts") as Record<string, () => Promise<Record<string, unknown>>>;
const sources = import.meta.glob("../**/*.ts", { query: "?raw", eager: true, import: "default" }) as Record<string, string>;
const docs = import.meta.glob("../../docs/M24_CONTRACTS.md", { query: "?raw", eager: true, import: "default" }) as Record<string, string>;

// Keys come back relative to this directory, so "../domain/x.ts" is the key for src/domain/x.ts.
const present = (file: string) => file in lazy;

describe("M24 interface contracts (blocked engines)", () => {
  it("the contract document exists and names every contract", () => {
    const text = Object.values(docs)[0];
    expect(text, "docs/M24_CONTRACTS.md is missing").toBeTruthy();
    for (const [name, c] of Object.entries(CONTRACTS)) {
      expect(text, `${name} is not in the contract document`).toContain(c.file.replace("../", "src/"));
      for (const e of c.exports) expect(text, `${name}: ${e} is not documented`).toContain(e);
    }
  });

  // The rule this guards: "do not create duplicate module, egress or evacuation engines" and "do not invent
  // replacement modules". A file under any other path that exports the contract's surface would be exactly
  // that, so the search is by exported name across the whole tree, not by file name.
  it("no replacement engine has been written anywhere in src", () => {
    const shipped = Object.entries(sources).filter(([k]) => !/\.test\.tsx?$/.test(k));
    for (const [name, c] of Object.entries(CONTRACTS)) {
      if (present(c.file)) continue; // it arrived; this rule no longer applies
      for (const e of c.exports) {
        const defines = shipped.filter(([, src]) => new RegExp(`export\\s+(?:async\\s+)?(?:function|const|let|class|type|interface|enum)\\s+${e}\\b`).test(src));
        expect(defines.map(([k]) => k), `${name}: ${e} is defined in ${defines.map(([k]) => k).join(", ")} while ${c.file} is absent — that is a replacement engine`).toEqual([]);
      }
    }
  });

  it("safety/scenarios.ts is not half-wired to an engine that is not here", () => {
    const src = sources["./scenarios.ts"] ?? sources["../safety/scenarios.ts"];
    expect(src, "scenarios.ts not found by glob").toBeTruthy();
    for (const [name, c] of Object.entries(CONTRACTS))
      if (!present(c.file)) expect(src, `${name}: scenarios.ts imports ${c.file}, which does not exist`).not.toContain(c.file.replace("../", "").replace(".ts", ""));
  });

  // Keeps the docs honest in both directions: absent must read "absent", and the moment a file lands the
  // table has to say so or this test names the row to change.
  it("the document's status column matches the file system", () => {
    const text = Object.values(docs)[0] ?? "";
    for (const [name, c] of Object.entries(CONTRACTS)) {
      const path = c.file.replace("../", "src/");
      const row = text.split("\n").find((l) => l.startsWith("|") && l.includes(`\`${path}\``));
      expect(row, `${name}: no status row for ${path} in docs/M24_CONTRACTS.md`).toBeTruthy();
      const saysAbsent = /\babsent\b/i.test(row!);
      expect(saysAbsent, `${name}: ${path} is ${present(c.file) ? "present on disk but the table says absent — update the row to \"present\"" : "absent but the table does not say so"}`).toBe(!present(c.file));
    }
  });

  // One suite per contract. Skipped while the engine is missing, so the run reports it as blocked rather
  // than quietly passing; it starts checking the surface on merge day with no edit here.
  for (const [name, c] of Object.entries(CONTRACTS)) {
    describe.skipIf(!present(c.file))(`${name} — ${c.file}`, () => {
      it("exports everything the contract names", async () => {
        const m = await lazy[c.file]();
        for (const e of c.exports) expect(Object.keys(m), `${c.file} does not export ${e}`).toContain(e);
      });
      it("exports functions where the contract says functions", async () => {
        const m = await lazy[c.file]();
        for (const e of c.exports) if (/^[a-z]/.test(e)) expect(typeof m[e], `${e} should be a function`).toBe("function");
      });
    });
  }
});
