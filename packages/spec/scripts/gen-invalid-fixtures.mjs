// Regenerates fixtures/invalid/*.json: one case per limit (04 §Limits) and per reference error.
// Run: node scripts/gen-invalid-fixtures.mjs. Each file: { description, expect: [{code, path}], spec }.
import { mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

const dir = fileURLToPath(new URL("../fixtures/invalid/", import.meta.url));
const clone = (o) => JSON.parse(JSON.stringify(o));

// A tiny valid spec every case mutates: 5×5, king + rook each.
const BASE = {
  specVersion: 1,
  meta: { name: "Fixture base" },
  board: { width: 5, height: 5 },
  pieces: {
    K: { name: "King", royal: true, moves: [{ kind: "leap", vector: [1, 0], symmetry: "all" }] },
    R: { name: "Rook", moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] },
  },
  setup: { placement: ["k...r", ".....", ".....", ".....", "R...K"] },
};
const trig = (i) => ({ id: `t${i}`, on: { on_promote: true }, do: [{ message: { text: "x" } }] });
const atom = { kind: "leap", vector: [1, 1] };
const listSetup = (pieces) => ({ placement: { pieces } });
const squares = (n) =>
  Array.from(
    { length: n },
    (_, i) => `${"abcdefghijklmnop"[i % 16]}${(Math.floor(i / 16) % 16) + 1}`,
  );

const cases = {};
const add = (name, description, expect, mutate) => {
  const spec = clone(BASE);
  const out = mutate(spec) ?? spec;
  cases[name] = { description, expect, spec: out };
};

