# MEMORY.md: project memory

Persistent context for every Claude Code session. Keep it short and current: decisions, status, gotchas. Detail belongs in `specs/`.

## Status
- **Current milestone:** M0 (not started). Next: M0 Foundations → M1 RuleSpec.
- **Stage 1 prototype:** done, demoed at the Ahmedabad Fable 5.2 Build Day (30 Nov 2026). Live: https://claude.ai/artifact/GUjwDVhKQ55wmtatBKR5sC. Code in `/prototype`.
- **Repo:** https://github.com/dhruvladani04/rule-forge-chess (branch `main`).
- **Owner:** Dhruv Ladani (GitHub: dhruvladani04).

## Milestone checklist
- [ ] M0 Foundations
- [ ] M1 RuleSpec
- [ ] M2 Engine
- [ ] M3 Validation + bot
- [ ] M4 AI compiler
- [ ] M5 Web app: play + studio
- [ ] M6 Accounts + persistence
- [ ] M7 Online play
- [ ] M8 3D + polish → R1 public beta
- [ ] M9 Community (R2)
- [ ] M10 Competitive (R3)

## Product decisions (from the planning session)
Source: planning chat https://chatgpt.com/share/6b0d56db-4900-83e8-b681-1ddb7b2a56c5
| # | Area | Decision |
| --- | --- | --- |
| 1 | Platform | Web first |
| 2 | Gameplay | All four modes: vs AI, local, online rooms, audience mode |
| 3 | Rule creation | Natural language + visual rule builder, one shared spec |
| 4 | Creativity | Unrestricted mechanics, with security guardrails |
| 5 | Architecture | Hybrid: structured spec + controlled extensions. Add-on: publish private/unlisted/public, Game DNA, forks |
| 6 | Bot | Easy / Medium / Hard, balanced strength vs speed |
| 7 | AI autonomy | Adaptive: decide trivia, ask on gameplay-changing ambiguity, allow overrides |
| 8 | UX | Combined (AI-first + board-first + studio + community), balanced homepage |
| 9 | Build | Claude has stack autonomy; Stage 1 as Claude artifact |
| 10 | Sequence | Engine first, then full experience; must never feel monotonous |
| 11 | Mechanics | All five categories (movement, transformations, board, timed abilities/events, win conditions) |
| 12 | Visuals | Adaptive visual identity per variant; light and dark |
| 13 | Accounts | Guest + registered; Google login; never lose guest work |
| 14 | Community | Everything incl. collaborative creation; moderation = AI + community reports |
| 15 | Audience | Everyone; first-time experience balanced between creating and playing |
| 16 | Business | Hybrid model (free core, paid extras later); open source later |
| 17 | AI architecture | Hybrid; provider-abstract |
| 18 | Data | Creator owns content; training use opt-in; analytics aggregate |
| 19 | First prototype scope | B (interpreted: complete product experience) |
| 20 | Board flexibility | C (interpreted: any size 3-16, non-rectangular masks, special tiles) |
| 21 | Custom pieces | C (interpreted: AI + visual piece designer with icons) |
| 22 | Multiplayer | C (interpreted: online rooms, server-authoritative, spectators) |
| 23 | Competitive | D (interpreted: ratings, tournaments, challenges, events) |
| 24 | Discovery | D (interpreted: full discovery: rails, search, tags, trending, featured) |
| 25 | Onboarding | D (interpreted: all: tour, presets-first, guided challenges) |
| 26 | Product identity | D (interpreted: community creative platform for chess variants). Note: Dhruv asked for fewer questions |
Interpretations of 19-26 confirmed by Dhruv on 2026-12-01.

