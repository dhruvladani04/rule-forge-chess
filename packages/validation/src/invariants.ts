import {
  activeTable,
  computeBoardKey,
  legalMoves,
  legalMovesWithStates,
  moveKey,
  royalsCapturable,
  stateFromJSON,
  stateHash,
  stateToJSON,
  TILE,
  type CompiledRules,
  type GameEvent,
  type GameState,
  type Move,
} from "@rf/engine";

export interface Violation {
  code: string;
  message: string;
}

/** Cheap invariants (07), run at every position. `moves` = the legal moves already generated. */
export function checkPosition(rules: CompiledRules, s: GameState, moves: Move[]): Violation[] {
  const out: Violation[] = [];
  const add = (code: string, message: string) => out.push({ code, message });
  for (const p of s.pieces) {
    if (!p) continue;
    if (s.board[p.square] !== p.id)
      add("BOARD_INCONSISTENT", `Piece ${p.id} is not where the board says.`);
    if (!rules.playable[p.square])
      add("PIECE_ON_VOID", `A piece stands on a void square (${p.square}).`);
    const bits = s.tiles[p.square] ?? 0;
    if (bits & TILE.wall) add("PIECE_ON_WALL", `A piece stands on a wall (${p.square}).`);
    if (bits & TILE.hazard)
      add("PIECE_SURVIVED_HAZARD", `A piece survived on a hazard (${p.square}).`);
  }
  for (let sq = 0; sq < rules.size; sq++) {
    const id = s.board[sq] ?? -1;
    if (id >= 0 && s.pieces[id]?.square !== sq)
      add("BOARD_INCONSISTENT", `Square ${sq} points at a missing piece.`);
  }
  const key = computeBoardKey(rules, s);
  if (key[0] !== s.boardKey[0] || key[1] !== s.boardKey[1])
    add("ZOBRIST_DRIFT", "The incremental position key differs from a fresh recomputation.");
  for (const m of moves) {
    if (m.kind !== "move") continue;
    const mover = s.pieces[s.board[m.from] ?? -1];
    if (!mover || mover.side !== s.sideToMove)
      add("MOVE_FROM_WRONG_PIECE", "A move starts on an empty or enemy square.");
    if (m.to < 0 || m.to >= rules.size || !rules.playable[m.to])
      add("MOVE_OFF_BOARD", "A move lands off the board.");
    for (const c of m.captures) {
      if (s.pieces[s.board[c] ?? -1]?.side === s.sideToMove)
        add("FRIENDLY_CAPTURE", "A move captures a friendly piece.");
    }
  }
  return out;
}

/** Deep invariants (07): serialisation safety and check enforcement. Run on a sample of positions. */
export function checkPositionDeep(rules: CompiledRules, s: GameState): Violation[] {
  const out: Violation[] = [];
  const back = stateFromJSON(JSON.parse(JSON.stringify(stateToJSON(s))));
  if (stateHash(back) !== stateHash(s))
    out.push({ code: "HASH_UNSTABLE", message: "stateHash changes after a JSON round trip." });
  const a = legalMoves(rules, s).map(moveKey).join(",");
  const b = legalMoves(rules, back).map(moveKey).join(",");
  if (a !== b)
    out.push({
      code: "SERIALISATION_CHANGES_MOVES",
      message: "Legal moves change after a JSON round trip.",
    });
  if (activeTable(rules, s).checkEnforced) {
    for (const r of legalMovesWithStates(rules, s)) {
      if (
        r.move.kind === "pass" ||
        (r.move.kind === "ability" && rules.abilityById.get(r.move.ability)?.kind === "undo")
      )
        continue;
      if (royalsCapturable(rules, r.state, s.sideToMove)) {
        out.push({
          code: "CHECK_NOT_ENFORCED",
          message: "A legal move leaves the own royal capturable.",
        });
        break;
      }
    }
  }
  return out;
}

const live = (s: GameState) => s.pieces.reduce((n, p) => n + (p ? 1 : 0), 0);

/** Piece-count changes must be explained by events (07: no silent disappearance). */
export function checkTransition(
  before: GameState,
  after: GameState,
  events: GameEvent[],
): Violation[] {
  if (after.ply < before.ply) return []; // undo restores an earlier position
  let expected = 0;
  for (const e of events) {
    if (e.type === "spawn" || e.type === "respawn" || e.type === "split") expected++;
    else if (
      e.type === "capture" ||
      e.type === "hazard_kill" ||
      e.type === "remove" ||
      e.type === "merge"
    )
      expected--;
  }
  const delta = live(after) - live(before);
  return delta === expected
    ? []
    : [
        {
          code: "UNEXPLAINED_PIECE_CHANGE",
          message: `Piece count changed by ${delta} but events explain ${expected}.`,
        },
      ];
}