// ---- Limits (one per row of 04 §Limits, plus numeric ranges) ----
add(
  "limit-board-width",
  "board.width > 16",
  [{ code: "OUT_OF_RANGE", path: "board.width" }],
  (s) => {
    s.board.width = 17;
  },
);
add(
  "limit-board-height-min",
  "board.height < 3",
  [{ code: "OUT_OF_RANGE", path: "board.height" }],
  (s) => {
    s.board.height = 2;
  },
);
add("limit-piece-types", "33 piece types", [{ code: "LIMIT_EXCEEDED", path: "pieces" }], (s) => {
  for (let i = 0; i < 33; i++) s.pieces[`P${i}`] = { moves: [] };
});
add(
  "limit-atoms",
  "25 atoms on one piece",
  [{ code: "LIMIT_EXCEEDED", path: "pieces.R.moves" }],
  (s) => {
    s.pieces.R.moves = Array.from({ length: 25 }, () => atom);
  },
);
add("limit-rules", "13 rules", [{ code: "LIMIT_EXCEEDED", path: "rules" }], (s) => {
  s.rules = Array.from({ length: 13 }, () => ({ type: "check", enforce: true }));
});
add("limit-triggers", "17 triggers", [{ code: "LIMIT_EXCEEDED", path: "triggers" }], (s) => {
  s.triggers = Array.from({ length: 17 }, (_, i) => trig(i));
});
add("limit-abilities", "7 abilities", [{ code: "LIMIT_EXCEEDED", path: "abilities" }], (s) => {
  s.abilities = Array.from({ length: 7 }, (_, i) => ({ id: `a${i}`, kind: "undo" }));
});
add("limit-win", "7 win conditions", [{ code: "LIMIT_EXCEEDED", path: "win" }], (s) => {
  s.win = Array.from({ length: 7 }, () => ({ eliminate: true }));
});
add(
  "limit-effects",
  "5 effects in one trigger",
  [{ code: "LIMIT_EXCEEDED", path: "triggers.0.do" }],
  (s) => {
    s.triggers = [
      { ...trig(0), do: Array.from({ length: 5 }, () => ({ message: { text: "x" } })) },
    ];
  },
);
add("limit-phases", "7 phases", [{ code: "LIMIT_EXCEEDED", path: "phases" }], (s) => {
  s.phases = Array.from({ length: 7 }, (_, i) => ({ id: `p${i}` }));
});
add("limit-spec-size", "spec over 64 KB", [{ code: "SPEC_TOO_LARGE", path: "" }], (s) => {
  s.meta.padding = "x".repeat(66_000);
});
add("limit-tags", "9 meta tags", [{ code: "LIMIT_EXCEEDED", path: "meta.tags" }], (s) => {
  s.meta.tags = Array.from({ length: 9 }, (_, i) => `tag${i}`);
});
add(
  "limit-atom-conditions",
  "5 conditions on one atom",
  [{ code: "LIMIT_EXCEEDED", path: "pieces.R.moves.0.conditions" }],
  (s) => {
    s.pieces.R.moves[0].conditions = Array.from({ length: 5 }, () => ({ first_move: true }));
  },
);
add(
  "limit-trigger-conditions",
  "5 trigger conditions",
  [{ code: "LIMIT_EXCEEDED", path: "triggers.0.if" }],
  (s) => {
    s.triggers = [{ ...trig(0), if: Array.from({ length: 5 }, () => ({ ply_gte: 1 })) }];
  },
);
add(
  "limit-not-depth",
  "not nested 3 deep",
  [{ code: "UNKNOWN_KEY", path: "pieces.R.moves.0.conditions.0.not.not" }],
  (s) => {
    s.pieces.R.moves[0].conditions = [{ not: { not: { not: { first_move: true } } } }];
  },
);
add(
  "limit-promotion-targets",
  "9 promotion targets",
  [{ code: "LIMIT_EXCEEDED", path: "rules.0.to" }],
  (s) => {
    s.rules = [{ type: "promotion", pieces: ["R"], to: Array.from({ length: 9 }, () => "R") }];
  },
);
add("limit-tiles", "65 tiles", [{ code: "LIMIT_EXCEEDED", path: "board.tiles" }], (s) => {
  s.board.tiles = Array.from({ length: 65 }, () => ({ kind: "slow", at: ["c3"] }));
});
add(
  "limit-squares-per-tile",
  "33 squares on one tile",
  [{ code: "LIMIT_EXCEEDED", path: "board.tiles.0.at" }],
  (s) => {
    s.board.tiles = [{ kind: "slow", at: Array.from({ length: 33 }, () => "c3") }];
  },
);
add(
  "limit-setup-pieces",
  "257 setup pieces",
  [{ code: "LIMIT_EXCEEDED", path: "setup.placement.pieces" }],
  (s) => {
    s.setup = listSetup(
      Array.from({ length: 257 }, () => ({ at: "a1", piece: "R", side: "white" })),
    );
  },
);
add(
  "limit-spawn-count",
  "spawn.count 17",
  [{ code: "OUT_OF_RANGE", path: "triggers.0.do.0.spawn.count" }],
  (s) => {
    s.triggers = [
      { ...trig(0), do: [{ spawn: { piece: "R", side: "mover", at: "random_empty", count: 17 } }] },
    ];
  },
);
add(
  "limit-squares-per-list",
  "65 squares in a control win",
  [{ code: "LIMIT_EXCEEDED", path: "win.0.control.squares" }],
  (s) => {
    s.win = [{ control: { squares: squares(65), turns: 1 } }];
  },
);
add(
  "limit-moves-per-turn",
  "movesPerTurn 4",
  [{ code: "OUT_OF_RANGE", path: "turn.movesPerTurn" }],
  (s) => {
    s.turn = { movesPerTurn: 4 };
  },
);
add(
  "limit-ability-uses",
  "ability uses 6",
  [{ code: "OUT_OF_RANGE", path: "abilities.0.uses" }],
  (s) => {
    s.abilities = [{ id: "u", kind: "undo", uses: 6 }];
  },
);
add(
  "limit-cooldown",
  "cooldownTurns 11",
  [{ code: "OUT_OF_RANGE", path: "abilities.0.cooldownTurns" }],
  (s) => {
    s.abilities = [{ id: "u", kind: "undo", cooldownTurns: 11 }];
  },
);
add(
  "limit-max-plies-high",
  "draw.maxPlies 601",
  [{ code: "OUT_OF_RANGE", path: "draw.maxPlies" }],
  (s) => {
    s.draw = { maxPlies: 601 };
  },
);
add(
  "limit-max-plies-low",
  "draw.maxPlies 19",
  [{ code: "OUT_OF_RANGE", path: "draw.maxPlies" }],
  (s) => {
    s.draw = { maxPlies: 19 };
  },
);
add(
  "limit-range",
  "atom range 17",
  [{ code: "OUT_OF_RANGE", path: "pieces.R.moves.0.range" }],
  (s) => {
    s.pieces.R.moves[0].range = 17;
  },
);
add(
  "limit-symbol",
  "symbol of 3 characters",
  [{ code: "LIMIT_EXCEEDED", path: "pieces.R.symbol" }],
  (s) => {
    s.pieces.R.symbol = "Rok";
  },
);

