import {
  activeTable,
  applyMove,
  combineKey,
  exposesRoyal,
  legalMoves,
  legalMovesWithStates,
  moveKey,
  pseudoMoves,
  royalsCapturable,
  type CompiledRules,
  type GameState,
  type Move,
  type Side,
} from "@rf/engine";
import { evaluate, pieceValue } from "./eval.js";
import type { LevelConfig } from "./levels.js";

export const WIN = 1_000_000;
const INF = 1e12;
const MAX_QDEPTH = 4;
const CHANCE_SAMPLES = 3;

export interface StopControl {
  maxNodes: number;
  /** Absolute deadline on the injected clock; Infinity in node-budget mode. */
  deadline: number;
  now?: (() => number) | undefined;
  /** Any AbortSignal (structural, so the package needs no DOM types). */
  signal?: { readonly aborted: boolean } | undefined;
  /** Shared flag a host thread can set to 1 to stop a worker's search (FR-BOT-6). */
  stopFlag?: Int32Array | undefined;
}

export interface SearchResult {
  move: Move | null;
  score: number;
  depth: number;
  nodes: number;
  aborted: boolean;
}

interface TTEntry {
  depth: number;
  score: number;
  flag: 0 | 1 | 2; // exact, lower bound, upper bound
  best: string | undefined;
}

interface Ctx {
  rules: CompiledRules;
  cfg: LevelConfig;
  stop: StopControl;
  nodes: number;
  halted: boolean;
  tt: Map<string, TTEntry>;
  killers: string[][];
  history: Map<string, number>;
}

function shouldHalt(c: Ctx): boolean {
  if (c.halted) return true;
  const st = c.stop;
  if (c.nodes >= st.maxNodes) c.halted = true;
  else if (st.signal?.aborted) c.halted = true;
  else if (st.stopFlag && Atomics.load(st.stopFlag, 0) !== 0) c.halted = true;
  else if (st.deadline !== Infinity && st.now && st.now() >= st.deadline) c.halted = true;
  return c.halted;
}

const keyOf = (rules: CompiledRules, s: GameState) => {
  const [hi, lo] = combineKey(rules, s);
  return `${hi}:${lo}`;
};

/** Score of a finished game from the point of view of the side to move in `s`. */
function terminal(s: GameState, ply: number): number {
  const r = s.result;
  if (!r || r.winner === null) return 0;
  return r.winner === s.sideToMove ? WIN - ply : -(WIN - ply);
}

/** No legal move: checkmate, stalemate or noMoves, per 04 §Win and draw. */
function noMovesScore(rules: CompiledRules, s: GameState, ply: number): number {
  const lose = -(WIN - ply);
  if (activeTable(rules, s).checkEnforced) {
    if (royalsCapturable(rules, s, s.sideToMove)) return lose;
    return rules.spec.draw.stalemate === "lose" ? lose : 0;
  }
  return rules.spec.draw.noMoves === "lose" ? lose : 0;
}

/** MVV-LVA, TT move, killers and history (Hard) for ordering. */
function orderMoves(
  c: Ctx,
  s: GameState,
  moves: Move[],
  ttBest: string | undefined,
  ply: number,
): Move[] {
  const scored = moves.map((m) => {
    const key = moveKey(m);
    let score = 0;
    if (key === ttBest) score += 1e9;
    if (m.kind === "move") {
      if (m.captures.length) {
        let victims = 0;
        for (const sq of m.captures) {
          const id = s.board[sq] ?? -1;
          const q = id >= 0 ? s.pieces[id] : null;
          if (q) victims += pieceValue(c.rules, s, q.type);
        }
        const mover = s.pieces[s.board[m.from] ?? -1];
        score += 1e7 + victims * 10 - (mover ? pieceValue(c.rules, s, mover.type) : 0);
      }
      if (m.promotion) score += 5e6 + pieceValue(c.rules, s, m.promotion);
    }
    if (c.cfg.killers) {
      if (c.killers[ply]?.includes(key)) score += 1e6;
      score += c.history.get(key) ?? 0;
    }
    return { m, score };
  });
  scored.sort((a, b) => b.score - a.score);
  return scored.map((x) => x.m);
}

/** Child value seen from the parent: negate unless the same side moves again (multi-ply turns). */
function childValue(
  c: Ctx,
  parent: GameState,
  child: GameState,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
): number {
  if (child.sideToMove === parent.sideToMove) return negamax(c, child, depth, alpha, beta, ply);
  return -negamax(c, child, depth, -beta, -alpha, ply);
}

