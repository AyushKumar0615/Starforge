/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// M22: the version printed on every audit report. Commit is added when the build host sets one.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
const commit = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA ?? "").slice(0, 7);
const version = commit ? `${pkg.version}+${commit}` : pkg.version;

// M23: the functional pass runs the test files in parallel, and several tests simulate whole mission days of
// deterministic physics (1–5 s of CPU each). Vitest's default 5 s per-test timeout then fails them whenever
// the machine is saturated — an accidental timing assertion in the pass that is meant to have none.
// Timing limits belong to `npm run test:perf` (see src/testing/perf.ts) and are unchanged; this value only
// has to be long enough to still catch a genuine hang. Worst measured: 9.7 s under ten competing processes.
export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  // Tests read the stylesheet layers as text (src/ui/designSystem.test.tsx); Vitest stubs other CSS.
  test: { testTimeout: 30_000, css: { include: [/src\/styles(\.css|\/)/] } },
});
