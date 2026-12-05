# @rf/ai

The AI rule compiler for RuleForge Chess: plain English in, a validated RuleSpec out. AGPL-3.0-only.

- **Bring your own key, any provider.** Adapters for Gemini, Anthropic, OpenAI, OpenRouter and any OpenAI-compatible endpoint, all on plain `fetch` (no vendor SDKs). Each user picks a model per slot: Main (compile, repair, suggest), Fast (classify, explain) and an optional Decision model (Jev or Gemini Decision, server only).
- **Isomorphic.** The same code runs in the browser (the key stays on the device) and on the server (proxy mode). Node built-ins are only allowed in `@rf/ai/server` (SSRF guard for custom endpoints); lint enforces it.
- **The AI invents, the engine decides.** Models return JSON only. Every spec goes through Zod, the engine compiler and an L2 quick check; failures are sent back to the model as structured findings for up to 2 repair rounds.

## Use

```ts
import { compileRules } from "@rf/ai";

const run = compileRules(
  { text: "Knights move like camels: a (1,3) leap", mode: "edit", current: spec },
  {
    settings: { main: { provider: "gemini", model: "gemini-3.8-flash", key }, mode: "browser" },
    actor: userId,
    runtime: { fetch },
  },
);
for await (const p of run) console.log(p.stage); // guard, classify, compile, validate, ...
const result = await run; // ok | clarify | reject | answer | failed
```

Also exported: `explainRule`, `suggestMods`, the decision tasks (`preflight`, `moderate`, `pickMod`), caches (memory, IndexedDB, Upstash REST), quota and rate-limit helpers, the model catalog with dated prices, and `COMPATIBILITY` (the eval table below).

## Eval results

| Model              | Valid first try | Valid after repair | Property checks | Median cost | p95 cost |
| ------------------ | --------------- | ------------------ | --------------- | ----------- | -------- |
| `gemini-3.8-flash` | 98.7%           | 100%               | 99.6%           | $0.0165     | $0.032   |

150 requests through the full pipeline, 2026-12-05. Details: [`evals/compatibility.md`](evals/compatibility.md) and the root [README](../../README.md#ai-rule-compiler-m4).

## Scripts

Keys are read from the root `.env` (gitignored) and are never printed or written to results.

```bash
pnpm --filter @rf/ai test             # offline: fixtures + recorded live responses
pnpm --filter @rf/ai gen:prompts      # after editing prompts/*.md (bump the version header)

# Live, needs GEMINI_API_KEY (and TYPESAFE_API_KEY for Jev) in the root .env:
pnpm --filter @rf/ai eval:ai --list-models
pnpm --filter @rf/ai eval:ai --model gemini-3.8-flash --sample 20      # smoke, keeps the category mix
pnpm --filter @rf/ai eval:ai --model gemini-3.8-flash                  # full 150 cases
node --env-file=../../.env scripts/decision-smoke.mjs --decision jev:jev-1.14.0 --fast-model gemini-3.8-flash
node --env-file=../../.env scripts/record-fixtures.mjs --model gemini-3.8-flash
```

The eval stops by itself when its projected cost passes `--max-cost` (default $10). A full run writes `evals/results/<provider>-<model>.json` and regenerates `evals/compatibility.md` and `src/compat.generated.ts`; partial runs go to `evals/results/partial/`.

Other providers: `--provider anthropic|openai|openrouter|openai_compatible` with `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `OPENROUTER_API_KEY` or `OPENAI_COMPATIBLE_API_KEY` (plus `--base-url`).

## Layout

| Path                            | What                                                                |
| ------------------------------- | ------------------------------------------------------------------- |
| `src/compile.ts`                | `compileRules` pipeline                                             |
| `src/providers/`                | LLM adapters and the capability probe                               |
| `src/decision/`                 | Jev and Gemini Decision adapters, decision tasks and thresholds     |
| `prompts/*.md`                  | Versioned prompts, compiled into `src/prompts/generated.ts`         |
| `src/envelope.ts`               | Provider-level output schemas (open objects travel as JSON strings) |
| `src/evalProps.ts`, `src/eval/` | Eval property checks and runner                                     |
| `evals/cases.mjs`               | The 150 eval cases                                                  |
| `test/fixtures/recorded/`       | Live responses (keys scrubbed), replayed offline                    |