function quiesce(
  c: Ctx,
  s: GameState,
  alpha: number,
  beta: number,
  ply: number,
  qdepth: number,
): number {
  c.nodes++;
  if ((c.nodes & 63) === 0 && shouldHalt(c)) return 0;
  if (s.result) return terminal(s, ply);
  const stand = evaluate(c.rules, s, s.sideToMove);
  if (stand >= beta || qdepth >= MAX_QDEPTH) return stand;
  if (stand > alpha) alpha = stand;
  const caps = pseudoMoves(c.rules, s, false).filter(
    (m) => m.kind === "move" && m.captures.length > 0,
  );
  for (const m of orderMoves(c, s, caps, undefined, ply)) {
    const after = applyMove(c.rules, s, m, { trusted: true }).state;
    if (exposesRoyal(c.rules, s, m, after)) continue;
    const v =
      after.sideToMove === s.sideToMove
        ? quiesce(c, after, alpha, beta, ply + 1, qdepth + 1)
        : -quiesce(c, after, -beta, -alpha, ply + 1, qdepth + 1);
    if (c.halted) return 0;
    if (v >= beta) return v;
    if (v > alpha) alpha = v;
  }
  return alpha;
}

function negamax(
  c: Ctx,
  s: GameState,
  depth: number,
  alpha: number,
  beta: number,
  ply: number,
): number {
  c.nodes++;
  if ((c.nodes & 63) === 0 && shouldHalt(c)) return 0;
  if (s.result) return terminal(s, ply);
  if (depth <= 0)
    return c.cfg.quiescence
      ? quiesce(c, s, alpha, beta, ply, 0)
      : evaluate(c.rules, s, s.sideToMove);

  const alpha0 = alpha;
  let ttBest: string | undefined;
  let key = "";
  if (c.cfg.transposition) {
    key = keyOf(c.rules, s);
    const e = c.tt.get(key);
    if (e) {
      ttBest = e.best;
      if (e.depth >= depth) {
        if (e.flag === 0) return e.score;
        if (e.flag === 1) alpha = Math.max(alpha, e.score);
        else beta = Math.min(beta, e.score);
        if (alpha >= beta) return e.score;
      }
    }
  }

  // mustCapture needs the full legal list; otherwise apply lazily (most moves are never visited).
  const lazy = !c.rules.spec.turn.mustCapture;
  const moves = lazy
    ? pseudoMoves(c.rules, s, false)
    : legalMovesWithStates(c.rules, s, { includeAbilities: false }).map((x) => x.move);
  let best = -INF;
  let bestKey: string | undefined;
  let legal = 0;
  for (const m of orderMoves(c, s, moves, ttBest, ply)) {
    const after = applyMove(c.rules, s, m, { trusted: true }).state;
    if (lazy && exposesRoyal(c.rules, s, m, after)) continue;
    legal++;
    const v = childValue(c, s, after, depth - 1, alpha, beta, ply + 1);
    if (c.halted) return 0;
    if (v > best) {
      best = v;
      bestKey = moveKey(m);
    }
    if (v > alpha) alpha = v;
    if (alpha >= beta) {
      if (c.cfg.killers && !(m.kind === "move" && m.captures.length)) {
        const k = moveKey(m);
        const row = (c.killers[ply] ??= []);
        if (!row.includes(k)) row.unshift(k);
        row.length = Math.min(row.length, 2);
        c.history.set(k, (c.history.get(k) ?? 0) + depth * depth);
      }
      break;
    }
  }
  if (!legal) return noMovesScore(c.rules, s, ply);
  if (c.cfg.transposition) {
    const flag: 0 | 1 | 2 = best <= alpha0 ? 2 : best >= beta ? 1 : 0;
    c.tt.set(key, { depth, score: best, flag, best: bestKey });
  }
  return best;
}

/** Does the ruleset contain seeded randomness that the bot should average over (FR-BOT-5)? */
export function hasRandomRules(rules: CompiledRules): boolean {
  return rules.spec.triggers.some(
    (t) =>
      t.if.some((cond) => "random" in cond) ||
      t.do.some(
        (e) =>
          ("transform" in e && e.transform.select === "random") ||
          ("remove" in e && e.remove.select === "random") ||
          ("spawn" in e && e.spawn.at === "random_empty") ||
          ("tile" in e && e.tile.at === "random_empty"),
      ),
  );
}

/** Adaptive depth (FR-BOT-4): deeper when branching and trigger density are low. */
export function adaptiveDepth(
  rules: CompiledRules,
  rootMoves: number,
  nodes: number,
  maxDepth: number,
): number {
  const effective = Math.max(2, Math.sqrt(Math.max(1, rootMoves)) * 1.5);
  let d = Math.floor(Math.log(Math.max(2, nodes)) / Math.log(effective));
  if (rules.spec.triggers.length >= 4) d -= 1;
  return Math.max(1, Math.min(maxDepth, d));
}

