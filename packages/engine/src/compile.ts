import { effectiveRules, specHash, type PieceDef, type RuleSpec } from "@rf/spec/core";
import { expandVector, squareIndex } from "./geometry.js";
import { placementOf } from "./setup.js";
import {
  ATOM_HOP,
  ATOM_LEAP,
  ATOM_SLIDE,
  TILE,
  type CAtom,
  type CPiece,
  type CompiledRules,
  type EngineIssue,
  type Result,
  type RuleTable,
  type TileKindName,
} from "./types.js";
import { makeZobrist } from "./zobrist.js";

const HINTS: Record<string, string> = {
  NO_WIN_CONDITION: "Say how the game is won (win), or mark a piece royal so checkmate applies.",
  NO_ROYAL: "Checkmate, capture-the-royal and check need a royal piece for each side in the setup.",
  SIDE_HAS_NO_PIECES: "Place at least one piece for each side.",
  NO_PROMOTION_TILES: 'Add promotion_zone tiles for each side, or use zone: "far_rank".',
  PIECE_ON_BLOCKED_SQUARE: "Pieces cannot start on walls, hazards or void squares.",
  ABILITY_TARGET_INVALID: "Teleport and summon target empty squares; swap targets a piece.",
  UNSUPPORTED_EFFECT: "Tile effects cannot add or move portals (portals must come in fixed pairs).",
  MIRROR_CONFLICT: "With setup.mirror, list only White's pieces; Black's are generated.",
  CASTLING_UNAVAILABLE:
    "No royal starts on the same rank as a castling partner, so castling never happens.",
  TRANSFORM_TO_ROYAL: "Creating royal pieces may make the game unwinnable.",
  RESPAWN_ROYAL: "Respawning royal pieces makes capture-the-royal hard or impossible.",
  REACH_ZONE_UNREACHABLE: "Every square of this reach zone is a wall or void.",
};
const issue = (code: string, path: string, message: string): EngineIssue => ({
  code,
  path,
  message,
  hint: HINTS[code] ?? "",
});

/** Approximate value from mobility on an empty 8×8 board (ported from the prototype's autoValue). */
function autoValue(def: PieceDef): number {
  const W = 8;
  const H = 8;
  let total = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const reach = new Set<number>();
      for (const a of def.moves) {
        if (a.conditions.some((c) => "first_move" in c)) continue;
        const range = a.kind === "leap" ? 1 : (a.range ?? 16);
        for (const [dx, dy] of expandVector(a.vector[0], a.vector[1], a.symmetry)) {
          let cx = x;
          let cy = y;
          for (let s = 0; s < range; s++) {
            cx += dx;
            cy += dy;
            if (cx < 0 || cy < 0 || cx >= W || cy >= H) break;
            reach.add(cy * W + cx);
          }
        }
      }
      total += reach.size;
    }
  }
  const avg = total / (W * H);
  return Math.max(0.5, Math.round(0.55 * Math.pow(avg, 0.9) * 10) / 10);
}

function compilePiece(id: string, def: PieceDef, maxRange: number): CPiece {
  const atoms: CAtom[] = def.moves.map((a) => {
    const vecs = expandVector(a.vector[0], a.vector[1], a.symmetry);
    const white = vecs.flatMap(([dx, dy]) => [dx, dy]);
    const black = vecs.flatMap(([dx, dy]) => [dx, -dy]);
    const kind = a.kind === "leap" ? ATOM_LEAP : a.kind === "slide" ? ATOM_SLIDE : ATOM_HOP;
    return {
      kind,
      dirs: [white, black],
      canMove: a.mode !== "capture",
      canCapture: a.mode !== "move" && a.captureStyle !== "none",
      range: kind === ATOM_LEAP ? 1 : (a.range ?? maxRange),
      jump: a.jump,
      pathClear: a.pathClear,
      captureStyle: a.captureStyle,
      conditions: a.conditions,
      hasConditions: a.conditions.length > 0,
    };
  });
  let immuneTiles = 0;
  for (const k of def.immune?.onTiles ?? []) immuneTiles |= TILE[k];
  return {
    id,
    name: def.name || id,
    royal: def.royal,
    value: def.value ?? (def.royal ? 1000 : autoValue(def)),
    tags: def.tags,
    atoms,
    immuneBy: new Set(def.immune?.capturedBy ?? []),
    immuneTiles,
    canPromote: def.canPromote !== false,
  };
}

function ruleTable(
  pieces: Record<string, CPiece>,
  rules: RuleSpec["rules"],
  win: RuleSpec["win"],
): RuleTable {
  const eff = effectiveRules({ win, rules });
  const table: RuleTable = {
    pieces,
    promotions: [],
    castling: [],
    enPassant: new Set(),
    checkEnforced: eff.checkEnforced,
    win: eff.win,
  };
  for (const r of rules) {
    if (r.type === "promotion")
      table.promotions.push({ pieces: new Set(r.pieces), to: r.to, zone: r.zone });
    else if (r.type === "castling") table.castling.push({ royal: r.royal, partner: r.partner });
    else if (r.type === "en_passant") for (const p of r.pieces) table.enPassant.add(p);
  }
  return table;
}

