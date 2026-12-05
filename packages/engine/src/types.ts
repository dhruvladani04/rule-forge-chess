import type { Ability, Condition, Effect, RuleSpec, Trigger, WinCondition } from "@rf/spec/core";

export type Side = 0 | 1; // 0 = White (rank 1), 1 = Black
export type Seed = [number, number, number, number];
export type RngState = [number, number, number, number];

/** Structured error/warning shared by the editor and the AI repair loop (05). */
export interface EngineIssue {
  code: string;
  path: string;
  message: string;
  hint: string;
}

export type Result<T> =
  | { ok: true; value: T; warnings: EngineIssue[] }
  | { ok: false; errors: EngineIssue[]; warnings: EngineIssue[] };

// Tile kinds as bits so one byte per square holds every kind present.
export const TILE = {
  wall: 1,
  hazard: 2,
  portal: 4,
  promotion_zone: 8,
  slow: 16,
  shield: 32,
  spawn: 64,
  custom: 128,
} as const;
export type TileKindName = keyof typeof TILE;

export const ATOM_LEAP = 0;
export const ATOM_SLIDE = 1;
export const ATOM_HOP = 2;

export interface CAtom {
  kind: 0 | 1 | 2;
  /** Direction vectors per side, flattened [dx0, dy0, dx1, dy1, ...]; Black's are dy-flipped. */
  dirs: [number[], number[]];
  canMove: boolean;
  canCapture: boolean;
  range: number;
  jump: boolean;
  pathClear: boolean;
  captureStyle: "replace" | "jump_over" | "withdraw" | "none";
  conditions: Condition[];
  /** True if any condition exists (fast skip). */
  hasConditions: boolean;
}

export interface CPiece {
  id: string;
  name: string;
  royal: boolean;
  value: number;
  tags: string[];
  atoms: CAtom[];
  /** Piece types that cannot capture this piece (Q20). */
  immuneBy: Set<string>;
  /** Tile-kind bits on which this piece cannot be captured. */
  immuneTiles: number;
  canPromote: boolean;
}

export interface CPromotion {
  pieces: Set<string>;
  to: string[];
  zone: "far_rank" | "tiles";
}

/** The rules that a phase can change: pieces, static rules and win conditions. */
export interface RuleTable {
  pieces: Record<string, CPiece>;
  promotions: CPromotion[];
  castling: { royal: string; partner: string }[];
  enPassant: Set<string>;
  checkEnforced: boolean;
  win: WinCondition[];
}

export interface CompiledRules {
  spec: RuleSpec;
  specHash: string;
  width: number;
  height: number;
  size: number;
  /** 1 = playable, 0 = void (mask). */
  playable: Uint8Array;
  /** Tile bits present at compile time (the initial tiles). */
  initialTiles: Uint8Array;
  /** Owner bits (1 white, 2 black, 3 any) of static promotion_zone and spawn tiles. */
  zoneOwner: Uint8Array;
  spawnOwner: Uint8Array;
  /** Ids of static tiles per square (for on_enter_tile.tile). */
  tileIds: Map<number, string[]>;
  portalTwin: Int16Array;
  pieceTypes: string[];
  typeIndex: Map<string, number>;
  base: RuleTable;
  phases: Map<string, RuleTable>;
  phaseIndex: Map<string, number>;
  triggers: Trigger[];
  abilities: Ability[];
  abilityById: Map<string, Ability>;
  hasUndo: boolean;
  /** Any trigger whose effects can change the board; disables the legality fast path. */
  boardTriggers: boolean;
  /** Piece types that take part in castling (their unmoved state is in the Zobrist key). */
  castlers: Set<string>;
  zobrist: Zobrist;
}

