# Contributing to RuleForge Chess

Thanks for helping. This project is built spec-first: the documents in `specs/` describe what the code must do, and a change that disagrees with them updates the spec in the same pull request.

## Licences

- `packages/spec` and `packages/engine` are **MIT**, so anyone can embed the rules format and the engine.
- Everything else is **AGPL-3.0**.
- By contributing you agree that your contribution is released under the licence of the folder you changed.

## Set up

```bash
pnpm install
pnpm dev        # web + realtime
docker compose up -d   # postgres + redis, only needed from M6 on
```

Node 22 and pnpm are required (`packageManager` in `package.json` pins the pnpm version).

## Before you open a pull request

```bash
pnpm lint && pnpm typecheck && pnpm test
```

- Every change comes with tests. Name them after the requirement they cover, for example `FR-ENG-4: hop captures exactly one screen`.
- An engine bug gets a minimal regression test (spec plus moves that reproduced it).
- `packages/engine` stays pure: no I/O, no `Math.random`, no `Date`. Lint enforces this.
- Packages never import apps, and the dependency direction is `spec <- engine <- validation, bot <- apps`. Lint enforces this too.
- UI text goes through `packages/ui/src/strings`, never straight into a component.
- Never commit secrets. `.env.example` lists every variable with an empty value.

## Commits and branches

One branch per milestone (`m2-engine`). Conventional commits: `feat(engine): hop atoms`, `fix(spec): reject duplicate piece ids`.
