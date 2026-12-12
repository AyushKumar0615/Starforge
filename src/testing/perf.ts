import { it } from "vitest";

// PERFORMANCE BENCHMARKS (M23). Tests that assert on elapsed time are declared with perfIt. They are skipped in the
// normal parallel run (`npm run test:unit`) and run in their own pass with one file at a time
// (`npm run test:perf`, part of `npm test`), so no other test competes for the CPU while they measure.
// Functional assertions inside a benchmark still run in that pass.
export const PERF = !!(globalThis as { process?: { env: Record<string, string | undefined> } }).process?.env.ORBITAL_PERF; // no @types/node in this project
export const perfIt = (name: string, fn: () => unknown, timeout?: number) => (PERF ? it : it.skip)(`[perf] ${name}`, fn, timeout);

// Best (minimum) of `runs` timings after one warm-up: the least load-affected estimate of the true cost.
// Every run must do the same work (fn must not depend on earlier runs).
export function best(fn: () => unknown, runs = 3, warmup = true): number {
  if (warmup) fn();
  let b = Infinity;
  for (let i = 0; i < runs; i++) { const t = performance.now(); fn(); b = Math.min(b, performance.now() - t); }
  return b;
}
export async function bestAsync(fn: () => Promise<unknown>, runs = 3): Promise<number> {
  let b = Infinity;
  for (let i = 0; i < runs; i++) { const t = performance.now(); await fn(); b = Math.min(b, performance.now() - t); }
  return b;
}
