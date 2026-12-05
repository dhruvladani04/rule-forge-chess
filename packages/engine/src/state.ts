import { squareIndex } from "./geometry.js";
import { seedRng } from "./rng.js";
import { placementOf, shuffleBackRank } from "./setup.js";
import type { CompiledRules, GameState, PieceInstance, Seed } from "./types.js";
import { combineKey, computeBoardKey, keyHex } from "./zobrist.js";

/** The starting position for a compiled ruleset and a 128-bit seed (05). */
export function initialState(rules: CompiledRules, seed: Seed): GameState {
  const spec = rules.spec;
  const rng = seedRng(seed);
  let placed = placementOf(spec).pieces;
  if (spec.setup.random) placed = shuffleBackRank(spec, placed, rng, rules.base.castling);

  const board = new Int16Array(rules.size).fill(-1);
  const pieces: PieceInstance[] = placed.map((p, id) => {
    const square = squareIndex(p.at, rules.width);
    board[square] = id;
    const def = spec.pieces[p.piece];
    return {
      id,
      type: p.piece,
      side: p.side,
      square,
      moved: false,
      home: square,
      tags: [...(def?.tags ?? [])],
    };
  });
  const uses = () => Object.fromEntries(rules.abilities.map((a) => [a.id, a.uses]));
  const zeros = () => Object.fromEntries(rules.abilities.map((a) => [a.id, 0]));
  const state: GameState = {
    specHash: rules.specHash,
    ply: 0,
    sideToMove: 0,
    movesLeftInTurn: spec.turn.firstTurnMoves ?? spec.turn.movesPerTurn,
    turnFresh: true,
    board,
    pieces,
    tiles: rules.initialTiles.slice(),
    abilityUses: [uses(), uses()],
    cooldowns: [zeros(), zeros()],
    abilityUsedThisTurn: false,
    createdThisTurn: 0,
    pendingRespawns: [],
    deferredLosses: [],
    captures: [0, 0],
    phase: null,
    controlCounters: [rules.base.win.map(() => 0), rules.base.win.map(() => 0)],
    triggerCounts: {},
    history: [],
    boardKey: [0, 0],
    rng,
    statuses: { frozen: [], shielded: [] },
    epSquare: -1,
    epVictim: -1,
    undoStack: [],
    lastMove: null,
    result: null,
  };
  state.boardKey = computeBoardKey(rules, state);
  state.history = [keyHex(combineKey(rules, state))];
  return state;
}

/** JSON-safe form: typed arrays become plain arrays (FR-ENG-19 round trips). */
export type GameStateJSON = Omit<GameState, "board" | "tiles" | "undoStack"> & {
  board: number[];
  tiles: number[];
  undoStack: GameStateJSON[];
};

export function stateToJSON(s: GameState): GameStateJSON {
  return {
    ...s,
    board: Array.from(s.board),
    tiles: Array.from(s.tiles),
    undoStack: s.undoStack.map(stateToJSON),
  };
}

export function stateFromJSON(j: GameStateJSON): GameState {
  return {
    ...j,
    board: Int16Array.from(j.board),
    tiles: Uint8Array.from(j.tiles),
    undoStack: j.undoStack.map(stateFromJSON),
  };
}
