import type { RuleSpec } from "@rf/spec/core";
import { now } from "./http.js";
import { buildExplain, compactSpec } from "./prompts/build.js";
import { callContext, completeOn, resolveSlots, type Runtime } from "./registry.js";
import type { AISettings } from "./types.js";
import { callRecord, type CallRecord } from "./usage.js";

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/**
 * Read a fragment by path: dotted keys, `[n]` indexes, or `[id=x]` for id-keyed lists
 * (the same path style as specDiff and validation findings).
 */
export function getAtPath(root: unknown, path: string): unknown {
  let cur: unknown = root;
  const re = /([^.[\]]+)|\[(\d+)\]|\[id=([^\]]+)\]/g;
  for (const m of path.matchAll(re)) {
    if (m[1] !== undefined) cur = isObj(cur) ? cur[m[1]] : undefined;
    else if (m[2] !== undefined) cur = Array.isArray(cur) ? cur[Number(m[2])] : undefined;
    else if (m[3] !== undefined)
      cur = Array.isArray(cur) ? cur.find((x) => isObj(x) && x.id === m[3]) : undefined;
    if (cur === undefined) return undefined;
  }
  return cur;
}

const pieceNames = (spec: RuleSpec | null) =>
  Object.fromEntries(Object.entries(spec?.pieces ?? {}).map(([id, p]) => [id, p.name || id]));

async function ask(
  rt: Runtime,
  settings: AISettings,
  prompt: ReturnType<typeof buildExplain>,
): Promise<{ text: string; call: CallRecord }> {
  const slots = resolveSlots(settings);
  const t0 = now(callContext(rt, slots.mode));
  const r = await completeOn(rt, slots.mode, slots.fast, { ...prompt, maxTokens: 2048 });
  return {
    text: r.text.trim(),
    call: callRecord(
      "explain",
      slots.fast.provider,
      r.model,
      r.usage,
      now(callContext(rt, slots.mode)) - t0,
      slots.fast.model,
    ),
  };
}

/** FR-AI-4: explain one rule of a spec in 1-2 plain sentences (Fast slot). */
export async function explainRule(
  rt: Runtime,
  settings: AISettings,
  spec: RuleSpec,
  path: string,
): Promise<{ text: string; call: CallRecord }> {
  const rule = getAtPath(spec, path);
  if (rule === undefined) throw new RangeError(`No rule at path "${path}".`);
  return ask(rt, settings, buildExplain({ rule: { path, value: rule }, pieces: pieceNames(spec) }));
}

/** Answer an "explain" intent from the compile pipeline: a free question about the variant. */
export async function explainText(
  rt: Runtime,
  settings: AISettings,
  spec: RuleSpec | null,
  question: string,
): Promise<{ text: string; call: CallRecord }> {
  return ask(
    rt,
    settings,
    buildExplain({ rule: spec ? compactSpec(spec) : null, pieces: pieceNames(spec), question }),
  );
}
