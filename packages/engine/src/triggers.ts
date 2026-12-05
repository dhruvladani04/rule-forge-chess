import { LIMITS } from "@rf/spec/core";
import { spawnSquares } from "./abilities.js";
import {
  changePiece,
  createPiece,
  removePiece,
  setTiles,
  tableFor,
  type LossRecord,
  type Work,
} from "./board.js";
import { neighbours, squareIndex } from "./geometry.js";
import { nextFloat, nextInt } from "./rng.js";
import { TILE, type Effect, type PieceInstance, type Side, type Trigger } from "./types.js";

/** What happened during the ply, for trigger matching (04 §Triggers). */
export interface PlyFacts {
  plyNo: number;
  turnStart: boolean;
  /** Types before and after the move (a promoting pawn matches both P and its new type). */
  moves: { id: number; types: string[] }[];
  captures: { by: number; byTypes: string[]; ofType: string }[];
  enters: { id: number; bits: number; ids: string[] }[];
  promotes: number[];
  losses: LossRecord[];
  /** The piece that made this ply's piece move (for merge, Q18). */
  moverId: number;
}

interface TriggerRef {
  id: number; // on-board trigger piece, or -1
  loss: LossRecord | null; // lost trigger piece (on_piece_lost)
}

const opp = (s: Side): Side => (s === 0 ? 1 : 0);

function countPieces(k: Work, side: Side, type?: string): number {
  let n = 0;
  for (const p of k.w.pieces)
    if (p && p.side === side && (type === undefined || p.type === type)) n++;
  return n;
}

function matchEvent(k: Work, t: Trigger, f: PlyFacts): TriggerRef | null {
  const on = t.on;
  if ("every_plies" in on) {
    const offset = on.offset ?? 0;
    return f.plyNo > 0 && f.plyNo >= offset && (f.plyNo - offset) % on.every_plies === 0
      ? { id: -1, loss: null }
      : null;
  }
  if ("on_turn_start" in on) return f.turnStart ? { id: -1, loss: null } : null;
  if ("on_move" in on) {
    const want = on.on_move.piece;
    const m = f.moves.find((x) => want === undefined || want === "*" || x.types.includes(want));
    return m ? { id: m.id, loss: null } : null;
  }
  if ("on_capture" in on) {
    const { by, of } = on.on_capture;
    const c = f.captures.find(
      (x) =>
        (by === undefined || by === "*" || x.byTypes.includes(by)) &&
        (of === undefined || of === "*" || x.ofType === of),
    );
    return c ? { id: c.by, loss: null } : null;
  }
  if ("on_enter_tile" in on) {
    const bit = TILE[on.on_enter_tile.kind];
    const want = on.on_enter_tile.tile;
    const e = f.enters.find(
      (x) => (x.bits & bit) !== 0 && (want === undefined || x.ids.includes(want)),
    );
    return e ? { id: e.id, loss: null } : null;
  }
  if ("on_promote" in on) return f.promotes.length ? { id: f.promotes[0] ?? -1, loss: null } : null;
  if ("on_piece_count" in on) {
    const c = on.on_piece_count;
    const n = countPieces(k, c.side === "white" ? 0 : 1, c.piece);
    const ok = (c.lte === undefined || n <= c.lte) && (c.gte === undefined || n >= c.gte);
    return ok ? { id: -1, loss: null } : null;
  }
  if ("on_piece_lost" in on) {
    const { piece, side, cause } = on.on_piece_lost;
    const l = f.losses.find(
      (x) =>
        (piece === undefined || piece === "*" || x.type === piece) &&
        (side === "any" || (side === "white" ? 0 : 1) === x.side) &&
        (cause === undefined || cause.includes(x.cause)),
    );
    return l ? { id: -1, loss: l } : null;
  }
  return null;
}

function conditionsHold(k: Work, t: Trigger, f: PlyFacts): boolean {
  for (const c of t.if) {
    if ("side_to_move" in c) {
      if ((c.side_to_move === "white" ? 0 : 1) !== k.side) return false;
    } else if ("piece_count" in c) {
      const n = countPieces(k, c.piece_count.side === "white" ? 0 : 1, c.piece_count.piece);
      if (c.piece_count.lte !== undefined && n > c.piece_count.lte) return false;
      if (c.piece_count.gte !== undefined && n < c.piece_count.gte) return false;
    } else if ("ply_gte" in c) {
      if (f.plyNo < c.ply_gte) return false;
    } else if ("random" in c) {
      if (!(nextFloat(k.w.rng) < c.random.p)) return false; // seeded (NFR-6)
    }
  }
  return true;
}

