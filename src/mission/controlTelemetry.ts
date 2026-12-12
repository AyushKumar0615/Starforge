import type { Reading } from "../sim/lifeSupport";
import { ASSUMPTIONS } from "../domain/assumptions";

export type TelemetrySample = { t: number; values: Record<string, number | undefined> };
export function seriesOf(samples: TelemetrySample[], key: string) {
  const byTime = new Map<number, number>();
  for (const { t, values } of samples) {
    const value = values[key];
    if (Number.isFinite(t) && value !== undefined && Number.isFinite(value)) byTime.set(t, value);
  }
  return [...byTime].sort(([a], [b]) => a - b).map(([t, value]) => ({ t, value }));
}

export function telemetry(readings: Reading[], lastUpdate: number | null, now: number, running: boolean, staleS = ASSUMPTIONS.control.telemetryStaleS) {
  const keys = ["o2", "co2", "pressure", "temp", "water", "power", "ventilation", "tox"];
  const streams = keys.map((key) => {
    const reading = readings.find((r) => r.key === key && Number.isFinite(r.value));
    return { key, reading, priority: !reading ? "Missing" : reading.status === "unsafe" ? "High" : reading.status === "caution" ? "Elevated" : "Normal" };
  });
  return { streams, available: streams.filter((s) => s.reading).length, missing: streams.filter((s) => !s.reading).length,
    status: lastUpdate === null ? "No samples" : running ? now - lastUpdate > staleS * 1000 ? "Stale" : "Updating" : "Paused" };
}
