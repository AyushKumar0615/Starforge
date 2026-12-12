// Web Worker entry for Design Intelligence: candidate generation and evaluation off the main thread.
import { createDesignHandler, type FromDesignWorker, type ToDesignWorker } from "./protocol";

const ctx = self as unknown as { onmessage: ((e: MessageEvent<ToDesignWorker>) => void) | null; postMessage: (m: FromDesignWorker) => void };
const handle = createDesignHandler(); // the evaluation cache lives as long as this worker
ctx.onmessage = (e) => handle(e.data, (m) => ctx.postMessage(m));