## Technical decisions
- ADR-001 rules as data · ADR-002 TS monorepo (Next.js, Postgres, Redis) · ADR-003 server-authoritative multiplayer · ADR-004 model agnostic AI, bring your own key · ADR-005 free-tier hosting (Vercel Hobby, Cloudflare Durable Objects for rooms, Neon, Upstash Redis + QStash, R2).
- AI (2026-12-01): users bring their own API key for any provider, pick a model per slot (Main, Fast, optional Decision), change key/provider/model any time in Settings → AI models. Keys stay in the browser by default or sync encrypted to the account. Dhruv develops with Gemini. Decision slot can use Jev (TypeSafe AI) or Google's Gemini decision model (docs pending, Q12).
- Hosting (2026-12-01): free tiers only until users grow. Fly.io dropped (no free tier for new accounts); realtime on Cloudflare Durable Objects.
- Decision models: Jev (TypeSafe, `POST https://api.typesafe.ai/v1/systemone`) and Gemini Decision 1 (`POST …/v1beta/decisions`) share the System One question shape; used for intent, clarify gate, complexity routing, moderation and mod pick; server-proxy only (06).
- Open source: repo public now; spec + engine MIT, rest AGPL-3.0 (ADR-006).
- Other answers (2026-12-01): name stays RuleForge Chess on a free vercel.app subdomain; English only, i18n-ready; Dhruv moderates with AI auto-hide; bot uses abilities on Medium/Hard only; responsive web + PWA.
- Still open: Q11 platform AI trial, decided before launch from measured cost per rule generation (re-confirmed deferred at kickoff, 2026-12-01).
- Kickoff answers (2026-12-01): Q13 guests can host a room from an unsaved draft as a temporary room spec, with a warning that it is deleted when the room closes; Q14 with several royals, any capturable royal = check; Q15 no bot opponents in online rooms in R1 (Workers Free CPU limit).
- Engine semantics (2026-12-01, kickoff review): `positionKey` (Zobrist, repetition) vs `stateHash` (full-state sha256 digest, parity); 128-bit seeds + salted commit (randomness verifiable, not hidden); ply = one move action, turn = a side's plies, giving check ends the turn; `on_piece_lost` event so hazard deaths respawn; bounded `undoStack`; ability contracts in 05; hop = exactly one screen; validation bots use node budgets, Balanced badge runs in background; ADR-007 engine versioning; FR-SPEC/ENG/VAL/BOT IDs added.
- Win condition (2026-12-01): if the creator explicitly sets how a player wins, use it; otherwise normal checkmate with check enforced. Prototype presets keep their explicit capture-the-king.

## Lessons from the prototype (carry forward)
- Perft 20/400/8,902 was a fast, convincing correctness signal. Keep perft as a CI gate.
- The prototype UI inferred effects by diffing boards. v1 engine must emit typed events instead.
- The prototype bot ignored abilities and check. v1 bot must use abilities (Medium/Hard).
- AI clarifying questions + "Let AI decide" worked well in demos.
- Visual effects per rule (portal swirl, hazard shake, shapeshift sparkle) made variants feel alive; keep a 1:1 event → effect table.
- Feedback (Nookesh Karri, LinkedIn): praised separating rules engine from board; asked whether playtesters found engine mistakes. Track real-user engine bug reports explicitly.

## Change log
- 2026-12-01: Kickoff: slash commands moved to `.claude/commands/`. Q11 kept deferred; answered Q13-Q15; updated specs 02/04/05/08/09/11/12/13/17. Applied spec review findings #2-#17: specs 00/02/03/04/05/07/08/09/10/16, ADR-002/003, new ADR-007, prompts M0-M3; removed email from MEMORY.md (public repo).
- 2026-12-01: Restructured repo: prototype moved to `/prototype`; full specs, CLAUDE.md, MEMORY.md and milestone prompts added.
- 2026-12-01: Answered Q1, Q4, Q6-Q10, Q12 (decision API contracts researched); Q11 deferred until cost is measured. Added ADR-006.
- 2026-12-01: Answered Q2 (BYOK, model agnostic), Q3 (free tiers), Q5 (checkmate default unless creator sets a win). Added ADR-005, revised ADR-002/004, specs 02/03/04/05/06/09/10/11/12/13/16/17 and prompts M0/M4/M5/M6/M7.

## Known issues / risks
- 3D board in the prototype was CSS-only; v1 uses R3F (performance on low-end devices to verify in M8).
- Model quality varies with BYOK; the eval-based compatibility table (06) is how we guide users.
- Workers Free daily request limit includes WebSocket messages; audience mode at scale may need the paid plan.
- Workers Free CPU per invocation (believed ~10 ms, verify in M0) vs server-side `legalMoves` with check enforcement + triggers: benchmark worst case in M2.
