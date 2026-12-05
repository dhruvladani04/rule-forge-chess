#!/usr/bin/env node
// Record live request/response pairs into test/fixtures/recorded/ (16 M4: recorded-fixture tests).
// Keys are scrubbed from everything written; header values are never stored, only header names.
// test/recorded.test.ts replays each file through the same adapter and checks the parsed result.
//
//   pnpm --filter @rf/ai build && node --env-file-if-exists=../../.env scripts/record-fixtures.mjs --model <gemini-model>
//        [--jev-model jev-1.14.0] [--gemini-decision-model gemini-decision-1]
import { mkdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { CLASSIFY_SCHEMA } from "../dist/envelope.js";
import { DECISION_PROVIDERS, PROVIDERS, callContext, scrub } from "../dist/index.js";
import { buildClassify } from "../dist/prompts/build.js";

const { values: a } = parseArgs({
  options: {
    model: { type: "string" },
    "jev-model": { type: "string", default: "jev-1.14.0" },
    "gemini-decision-model": { type: "string", default: "gemini-decision-1" },
  },
});

const OUT = new URL("../test/fixtures/recorded/", import.meta.url);
mkdirSync(OUT, { recursive: true });
const keys = [process.env.GEMINI_API_KEY, process.env.TYPESAFE_API_KEY].filter(Boolean);
const clean = (v) => JSON.parse(scrub(JSON.stringify(v), keys));
const recordedAt = new Date().toISOString().slice(0, 10);

function recorder() {
  const exchanges = [];
  const fetch = async (input, init = {}) => {
    const res = await globalThis.fetch(input, init);
    const text = await res.text();
    let body;
    try {
      body = JSON.parse(text);
    } catch {
      body = text;
    }
    const headerNames = [];
    new Headers(init.headers).forEach((_v, k) => headerNames.push(k));
    exchanges.push({
      request: {
        url: String(input),
        method: init.method ?? "GET",
        headerNames: headerNames.sort(),
        body: typeof init.body === "string" ? JSON.parse(init.body) : undefined,
      },
      response: {
        status: res.status,
        ...(res.headers.get("retry-after")
          ? { headers: { "retry-after": res.headers.get("retry-after") } }
          : {}),
        body,
      },
    });
    return new Response(text, { status: res.status, headers: res.headers });
  };
  return { fetch, exchanges };
}

async function record(name, { provider, call, args, key }) {
  const rec = recorder();
  const ctx = callContext({ fetch: rec.fetch, retries: 0, timeoutMs: 120_000 }, "proxy");
  const adapter = PROVIDERS[provider] ?? DECISION_PROVIDERS[provider];
  let result;
  let error;
  try {
    result = await adapter[call](...args, key, ctx);
  } catch (e) {
    error = { kind: e?.kind ?? "exception", status: e?.status ?? null };
  }
  const file = {
    source: `Recorded live on ${recordedAt} by scripts/record-fixtures.mjs; keys scrubbed, header values not stored.`,
    provider,
    call,
    args,
    exchanges: rec.exchanges,
    ...(error ? { error } : { result }),
  };
  writeFileSync(new URL(`${name}.json`, OUT), JSON.stringify(clean(file), null, 2) + "\n");
  console.log(
    `${name}: ${error ? `error ${error.kind}` : "ok"} (${rec.exchanges.length} exchange(s))`,
  );
}

const classifyPrompt = buildClassify("Knights should move like camels, a (1,3) leap.", true);
const decisionReq = (model) => ({
  model,
  input: "Player request to a chess-variant editor: Knights should move like camels, a (1,3) leap.",
  questions: {
    intent: {
      type: "choice",
      instructions: "What does the player want?",
      criteria: {
        edit: "Change the current variant",
        explain: "Explain a rule",
        off_topic: "Not about chess rules",
      },
    },
    ambiguous: { type: "noul", instructions: "Is the request missing a gameplay-changing detail?" },
    complexity: {
      type: "score",
      instructions: "How much of the rules does this change?",
      criteria: [
        "one simple edit",
        "several rules or a new piece",
        "a new mechanic or whole variant",
      ],
    },
  },
});

const gem = process.env.GEMINI_API_KEY;
if (gem) {
  if (!a.model) {
    console.error(
      "--model <gemini model id> is required (pnpm --filter @rf/ai eval:ai --list-models).",
    );
    process.exit(2);
  }
  await record("gemini-list-models", {
    provider: "gemini",
    call: "listModels",
    args: [],
    key: gem,
  });
  await record("gemini-complete-classify", {
    provider: "gemini",
    call: "complete",
    args: [{ model: a.model, ...classifyPrompt, schema: CLASSIFY_SCHEMA, maxTokens: 2048 }],
    key: gem,
  });
  await record("gemini-auth-error", {
    provider: "gemini",
    call: "listModels",
    args: [],
    key: "AIzaSyInvalidKeyForFixtureRecording00000",
  });
  await record("gemini-model-not-found", {
    provider: "gemini",
    call: "complete",
    args: [
      {
        model: "gemini-does-not-exist-9",
        ...classifyPrompt,
        schema: CLASSIFY_SCHEMA,
        maxTokens: 256,
      },
    ],
    key: gem,
  });
  await record("gemini-decision", {
    provider: "gemini_decision",
    call: "decide",
    args: [decisionReq(a["gemini-decision-model"])],
    key: gem,
  });
} else console.log("GEMINI_API_KEY not set: skipping Gemini and Gemini decision fixtures.");

const jev = process.env.TYPESAFE_API_KEY;
if (jev) {
  await record("jev-decide", {
    provider: "jev",
    call: "decide",
    args: [decisionReq(a["jev-model"])],
    key: jev,
  });
  await record("jev-auth-error", {
    provider: "jev",
    call: "decide",
    args: [decisionReq(a["jev-model"])],
    key: "ts_invalid_key_for_fixture_recording",
  });
} else console.log("TYPESAFE_API_KEY not set: skipping Jev fixtures.");
