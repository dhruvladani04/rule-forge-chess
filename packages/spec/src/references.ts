import type { RuleSpec } from "./schema/ruleSpec.js";
import { type SpecIssue, issue } from "./errors.js";

/** Square "e4" → [file index, rank number], or null if malformed (the schema already checked format). */
export function parseSquare(sq: string): [number, number] | null {
  const m = /^([a-p])(\d{1,2})$/.exec(sq);
  if (!m?.[1] || !m[2]) return null;
  return [m[1].charCodeAt(0) - 97, Number(m[2])];
}

export const squareName = (file: number, rank: number) =>
  `${String.fromCharCode(97 + file)}${rank}`;

/**
 * Cheap, board-aware cross-reference checks that run after the schema (04, M1). They only look at
 * names and coordinates; game semantics (e.g. "has a royal piece") belong to engine compile.
 */
export function checkReferences(spec: RuleSpec): SpecIssue[] {
  const out: SpecIssue[] = [];
  const { width, height, mask, tiles } = spec.board;
  const pieceIds = new Set(Object.keys(spec.pieces));
  const abilityIds = new Set(spec.abilities.map((a) => a.id));
  const phaseIds = new Set(spec.phases.map((p) => p.id));
  const tileIds = new Set(tiles.flatMap((t) => (t.id ? [t.id] : [])));

  const piece = (id: string | undefined, path: string, allow: string[] = ["*"]) => {
    if (id === undefined || allow.includes(id) || pieceIds.has(id)) return;
    out.push(issue("UNKNOWN_PIECE", path, `Piece "${id}" is not defined in pieces.`));
  };
  const onBoard = (sq: string, path: string) => {
    const p = parseSquare(sq);
    if (!p) return;
    const [f, r] = p;
    const voidCell = mask?.[height - r]?.[f] === " ";
    if (f >= width || r > height || r < 1 || voidCell) {
      out.push(
        issue("SQUARE_OFF_BOARD", path, `Square ${sq} is not on the ${width}×${height} board.`),
      );
    }
  };
  const squares = (list: unknown, path: string) => {
    if (Array.isArray(list))
      list.forEach((sq, i) => typeof sq === "string" && onBoard(sq, `${path}.${i}`));
  };
  const unique = (ids: string[], path: string) => {
    const seen = new Set<string>();
    ids.forEach((id, i) => {
      if (seen.has(id)) out.push(issue("DUPLICATE_ID", `${path}.${i}.id`, `Duplicate id "${id}".`));
      seen.add(id);
    });
  };

  // Board
  if (mask && (mask.length !== height || mask.some((row) => row.length !== width))) {
    out.push(
      issue(
        "MASK_SIZE_MISMATCH",
        "board.mask",
        `The mask must be ${height} rows of ${width} characters.`,
      ),
    );
  }
  unique(
    tiles.flatMap((t) => (t.id ? [t.id] : [])),
    "board.tiles",
  );
  const portals = new Map<string, number>();
  tiles.forEach((t, i) => {
    squares(t.at, `board.tiles.${i}.at`);
    if (t.kind === "portal") {
      if (!t.pairId)
        out.push(issue("PORTAL_UNPAIRED", `board.tiles.${i}`, "A portal tile needs a pairId."));
      else portals.set(t.pairId, (portals.get(t.pairId) ?? 0) + t.at.length);
    }
  });
  for (const [pair, n] of portals) {
    if (n !== 2)
      out.push(
        issue(
          "PORTAL_UNPAIRED",
          "board.tiles",
          `Portal pair "${pair}" has ${n} squares; it needs exactly 2.`,
        ),
      );
  }

  // Pieces
  for (const [id, def] of Object.entries(spec.pieces)) {
    def.immune?.capturedBy?.forEach((p, i) => piece(p, `pieces.${id}.immune.capturedBy.${i}`, []));
    def.moves.forEach((atom, a) =>
      atom.conditions.forEach((c, ci) => {
        let cond: unknown = c;
        while (cond && typeof cond === "object" && "not" in cond)
          cond = (cond as { not: unknown }).not;
        if (cond && typeof cond === "object" && "adjacent_friend" in cond) {
          piece(
            String((cond as { adjacent_friend: string }).adjacent_friend),
            `pieces.${id}.moves.${a}.conditions.${ci}`,
          );
        }
      }),
    );
  }

  // Setup
  const placement = spec.setup.placement;
  if (Array.isArray(placement)) {
    if ([...pieceIds].some((p) => p.length > 1)) {
      out.push(
        issue(
          "PLACEMENT_MULTICHAR_ID",
          "setup.placement",
          "Row strings cannot express multi-character piece ids.",
        ),
      );
    }
    if (placement.length !== height || placement.some((row) => row.length !== width)) {
      out.push(
        issue(
          "PLACEMENT_SIZE_MISMATCH",
          "setup.placement",
          `Placement must be ${height} rows of ${width} characters.`,
        ),
      );
    } else {
      placement.forEach((row, y) =>
        [...row].forEach((ch, x) => {
          if (ch === ".") return;
          const path = `setup.placement.${y}`;
          piece(ch.toUpperCase(), path, []);
          onBoard(squareName(x, height - y), path);
        }),
      );
    }
  } else {
    const seen = new Set<string>();
    placement.pieces.forEach((p, i) => {
      piece(p.piece, `setup.placement.pieces.${i}.piece`, []);
      onBoard(p.at, `setup.placement.pieces.${i}.at`);
      if (seen.has(p.at))
        out.push(
          issue(
            "DUPLICATE_SQUARE",
            `setup.placement.pieces.${i}.at`,
            `Two pieces start on ${p.at}.`,
          ),
        );
      seen.add(p.at);
    });
  }

  // Rules (base and per phase)
  const checkRules = (rules: RuleSpec["rules"], base: string) =>
    rules.forEach((r, i) => {
      const at = `${base}.${i}`;
      if (r.type === "promotion") {
        r.pieces.forEach((p, j) => piece(p, `${at}.pieces.${j}`, []));
        r.to.forEach((p, j) => piece(p, `${at}.to.${j}`, []));
      } else if (r.type === "castling") {
        piece(r.royal, `${at}.royal`, []);
        piece(r.partner, `${at}.partner`, []);
      } else if (r.type === "en_passant") {
        r.pieces.forEach((p, j) => piece(p, `${at}.pieces.${j}`, []));
      }
    });
  checkRules(spec.rules, "rules");

  // Win (base and per phase)
  const checkWin = (win: RuleSpec["win"], base: string) =>
    win?.forEach((w, i) => {
      const at = `${base}.${i}`;
      if ("reach" in w) {
        piece(w.reach.piece, `${at}.reach.piece`);
        if (Array.isArray(w.reach.zone)) squares(w.reach.zone, `${at}.reach.zone`);
      } else if ("control" in w) {
        squares(w.control.squares, `${at}.control.squares`);
        piece(w.control.piece, `${at}.control.piece`);
      } else if ("last_piece_standing" in w)
        piece(w.last_piece_standing, `${at}.last_piece_standing`, []);
    });
  checkWin(spec.win, "win");

  // Triggers
  unique(
    spec.triggers.map((t) => t.id),
    "triggers",
  );
  spec.triggers.forEach((t, i) => {
    const at = `triggers.${i}`;
    const on = t.on;
    if ("on_capture" in on) {
      piece(on.on_capture.by, `${at}.on.on_capture.by`);
      piece(on.on_capture.of, `${at}.on.on_capture.of`);
    } else if ("on_move" in on) piece(on.on_move.piece, `${at}.on.on_move.piece`);
    else if ("on_piece_count" in on)
      piece(on.on_piece_count.piece, `${at}.on.on_piece_count.piece`, []);
    else if ("on_piece_lost" in on) piece(on.on_piece_lost.piece, `${at}.on.on_piece_lost.piece`);
    else if (
      "on_enter_tile" in on &&
      on.on_enter_tile.tile &&
      !tileIds.has(on.on_enter_tile.tile)
    ) {
      out.push(
        issue(
          "UNKNOWN_TILE",
          `${at}.on.on_enter_tile.tile`,
          `Tile "${on.on_enter_tile.tile}" is not defined.`,
        ),
      );
    }
    t.if.forEach((c, j) => {
      if ("piece_count" in c) piece(c.piece_count.piece, `${at}.if.${j}.piece_count.piece`, []);
    });
    t.do.forEach((e, j) => {
      const ep = `${at}.do.${j}`;
      if ("transform" in e) {
        piece(e.transform.from, `${ep}.transform.from`);
        piece(e.transform.to, `${ep}.transform.to`, []);
      } else if ("respawn" in e) piece(e.respawn.piece, `${ep}.respawn.piece`, ["trigger_piece"]);
      else if ("spawn" in e) {
        piece(e.spawn.piece, `${ep}.spawn.piece`, []);
        squares(e.spawn.at, `${ep}.spawn.at`);
      } else if ("remove" in e) piece(e.remove.piece, `${ep}.remove.piece`, []);
      else if ("merge" in e) {
        piece(e.merge.a, `${ep}.merge.a`, []);
        piece(e.merge.b, `${ep}.merge.b`, []);
        piece(e.merge.into, `${ep}.merge.into`, []);
      } else if ("split" in e) {
        piece(e.split.piece, `${ep}.split.piece`, []);
        e.split.into.forEach((p, k) => piece(p, `${ep}.split.into.${k}`, []));
      } else if ("tile" in e) squares(e.tile.at, `${ep}.tile.at`);
      else if ("grant_ability" in e && !abilityIds.has(e.grant_ability.ability)) {
        out.push(
          issue(
            "UNKNOWN_ABILITY",
            `${ep}.grant_ability.ability`,
            `Ability "${e.grant_ability.ability}" is not defined.`,
          ),
        );
      } else if ("swap_rule_phase" in e && !phaseIds.has(e.swap_rule_phase.phase)) {
        out.push(
          issue(
            "UNKNOWN_PHASE",
            `${ep}.swap_rule_phase.phase`,
            `Phase "${e.swap_rule_phase.phase}" is not defined.`,
          ),
        );
      }
    });
  });

  // Abilities
  unique(
    spec.abilities.map((a) => a.id),
    "abilities",
  );
  spec.abilities.forEach((a, i) => {
    if (Array.isArray(a.pieces))
      a.pieces.forEach((p, j) => piece(p, `abilities.${i}.pieces.${j}`, []));
    piece(a.params?.piece, `abilities.${i}.params.piece`, []);
  });

  // Phases: patches over the base, so piece keys must exist in the base spec.
  unique(
    spec.phases.map((p) => p.id),
    "phases",
  );
  spec.phases.forEach((ph, i) => {
    for (const id of Object.keys(ph.pieces ?? {})) piece(id, `phases.${i}.pieces.${id}`, []);
    if (ph.rules) checkRules(ph.rules, `phases.${i}.rules`);
    checkWin(ph.win, `phases.${i}.win`);
  });

  return out;
}
