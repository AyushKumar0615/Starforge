import { defineConfig, mergeConfig } from "vitest/config";
import base from "./vite.config";

// M23: `npm run test:bench` runs the whole suite including the wall-clock benchmarks (src/testing/bench.ts).
// Works the same on Windows PowerShell and Unix shells (no environment-variable prefix needed).
export default mergeConfig(base, defineConfig({ test: { env: { BENCH: "1" }, testTimeout: 120_000 } }));
