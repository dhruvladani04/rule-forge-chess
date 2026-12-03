// The Stage 1 prototype presets, copied as data from prototype/presets.js (do not import /prototype).
// A test checks this copy is identical to what the prototype produces.

type ProtoAtom = Record<string, unknown>;
const sym = (k: string, a: number, b: number): ProtoAtom => ({ k, d: [a, b], sym: "all" });

const STD_PIECES = {
  P: {
    name: "Pawn",
    value: 1,
    atoms: [
      { k: "leap", d: [0, 1], mode: "move" },
      { k: "leap", d: [0, 2], mode: "move", first: true, clear: true },
      { k: "leap", d: [1, 1], sym: "x", mode: "capture" },
    ],
  },
  N: { name: "Knight", value: 3, atoms: [sym("leap", 1, 2)] },
  B: { name: "Bishop", value: 3.2, atoms: [sym("slide", 1, 1)] },
  R: { name: "Rook", value: 5, atoms: [sym("slide", 1, 0)] },
  Q: { name: "Queen", value: 9, atoms: [sym("slide", 1, 0), sym("slide", 1, 1)] },
  K: { name: "King", royal: true, atoms: [sym("leap", 1, 0), sym("leap", 1, 1)] },
};

const clone = <T>(o: T): T => JSON.parse(JSON.stringify(o)) as T;

function classic() {
  return clone({
    name: "Classic Chess",
    theme: "classic",
    description: "The familiar game, minus castling and en passant. Capture the king to win.",
    rows: [
      "rnbqkbnr",
      "pppppppp",
      "........",
      "........",
      "........",
      "........",
      "PPPPPPPP",
      "RNBQKBNR",
    ],
    pieces: STD_PIECES,
    rules: [{ type: "promotion", piece: "P", to: ["Q", "R", "B", "N"] }],
    abilities: [],
    win: [{ type: "capture_royal" }],
    maxPlies: 300,
  });
}

function camelCharge() {
  const base = classic();
  const { N: _knight, ...rest } = base.pieces;
  return {
    ...base,
    name: "Camel Charge",
    theme: "experimental",
    description:
      "Knights are camels that leap (1,3). Pawns also capture backwards and each side may teleport one pawn.",
    rows: base.rows.map((r) => r.replace(/N/g, "C").replace(/n/g, "c")),
    pieces: {
      ...rest,
      P: {
        ...rest.P,
        atoms: [...rest.P.atoms, { k: "leap", d: [1, -1], sym: "x", mode: "capture" }],
      },
      C: { name: "Camel", glyph: "🐪", value: 3, atoms: [sym("leap", 1, 3)] },
    },
    rules: [{ type: "promotion", piece: "P", to: ["Q", "R", "B", "C"] }],
    abilities: [
      {
        id: "teleport",
        kind: "teleport",
        label: "Teleport a pawn",
        pieces: ["P"],
        uses: 1,
        target: "empty",
      },
    ],
  };
}

function shapeshifters() {
  const base = classic();
  return {
    ...base,
    name: "Shapeshifters",
    theme: "fantasy",
    description:
      "Every 5th ply bishops turn into knights, every 7th ply knights turn back. Captured pawns respawn after 2 turns.",
    rules: [
      ...base.rules,
      { type: "transform_every", every: 5, from: "B", to: "N", who: "both" },
      { type: "transform_every", every: 7, from: "N", to: "B", who: "both" },
      { type: "respawn", piece: "P", delay: 2 },
    ],
  };
}

function portalGarden() {
  const P = STD_PIECES;
  return clone({
    name: "Portal Garden",
    theme: "experimental",
    description:
      "A 7×7 garden with portals, hazards and walls. Capture the king or walk yours to the far rank.",
    rows: ["rnbkbnr", "ppppppp", ".1.^.2.", ".#...#.", ".2.^.1.", "PPPPPPP", "RNBKBNR"],
    pieces: { P: P.P, N: P.N, B: P.B, R: P.R, K: P.K },
    rules: [{ type: "promotion", piece: "P", to: ["R", "B", "N"] }],
    abilities: [],
    win: [{ type: "capture_royal" }, { type: "reach_rank", piece: "K" }],
    maxPlies: 300,
  });
}

function pocketAmazons() {
  const P = STD_PIECES;
  return clone({
    name: "Pocket Amazons",
    theme: "competitive",
    description: "A fast 5×6 game. The Amazon moves as a queen and a knight combined.",
    rows: ["rnakr", "ppppp", ".....", ".....", "PPPPP", "RNAKR"],
    pieces: {
      P: {
        name: "Pawn",
        value: 1,
        atoms: [
          { k: "leap", d: [0, 1], mode: "move" },
          { k: "leap", d: [1, 1], sym: "x", mode: "capture" },
        ],
      },
      N: P.N,
      R: P.R,
      K: P.K,
      A: {
        name: "Amazon",
        glyph: "A",
        value: 12,
        atoms: [sym("slide", 1, 0), sym("slide", 1, 1), sym("leap", 1, 2)],
      },
    },
    rules: [{ type: "promotion", piece: "P", to: ["A", "R", "N"] }],
    abilities: [
      {
        id: "undo",
        kind: "undo",
        label: "Undo your last move",
        pieces: [],
        uses: 1,
        target: "empty",
      },
    ],
    win: [{ type: "capture_royal" }],
    maxPlies: 200,
  });
}

/** Prototype preset ids → raw prototype specs. */
export const PROTOTYPE_PRESETS: Record<string, () => unknown> = {
  classic: classic,
  camel: camelCharge,
  shift: shapeshifters,
  garden: portalGarden,
  amazon: pocketAmazons,
};
