import { checkL1 } from "../l1.js";
import { balancedCheck, deepCheck, quickCheck, type LevelReport } from "../levels.js";
import type { Finding } from "../findings.js";

// One protocol for the browser Web Worker and Node worker_threads (FR-VAL-11). Abort: the host sets
// stopFlag[0] = 1 on a SharedArrayBuffer; the run stops between plies and reports aborted.
export type ValidationRequest = {
  type: "validate";
  id: number;
  level: "L1" | "L2" | "L3" | "balanced";
  spec: unknown;
  stopBuffer?: SharedArrayBuffer;
};
export type ValidationResponse =
  | {
      type: "result";
      id: number;
      findings: Finding[];
      report?: LevelReport;
      timings?: { l0: number; l1: number };
    }
  | { type: "error"; id: number; message: string };

export function handleValidationRequest(
  req: ValidationRequest,
  now?: () => number,
): ValidationResponse {
  try {
    const l1 = checkL1(req.spec, now);
    if (req.level === "L1" || !l1.rules)
      return { type: "result", id: req.id, findings: l1.findings, timings: l1.timings };
    const stop = req.stopBuffer ? { stopFlag: new Int32Array(req.stopBuffer) } : undefined;
    const opts = { ...(stop ? { stop } : {}), ...(now ? { now } : {}) };
    const report =
      req.level === "L2"
        ? quickCheck(l1.rules, opts)
        : req.level === "L3"
          ? deepCheck(l1.rules, opts)
          : balancedCheck(l1.rules, opts);
    return { type: "result", id: req.id, findings: [...l1.findings, ...report.findings], report };
  } catch (e) {
    return { type: "error", id: req.id, message: e instanceof Error ? e.message : String(e) };
  }
}
