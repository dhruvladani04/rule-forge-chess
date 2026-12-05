import { loadPreset, normalize, toJsonSchema } from "@rf/spec";
import { canonicalJSON, specHash, type RuleSpec } from "@rf/spec/core";
import { parseJsonField } from "../envelope.js";
import type { Message } from "../types.js";
import { PROMPTS } from "./generated.js";

/**
 * Prompt builders. Our instructions live in the system text; anything a user wrote (request,
 * current spec, answers) goes into the user message inside tagged data blocks, JSON-encoded with
 * `<`/`>` escaped so it cannot close a tag (13: separate system/data blocks).
 */

export interface BuiltPrompt {
  system: string;
  messages: Message[];
}

/** JSON with `<`, `>` and `&` escaped: still valid JSON, but cannot forge a closing tag. */
export function safeJson(value: unknown): string {
  return JSON.stringify(value)
    .replace(/</g, "\\u003c")
    .replace(/>/g, "\\u003e")
    .replace(/&/g, "\\u0026");
}

export const dataBlock = (tag: string, value: unknown) => `<${tag}>\n${safeJson(value)}\n</${tag}>`;

export const PROMPT_VERSION = `compile.v${PROMPTS.compile.version}+repair.v${PROMPTS.repair.version}+classify.v${PROMPTS.classify.version}`;

// Values the schema fills in by default, by key. Removing them shortens specs a lot; every
// compaction is verified by re-normalizing, so a wrong guess only costs the saving.
const DEFAULTS: Record<string, readonly unknown[]> = {
  symmetry: ["none"],
  mode: ["both"],
  jump: [false],
  pathClear: [false],
  conditions: [[]],
  captureStyle: ["replace"],
  royal: [false],
  tags: [[]],
  language: ["en"],
  if: [[]],
  target: ["empty"],
  pieces: ["*"],
  cooldownTurns: [0],
  consumesTurn: [true],
  owner: ["any"],
  players: [2],
  rules: [[]],
  triggers: [[]],
  abilities: [[]],
  phases: [[]],
  tiles: [[]],
  mustCapture: [false],
  passAllowed: [false],
  movesPerTurn: [1],
  stalemate: ["draw"],
  noMoves: ["draw"],
  uses: [1],
  zone: ["far_rank"],
  theme: ["auto"],
  description: [""],
};

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function stripDefaults(v: unknown, keep: (path: string) => boolean, path = ""): unknown {
  if (Array.isArray(v)) return v.map((x, i) => stripDefaults(x, keep, `${path}[${i}]`));
  if (!isObj(v)) return v;
  const out: Record<string, unknown> = {};
  for (const [k, x] of Object.entries(v)) {
    const p = path ? `${path}.${k}` : k;
    const defaults = DEFAULTS[k];
    const isDefault = defaults?.some((d) => canonicalJSON(d) === canonicalJSON(x)) ?? false;
    if (isDefault && !keep(p)) continue;
    out[k] = stripDefaults(x, keep, p);
  }
  return out;
}

const compactCache = new Map<string, unknown>();

/** A shorter spec that normalizes to exactly the same RuleSpec (fewer prompt and output tokens). */
export function compactSpec(spec: RuleSpec): unknown {
  const key = specHash(spec);
  const hit = compactCache.get(key);
  if (hit !== undefined) return hit;
  const target = canonicalJSON(spec);
  const same = (c: unknown) => {
    const n = normalize(c);
    return !!n.spec && canonicalJSON(n.spec) === target;
  };
  let result: unknown = stripDefaults(spec, () => false);
  if (!same(result)) {
    // Find the removals that change meaning and keep those fields.
    const kept = new Set<string>();
    const all = new Set<string>();
    stripDefaults(spec, (p) => (all.add(p), false));
    for (const p of all) {
      const trial = stripDefaults(spec, (q) => q !== p);
      if (!same(trial)) kept.add(p);
    }
    result = stripDefaults(spec, (p) => kept.has(p));
    if (!same(result)) result = spec;
  }
  if (compactCache.size > 64) compactCache.clear();
  compactCache.set(key, result);
  return result;
}

let schemaText: string | undefined;
function schemaJson(): string {
  if (schemaText === undefined) {
    const s = { ...toJsonSchema() };
    delete s.$schema;
    schemaText = JSON.stringify(s);
  }
  return schemaText;
}

/** The six worked examples (06 §Prompts): classic, camel/teleport, shapeshift/respawn, portals/hazards, phases, territory. */
export const EXAMPLE_PRESETS = [
  "classic",
  "camel_charge",
  "shapeshifters",
  "portal_garden",
  "rule_roulette",
  "king_of_the_hill",
] as const;

