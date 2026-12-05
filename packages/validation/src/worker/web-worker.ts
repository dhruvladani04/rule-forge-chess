// Browser Web Worker entry (FR-VAL-11).
import { handleValidationRequest, type ValidationRequest } from "./protocol.js";

interface WorkerScope {
  onmessage: ((e: { data: ValidationRequest }) => void) | null;
  postMessage(msg: unknown): void;
}
declare const self: WorkerScope;
declare const performance: { now(): number };

self.onmessage = (e) => self.postMessage(handleValidationRequest(e.data, () => performance.now()));
