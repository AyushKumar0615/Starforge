import { describe, it } from "vitest";

// M23: wall-clock benchmarks are not correctness tests. Their timings depend on the machine and on how many
// test files run in parallel, so they made the default suite red on slower laptops and CI runners and hid real
// failures. They are skipped by `npm test` and run by `npm run test:bench` (which sets BENCH=1).
export const BENCH = !!(globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env?.BENCH;
export const benchIt = BENCH ? it : it.skip;
export const benchDescribe = BENCH ? describe : describe.skip;