let examplesText: string | undefined;
function examples(): string {
  if (examplesText === undefined) {
    examplesText = EXAMPLE_PRESETS.map((id, i) => {
      const spec = loadPreset(id);
      const request =
        id === "classic" ? "Just normal chess, please." : `New variant: ${spec.meta.description}`;
      const result = {
        status: "ok",
        summary: spec.meta.description,
        assumptions: [],
        spec_json: JSON.stringify(compactSpec(spec)),
      };
      return `### Example ${i + 1}: ${spec.meta.name}\nRequest: ${JSON.stringify(request)}\nResult:\n${JSON.stringify(result)}`;
    }).join("\n\n");
  }
  return examplesText;
}

let compileSystemText: string | undefined;
/** Stable for a given prompt version, so provider prompt caching can reuse it. */
export function compileSystem(): string {
  if (compileSystemText === undefined)
    compileSystemText = `${PROMPTS.compile.text}\n\n## RuleSpec JSON Schema\n${schemaJson()}\n\n## Worked examples\n${examples()}`;
  return compileSystemText;
}

export type CompileMode = "new" | "edit" | "mod" | "surprise";

export interface QA {
  id?: string;
  q: string;
  answer: string;
}

export function buildCompile(input: {
  text: string;
  mode: CompileMode;
  current?: RuleSpec | undefined;
  answers?: readonly QA[] | undefined;
  noQuestions?: boolean;
}): BuiltPrompt {
  const parts: string[] = [`<mode>${input.mode}</mode>`];
  if (input.current) parts.push(dataBlock("current_spec", compactSpec(input.current)));
  else parts.push(dataBlock("base_spec", compactSpec(loadPreset("classic"))));
  const text =
    input.text.trim() ||
    (input.mode === "surprise" ? "Surprise me with a fun, playable twist." : "");
  parts.push(dataBlock("user_request", text));
  if (input.answers?.length)
    parts.push(
      dataBlock(
        "answers",
        input.answers.map((a) => ({ question: a.q, answer: a.answer })),
      ),
    );
  if (input.noQuestions) parts.push("<no_questions/>");
  parts.push("Return the JSON result.");
  return { system: compileSystem(), messages: [{ role: "user", content: parts.join("\n") }] };
}

export interface RepairFinding {
  code: string;
  message: string;
  path?: string;
}

/** Repair keeps the compile system text (cache hit) and continues the conversation. */
export function buildRepair(
  compile: BuiltPrompt,
  previousOutput: unknown,
  findings: readonly RepairFinding[],
): BuiltPrompt {
  // The model's previous spec, decoded from spec_json when possible so findings' paths line up.
  let prevSpec: unknown = previousOutput;
  if (isObj(previousOutput)) {
    if ("spec" in previousOutput) prevSpec = previousOutput.spec;
    else if (typeof previousOutput.spec_json === "string") {
      const p = parseJsonField(previousOutput.spec_json);
      prevSpec = p.ok ? p.value : previousOutput.spec_json;
    }
  }
  return {
    system: compile.system,
    messages: [
      ...compile.messages,
      { role: "assistant", content: JSON.stringify(previousOutput) },
      {
        role: "user",
        content: [
          PROMPTS.repair.text,
          dataBlock("findings", findings.slice(0, 20)),
          dataBlock("previous_spec", prevSpec),
          "Return the corrected JSON result.",
        ].join("\n"),
      },
    ],
  };
}

export function buildClassify(text: string, hasCurrent: boolean): BuiltPrompt {
  return {
    system: PROMPTS.classify.text,
    messages: [
      {
        role: "user",
        content: `<has_current_spec>${hasCurrent}</has_current_spec>\n${dataBlock("user_request", text)}`,
      },
    ],
  };
}

export function buildExplain(input: {
  rule: unknown;
  pieces: Record<string, string>;
  question?: string;
}): BuiltPrompt {
  const parts = [dataBlock("rule", input.rule), dataBlock("pieces", input.pieces)];
  if (input.question) parts.push(dataBlock("question", input.question));
  return { system: PROMPTS.explain.text, messages: [{ role: "user", content: parts.join("\n") }] };
}

export function buildSuggest(spec: RuleSpec, count: number): BuiltPrompt {
  return {
    system: `${PROMPTS.suggest.text}\n\n## RuleSpec JSON Schema\n${schemaJson()}`,
    messages: [
      {
        role: "user",
        content: `${dataBlock("current_spec", compactSpec(spec))}\n<count>${count}</count>`,
      },
    ],
  };
}

export function buildModerate(content: string): BuiltPrompt {
  return {
    system: PROMPTS.moderate.text,
    messages: [{ role: "user", content: dataBlock("content", content) }],
  };
}
