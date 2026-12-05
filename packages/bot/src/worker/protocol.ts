import { compile, stateFromJSON, type CompiledRules, type GameStateJSON } from "@rf/engine";
import type { RuleSpec } from "@rf/spec/core";
import { chooseMove, type ChooseOptions } from "../index.js";

// One protocol for the browser Web Worker and Node worker_threads (FR-BOT-8). The spec must already
// be normalized by @rf/spec (05). Stopping: the host sets stopFlag[0] = 1 (SharedArrayBuffer), or
// relies on the node/time budget.
export type BotRequest = {
  type: "choose";
  id: number;
  spec: RuleSpec;
  state: GameStateJSON;
  options: Omit<ChooseOptions, "now" | "signal" | "stopFlag">;
  stopBuffer?: SharedArrayBuffer;
};
export type BotResponse =
  | {
      type: "result";
      id: number;
      move: unknown;
      score: number;
      depth: number;
      nodes: number;
      aborted: boolean;
    }
  | { type: "error"; id: number; message: string };

const cache = new Map<string, CompiledRules>();

/** Pure handler: the worker entry files only wire messages to it and supply a clock. */
export function handleBotRequest(req: BotRequest, now?: () => number): BotResponse {
  try {
    const key = JSON.stringify(req.spec);
    let rules = cache.get(key);
    if (!rules) {
      const c = compile(req.spec);
      if (!c.ok)
        return { type: "error", id: req.id, message: c.errors.map((e) => e.code).join(", ") };
      rules = c.value;
      if (cache.size > 8) cache.clear();
      cache.set(key, rules);
    }
    const r = chooseMove(rules, stateFromJSON(req.state), {
      ...req.options,
      ...(now ? { now } : {}),
      ...(req.stopBuffer ? { stopFlag: new Int32Array(req.stopBuffer) } : {}),
    });
    return {
      type: "result",
      id: req.id,
      move: r.move,
      score: r.score,
      depth: r.depth,
      nodes: r.nodes,
      aborted: r.aborted,
    };
  } catch (e) {
    return { type: "error", id: req.id, message: e instanceof Error ? e.message : String(e) };
  }
}
