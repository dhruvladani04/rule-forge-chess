import { consumesTurn } from "./abilities.js";
import { royalsCapturable } from "./attack.js";
import {
  createPiece,
  lift,
  mutable,
  place,
  removePiece,
  tableFor,
  workOn,
  type Work,
} from "./board.js";
import { decide, updateControl } from "./outcome.js";
import { processRespawns, runTriggers, type PlyFacts } from "./triggers.js";
import {
  TILE,
  type CompiledRules,
  type GameEvent,
  type GameState,
  type Move,
  type Side,
} from "./types.js";
import { combineKey, keyHex } from "./zobrist.js";

/**
 * full = the whole 05 pipeline. legal = steps 2-5 only (execute, tiles, triggers, respawns): enough to
 * test whether the mover's royal is left capturable, without turn bookkeeping, history or outcome.
 * fast = steps 2-3 only, when no trigger can change the board.
 */
export type ApplyMode = "full" | "legal" | "fast";

/** Step 3: hazard → portal for every piece that landed this ply; records tile entries. */
function resolveTiles(k: Work, landed: number[], facts: PlyFacts, plyBefore: number): void {
  for (const id of landed) {
    const p = k.w.pieces[id];
    if (!p) continue;
    let sq = p.square;
    const bits = k.w.tiles[sq] ?? 0;
    if (bits & TILE.hazard) {
      k.events.push({ type: "hazard_kill", piece: id, square: sq });
      removePiece(k, id, "hazard", plyBefore);
      continue;
    }
    facts.enters.push({ id, bits, ids: k.rules.tileIds.get(sq) ?? [] });
    if (bits & TILE.portal) {
      const twin = k.rules.portalTwin[sq] ?? -1;
      if (twin >= 0 && (k.w.board[twin] ?? -1) < 0 && (k.w.tiles[twin] ?? 0) & TILE.portal) {
        lift(k, sq);
        place(k, twin, id);
        k.events.push({ type: "portal_warp", piece: id, from: sq, to: twin });
        sq = twin;
        facts.enters.push({ id, bits: k.w.tiles[twin] ?? 0, ids: k.rules.tileIds.get(twin) ?? [] });
      }
    }
  }
}

/**
 * An undo-stack entry keeps one level of its own undo history, so a restored position still lets
 * the opponent take back their last move pair (prototype parity, 05 §Parity). Bounded: nested
 * entries carry no further history.
 */
function strip(s: GameState): GameState {
  return { ...s, undoStack: s.undoStack.map((x) => ({ ...x, undoStack: [] })) };
}

/** End of `side`'s turn: control counters, status timers, then hand over (05 §Semantics). */
function endTurn(k: Work, side: Side): void {
  const w = k.w;
  updateControl(k.rules, w, side);
  const alive = (id: number) => w.pieces[id] !== null && w.pieces[id] !== undefined;
  w.statuses = {
    frozen: w.statuses.frozen
      .filter((f) => alive(f.pieceId))
      .map((f) => (w.pieces[f.pieceId]?.side === side ? { ...f, turnsLeft: f.turnsLeft - 1 } : f))
      .filter((f) => f.turnsLeft > 0),
    shielded: w.statuses.shielded
      .filter((f) => alive(f.pieceId))
      .map((f) => (w.pieces[f.pieceId]?.side !== side ? { ...f, turnsLeft: f.turnsLeft - 1 } : f))
      .filter((f) => f.turnsLeft > 0),
  };
  const next: Side = side === 0 ? 1 : 0;
  w.sideToMove = next;
  w.movesLeftInTurn = k.rules.spec.turn.movesPerTurn;
  w.turnFresh = true;
  w.abilityUsedThisTurn = false;
  w.createdThisTurn = 0;
  for (const id of Object.keys(w.cooldowns[next])) {
    const c = w.cooldowns[next][id] ?? 0;
    if (c > 0) w.cooldowns[next][id] = c - 1;
  }
}