// ---- Schema value errors ----
add(
  "not-an-object",
  "a JSON array instead of an object",
  [{ code: "NOT_AN_OBJECT", path: "" }],
  () => [1, 2],
);
add("bad-piece-id", "lowercase piece id", [{ code: "INVALID_ID", path: "pieces.r" }], (s) => {
  s.pieces.r = { moves: [] };
});
add(
  "bad-trigger-id",
  "trigger id with uppercase",
  [{ code: "INVALID_ID", path: "triggers.0.id" }],
  (s) => {
    s.triggers = [{ ...trig(0), id: "Bad" }];
  },
);
add("bad-square", "square z9", [{ code: "INVALID_SQUARE", path: "board.tiles.0.at.0" }], (s) => {
  s.board.tiles = [{ kind: "slow", at: ["z9"] }];
});
add(
  "zero-vector",
  "atom vector [0,0]",
  [{ code: "INVALID_VALUE", path: "pieces.R.moves.0.vector" }],
  (s) => {
    s.pieces.R.moves[0].vector = [0, 0];
  },
);
add(
  "bad-enum",
  "unknown atom kind",
  [{ code: "INVALID_VALUE", path: "pieces.R.moves.0.kind" }],
  (s) => {
    s.pieces.R.moves[0].kind = "teleport";
  },
);
add(
  "reserved-rule",
  "capture_count_limit is not in v1",
  [{ code: "INVALID_VALUE", path: "rules.0.type" }],
  (s) => {
    s.rules = [{ type: "capture_count_limit" }];
  },
);
add("bad-type", "board.width as a string", [{ code: "INVALID_TYPE", path: "board.width" }], (s) => {
  s.board.width = "8";
});
add(
  "unknown-key-in-variant",
  "extra key inside a win condition",
  [{ code: "UNKNOWN_KEY", path: "win.0" }],
  (s) => {
    s.win = [{ checkmate: true, extra: 1 }];
  },
);
add(
  "summon-without-piece",
  "summon ability without params.piece",
  [{ code: "INVALID_VALUE", path: "abilities.0.params" }],
  (s) => {
    s.abilities = [{ id: "s", kind: "summon" }];
  },
);
add(
  "unsupported-version",
  "specVersion 2",
  [{ code: "UNSUPPORTED_VERSION", path: "specVersion" }],
  (s) => {
    s.specVersion = 2;
  },
);

