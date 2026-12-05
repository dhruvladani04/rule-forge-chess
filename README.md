# RuleForge Chess

Describe a chess rule in plain English, and RuleForge turns it into a tested, playable variant in seconds. Play it against the computer, a friend or a live audience, then share it and let others remix it.

**Live prototype:** [https://claude.ai/artifact/GUjwDVhKQ55wmtatBKR5sC](https://claude.ai/artifact/GUjwDVhKQ55wmtatBKR5sC)

## Status

- **Stage 1 (done):** a Claude artifact prototype, built at the Claude Community Fable 5.2 Build Day, Ahmedabad (30 Nov 2026). Code in [`prototype/`](prototype/).
- **Stage 2 (in progress):** the full web platform, built spec-first with Claude Code. Progress is tracked in [`MEMORY.md`](MEMORY.md).
  - Done: M0 monorepo, M1 rule spec, M2 rules engine, M3 validation + bot, **M4 AI rule compiler**.
  - Next: M5 web app (play + studio).

## How the repo is organised

| Path                                   | What                                                                                                                                       |
| -------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| [`specs/`](specs/00-INDEX.md)          | Product and technical specifications (source of truth) and ADRs                                                                            |
| [`prompts/`](prompts/00-how-to-use.md) | Claude Code prompts: kickoff plus one per milestone (M0 to M10)                                                                            |
| [`CLAUDE.md`](CLAUDE.md)               | Working rules for Claude Code in this repo                                                                                                 |
| [`MEMORY.md`](MEMORY.md)               | Decisions, current status, change log                                                                                                      |
| `claude-commands/`                     | Slash commands (`/implement-milestone`, `/update-memory`, `/spec-check`, `/new-adr`); the kickoff prompt moves them to `.claude/commands/` |
| [`prototype/`](prototype/)             | Stage 1 artifact source (engine, presets, UI, tests)                                                                                       |

## Core idea

The AI invents rules; a deterministic engine decides what is legal. Models only ever produce a JSON rule spec, which is validated and then interpreted. No AI-generated code runs ([ADR-001](specs/adr/ADR-001-rules-as-data.md)).

## AI rule compiler (M4)

[`packages/ai`](packages/ai/) turns a plain-English request into a validated RuleSpec. It works with any model provider using **your own API key** (Gemini, Anthropic, OpenAI, OpenRouter or any OpenAI-compatible endpoint), runs in the browser or on the server, and never executes model output: every spec goes through the schema, the engine and a quick test game before it is accepted.

Pipeline: guard → classify intent → compile → ask at most 3 questions when the request is really ambiguous → validate → repair (up to 2 rounds).

### Eval results

150 requests through the whole pipeline: 40 simple edits, 40 new variants, 30 new mechanics, 15 ambiguous requests, 10 off-topic or prompt-injection attempts, 15 edits that must leave everything else unchanged. Run on 2026-12-05 with prompts `compile.v2 + repair.v2 + classify.v1`.

| Model                                | Valid first try | Valid after repair | Property checks | Rejects correct | Median cost | p95 cost | Median latency |
| ------------------------------------ | --------------- | ------------------ | --------------- | --------------- | ----------- | -------- | -------------- |
| `gemini-3.8-flash` (**recommended**) | **98.7%**       | **100%**           | 99.6%           | 100%            | $0.0165     | $0.032   | 16.6 s         |

Targets: ≥ 85% valid first try and ≥ 97% after repair. Repairs were needed on 2 of 150 requests; 11 requests asked clarifying questions (the eval answers with each question's default). The whole run cost $2.53.

Cost per request by complexity (median / p95): simple edit $0.015 / $0.020 · several rules or a new piece $0.016 / $0.021 · new mechanic or whole variant $0.018 / $0.036.

20-request smoke test used to choose the model:

| Model                    | Valid first try | Valid after repair | Median cost | Median latency |
| ------------------------ | --------------- | ------------------ | ----------- | -------------- |
| `gemini-3.8-flash`       | 100%            | 100%               | $0.017      | 12.7 s         |
| `gemini-3.1-pro-preview` | 95%             | 100%               | $0.057      | 18.0 s         |

Decision models (optional, server only) for intent, moderation and the clarify gate, on 25 labelled prompts:

| Model                                 | Intent | Moderation | Median latency |
| ------------------------------------- | ------ | ---------- | -------------- |
| Gemini Decision (`gemini-decision-1`) | 100%   | 100%       | 0.49 s         |
| Jev (`jev-1.14.0`, TypeSafe)          | 100%   | 100%       | 2.0 s          |

Full table: [`packages/ai/evals/compatibility.md`](packages/ai/evals/compatibility.md). Raw per-request results: [`packages/ai/evals/results/`](packages/ai/evals/results/). How to run the eval with your own key: [`packages/ai/README.md`](packages/ai/README.md).

## Running the prototype

Open `prototype/index.html` through any static server (`npx serve prototype`), or use the live link. Engine tests: `node prototype/test-engine.js`.

## Developing Stage 2

Needs Node 22 and pnpm 12.

```bash
pnpm install
pnpm dev                          # web (localhost:3000) + realtime (localhost:8787)
pnpm lint && pnpm typecheck && pnpm test
pnpm build
```

Layout: `apps/web` (Next.js), `apps/realtime` (Cloudflare Worker + Durable Objects), `packages/*` (`@rf/spec`, `@rf/engine`, ...). Free-tier limits that shape the design: [`docs/free-tier-limits.md`](docs/free-tier-limits.md). Contributing: [`CONTRIBUTING.md`](CONTRIBUTING.md).

## Building Stage 2

See [`prompts/00-how-to-use.md`](prompts/00-how-to-use.md). Start with `prompts/01-kickoff.md` in Claude Code.

## License

`packages/spec` and `packages/engine`: MIT. Everything else: AGPL-3.0-only. See [ADR-006](specs/adr/ADR-006-open-source-licensing.md).

## Author

Dhruv Ladani · [GitHub](https://github.com/dhruvladani04) · [LinkedIn](https://linkedin.com/in/dhruv-ladani-a65578252/)