/** Iterative deepening at the root; returns the best move of the last completed depth (FR-BOT-6). */
export function searchRoot(
  rules: CompiledRules,
  s: GameState,
  cfg: LevelConfig,
  stop: StopControl,
  _rnd: () => number, // reserved: searched levels use no noise (see valueOf)
): SearchResult {
  const c: Ctx = {
    rules,
    cfg,
    stop,
    nodes: 0,
    halted: false,
    tt: new Map(),
    killers: [],
    history: new Map(),
  };
  const root = legalMovesWithStates(rules, s, { includeAbilities: cfg.abilities });
  if (!root.length)
    return { move: null, score: noMovesScore(rules, s, 0), depth: 0, nodes: 0, aborted: false };
  const me: Side = s.sideToMove;
  // Take a win in one immediately.
  for (const r of root)
    if (r.state.result && r.state.result.winner === me)
      return { move: r.move, score: WIN, depth: 1, nodes: root.length, aborted: false };

  const random = hasRandomRules(rules);
  // Chance children: the actual child plus re-seeded copies of the RNG (root only).
  const children = root.map((r) => {
    const states = [r.state];
    if (random) {
      for (let i = 1; i < CHANCE_SAMPLES; i++) {
        const rng: GameState["rng"] = [
          s.rng[0] ^ (0x9e3779b9 * i),
          s.rng[1],
          s.rng[2] ^ i,
          s.rng[3],
        ];
        states.push(applyMove(rules, { ...s, rng }, r.move, { trusted: true }).state);
      }
    }
    return { move: r.move, key: moveKey(r.move), states };
  });

  const maxDepth = adaptiveDepth(
    rules,
    root.length,
    stop.maxNodes === Infinity ? 4000 : stop.maxNodes,
    cfg.maxDepth,
  );
  let bestMove = children[0]?.move ?? null;
  let bestScore = -INF;
  let completed = 0;
  let order = children;
  const valueOf = (
    child: (typeof children)[number],
    depth: number,
    alpha: number,
    beta: number,
  ): number => {
    let sum = 0;
    for (const st of child.states) {
      // A reply with no legal moves is mate or stalemate. Quiescence cannot see that, so shallow
      // searches stalemated won positions (found in M3 on Merge Masters); check it here exactly.
      const stuck = !st.result && legalMoves(rules, st).length === 0;
      const v = st.result
        ? st.result.winner === null
          ? 0
          : st.result.winner === me
            ? WIN - 1
            : -(WIN - 1)
        : stuck
          ? st.sideToMove === me
            ? noMovesScore(rules, st, 1)
            : -noMovesScore(rules, st, 1)
          : childValue(c, s, st, depth - 1, alpha, beta, 1);
      if (c.halted) return 0;
      sum += v;
    }
    // No noise on searched scores: a score that fails low is a bound, and noise on a bound can prefer
    // a refuted move over an exactly equal one (found in M3: Medium hung pieces). Easy keeps noise.
    return sum / child.states.length;
  };

  for (let depth = 1; depth <= maxDepth; depth++) {
    let window = cfg.aspiration && depth > 1 && bestScore > -INF ? 50 : INF;
    for (;;) {
      let alpha = window === INF ? -INF : bestScore - window;
      const beta = window === INF ? INF : bestScore + window;
      let iterBest: (typeof children)[number] | null = null;
      let iterScore = -INF;
      const scores = new Map<string, number>();
      for (const child of order) {
        const v = valueOf(child, depth, alpha, beta);
        if (c.halted) break;
        scores.set(child.key, v);
        if (v > iterScore) {
          iterScore = v;
          iterBest = child;
        }
        if (v > alpha) alpha = v;
      }
      if (c.halted) {
        // Depth 1 interrupted: still better than nothing if it found anything.
        if (!completed && iterBest) {
          bestMove = iterBest.move;
          bestScore = iterScore;
        }
        return {
          move: bestMove,
          score: bestScore,
          depth: completed,
          nodes: c.nodes,
          aborted: true,
        };
      }
      if (window !== INF && (iterScore <= bestScore - window || iterScore >= bestScore + window)) {
        window = INF; // aspiration failed: search the full window again
        continue;
      }
      if (iterBest) {
        bestMove = iterBest.move;
        bestScore = iterScore;
      }
      completed = depth;
      order = [...order].sort((a, b) => (scores.get(b.key) ?? -INF) - (scores.get(a.key) ?? -INF));
      break;
    }
    if (Math.abs(bestScore) > WIN - 1000) break; // forced result found
  }
  return { move: bestMove, score: bestScore, depth: completed, nodes: c.nodes, aborted: false };
}

/** Easy (08): 1-ply evaluation with seeded noise; takes free wins, misses tactics, no abilities. */
export function easyMove(
  rules: CompiledRules,
  s: GameState,
  cfg: LevelConfig,
  rnd: () => number,
): SearchResult {
  const root = legalMovesWithStates(rules, s, { includeAbilities: false });
  const me = s.sideToMove;
  let best: Move | null = null;
  let bestScore = -INF;
  for (const r of root) {
    if (r.state.result?.winner === me)
      return { move: r.move, score: WIN, depth: 1, nodes: root.length, aborted: false };
    const base = r.state.result
      ? r.state.result.winner === null
        ? 0
        : -WIN
      : evaluate(rules, r.state, me);
    const v = base + (rnd() * 2 - 1) * cfg.noise;
    if (v > bestScore) {
      bestScore = v;
      best = r.move;
    }
  }
  return { move: best, score: bestScore, depth: 1, nodes: root.length, aborted: false };
}