// ---- Reference and board-aware errors ----
add(
  "ref-placement-piece",
  "placement uses an undefined piece",
  [{ code: "UNKNOWN_PIECE", path: "setup.placement.0" }],
  (s) => {
    s.setup.placement[0] = "k...q";
  },
);
add(
  "ref-promotion",
  "promotion to an undefined piece",
  [{ code: "UNKNOWN_PIECE", path: "rules.0.to.0" }],
  (s) => {
    s.rules = [{ type: "promotion", pieces: ["R"], to: ["Q"] }];
  },
);
add(
  "ref-castling",
  "castling with an undefined partner",
  [{ code: "UNKNOWN_PIECE", path: "rules.0.partner" }],
  (s) => {
    s.rules = [{ type: "castling", royal: "K", partner: "X" }];
  },
);
add(
  "ref-trigger-effect",
  "transform into an undefined piece",
  [{ code: "UNKNOWN_PIECE", path: "triggers.0.do.0.transform.to" }],
  (s) => {
    s.triggers = [{ ...trig(0), do: [{ transform: { from: "R", to: "Z", scope: "both" } }] }];
  },
);
add(
  "ref-trigger-event",
  "on_capture by an undefined piece",
  [{ code: "UNKNOWN_PIECE", path: "triggers.0.on.on_capture.by" }],
  (s) => {
    s.triggers = [{ ...trig(0), on: { on_capture: { by: "Z" } } }];
  },
);
add(
  "ref-ability-piece",
  "teleport naming an undefined piece",
  [{ code: "UNKNOWN_PIECE", path: "abilities.0.pieces.0" }],
  (s) => {
    s.abilities = [{ id: "tp", kind: "teleport", pieces: ["Z"] }];
  },
);
add(
  "ref-win-piece",
  "last_piece_standing undefined piece",
  [{ code: "UNKNOWN_PIECE", path: "win.0.last_piece_standing" }],
  (s) => {
    s.win = [{ last_piece_standing: "Z" }];
  },
);
add(
  "ref-phase-piece",
  "phase patches an undefined piece",
  [{ code: "UNKNOWN_PIECE", path: "phases.0.pieces.Z" }],
  (s) => {
    s.phases = [{ id: "p", pieces: { Z: { moves: [] } } }];
  },
);
add(
  "ref-immune",
  "immune.capturedBy undefined piece",
  [{ code: "UNKNOWN_PIECE", path: "pieces.R.immune.capturedBy.0" }],
  (s) => {
    s.pieces.R.immune = { capturedBy: ["Z"] };
  },
);
add(
  "ref-ability",
  "grant_ability of an undefined ability",
  [{ code: "UNKNOWN_ABILITY", path: "triggers.0.do.0.grant_ability.ability" }],
  (s) => {
    s.triggers = [
      { ...trig(0), do: [{ grant_ability: { ability: "nope", side: "mover", uses: 1 } }] },
    ];
  },
);
add(
  "ref-phase",
  "swap to an undefined phase",
  [{ code: "UNKNOWN_PHASE", path: "triggers.0.do.0.swap_rule_phase.phase" }],
  (s) => {
    s.triggers = [{ ...trig(0), do: [{ swap_rule_phase: { phase: "nope" } }] }];
  },
);
add(
  "ref-tile",
  "on_enter_tile references an undefined tile id",
  [{ code: "UNKNOWN_TILE", path: "triggers.0.on.on_enter_tile.tile" }],
  (s) => {
    s.triggers = [{ ...trig(0), on: { on_enter_tile: { kind: "custom", tile: "nope" } } }];
  },
);
add(
  "ref-control-piece",
  "control win counting an undefined piece",
  [{ code: "UNKNOWN_PIECE", path: "win.0.control.piece" }],
  (s) => {
    s.win = [{ control: { squares: ["c3"], turns: 1, piece: "Z" } }];
  },
);
add(
  "dup-trigger-id",
  "two triggers with the same id",
  [{ code: "DUPLICATE_ID", path: "triggers.1.id" }],
  (s) => {
    s.triggers = [trig(0), trig(0)];
  },
);
add(
  "dup-ability-id",
  "two abilities with the same id",
  [{ code: "DUPLICATE_ID", path: "abilities.1.id" }],
  (s) => {
    s.abilities = [
      { id: "u", kind: "undo" },
      { id: "u", kind: "undo" },
    ];
  },
);
add(
  "dup-phase-id",
  "two phases with the same id",
  [{ code: "DUPLICATE_ID", path: "phases.1.id" }],
  (s) => {
    s.phases = [{ id: "p" }, { id: "p" }];
  },
);
add(
  "dup-square",
  "two setup pieces on one square",
  [{ code: "DUPLICATE_SQUARE", path: "setup.placement.pieces.1.at" }],
  (s) => {
    s.setup = listSetup([
      { at: "a1", piece: "K", side: "white" },
      { at: "a1", piece: "R", side: "white" },
    ]);
  },
);
add(
  "placement-multichar",
  "row strings with a multi-letter piece id",
  [{ code: "PLACEMENT_MULTICHAR_ID", path: "setup.placement" }],
  (s) => {
    s.pieces.AB = { moves: [] };
  },
);
add(
  "placement-size",
  "placement rows do not match the board",
  [{ code: "PLACEMENT_SIZE_MISMATCH", path: "setup.placement" }],
  (s) => {
    s.setup.placement = s.setup.placement.slice(0, 4);
  },
);
add(
  "mask-size",
  "mask rows do not match the board",
  [{ code: "MASK_SIZE_MISMATCH", path: "board.mask" }],
  (s) => {
    s.board.mask = [".....", "....."];
  },
);
add(
  "square-off-board",
  "tile square outside a 5×5 board",
  [{ code: "SQUARE_OFF_BOARD", path: "board.tiles.0.at.0" }],
  (s) => {
    s.board.tiles = [{ kind: "slow", at: ["h8"] }];
  },
);
add(
  "square-on-void",
  "setup piece on a void mask cell",
  [{ code: "SQUARE_OFF_BOARD", path: "setup.placement.pieces.0.at" }],
  (s) => {
    s.board.mask = [" ....", ".....", ".....", ".....", "....."];
    s.setup = listSetup([{ at: "a5", piece: "R", side: "black" }]);
  },
);
add(
  "portal-unpaired",
  "a portal pair with one square",
  [{ code: "PORTAL_UNPAIRED", path: "board.tiles" }],
  (s) => {
    s.board.tiles = [{ kind: "portal", pairId: "1", at: ["c3"] }];
  },
);

rmSync(dir, { recursive: true, force: true });
mkdirSync(dir, { recursive: true });
for (const [name, c] of Object.entries(cases))
  writeFileSync(`${dir}${name}.json`, JSON.stringify(c, null, 2) + "\n");
console.log(`wrote ${Object.keys(cases).length} fixtures (existing: ${readdirSync(dir).length})`);
