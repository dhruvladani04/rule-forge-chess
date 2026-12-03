# CLAUDE.md: how to work in this repo

RuleForge Chess: describe a chess rule in plain English, get a validated, playable variant; play solo, local, online or with an audience; share and remix. This repo is built **spec-first**.

## Read before any task
1. `MEMORY.md`: decisions, current milestone, what changed recently, known issues. Always read it fully.
2. `specs/00-INDEX.md`, then only the specs the task touches.
3. The milestone prompt in `prompts/` if you were given one.

## Golden rules
1. **Specs are the source of truth.** If code must differ from a spec, update the spec first (or stop and ask), then code. Never silently diverge.
2. **The AI invents, the engine decides.** No LLM output is ever executed as code. Models produce RuleSpec JSON only (ADR-001).
3. **Engine purity.** `packages/engine` has zero runtime deps, no I/O, no `Math.random`/`Date`; randomness only via the seeded RNG in state. Breaking this breaks multiplayer (NFR-6).
4. **Server is the referee** for multiplayer (ADR-003): the room's Durable Object runs the engine.
5. **Tests with every change.** Reference requirement IDs in test names (`FR-ENG-4: hop captures exactly one screen`). Engine bugs get a minimal regression test.
6. **Small, reviewable steps.** Plan → confirm with the user if scope is unclear → implement → run `pnpm lint typecheck test` → update `MEMORY.md`.
7. **Never fake features.** If something is not built, the UI says so.
8. **Model agnostic AI, bring your own key.** Never hard-code a provider or model in product code; go through `@rf/ai` adapters and the user's settings. Never log, return or commit API keys (13).
9. **Free tiers only** until told otherwise (ADR-005). Before adding a service, check it has a free tier that fits and note its limits in `docs/free-tier-limits.md`.
10. **Ask, don't guess, for product decisions.** Check `specs/17-open-questions.md`; use the listed default only if the user isn't available, and log it.

## Commands
```bash
pnpm i                 # install
pnpm dev               # web + realtime + worker (turbo)
pnpm test              # all unit/property tests
pnpm test --filter @rf/engine
pnpm lint && pnpm typecheck
pnpm e2e               # Playwright (needs dev server)
docker compose up -d   # postgres + redis for local dev
pnpm db:migrate        # drizzle migrations
```
(These exist from M0 onwards. Until then the repo only has specs, prompts and `/prototype`.)

## Layout
See `specs/03-architecture.md` §Monorepo layout. Dependency direction: `spec ← engine ← validation, bot ← apps`. Packages never import apps.

## Code style
TypeScript strict, ESM, named exports, no `any` (use `unknown` + Zod). Functions small and pure where possible. Zod at every boundary (HTTP, socket, LLM output, storage reads). UI text in a strings module (i18n-ready). Comments explain why, not what.

## Prototype
`/prototype` is the Stage 1 Claude artifact (live: https://claude.ai/artifact/GUjwDVhKQ55wmtatBKR5sC). Use it as behavioural reference (engine semantics, UX feel). Do not import from it; port and improve.

## When you finish a task
Update `MEMORY.md`: tick the milestone checklist, add a dated line to the change log, record any decision or deviation, and list open issues. Use the `/update-memory` command.

## Git
Branch per milestone (`m2-engine`). Conventional commits (`feat(engine): hop atoms`). Commit only when the user asks. Never commit secrets; `.env.example` lists variables.
