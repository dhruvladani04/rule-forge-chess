#!/usr/bin/env node
// Eval runner CLI (06 §Evaluation suite). Needs a build (`tsc -b`, done by `pnpm eval:ai`).
//
//   pnpm --filter @rf/ai eval:ai --provider gemini --model gemini-3.8-flash
//        [--fast-model <id>] [--decision jev:<model>] [--sample 20 | --ids e01,e02 | --limit N]
//        [--concurrency 4] [--max-cost 10] [--list-models]
//
// Keys come from the environment (root .env) and are never printed:
//   GEMINI_API_KEY, ANTHROPIC_API_KEY, OPENAI_API_KEY, OPENROUTER_API_KEY,
//   OPENAI_COMPATIBLE_API_KEY (+ --base-url), TYPESAFE_API_KEY (jev decision slot).
//
// A full run writes evals/results/<provider>-<model>.json and regenerates evals/compatibility.md and
// src/compat.generated.ts. Partial runs (--sample/--ids/--limit) write evals/results/partial/ and leave
// the table alone. The run stops early if the projected cost passes --max-cost (default $10).
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { CASES } from "../evals/cases.mjs";
import { PROMPT_VERSION, PROVIDERS, callContext, scrub } from "../dist/index.js";
import {
  renderCompatTs,
  renderCompatibilityMd,
  runSuite,
  sampleCases,
  summarize,
} from "../dist/eval/harness.js";
import { assertPublicUrl } from "../dist/server/ssrf.js";

const KEY_ENV = {
  gemini: "GEMINI_API_KEY",
  anthropic: "ANTHROPIC_API_KEY",
  openai: "OPENAI_API_KEY",
  openrouter: "OPENROUTER_API_KEY",
  openai_compatible: "OPENAI_COMPATIBLE_API_KEY",
  jev: "TYPESAFE_API_KEY",
  gemini_decision: "GEMINI_API_KEY",
};

const { values: a } = parseArgs({
  options: {
    provider: { type: "string", default: "gemini" },
    model: { type: "string" },
    "fast-model": { type: "string" },
    "base-url": { type: "string" },
    decision: { type: "string" },
    sample: { type: "string" },
    ids: { type: "string" },
    limit: { type: "string" },
    concurrency: { type: "string", default: "4" },
    "max-cost": { type: "string", default: "10" },
    "list-models": { type: "boolean", default: false },
  },
});

const ROOT = new URL("../", import.meta.url);
const keyFor = (id) => {
  const name = KEY_ENV[id];
  const v = name ? process.env[name] : undefined;
  if (!v) {
    console.error(
      `Missing ${name ?? `key for ${id}`} in the root .env (the value is never printed).`,
    );
    process.exit(2);
  }
  return v;
};
const keys = [];
const say = (s) => console.log(scrub(String(s), keys));

const provider = a.provider;
if (!PROVIDERS[provider]) {
  console.error(`Unknown provider ${provider}. One of: ${Object.keys(PROVIDERS).join(", ")}`);
  process.exit(2);
}
const key = keyFor(provider);
keys.push(key);
const runtime = {
  fetch: globalThis.fetch,
  urlGuard: assertPublicUrl,
  retries: 4,
  timeoutMs: 240_000,
};

if (a["list-models"]) {
  const models = await PROVIDERS[provider].listModels(
    key,
    callContext(runtime, "proxy", a["base-url"]),
  );
  for (const m of models) {
    const price = m.costPer1M
      ? `  in $${m.costPer1M.in}/M out $${m.costPer1M.out}/M`
      : "  price unknown";
    say(`${m.id}${price}${m.contextWindow ? `  ctx ${m.contextWindow}` : ""}`);
  }
  process.exit(0);
}
if (!a.model) {
  console.error("--model is required (use --list-models to see what your key can use).");
  process.exit(2);
}

const slot = (model) => ({
  provider,
  model,
  key,
  ...(a["base-url"] ? { baseUrl: a["base-url"] } : {}),
});
const settings = { main: slot(a.model), mode: "proxy" };
if (a["fast-model"]) settings.fast = slot(a["fast-model"]);
if (a.decision) {
  const [dp, ...rest] = a.decision.split(":");
  const dk = keyFor(dp);
  keys.push(dk);
  settings.decision = { provider: dp, model: rest.join(":"), key: dk };
}

let cases = CASES;
if (a.ids) {
  const want = new Set(a.ids.split(","));
  cases = CASES.filter((c) => want.has(c.id));
} else if (a.sample) cases = sampleCases(CASES, Number(a.sample));
else if (a.limit) cases = CASES.slice(0, Number(a.limit));