/** Step 4 of the pipeline: every trigger in declaration order, at most once per ply, depth 1. */
export function runTriggers(k: Work, f: PlyFacts): void {
  for (const t of k.rules.triggers) {
    const counts = k.w.triggerCounts[t.id] ?? [0, 0];
    if (t.limit?.perGame !== undefined && counts[0] + counts[1] >= t.limit.perGame) continue;
    if (t.limit?.perSide !== undefined && counts[k.side] >= t.limit.perSide) continue;
    const ref = matchEvent(k, t, f);
    if (!ref || !conditionsHold(k, t, f)) continue;
    const next: [number, number] = [counts[0], counts[1]];
    next[k.side]++;
    k.w.triggerCounts[t.id] = next;
    for (const e of t.do) applyEffect(k, e, ref, f);
  }
}

const sideOf = (k: Work, who: "mover" | "opponent" | "white" | "black"): Side =>
  who === "mover" ? k.side : who === "opponent" ? opp(k.side) : who === "white" ? 0 : 1;

function inScope(k: Work, p: PieceInstance, scope: string, ref: TriggerRef): boolean {
  if (scope === "both") return true;
  if (scope === "mover") return p.side === k.side;
  if (scope === "opponent") return p.side !== k.side;
  return p.id === ref.id; // trigger_piece
}

function pick(k: Work, cands: PieceInstance[], select: string | undefined): PieceInstance[] {
  if (!cands.length || select === undefined || select === "all") return cands;
  if (select === "random") {
    const c = cands[nextInt(k.w.rng, cands.length)];
    return c ? [c] : [];
  }
  const table = tableFor(k.rules, k.w.phase);
  const val = (p: PieceInstance) => table.pieces[p.type]?.value ?? 0;
  const sorted = [...cands].sort(
    (a, b) => (select === "weakest" ? val(a) - val(b) : val(b) - val(a)) || a.square - b.square,
  );
  return sorted[0] ? [sorted[0]] : [];
}

const onBoard = (k: Work) =>
  k.w.pieces.filter((p): p is PieceInstance => p !== null).sort((a, b) => a.square - b.square);

function freeSquare(k: Work, sq: number): boolean {
  return (
    sq >= 0 &&
    k.rules.playable[sq] === 1 &&
    (k.w.board[sq] ?? -1) < 0 &&
    !((k.w.tiles[sq] ?? 0) & (TILE.wall | TILE.hazard))
  );
}

function randomFree(k: Work, count: number): number[] {
  const free: number[] = [];
  for (let sq = 0; sq < k.rules.size; sq++) if (freeSquare(k, sq)) free.push(sq);
  const out: number[] = [];
  while (out.length < count && free.length)
    out.push(free.splice(nextInt(k.w.rng, free.length), 1)[0] as number);
  return out;
}

const canCreate = (k: Work) => k.w.createdThisTurn < LIMITS.createdPiecesPerTurn;

