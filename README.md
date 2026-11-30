# RuleForge Chess (Stage 1 prototype)

Describe a chess rule in plain language, get a rulebook, validate it with self-play, and play it.

**Live demo:** [https://claude.ai/artifact/GUjwDVhKQ55wmtatBKR5sC](https://claude.ai/artifact/GUjwDVhKQ55wmtatBKR5sC)

## Files
| File | Purpose |
| --- | --- |
| `index.html`, `style.css` | Page shell and styles (adaptive board looks, light and dark themes) |
| `engine.js` | Deterministic rules engine: spec validation, move generation, rule effects, AI opponent, self-play validation, rulebook generator |
| `presets.js` | 5 ready-made variants and the offline "What if?" mods |
| `app.js` | UI, game flow, AI rule creator (Claude via the artifact `sample` capability), visual editor, Game DNA |
| `test-engine.js` | Node tests for the engine. Run `node test-engine.js` |

## Core idea
The AI never runs code. It writes a JSON rule spec; `engine.js` whitelists, validates and interprets it. Piece movement is built from "atoms" (leap or slide, a vector, a mirror setting, move/capture mode). Special rules (promotion, shapeshift, evolve, respawn), abilities (teleport, undo), board tiles (walls, hazards, portals) and win conditions are typed data.

## Decisions carried over from the planning chat
1. Web app first. 2. Four play modes planned (vs AI, local, online, audience). 3. Natural language and a visual editor edit the same spec.
4. Unrestricted creativity with guardrails. 5. Hybrid: structured spec now, controlled extensions later. 6. Easy / Medium / Hard AI, balanced for speed.
7. Adaptive autonomy: AI asks only when an ambiguity changes gameplay. 8. Combined studio plus balanced homepage. 9. Claude picks the stack; artifact first.
10. Engine first, then product. 11. All five mechanic categories in the architecture. 12. Adaptive visual identity, light and dark. 13. Guest first, Google sign-in later.
14. Community, remix and moderation are long-term.

## Prototype status
Working: rule spec, engine, AI creator with clarifying questions and a repair pass, visual editor, rulebook, self-play validation, classic move-count check (20 / 400 / 8,902), Game DNA with versions and a local library, Human vs AI, two-player.
Not simulated (needs a backend): accounts, online rooms, audience mode, public library, moderation, tournaments.
Known limits: no check enforcement (capture the royal piece), no castling or en passant, the computer does not use abilities yet.
