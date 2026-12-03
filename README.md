# RuleForge Chess

Describe a chess rule in plain English, and RuleForge turns it into a tested, playable variant in seconds. Play it against the computer, a friend or a live audience, then share it and let others remix it.

**Live prototype:** [https://claude.ai/artifact/GUjwDVhKQ55wmtatBKR5sC](https://claude.ai/artifact/GUjwDVhKQ55wmtatBKR5sC)

## Status

- **Stage 1 (done):** a Claude artifact prototype, built at the Claude Community Fable 5.2 Build Day, Ahmedabad (30 Nov 2026). Code in [`prototype/`](prototype/).
- **Stage 2 (in progress):** the full web platform, built spec-first with Claude Code. Progress is tracked in [`MEMORY.md`](MEMORY.md).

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