const OWNER_BITS = { white: 1, black: 2, any: 3 } as const;

/** Semantic compile (05, 07 §L1). Input must already be normalized by @rf/spec. */
export function compile(spec: RuleSpec): Result<CompiledRules> {
  const errors: EngineIssue[] = [];
  const warnings: EngineIssue[] = [];
  const width = spec.board.width;
  const height = spec.board.height;
  const size = width * height;
  const maxRange = Math.max(width, height);

  const playable = new Uint8Array(size).fill(1);
  spec.board.mask?.forEach((row, y) => {
    [...row].forEach((ch, x) => {
      if (ch === " ") playable[(height - 1 - y) * width + x] = 0;
    });
  });

  const initialTiles = new Uint8Array(size);
  const zoneOwner = new Uint8Array(size);
  const spawnOwner = new Uint8Array(size);
  const tileIds = new Map<number, string[]>();
  const portalTwin = new Int16Array(size).fill(-1);
  const portalSquares = new Map<string, number[]>();
  for (const t of spec.board.tiles) {
    for (const name of t.at) {
      const sq = squareIndex(name, width);
      initialTiles[sq] = (initialTiles[sq] ?? 0) | TILE[t.kind as TileKindName];
      if (t.kind === "promotion_zone") zoneOwner[sq] = OWNER_BITS[t.owner];
      if (t.kind === "spawn") spawnOwner[sq] = OWNER_BITS[t.owner];
      if (t.id) tileIds.set(sq, [...(tileIds.get(sq) ?? []), t.id]);
      if (t.kind === "portal" && t.pairId)
        portalSquares.set(t.pairId, [...(portalSquares.get(t.pairId) ?? []), sq]);
    }
  }
  for (const [a, b] of portalSquares.values()) {
    if (a !== undefined && b !== undefined) {
      portalTwin[a] = b;
      portalTwin[b] = a;
    }
  }

  // Sorted so Zobrist keys do not depend on the key order of the stored spec.
  const pieceTypes = Object.keys(spec.pieces).sort();
  const typeIndex = new Map(pieceTypes.map((t, i) => [t, i]));
  const basePieces: Record<string, CPiece> = {};
  for (const id of pieceTypes) {
    const def = spec.pieces[id];
    if (def) basePieces[id] = compilePiece(id, def, maxRange);
  }
  const base = ruleTable(basePieces, spec.rules, spec.win);
  const phases = new Map<string, RuleTable>();
  const phaseIndex = new Map<string, number>();
  spec.phases.forEach((ph, i) => {
    const pieces = { ...basePieces };
    for (const [id, def] of Object.entries(ph.pieces ?? {}))
      pieces[id] = compilePiece(id, def, maxRange);
    phases.set(ph.id, ruleTable(pieces, ph.rules ?? spec.rules, ph.win ?? spec.win));
    phaseIndex.set(ph.id, i);
  });

  const castlers = new Set<string>();
  for (const t of [base, ...phases.values()]) {
    for (const c of t.castling) {
      castlers.add(c.royal);
      castlers.add(c.partner);
    }
  }

  // ---- L1 checks ----
  const placed = placementOf(spec);
  if (placed.mirrorConflict) {
    errors.push(
      issue(
        "MIRROR_CONFLICT",
        "setup.placement",
        "setup.mirror is set but Black pieces are listed too.",
      ),
    );
  }
  const counts = [0, 0];
  const royals = [0, 0];
  for (const p of placed.pieces) {
    const sq = squareIndex(p.at, width);
    counts[p.side] = (counts[p.side] ?? 0) + 1;
    if (spec.pieces[p.piece]?.royal) royals[p.side] = (royals[p.side] ?? 0) + 1;
    const bits = initialTiles[sq] ?? 0;
    if (!playable[sq] || bits & (TILE.wall | TILE.hazard)) {
      errors.push(
        issue(
          "PIECE_ON_BLOCKED_SQUARE",
          "setup.placement",
          `A piece starts on ${p.at}, which is blocked.`,
        ),
      );
    }
  }
  if (!counts[0] || !counts[1]) {
    errors.push(
      issue(
        "SIDE_HAS_NO_PIECES",
        "setup.placement",
        `${counts[0] ? "Black" : "White"} has no pieces.`,
      ),
    );
  }
  const explicitWin = spec.win !== undefined && spec.win.length > 0;
  const anyRoyalType = Object.values(spec.pieces).some((p) => p.royal);
  if (!explicitWin && !anyRoyalType) {
    errors.push(
      issue(
        "NO_WIN_CONDITION",
        "win",
        "No win condition is set and no piece is royal, so checkmate cannot apply.",
      ),
    );
  } else {
    const needsRoyal =
      base.checkEnforced || base.win.some((w) => "checkmate" in w || "capture_royal" in w);
    if (needsRoyal && counts[0] && counts[1] && (!royals[0] || !royals[1])) {
      errors.push(
        issue(
          "NO_ROYAL",
          "setup.placement",
          `${royals[0] ? "Black" : "White"} has no royal piece.`,
        ),
      );
    }
  }
  for (const [path, table] of [
    ["rules", base],
    ...[...phases].map(([id, t]) => [`phases.${id}.rules`, t] as const),
  ] as const) {
    for (const promo of table.promotions) {
      if (promo.zone !== "tiles") continue;
      for (const [side, bit] of [
        ["White", 1],
        ["Black", 2],
      ] as const) {
        if (!zoneOwner.some((o) => (o & bit) !== 0)) {
          errors.push(issue("NO_PROMOTION_TILES", path, `${side} has no promotion_zone tiles.`));
        }
      }
    }
  }
  spec.abilities.forEach((a, i) => {
    const pieceTarget = a.target === "enemy_piece" || a.target === "own_piece";
    if ((a.kind === "teleport" || a.kind === "summon") && pieceTarget) {
      errors.push(
        issue(
          "ABILITY_TARGET_INVALID",
          `abilities.${i}.target`,
          `${a.kind} needs an empty-square target.`,
        ),
      );
    }
    if (a.kind === "swap" && !pieceTarget) {
      errors.push(
        issue(
          "ABILITY_TARGET_INVALID",
          `abilities.${i}.target`,
          "swap needs target own_piece or enemy_piece.",
        ),
      );
    }
  });
  const capturesRoyal = base.win.some((w) => "capture_royal" in w);
  spec.triggers.forEach((t, i) => {
    t.do.forEach((e, j) => {
      const at = `triggers.${i}.do.${j}`;
      if ("tile" in e && e.tile.kind === "portal") {
        errors.push(
          issue(
            "UNSUPPORTED_EFFECT",
            `${at}.tile.kind`,
            "Tile effects cannot create or move portals.",
          ),
        );
      }
      if ("transform" in e) {
        const to = spec.pieces[e.transform.to];
        const from = e.transform.from === "*" ? undefined : spec.pieces[e.transform.from];
        if (to?.royal && !from?.royal)
          warnings.push(issue("TRANSFORM_TO_ROYAL", at, "This transform creates royal pieces."));
      }
      if ("respawn" in e && capturesRoyal) {
        const lost = "on_piece_lost" in t.on ? t.on.on_piece_lost.piece : undefined;
        const type = e.respawn.piece === "trigger_piece" ? lost : e.respawn.piece;
        if (type === "*" || (type !== undefined && spec.pieces[type]?.royal)) {
          warnings.push(
            issue("RESPAWN_ROYAL", at, "Royal pieces may respawn under a capture-the-royal win."),
          );
        }
      }
    });
  });
  (spec.win ?? []).forEach((w, i) => {
    if ("reach" in w && Array.isArray(w.reach.zone)) {
      const open = w.reach.zone.some((n) => {
        const sq = squareIndex(n, width);
        return playable[sq] && !((initialTiles[sq] ?? 0) & TILE.wall);
      });
      if (!open)
        warnings.push(
          issue(
            "REACH_ZONE_UNREACHABLE",
            `win.${i}.reach.zone`,
            "No square of this zone can be entered.",
          ),
        );
    }
  });
  for (const c of base.castling) {
    const pairs = placed.pieces.some(
      (r) =>
        r.piece === c.royal &&
        placed.pieces.some(
          (p) => p.piece === c.partner && p.side === r.side && p.at.slice(1) === r.at.slice(1),
        ),
    );
    if (!pairs)
      warnings.push(
        issue(
          "CASTLING_UNAVAILABLE",
          "rules",
          `No ${c.royal} starts on a rank with a ${c.partner}.`,
        ),
      );
  }
  if (errors.length) return { ok: false, errors, warnings };

  const boardTriggers = spec.triggers.some((t) =>
    t.do.some((e) => !("message" in e) && !("grant_ability" in e)),
  );
  const rules: CompiledRules = {
    spec,
    specHash: specHash(spec),
    width,
    height,
    size,
    playable,
    initialTiles,
    zoneOwner,
    spawnOwner,
    tileIds,
    portalTwin,
    pieceTypes,
    typeIndex,
    base,
    phases,
    phaseIndex,
    triggers: spec.triggers,
    abilities: spec.abilities,
    abilityById: new Map(spec.abilities.map((a) => [a.id, a])),
    hasUndo: spec.abilities.some((a) => a.kind === "undo"),
    boardTriggers,
    castlers,
    zobrist: makeZobrist(size, pieceTypes.length, spec.phases.length),
  };
  return { ok: true, value: rules, warnings };
}

/** Rule table for the active phase. */
export const tableOf = (rules: CompiledRules, phase: string | null): RuleTable =>
  (phase !== null ? rules.phases.get(phase) : undefined) ?? rules.base;
