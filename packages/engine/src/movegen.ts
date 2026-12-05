import { gcd, neighbours, relativeRank } from "./geometry.js";
import {
  ATOM_HOP,
  ATOM_LEAP,
  TILE,
  type CAtom,
  type CPiece,
  type CompiledRules,
  type Condition,
  type GameState,
  type Move,
  type PieceInstance,
  type RuleTable,
  type Side,
} from "./types.js";

/** Return true to stop generation early (used by the attack scan). */
export type Emit = (m: Move) => boolean;

export interface GenCtx {
  rules: CompiledRules;
  s: GameState;
  table: RuleTable;
  side: Side;
  /** Attack scans only need captures; skips quiet moves and promotion expansion. */
  capturesOnly: boolean;
}

const isFrozen = (s: GameState, id: number) => s.statuses.frozen.some((f) => f.pieceId === id);
const isShielded = (s: GameState, id: number) => s.statuses.shielded.some((f) => f.pieceId === id);

/** Can a piece of type `attacker` capture the piece with id `targetId`? (Q20 immunity, shields) */
export function capturable(g: GenCtx, attacker: string, targetId: number): boolean {
  const q = g.s.pieces[targetId];
  if (!q || q.side === g.side) return false;
  const def = g.table.pieces[q.type];
  if (!def) return true;
  if (def.immuneBy.has(attacker)) return false;
  const bits = g.s.tiles[q.square] ?? 0;
  if (bits & TILE.shield || bits & def.immuneTiles) return false;
  if (g.s.statuses.shielded.length && isShielded(g.s, targetId)) return false;
  return true;
}

function conditionHolds(g: GenCtx, c: Condition, p: PieceInstance, def: CPiece): boolean {
  const { rules, s } = g;
  if ("first_move" in c) return !p.moved;
  if ("on_rank" in c) {
    const r = relativeRank(p.square, rules.width, rules.height, p.side);
    return Array.isArray(c.on_rank) ? c.on_rank.includes(r) : c.on_rank === r;
  }
  if ("on_tile" in c) return ((s.tiles[p.square] ?? 0) & TILE[c.on_tile]) !== 0;
  if ("ply_parity" in c) return ((s.ply + 1) % 2 === 1 ? "odd" : "even") === c.ply_parity;
  if ("has_tag" in c) return p.tags.includes(c.has_tag) || def.tags.includes(c.has_tag);
  if ("min_ply" in c) return s.ply >= c.min_ply;
  if ("adjacent_friend" in c) {
    for (const n of neighbours(p.square, rules.width, rules.height, p.side)) {
      const id = s.board[n] ?? -1;
      const q = id >= 0 ? s.pieces[id] : null;
      if (q && q.side === p.side && (c.adjacent_friend === "*" || q.type === c.adjacent_friend))
        return true;
    }
    return false;
  }
  if ("not" in c) return !conditionHolds(g, c.not, p, def);
  return true;
}

/** Promotion targets if a piece of `type` landing on `to` must promote (05: mandatory). */
export function promotionTargets(g: GenCtx, type: string, to: number): string[] | null {
  const { rules, s, table, side } = g;
  if (!table.promotions.length) return null;
  const def = table.pieces[type];
  if (def && !def.canPromote) return null;
  for (const promo of table.promotions) {
    if (!promo.pieces.has(type)) continue;
    if (promo.zone === "far_rank") {
      if (relativeRank(to, rules.width, rules.height, side) === rules.height) return promo.to;
    } else if ((s.tiles[to] ?? 0) & TILE.promotion_zone) {
      const owner =
        (rules.initialTiles[to] ?? 0) & TILE.promotion_zone ? (rules.zoneOwner[to] ?? 3) : 3;
      if (owner & (side === 0 ? 1 : 2)) return promo.to;
    }
  }
  return null;
}

/** Pseudo-legal piece moves for g.side. Stops early when emit returns true; returns that. */
export function genPieceMoves(g: GenCtx, emit: Emit): boolean {
  const { rules, s, side } = g;
  const W = rules.width;
  const H = rules.height;
  const board = s.board;
  const tiles = s.tiles;
  const playable = rules.playable;
  const frozenAny = s.statuses.frozen.length > 0;

  for (let from = 0; from < rules.size; from++) {
    const id = board[from] ?? -1;
    if (id < 0) continue;
    const p = s.pieces[id];
    if (!p || p.side !== side) continue;
    if (frozenAny && isFrozen(s, id)) continue;
    const def = g.table.pieces[p.type];
    if (!def) continue;
    const x = from % W;
    const y = (from - x) / W;

    const out = (to: number, captures: number[], enPassant = false): boolean => {
      if (g.capturesOnly)
        return captures.length > 0 ? emit({ kind: "move", from, to, captures }) : false;
      const promos = promotionTargets(g, p.type, to);
      if (promos) {
        for (const t of promos) {
          if (
            emit({
              kind: "move",
              from,
              to,
              promotion: t,
              captures,
              ...(enPassant ? { enPassant } : {}),
            })
          )
            return true;
        }
        return false;
      }
      return emit({ kind: "move", from, to, captures, ...(enPassant ? { enPassant } : {}) });
    };

    for (const atom of def.atoms) {
      if (atom.hasConditions && !atom.conditions.every((c) => conditionHolds(g, c, p, def)))
        continue;
      if (g.capturesOnly && !atom.canCapture) continue;
      const dirs = atom.dirs[side];
      for (let k = 0; k < dirs.length; k += 2) {
        const dx = dirs[k] ?? 0;
        const dy = dirs[k + 1] ?? 0;
        if (genDirection(g, atom, p.type, from, x, y, dx, dy, W, H, board, tiles, playable, out))
          return true;
      }
    }
  }
  return false;
}

