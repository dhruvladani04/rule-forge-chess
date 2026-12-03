import { type SpecIssue, warning } from "../errors.js";
import { squareName } from "../references.js";

// migrateFromPrototype: specs/04 §Migration from the prototype, row by row. Defaults mirror
// prototype/engine.js normalize() so behaviour is identical (05 §Parity).

type Raw = Record<string, unknown>;
const obj = (v: unknown): Raw =>
  v && typeof v === "object" && !Array.isArray(v) ? (v as Raw) : {};
const arr = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown, d = ""): string => (typeof v === "string" ? v : d);
const num = (v: unknown, d: number): number =>
  typeof v === "number" && Number.isFinite(v) ? v : d;
const PROTO_SLIDE_RANGE = 12; // prototype default and max board side: "unlimited" on its boards

export interface MigrationResult {
  /** A RuleSpec v1 input; run it through normalize() to validate and fill defaults. */
  spec: Raw;
  warnings: SpecIssue[];
}

function atom(a: Raw): Raw {
  const d = arr(a.d);
  const kind = str(a.k, "leap") === "slide" ? "slide" : "leap";
  const out: Raw = {
    kind,
    vector: [num(d[0], 0), num(d[1], 0)],
    symmetry: str(a.sym, "none"),
    mode: str(a.mode, "both"),
  };
  // Leap range is meaningless; slide range 12 meant "unlimited" on prototype boards (≤ 12).
  const range = num(a.range, PROTO_SLIDE_RANGE);
  if (kind === "slide" && range < PROTO_SLIDE_RANGE) out.range = range;
  if (a.jump === true) out.jump = true;
  if (a.clear === true) out.pathClear = true;
  if (a.first === true) out.conditions = [{ first_move: true }];
  return out;
}

export function migrateFromPrototype(input: unknown): MigrationResult {
  const raw = obj(input);
  const warnings: SpecIssue[] = [];
  const rows = arr(raw.rows).map((r) => str(r));
  const height = rows.length;
  const width = rows[0]?.length ?? 0;

  // rows → placement letters + tiles (# wall, ^ hazard, digit pairs → portals with pairId).
  const walls: string[] = [];
  const hazards: string[] = [];
  const portals = new Map<string, string[]>();
  const placement = rows.map((row, y) =>
    [...row]
      .map((ch, x) => {
        const sq = squareName(x, height - y);
        if (ch === "#") walls.push(sq);
        else if (ch === "^") hazards.push(sq);
        else if (/[1-9]/.test(ch)) portals.set(ch, [...(portals.get(ch) ?? []), sq]);
        else return ch;
        return ".";
      })
      .join(""),
  );
  const tiles: Raw[] = [];
  if (walls.length) tiles.push({ kind: "wall", at: walls });
  if (hazards.length) tiles.push({ kind: "hazard", at: hazards });
  for (const [digit, at] of [...portals].sort(([a], [b]) => a.localeCompare(b))) {
    tiles.push({ kind: "portal", pairId: digit, at });
  }

  const pieces: Raw = {};
  for (const [id, value] of Object.entries(obj(raw.pieces))) {
    const p = obj(value);
    const def: Raw = {
      name: str(p.name, id) || id,
      royal: p.royal === true,
      moves: arr(p.atoms).map((a) => atom(obj(a))),
    };
    if (typeof p.glyph === "string" && p.glyph) def.symbol = p.glyph;
    if (typeof p.value === "number") def.value = p.value;
    pieces[id] = def;
  }
  const anyRoyal = Object.values(pieces).some((p) => obj(p).royal === true);

  const rules: Raw[] = [];
  const triggers: Raw[] = [];
  arr(raw.rules).forEach((value, i) => {
    const r = obj(value);
    switch (r.type) {
      case "promotion":
        rules.push({ type: "promotion", pieces: [r.piece], to: arr(r.to), zone: "far_rank" });
        break;
      case "transform_every":
        triggers.push({
          id: `transform_every_${i}`,
          label: `Every ${num(r.every, 3)} plies ${str(r.from)} becomes ${str(r.to)}`,
          on: { every_plies: num(r.every, 3) },
          do: [
            {
              transform: {
                from: r.from,
                to: r.to,
                scope: r.who === "mover" ? "mover" : "both",
                select: "all",
              },
            },
          ],
        });
        break;
      case "evolve_on_capture":
        triggers.push({
          id: `evolve_on_capture_${i}`,
          label: `${str(r.piece)} evolves into ${str(r.to)} after capturing`,
          on: { on_capture: { by: r.piece } },
          do: [{ transform: { from: r.piece, to: r.to, scope: "trigger_piece" } }],
        });
        break;
      case "respawn":
        triggers.push({
          id: `respawn_${i}`,
          label: `Lost ${str(r.piece)} pieces respawn`,
          on: { on_piece_lost: { piece: r.piece, cause: ["capture", "hazard"] } },
          do: [{ respawn: { piece: "trigger_piece", delayTurns: num(r.delay, 2), at: "home" } }],
        });
        break;
      default:
        warnings.push(
          warning(
            "MIGRATION_NOTE",
            `rules.${i}`,
            `Unknown prototype rule "${String(r.type)}" was dropped.`,
          ),
        );
    }
  });
  // The prototype has no check, castling, en passant or repetition (04 §Migration, last row).
  rules.push({ type: "check", enforce: false });

  const abilities = arr(raw.abilities).map((value) => {
    const a = obj(value);
    const out: Raw = {
      id: a.id,
      label: a.label,
      kind: a.kind,
      uses: num(a.uses, 1),
      consumesTurn: true,
    };
    if (a.kind === "teleport") {
      const pcs = arr(a.pieces);
      out.pieces = !pcs.length || pcs.includes("*") ? "*" : pcs; // '*' = any non-royal piece
      out.target = str(a.target, "empty");
    }
    return out;
  });

  let win = arr(raw.win)
    .map((value) => {
      const w = obj(value);
      switch (w.type) {
        case "capture_royal":
          return { capture_royal: true };
        case "eliminate":
          return { eliminate: true };
        case "reach_rank":
          return { reach: { piece: str(w.piece, "*") || "*", zone: "far_rank" } };
        case "capture_count":
          return { capture_count: num(w.n, 3) };
        default:
          warnings.push(
            warning(
              "MIGRATION_NOTE",
              "win",
              `Unknown prototype win "${String(w.type)}" was dropped.`,
            ),
          );
          return null;
      }
    })
    .filter((w) => w !== null);
  // Empty win: the prototype default, never the v1 checkmate default.
  if (!win.length) win = [anyRoyal ? { capture_royal: true } : { eliminate: true }];

  const spec: Raw = {
    specVersion: 1,
    meta: {
      name: str(raw.name, "Untitled variant"),
      description: str(raw.description),
      theme: str(raw.theme, "classic"),
    },
    board: { width, height, tiles },
    pieces,
    setup: { placement },
    rules,
    triggers,
    abilities,
    win,
    draw: {
      maxPlies: num(raw.maxPlies, 300),
      noMoves: raw.noMoves === "lose" ? "lose" : "draw",
      repetition: null,
    },
  };
  return { spec, warnings };
}
