/// <reference types="vitest/config" />
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

// M22: the version printed on every audit report. Commit is added when the build host sets one.
const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as { version: string };
const commit = (process.env.VERCEL_GIT_COMMIT_SHA ?? process.env.GITHUB_SHA ?? "").slice(0, 7);
const version = commit ? `${pkg.version}+${commit}` : pkg.version;

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  // Tests read the stylesheet layers as text (src/ui/designSystem.test.tsx); Vitest stubs other CSS.
  test: { css: { include: [/src\/styles(\.css|\/)/] } },
  // M23: wall-clock benchmarks are skipped in the default run (see src/testing/bench.ts); `npm run test:bench`
  // runs them through vitest.bench.config.ts.
});