const maxCost = Number(a["max-cost"]);
let spent = 0;
let unknownCost = false;
let stopped = false;
const started = Date.now();
say(
  `Running ${cases.length} case(s) on ${provider}:${a.model} (prompts ${PROMPT_VERSION}, concurrency ${a.concurrency})`,
);

const outcomes = await runSuite(
  cases,
  { settings, runtime },
  {
    concurrency: Number(a.concurrency),
    shouldStop: () => stopped,
    onCase: (o, done) => {
      if (o.costUsd === null) unknownCost = true;
      else spent += o.costUsd;
      const mark =
        o.status === "error"
          ? `ERROR ${o.error?.kind}`
          : o.afterRepairValid
            ? o.firstTryValid
              ? "ok"
              : "ok after repair"
            : `FAIL ${o.status}`;
      const props = o.propsTotal ? ` props ${o.propsPassed}/${o.propsTotal}` : "";
      say(
        `[${done}/${cases.length}] ${o.id} ${mark}${props}${o.clarified ? " (clarified)" : ""} ${(o.ms / 1000).toFixed(1)}s ${o.costUsd === null ? "" : `$${o.costUsd.toFixed(4)}`}`,
      );
      if (o.error) say(`    ${o.error.message}`);
      const projected = (spent / done) * cases.length;
      if (!stopped && done >= 5 && projected > maxCost) {
        stopped = true;
        say(
          `Stopping: projected cost $${projected.toFixed(2)} is above --max-cost $${maxCost}. Re-run with a higher --max-cost to continue.`,
        );
      }
      if (!stopped && o.error && ["auth", "quota", "model_not_found"].includes(o.error.kind)) {
        stopped = true;
        say(`Stopping: ${o.error.kind} errors will not recover.`);
      }
    },
  },
);

const runAt = new Date().toISOString();
const summary = summarize(outcomes, {
  provider,
  model: a.model,
  runAt,
  promptVersion: PROMPT_VERSION,
  suiteSize: CASES.length,
});
const safeName = `${provider}-${a.model}`.replace(/[^a-zA-Z0-9._-]+/g, "_");
const full = summary.full && !stopped;
const dir = new URL(full ? "evals/results/" : "evals/results/partial/", ROOT);
mkdirSync(dir, { recursive: true });
const file = new URL(
  full ? `${safeName}.json` : `${safeName}-${runAt.replace(/[:.]/g, "-")}.json`,
  dir,
);
writeFileSync(
  file,
  scrub(
    JSON.stringify(
      {
        summary,
        settings: { main: a.model, fast: a["fast-model"] ?? null, decision: a.decision ?? null },
        outcomes,
      },
      null,
      2,
    ),
    keys,
  ) + "\n",
);

if (full) {
  const resultsDir = new URL("evals/results/", ROOT);
  const all = readdirSync(resultsDir)
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(readFileSync(new URL(f, resultsDir), "utf8")).summary);
  writeFileSync(new URL("evals/compatibility.md", ROOT), renderCompatibilityMd(all));
  writeFileSync(new URL("src/compat.generated.ts", ROOT), renderCompatTs(all));
}

const p = (x) => `${(x * 100).toFixed(1)}%`;
say("");
say(
  `Cases ${summary.cases}${stopped ? " (stopped early)" : ""}  first try ${p(summary.firstTryValid)}  after repair ${p(summary.afterRepairValid)}  properties ${p(summary.propertyPassRate)}  label ${summary.label}`,
);
say(
  `Rejects correct ${p(summary.rejectAccuracy)}  clarified ${summary.clarified}  errors ${summary.errors}  avg repairs ${summary.avgRepairs}`,
);
for (const [cat, b] of Object.entries(summary.byCategory))
  say(
    `  ${cat.padEnd(10)} ${b.cases} cases  first ${b.firstTryValid}  after ${b.afterRepairValid}`,
  );
const c = summary.costUsd.perCase;
say(
  `Cost ${unknownCost ? "n/a (price unknown for some calls)" : `total $${spent.toFixed(4)}`}${c ? `  per case min $${c.min.toFixed(4)} median $${c.median.toFixed(4)} p95 $${c.p95.toFixed(4)}` : ""}`,
);
for (const [k, s] of Object.entries(summary.costUsd.byComplexity))
  if (s) say(`  complexity ${k}: median $${s.median.toFixed(4)} p95 $${s.p95.toFixed(4)}`);
const l = summary.latencyMs;
if (l)
  say(
    `Latency median ${(l.median / 1000).toFixed(1)}s p95 ${(l.p95 / 1000).toFixed(1)}s  wall ${((Date.now() - started) / 1000).toFixed(0)}s`,
  );
say(
  `Wrote ${file.pathname.replace(/^\/([A-Za-z]:)/, "$1")}${full ? " and regenerated compatibility.md + compat.generated.ts" : ""}`,
);