function applyEffect(k: Work, e: Effect, ref: TriggerRef, f: PlyFacts): void {
  const W = k.rules.width;
  const plyBefore = f.plyNo - 1;
  if ("transform" in e) {
    const { from, to, scope, select } = e.transform;
    const cands = onBoard(k).filter(
      (p) => (from === "*" || p.type === from) && inScope(k, p, scope, ref),
    );
    for (const p of pick(k, cands, select)) {
      if (p.type === to) continue;
      const fromType = p.type;
      changePiece(k, p.id, (q) => {
        q.type = to;
      });
      k.events.push({ type: "transform", piece: p.id, from: fromType, to, square: p.square });
    }
  } else if ("respawn" in e) {
    const r = e.respawn;
    const live = ref.id >= 0 ? k.w.pieces[ref.id] : null;
    const base =
      ref.loss ?? (live ? { type: live.type, side: live.side, home: live.home, plyBefore } : null);
    if (!base || (r.piece === "trigger_piece" && !ref.loss)) return;
    k.w.pendingRespawns.push({
      type: r.piece === "trigger_piece" ? base.type : r.piece,
      side: base.side,
      home: base.home,
      at: r.at,
      due: base.plyBefore + 2 * r.delayTurns,
    });
  } else if ("spawn" in e) {
    const sp = e.spawn;
    const side = sideOf(k, sp.side);
    const targets =
      sp.at === "random_empty"
        ? randomFree(k, sp.count)
        : sp.at === "spawn_tile"
          ? spawnSquares(k.rules, k.w, side)
          : sp.at.map((n) => squareIndex(n, W));
    let placed = 0;
    for (const sq of targets) {
      if (placed >= sp.count || !canCreate(k)) break;
      if (!freeSquare(k, sq)) continue;
      const id = createPiece(k, sp.piece, side, sq);
      k.w.createdThisTurn++;
      placed++;
      k.events.push({ type: "spawn", piece: id, pieceType: sp.piece, square: sq });
    }
  } else if ("remove" in e) {
    const { scope, piece, select } = e.remove;
    const cands = onBoard(k).filter(
      (p) => (piece === undefined || p.type === piece) && inScope(k, p, scope, ref),
    );
    for (const p of pick(k, cands, select)) {
      k.events.push({ type: "remove", piece: p.id, square: p.square });
      removePiece(k, p.id, "effect", plyBefore);
    }
  } else if ("merge" in e) {
    // Q18: only the piece that just moved (type a) with one adjacent friendly b.
    const mover = f.moverId >= 0 ? k.w.pieces[f.moverId] : null;
    if (!mover || mover.type !== e.merge.a || !canCreate(k)) return;
    for (const n of neighbours(mover.square, W, k.rules.height, mover.side)) {
      const id = k.w.board[n] ?? -1;
      const q = id >= 0 ? k.w.pieces[id] : null;
      if (!q || q.side !== mover.side || q.type !== e.merge.b || q.id === mover.id) continue;
      removePiece(k, q.id, "effect", plyBefore);
      changePiece(k, mover.id, (p) => {
        p.type = e.merge.into;
      });
      k.w.createdThisTurn++;
      k.events.push({
        type: "merge",
        piece: mover.id,
        partner: q.id,
        into: e.merge.into,
        square: mover.square,
      });
      return;
    }
  } else if ("split" in e) {
    const p = ref.id >= 0 ? k.w.pieces[ref.id] : null;
    if (!p || p.type !== e.split.piece || !canCreate(k)) return;
    const spot = neighbours(p.square, W, k.rules.height, p.side).find((n) => freeSquare(k, n));
    if (spot === undefined) return;
    changePiece(k, p.id, (q) => {
      q.type = e.split.into[0];
    });
    const id = createPiece(k, e.split.into[1], p.side, spot);
    k.w.createdThisTurn++;
    k.events.push({ type: "split", piece: p.id, newPiece: id, square: p.square, newSquare: spot });
  } else if ("tile" in e) {
    const { op, kind, at, count } = e.tile;
    const bit = TILE[kind];
    const blocksPieces = (bit & (TILE.wall | TILE.hazard)) !== 0;
    const listed = at === "random_empty" ? null : at.map((n) => squareIndex(n, W));
    const add = (sq: number) => {
      if (!k.rules.playable[sq] || (k.w.tiles[sq] ?? 0) & bit) return;
      if (blocksPieces && (k.w.board[sq] ?? -1) >= 0) return;
      setTiles(k, sq, (k.w.tiles[sq] ?? 0) | bit);
      k.events.push({ type: "tile_change", op: "add", kind, square: sq });
    };
    const remove = (sq: number) => {
      if (!((k.w.tiles[sq] ?? 0) & bit)) return;
      setTiles(k, sq, (k.w.tiles[sq] ?? 0) & ~bit);
      k.events.push({ type: "tile_change", op: "remove", kind, square: sq });
    };
    const withKind = () => {
      const out: number[] = [];
      for (let sq = 0; sq < k.rules.size; sq++) if ((k.w.tiles[sq] ?? 0) & bit) out.push(sq);
      return out;
    };
    if (op === "add") (listed ?? randomFree(k, count ?? 1)).forEach(add);
    else if (op === "remove") {
      if (listed) listed.forEach(remove);
      else {
        const have = withKind();
        for (let i = 0; i < (count ?? 1) && have.length; i++)
          remove(have.splice(nextInt(k.w.rng, have.length), 1)[0] as number);
      }
    } else {
      const sources = withKind().slice(0, count ?? 1);
      const dests = listed ?? randomFree(k, sources.length);
      sources.forEach((src, i) => {
        const dst = dests[i];
        if (dst === undefined) return;
        remove(src);
        add(dst);
      });
    }
  } else if ("grant_ability" in e) {
    const g = e.grant_ability;
    const side = sideOf(k, g.side);
    k.w.abilityUses[side][g.ability] = (k.w.abilityUses[side][g.ability] ?? 0) + g.uses;
  } else if ("swap_rule_phase" in e) {
    const phase = e.swap_rule_phase.phase;
    if (k.w.phase === phase) return;
    k.w.phase = phase;
    const n = tableFor(k.rules, phase).win.length;
    k.w.controlCounters = [new Array<number>(n).fill(0), new Array<number>(n).fill(0)];
    k.events.push({ type: "phase_change", phase });
  } else if ("message" in e) {
    k.events.push({ type: "message", text: e.message.text });
  }
}

/** Step 5: queued respawns whose time has come, if their square is free (04 §Respawn timing). */
export function processRespawns(k: Work, plyNo: number): void {
  const keep = [];
  for (const r of k.w.pendingRespawns) {
    let target = -1;
    if (plyNo >= r.due) {
      target = r.at === "home" ? r.home : (spawnSquares(k.rules, k.w, r.side)[0] ?? -1);
    }
    if (target >= 0 && freeSquare(k, target)) {
      const id = createPiece(k, r.type, r.side, target);
      k.events.push({ type: "respawn", piece: id, pieceType: r.type, square: target });
    } else keep.push(r);
  }
  k.w.pendingRespawns = keep;
}
