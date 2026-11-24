// Web Worker entry (M11): runs the building audit off the main thread. All logic is in auditClient.ts.
import { handleAuditRequest, type AuditRequest, type AuditReply } from "./auditClient";

const ctx = self as unknown as { onmessage: ((e: MessageEvent<AuditRequest>) => void) | null; postMessage: (m: AuditReply) => void };
ctx.onmessage = (e) => ctx.postMessage(handleAuditRequest(e.data));
