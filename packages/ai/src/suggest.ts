import { specDiff, type DiffEntry } from "@rf/spec";
import type { RuleSpec } from "@rf/spec/core";
import { SUGGEST_SCHEMA, SuggestOutput } from "./envelope.js";
import { now } from "./http.js";
import { buildSuggest } from "./prompts/build.js";
import { callContext, completeOn, resolveSlots, type Runtime } from "./registry.js";
import type { AISettings } from "./types.js";
import { callRecord, type CallRecord } from "./usage.js";
import { validateSpec } from "./validate.js";

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** RFC 7386 JSON merge patch: objects merge, null deletes, everything else replaces. */
export function mergePatch(target: unknown, patch: unknown): unknown {
  if (!isObj(patch)) return patch;
  const base: Record<string, unknown> = isObj(target) ? target : {};
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(base)) if (!(k in patch)) out[k] = v;
  for (const [k, v] of Object.entries(patch)) if (v !== null) out[k] = mergePatch(base[k], v);
  return out;
}

export interface Suggestion {
  title: string;
  description: string;
  spec: RuleSpec;
  diff: DiffEntry[];
}

/**
 * `suggestMods(spec, n)` (06): n creative modifications, each pre-validated with L0-L2. Mods that
 * fail validation are dropped, so the result may hold fewer than n.
 */
export async function suggestMods(
  rt: Runtime,
  settings: AISettings,
  spec: RuleSpec,
  n: number,
): Promise<{ suggestions: Suggestion[]; dropped: number; calls: CallRecord[] }> {
  const slots = resolveSlots(settings);
  const count = Math.min(Math.max(1, Math.floor(n)), 6);
  const t0 = now(callContext(rt, slots.mode));
  const r = await completeOn(rt, slots.mode, slots.main, {
    ...buildSuggest(spec, count + 1),
    schema: SUGGEST_SCHEMA,
    maxTokens: 32_768,
  });
  const calls = [
    callRecord(
      "suggest",
      slots.main.provider,
      r.model,
      r.usage,
      now(callContext(rt, slots.mode)) - t0,
      slots.main.model,
    ),
  ];
  const parsed = SuggestOutput.safeParse(r.json);
  if (!parsed.success) return { suggestions: [], dropped: 0, calls };
  const suggestions: Suggestion[] = [];
  let dropped = 0;
  for (const m of parsed.data.mods) {
    if (suggestions.length >= count) break;
    const v = validateSpec(mergePatch(spec, m.patch));
    const diff = v.spec ? specDiff(spec, v.spec) : [];
    if (!v.ok || !v.spec || diff.length === 0) {
      dropped++;
      continue;
    }
    suggestions.push({ title: m.title, description: m.description, spec: v.spec, diff });
  }
  return { suggestions, dropped, calls };
}