export interface Zobrist {
  piece: Uint32Array; // [(typeIdx * 2 + side) * size + sq] * 2 (hi, lo)
  castle: Uint32Array; // [sq] * 2
  tile: Uint32Array; // [bit * size + sq] * 2
  ep: Uint32Array; // [sq] * 2
  side: Uint32Array; // 2 values
  movesLeft: Uint32Array; // [n] * 2, n in 0..4
  phase: Uint32Array; // [phaseIdx] * 2 (0 = base)
}

export interface PieceInstance {
  id: number;
  type: string;
  side: Side;
  square: number;
  moved: boolean;
  home: number;
  tags: string[];
}

export interface PendingRespawn {
  type: string;
  side: Side;
  home: number;
  at: "home" | "spawn_tile";
  due: number;
}

export interface DeferredLoss {
  type: string;
  side: Side;
  home: number;
  plyBefore: number;
}

export interface Status {
  pieceId: number;
  turnsLeft: number;
}

export interface GameState {
  specHash: string;
  ply: number;
  sideToMove: Side;
  movesLeftInTurn: number;
  /** True until the first ply of the current turn is played (drives on_turn_start). */
  turnFresh: boolean;
  board: Int16Array; // piece id or -1
  pieces: (PieceInstance | null)[]; // indexed by id; null once lost
  tiles: Uint8Array; // tile bits per square
  abilityUses: [Record<string, number>, Record<string, number>];
  cooldowns: [Record<string, number>, Record<string, number>];
  abilityUsedThisTurn: boolean;
  createdThisTurn: number;
  pendingRespawns: PendingRespawn[];
  deferredLosses: DeferredLoss[];
  captures: [number, number];
  phase: string | null;
  controlCounters: [number[], number[]];
  triggerCounts: Record<string, [number, number]>; // fires per side
  history: string[]; // positionKey per ply, 16 hex
  /** Incremental Zobrist of pieces and tiles (hi, lo). */
  boardKey: [number, number];
  rng: RngState;
  statuses: { frozen: Status[]; shielded: Status[] };
  epSquare: number;
  epVictim: number;
  undoStack: GameState[];
  lastMove: Move | null;
  result: Outcome | null;
}

export type Move =
  | {
      kind: "move";
      from: number;
      to: number;
      promotion?: string;
      /** Squares whose pieces this move captures. */
      captures: number[];
      castle?: { from: number; to: number };
      enPassant?: boolean;
    }
  | { kind: "ability"; ability: string; from?: number; to?: number }
  | { kind: "pass" };

export type OutcomeReason =
  | "checkmate"
  | "stalemate"
  | "no_moves"
  | "capture_royal"
  | "eliminate"
  | "reach"
  | "capture_count"
  | "control"
  | "survive"
  | "last_piece_standing"
  | "max_plies"
  | "repetition";

export interface Outcome {
  winner: Side | null;
  reason: OutcomeReason;
}

export type GameEvent =
  | { type: "move"; piece: number; from: number; to: number }
  | { type: "capture"; by: number; piece: number; square: number }
  | { type: "promote"; piece: number; to: string; square: number }
  | { type: "transform"; piece: number; from: string; to: string; square: number }
  | { type: "respawn"; piece: number; pieceType: string; square: number }
  | { type: "spawn"; piece: number; pieceType: string; square: number }
  | { type: "remove"; piece: number; square: number }
  | { type: "merge"; piece: number; partner: number; into: string; square: number }
  | { type: "split"; piece: number; newPiece: number; square: number; newSquare: number }
  | { type: "tile_change"; op: "add" | "remove"; kind: TileKindName; square: number }
  | { type: "teleport"; piece: number; from: number; to: number }
  | { type: "ability_used"; side: Side; ability: string }
  | { type: "phase_change"; phase: string }
  | { type: "hazard_kill"; piece: number; square: number }
  | { type: "portal_warp"; piece: number; from: number; to: number }
  | { type: "message"; text: string }
  | { type: "game_over"; outcome: Outcome };

export interface RulebookSection {
  title: string;
  lines: string[];
}

export type { Ability, Condition, Effect, RuleSpec, Trigger, WinCondition };