/**
 * One ply (or a turn-free ability) through the 05 pipeline. `fast` = movement + tiles only, used
 * for check legality when no trigger can change the board. Callers validate legality first.
 */
export function applyInternal(
  rules: CompiledRules,
  s: GameState,
  m: Move,
  mode: ApplyMode,
): { state: GameState; events: GameEvent[] } {
  const side = s.sideToMove;
  const plyBefore = s.ply;

  if (m.kind === "ability") {
    const a = rules.abilityById.get(m.ability);
    if (a?.kind === "undo") {
      const back = s.undoStack[0];
      if (!back) throw new Error("undo is not available");
      const uses: [Record<string, number>, Record<string, number>] = [
        { ...s.abilityUses[0] },
        { ...s.abilityUses[1] },
      ];
      uses[side][a.id] = (uses[side][a.id] ?? 0) - 1;
      const state: GameState = { ...back, abilityUses: uses, lastMove: m, result: null };
      return { state, events: [{ type: "ability_used", side, ability: a.id }] };
    }
  }

  const k = workOn(rules, s);
  const w = k.w;
  w.lastMove = m;
  const facts: PlyFacts = {
    plyNo: plyBefore + 1,
    turnStart: s.turnFresh,
    moves: [],
    captures: [],
    enters: [],
    promotes: [],
    losses: [],
    moverId: -1,
  };
  const landed: number[] = [];
  let isPly = true;
  const table = tableFor(rules, s.phase);

  // ---- Step 2: execute ----
  if (m.kind === "move") {
    w.epSquare = -1;
    w.epVictim = -1;
    if (m.castle) {
      const royal = lift(k, m.from);
      const partner = lift(k, m.castle.from);
      mutable(k, royal).moved = true;
      mutable(k, partner).moved = true;
      place(k, m.to, royal);
      place(k, m.castle.to, partner);
      k.events.push({ type: "move", piece: royal, from: m.from, to: m.to });
      k.events.push({ type: "move", piece: partner, from: m.castle.from, to: m.castle.to });
      facts.moves.push({ id: royal, types: [w.pieces[royal]?.type ?? ""] });
      facts.moverId = royal;
      landed.push(royal, partner);
    } else {
      const moverId = w.board[m.from] ?? -1;
      const mover = w.pieces[moverId];
      if (!mover) throw new Error(`no piece on square ${m.from}`);
      const origType = mover.type;
      const capturedTypes: string[] = [];
      for (const sq of m.captures) {
        const id = w.board[sq] ?? -1;
        const q = id >= 0 ? w.pieces[id] : null;
        if (!q) continue;
        capturedTypes.push(q.type);
        k.events.push({ type: "capture", by: moverId, piece: id, square: sq });
        removePiece(k, id, "capture", plyBefore);
        w.captures[side]++;
      }
      lift(k, m.from);
      const p = mutable(k, moverId);
      p.moved = true;
      if (m.promotion) p.type = m.promotion;
      place(k, m.to, moverId);
      k.events.push({ type: "move", piece: moverId, from: m.from, to: m.to });
      if (m.promotion) {
        k.events.push({ type: "promote", piece: moverId, to: m.promotion, square: m.to });
        facts.promotes.push(moverId);
      }
      const type = w.pieces[moverId]?.type ?? origType;
      const types = type === origType ? [type] : [origType, type];
      facts.moves.push({ id: moverId, types });
      facts.moverId = moverId;
      for (const ofType of capturedTypes)
        facts.captures.push({ by: moverId, byTypes: types, ofType });
      // En passant: a listed piece moving exactly two squares straight ahead.
      const dx = (m.to % rules.width) - (m.from % rules.width);
      const dy = Math.floor(m.to / rules.width) - Math.floor(m.from / rules.width);
      if (table.enPassant.has(origType) && dx === 0 && Math.abs(dy) === 2) {
        w.epSquare = m.from + (dy / 2) * rules.width;
        w.epVictim = moverId;
      }
      landed.push(moverId);
    }
  } else if (m.kind === "pass") {
    w.epSquare = -1;
    w.epVictim = -1;
  } else {
    const a = rules.abilityById.get(m.ability);
    if (!a) throw new Error(`unknown ability ${m.ability}`);
    isPly = consumesTurn(a);
    if (isPly) {
      w.epSquare = -1;
      w.epVictim = -1;
    }
    w.abilityUses[side][a.id] = (w.abilityUses[side][a.id] ?? 0) - 1;
    w.cooldowns[side][a.id] = a.cooldownTurns > 0 ? a.cooldownTurns + 1 : 0;
    w.abilityUsedThisTurn = true;
    k.events.push({ type: "ability_used", side, ability: a.id });
    const from = m.from ?? -1;
    const to = m.to ?? -1;
    switch (a.kind) {
      case "teleport": {
        const id = lift(k, from);
        mutable(k, id).moved = true;
        place(k, to, id);
        k.events.push({ type: "teleport", piece: id, from, to });
        landed.push(id);
        break;
      }
      case "swap": {
        const x = lift(k, from);
        const y = lift(k, to);
        place(k, to, x);
        place(k, from, y);
        k.events.push(
          { type: "teleport", piece: x, from, to },
          { type: "teleport", piece: y, from: to, to: from },
        );
        landed.push(x, y);
        break;
      }
      case "freeze":
        w.statuses.frozen.push({ pieceId: w.board[to] ?? -1, turnsLeft: a.params?.turns ?? 1 });
        break;
      case "shield":
        w.statuses.shielded.push({ pieceId: w.board[to] ?? -1, turnsLeft: a.params?.turns ?? 1 });
        break;
      case "double_move":
        w.movesLeftInTurn += 1;
        break;
      case "summon": {
        const type = a.params?.piece ?? "";
        const id = createPiece(k, type, side, to);
        w.createdThisTurn++;
        k.events.push({ type: "spawn", piece: id, pieceType: type, square: to });
        landed.push(id);
        break;
      }
      default:
        break;
    }
  }

  // ---- Step 3: tiles ----
  resolveTiles(k, landed, facts, plyBefore);

  if (mode === "fast") {
    if (isPly) w.ply = facts.plyNo; // ply-dependent conditions of the replies (see legal mode)
    return { state: w, events: k.events };
  }

  if (isPly) {
    // ---- Step 4: triggers (this ply's losses + effect losses deferred from the last ply, Q23) ----
    facts.losses = [
      ...k.losses,
      ...s.deferredLosses.map((d) => ({ ...d, cause: "effect" as const })),
    ];
    const lossesBefore = k.losses.length;
    runTriggers(k, facts);
    w.deferredLosses = k.losses.slice(lossesBefore).map((l) => ({
      type: l.type,
      side: l.side,
      home: l.home,
      plyBefore: l.plyBefore,
    }));

    // ---- Step 5: respawns, turn bookkeeping, phase already applied ----
    processRespawns(k, facts.plyNo);
    // The ply count must advance before the legality check: the opponent's replies are judged with
    // ply-dependent conditions (ply_parity, min_ply), found by the property test.
    w.ply = facts.plyNo;
    w.turnFresh = false;
    if (mode === "legal") return { state: w, events: k.events };
    const after = tableFor(rules, w.phase);
    const movesLeft = w.movesLeftInTurn - 1;
    const opponent: Side = side === 0 ? 1 : 0;
    const givesCheck = after.checkEnforced && royalsCapturable(rules, w, opponent);
    if (movesLeft <= 0 || givesCheck) endTurn(k, side);
    else w.movesLeftInTurn = movesLeft;
    if (rules.hasUndo) w.undoStack = [...s.undoStack, strip(s)].slice(-2);
    w.history = [...s.history, keyHex(combineKey(rules, w))];
  }

  // ---- Step 6: win/draw ----
  w.result = decide(rules, w, side, isPly);
  if (w.result) k.events.push({ type: "game_over", outcome: w.result });
  return { state: w, events: k.events };
}
