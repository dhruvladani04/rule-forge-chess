// Node worker_threads entry (FR-VAL-11), also used by the server spot check.
import { parentPort } from "node:worker_threads";
import { handleValidationRequest, type ValidationRequest } from "./protocol.js";

parentPort?.on("message", (req: ValidationRequest) => {
  parentPort?.postMessage(handleValidationRequest(req, () => performance.now()));
});