function genDirection(
  g: GenCtx,
  atom: CAtom,
  type: string,
  from: number,
  x: number,
  y: number,
  dx: number,
  dy: number,
  W: number,
  H: number,
  board: Int16Array,
  tiles: Uint8Array,
  playable: Uint8Array,
  out: (to: number, captures: number[], enPassant?: boolean) => boolean,
): boolean {
  const s = g.s;
  const style = atom.captureStyle;
  const valid = (cx: number, cy: number) =>
    cx >= 0 && cy >= 0 && cx < W && cy < H && playable[cy * W + cx] === 1;

  // Withdraw: the capturable enemy directly behind the start square, opposite the movement.
  let behind = -1;
  if (style === "withdraw" && atom.canCapture) {
    const d = gcd(dx, dy) || 1;
    const bx = x - dx / d;
    const by = y - dy / d;
    if (valid(bx, by)) {
      const bid = board[by * W + bx] ?? -1;
      if (bid >= 0 && capturable(g, type, bid)) behind = by * W + bx;
    }
  }
  const onEmpty = (to: number, jumped: number[]): boolean => {
    if (style === "jump_over") {
      if (jumped.length && atom.canCapture) return out(to, jumped.slice());
      return atom.canMove ? out(to, []) : false;
    }
    if (style === "withdraw" && behind >= 0) return out(to, [behind]);
    return atom.canMove ? out(to, []) : false;
  };

  if (atom.kind === ATOM_LEAP) {
    const tx = x + dx;
    const ty = y + dy;
    if (!valid(tx, ty)) return false;
    const to = ty * W + tx;
    if ((tiles[to] ?? 0) & TILE.wall) return false;
    const d = gcd(dx, dy);
    const jumped: number[] = [];
    if (d > 1) {
      const sx = dx / d;
      const sy = dy / d;
      for (let i = 1; i < d; i++) {
        const cx = x + sx * i;
        const cy = y + sy * i;
        const c = cy * W + cx;
        const blocked = !valid(cx, cy) || (tiles[c] ?? 0) & TILE.wall || (board[c] ?? -1) >= 0;
        if (atom.pathClear && blocked) return false;
        const cid = valid(cx, cy) ? (board[c] ?? -1) : -1;
        if (style === "jump_over" && cid >= 0 && capturable(g, type, cid)) jumped.push(c);
      }
    }
    const occ = board[to] ?? -1;
    if (occ < 0) {
      // En passant (05): a capturing leap onto the en-passant square takes the passed piece.
      if (
        style === "replace" &&
        atom.canCapture &&
        to === s.epSquare &&
        g.table.enPassant.has(type) &&
        s.epVictim >= 0 &&
        capturable(g, type, s.epVictim)
      ) {
        const victim = s.pieces[s.epVictim];
        if (victim && out(to, [victim.square], true)) return true;
      }
      return onEmpty(to, jumped);
    }
    if (style === "replace" && atom.canCapture && capturable(g, type, occ)) return out(to, [to]);
    return false;
  }

  // Slide and hop walk the line.
  const isHop = atom.kind === ATOM_HOP;
  let cx = x;
  let cy = y;
  let screen = false;
  const jumped: number[] = [];
  for (let step = 0; step < atom.range; step++) {
    cx += dx;
    cy += dy;
    if (!valid(cx, cy)) return false;
    const c = cy * W + cx;
    const bits = tiles[c] ?? 0;
    if (bits & TILE.wall) {
      if (!isHop && atom.jump) continue;
      return false;
    }
    const occ = board[c] ?? -1;
    if (isHop && !screen) {
      if (occ >= 0) {
        screen = true;
        if (style === "jump_over" && capturable(g, type, occ)) jumped.push(c);
        continue;
      }
      if (bits & TILE.slow) return false;
      continue;
    }
    if (occ < 0) {
      if (onEmpty(c, jumped)) return true;
      if (bits & TILE.slow) return false;
      continue;
    }
    const q = s.pieces[occ];
    if (q && q.side !== g.side && capturable(g, type, occ)) {
      if (style === "replace" && atom.canCapture && out(c, [c])) return true;
      if (style === "jump_over") jumped.push(c);
    }
    if (isHop || !atom.jump) return false;
    if (bits & TILE.slow) return false;
  }
  return false;
}
