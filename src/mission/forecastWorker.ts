// Web Worker entry (M15): runs mission forecasts off the main thread. All logic is in forecastClient.ts.
import { handleForecast, type ForecastReply, type ForecastRequest } from "./forecastClient";

const ctx = self as unknown as { onmessage: ((e: MessageEvent<ForecastRequest>) => void) | null; postMessage: (m: ForecastReply) => void };
ctx.onmessage = (e) => ctx.postMessage(handleForecast(e.data));
