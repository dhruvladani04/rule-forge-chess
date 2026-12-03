import type { RuleSpecInput } from "../schema/ruleSpec.js";
import { STANDARD_PIECES, classic } from "./classic.js";

// The three new homepage presets (16 M1): phases, territory win, merge effects.

/** Rule Roulette: every 6 plies the rules swap between a base phase and a "wild" phase. */
export function ruleRoulette() {
  const base = classic();
  return {
    ...base,
    meta: {
      name: "Rule Roulette",
      description:
        "Every 6 plies the rules flip: in the wild phase knights also leap like camels and bishops jump.",
      tags: ["phases", "chaotic"],
      theme: "experimental",
    },
    triggers: [
      {
        id: "to_wild",
        label: "Wild rules begin",
        on: { every_plies: 12, offset: 6 },
        do: [
          { swap_rule_phase: { phase: "wild" } },
          {
            message: { text: "Wild rules: knights also leap (1,3) and bishops jump over pieces." },
          },
        ],
      },
      {
        id: "to_base",
        label: "Normal rules return",
        on: { every_plies: 12, offset: 0 },
        do: [
          { swap_rule_phase: { phase: "base" } },
          { message: { text: "Normal rules are back." } },
        ],
      },
    ],
    phases: [
      { id: "base" },
      {
        id: "wild",
        pieces: {
          N: {
            ...STANDARD_PIECES.N,
            moves: [...STANDARD_PIECES.N.moves, { kind: "leap", vector: [1, 3], symmetry: "all" }],
          },
          B: {
            ...STANDARD_PIECES.B,
            moves: [{ kind: "slide", vector: [1, 1], symmetry: "all", jump: true }],
          },
        },
      },
    ],
  } satisfies RuleSpecInput;
}

/** King of the Hill: checkmate, or hold the four centre squares (territory win). */
export function kingOfTheHill() {
  const base = classic();
  return {
    ...base,
    meta: {
      name: "King of the Hill",
      description:
        "Win by checkmate, or by getting your king onto the centre hill (d4, e4, d5, e5).",
      tags: ["territory", "classic"],
      theme: "competitive",
    },
    // An explicit win list turns off the check default, so check stays explicit in base.rules.
    win: [
      { checkmate: true },
      { control: { squares: ["d4", "e4", "d5", "e5"], piece: "K", turns: 1 } },
    ],
  } satisfies RuleSpecInput;
}

/** Merge Masters: a knight and a bishop that end up adjacent fuse into an Archbishop. */
export function mergeMasters() {
  const base = classic();
  return {
    ...base,
    meta: {
      name: "Merge Masters",
      description:
        "Move a knight or bishop next to a friendly partner and they fuse into an Archbishop.",
      tags: ["merge", "transformation"],
      theme: "fantasy",
    },
    pieces: {
      ...STANDARD_PIECES,
      A: {
        name: "Archbishop",
        symbol: "A",
        value: 7,
        moves: [
          { kind: "leap", vector: [1, 2], symmetry: "all" },
          { kind: "slide", vector: [1, 1], symmetry: "all" },
        ],
      },
    },
    rules: [
      { type: "promotion", pieces: ["P"], to: ["Q", "A", "R", "B", "N"] },
      { type: "check", enforce: true },
      { type: "castling", royal: "K", partner: "R" },
      { type: "en_passant", pieces: ["P"] },
    ],
    triggers: [
      {
        id: "merge_knight",
        label: "Knight fuses with an adjacent bishop",
        on: { on_move: { piece: "N" } },
        do: [{ merge: { a: "N", b: "B", into: "A" } }],
      },
      {
        id: "merge_bishop",
        label: "Bishop fuses with an adjacent knight",
        on: { on_move: { piece: "B" } },
        do: [{ merge: { a: "B", b: "N", into: "A" } }],
      },
      {
        id: "white_archbishop",
        label: "White forges an Archbishop",
        on: { on_piece_count: { side: "white", piece: "A", gte: 1 } },
        do: [{ message: { text: "White has forged an Archbishop!" } }],
        limit: { perGame: 1 },
      },
      {
        id: "black_archbishop",
        label: "Black forges an Archbishop",
        on: { on_piece_count: { side: "black", piece: "A", gte: 1 } },
        do: [{ message: { text: "Black has forged an Archbishop!" } }],
        limit: { perGame: 1 },
      },
    ],
  } satisfies RuleSpecInput;
}
