// Web Worker entry (ORBITAL 2.1, M5): runs the optimizer off the main thread. All logic is in protocol.ts.
import { createHandler, type FromWorker, type ToWorker } from "./protocol";

const ctx = self as unknown as { onmessage: ((e: MessageEvent<ToWorker>) => void) | null; postMessage: (m: FromWorker) => void };
const handle = createHandler(); // the evaluation cache lives as long as this worker
ctx.onmessage = (e) => handle(e.data, (m) => ctx.postMessage(m));
