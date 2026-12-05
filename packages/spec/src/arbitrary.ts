import fc from "fast-check";
import { squareName } from "./references.js";

// fast-check generator of *valid* RuleSpec inputs (FR-SPEC-11): references are consistent, squares
// fall on the board, ids are unique and every limit holds. Used by property tests here, in the
// engine (M2) and in validation (M3). Exported from `@rf/spec/arbitrary` only, so production
// bundles never include fast-check.

const LETTERS = "ABCDEFGHIJKLMNOPQRSTUVWXYZ".split("");
const text = (max: number) => fc.string({ unit: "grapheme-ascii", maxLength: max });

const vector = fc
  .tuple(fc.integer({ min: -4, max: 4 }), fc.integer({ min: -4, max: 4 }))
  .filter(([x, y]) => x !== 0 || y !== 0);

function condition(ids: string[]) {
  return fc.oneof(
    fc.constant({ first_move: true }),
    fc.record({ ply_parity: fc.constantFrom("odd", "even") }),
    fc.record({ min_ply: fc.integer({ min: 0, max: 40 }) }),
    fc.record({ adjacent_friend: fc.constantFrom("*", ...ids) }),
    fc.record({ not: fc.record({ on_tile: fc.constantFrom("wall", "hazard", "shield") }) }),
  );
}

function atom(ids: string[]) {
  return fc.record(
    {
      kind: fc.constantFrom("leap", "slide", "hop"),
      vector,
      symmetry: fc.constantFrom("none", "x", "y", "xy", "all"),
      mode: fc.constantFrom("move", "capture", "both"),
      range: fc.integer({ min: 1, max: 16 }),
      jump: fc.boolean(),
      pathClear: fc.boolean(),
      conditions: fc.array(condition(ids), { maxLength: 2 }),
      captureStyle: fc.constantFrom("replace", "jump_over", "withdraw", "none"),
    },
    { requiredKeys: ["kind", "vector"] },
  );
}

function pieceDef(ids: string[]) {
  return fc.record(
    {
      name: text(20),
      value: fc.integer({ min: 0, max: 100 }),
      royal: fc.boolean(),
      tags: fc.uniqueArray(fc.constantFrom("infantry", "royal_guard", "flyer"), { maxLength: 3 }),
      moves: fc.array(atom(ids), { minLength: 1, maxLength: 3 }),
    },
    { requiredKeys: ["moves"] },
  );
}

export function arbitraryRuleSpec(): fc.Arbitrary<Record<string, unknown>> {
  return fc
    .record({
      width: fc.integer({ min: 3, max: 8 }),
      height: fc.integer({ min: 3, max: 8 }),
      ids: fc.uniqueArray(fc.constantFrom(...LETTERS), { minLength: 1, maxLength: 6 }),
    })
    .chain(({ width, height, ids }) => {
      const cells = width * height;
      const sq = (i: number) => squareName(i % width, Math.floor(i / width) + 1);
      const squareArb = fc.integer({ min: 0, max: cells - 1 }).map(sq);
      const pieceId = fc.constantFrom(...ids);

      const pieces = fc
        .tuple(...ids.map(() => pieceDef(ids)))
        .map((defs) => Object.fromEntries(ids.map((id, i) => [id, defs[i]])));

      const setup = fc
        .uniqueArray(fc.integer({ min: 0, max: cells - 1 }), { maxLength: Math.min(10, cells) })
        .chain((squares) =>
          fc
            .tuple(...squares.map(() => fc.tuple(pieceId, fc.constantFrom("white", "black"))))
            .map((picks) => ({
              placement: {
                pieces: squares.map((s, i) => ({
                  at: sq(s),
                  piece: picks[i]?.[0],
                  side: picks[i]?.[1],
                })),
              },
            })),
        );

      const tiles = fc
        .uniqueArray(fc.integer({ min: 0, max: cells - 1 }), {
          minLength: 0,
          maxLength: Math.min(4, cells),
        })
        .chain((squares) =>
          fc
            .tuple(
              ...squares.map(() => fc.constantFrom("wall", "hazard", "slow", "shield", "spawn")),
            )
            .map((kinds) => squares.map((s, i) => ({ kind: kinds[i], at: [sq(s)] }))),
        );

      const rules = fc.array(
        fc.oneof(
          fc.record({
            type: fc.constant("promotion"),
            pieces: fc.tuple(pieceId),
            to: fc.tuple(pieceId),
          }),
          fc.record({ type: fc.constant("check"), enforce: fc.boolean() }),
          fc.record({ type: fc.constant("castling"), royal: pieceId, partner: pieceId }),
          fc.record({ type: fc.constant("en_passant"), pieces: fc.tuple(pieceId) }),
        ),
        { maxLength: 4 },
      );

      const event = fc.oneof(
        fc.record({ every_plies: fc.integer({ min: 1, max: 20 }) }),
        fc.record({ on_capture: fc.record({ by: fc.constantFrom("*", ...ids) }) }),
        fc.record({ on_move: fc.record({ piece: pieceId }) }),
        fc.constant({ on_promote: true }),
        fc.constant({ on_turn_start: true }),
        fc.record({ on_piece_lost: fc.record({ piece: pieceId }) }),
        fc.record({
          on_piece_count: fc.record({
            side: fc.constantFrom("white", "black"),
            lte: fc.integer({ min: 0, max: 5 }),
          }),
        }),
      );
      const effect = fc.oneof(
        fc.record({
          transform: fc.record({
            from: fc.constantFrom("*", ...ids),
            to: pieceId,
            scope: fc.constantFrom("both", "mover", "opponent", "trigger_piece"),
          }),
        }),
        fc.record({
          respawn: fc.record({
            piece: fc.constant("trigger_piece"),
            delayTurns: fc.integer({ min: 0, max: 5 }),
          }),
        }),
        fc.record({
          spawn: fc.record({
            piece: pieceId,
            side: fc.constantFrom("mover", "opponent"),
            at: fc.constant("random_empty"),
          }),
        }),
        fc.record({
          remove: fc.record({
            scope: fc.constantFrom("both", "mover", "opponent"),
            piece: pieceId,
          }),
        }),
        fc.record({ merge: fc.record({ a: pieceId, b: pieceId, into: pieceId }) }),
        fc.record({ message: fc.record({ text: text(60) }) }),
        fc.record({
          tile: fc.record({
            op: fc.constantFrom("add", "remove"),
            kind: fc.constantFrom("hazard", "wall"),
            at: fc.array(squareArb, { minLength: 1, maxLength: 3 }),
          }),
        }),
      );
      const triggers = fc
        .array(
          fc.record({
            label: text(30),
            on: event,
            do: fc.array(effect, { minLength: 1, maxLength: 4 }),
          }),
          { maxLength: 4 },
        )
        .map((ts) => ts.map((t, i) => ({ id: `trigger_${i}`, ...t })));

      const abilities = fc
        .uniqueArray(
          fc.constantFrom("teleport", "undo", "swap", "freeze", "shield", "double_move", "summon"),
          { maxLength: 4 },
        )
        .chain((kinds) =>
          fc.tuple(...kinds.map(() => pieceId)).map((ps) =>
            kinds.map((kind, i) => ({
              id: kind,
              kind,
              uses: 1 + (i % 5),
              ...(kind === "summon" ? { params: { piece: ps[i] } } : {}),
              ...(kind === "freeze" || kind === "shield" ? { params: { turns: 1 + (i % 5) } } : {}),
            })),
          ),
        );

      const win = fc.option(
        fc.array(
          fc.oneof(
            fc.constant({ checkmate: true }),
            fc.constant({ capture_royal: true }),
            fc.constant({ eliminate: true }),
            fc.record({ capture_count: fc.integer({ min: 1, max: 20 }) }),
            fc.record({
              reach: fc.record({
                piece: fc.constantFrom("*", ...ids),
                zone: fc.constant("far_rank"),
              }),
            }),
            fc.record({
              survive: fc.record({
                side: fc.constantFrom("white", "black"),
                plies: fc.integer({ min: 1, max: 200 }),
              }),
            }),
            fc.record({ last_piece_standing: pieceId }),
          ),
          { minLength: 1, maxLength: 4 },
        ),
        { nil: undefined },
      );

      const draw = fc.record({
        maxPlies: fc.integer({ min: 20, max: 600 }),
        repetition: fc.option(fc.integer({ min: 2, max: 10 }), { nil: null }),
        noMoves: fc.constantFrom("draw", "lose"),
        stalemate: fc.constantFrom("draw", "lose"),
      });

      const phases = fc
        .array(fc.option(fc.tuple(pieceId, pieceDef(ids)), { nil: undefined }), { maxLength: 2 })
        .map((ps) =>
          ps.map((p, i) => ({ id: `phase_${i}`, ...(p ? { pieces: { [p[0]]: p[1] } } : {}) })),
        );

      return fc
        .record({
          meta: fc.record({
            name: text(40),
            description: text(120),
            theme: fc.constantFrom("classic", "fantasy", "auto"),
          }),
          pieces,
          setup,
          tiles,
          turn: fc.record({
            movesPerTurn: fc.integer({ min: 1, max: 3 }),
            mustCapture: fc.boolean(),
          }),
          rules,
          triggers,
          abilities,
          win,
          draw,
          phases,
        })
        .map(({ tiles: tileDefs, win: w, ...rest }) => ({
          specVersion: 1,
          board: { width, height, tiles: tileDefs },
          ...rest,
          ...(w ? { win: w } : {}),
        }));
    });
}

interface PlayableShape {
  board: { width: number; height: number; tiles: { at: string[] }[] };
  pieces: Record<string, { royal?: boolean }>;
  setup: { placement: { pieces: { at: string; piece: string; side: string }[] } };
  abilities: { kind: string; target?: string }[];
  rules: { type: string; enforce?: boolean }[];
  win?: unknown[];
}

/**
 * Valid specs that also pass the engine's semantic compile most of the time (M3). Repairs what the
 * schema allows but engine L1 rejects: each side gets a piece, tiles under starting pieces go, swap
 * targets a piece, and royal-dependent wins fall back to elimination when a side lacks a royal.
 */
export function makePlayable(raw: Record<string, unknown>): Record<string, unknown> {
  const spec = structuredClone(raw) as unknown as PlayableShape;
  const list = spec.setup.placement.pieces;
  const first = Object.keys(spec.pieces)[0] ?? "A";
  for (const side of ["white", "black"]) {
    if (list.some((p) => p.side === side)) continue;
    const rank = side === "white" ? 1 : spec.board.height;
    for (let f = 0; f < spec.board.width; f++) {
      const at = squareName(f, rank);
      if (!list.some((p) => p.at === at)) {
        list.push({ at, piece: first, side });
        break;
      }
    }
  }
  const occupied = new Set(list.map((p) => p.at));
  spec.board.tiles = spec.board.tiles.filter((t) => !t.at.some((a) => occupied.has(a)));
  for (const a of spec.abilities) if (a.kind === "swap") a.target = "enemy_piece";
  const royalSides = new Set(list.filter((p) => spec.pieces[p.piece]?.royal).map((p) => p.side));
  if (royalSides.size < 2) {
    spec.win = [{ eliminate: true }];
    spec.rules = spec.rules
      .filter((r) => r.type !== "check")
      .concat([{ type: "check", enforce: false }]);
  }
  return spec as unknown as Record<string, unknown>;
}

export function arbitraryPlayableSpec(): fc.Arbitrary<Record<string, unknown>> {
  return arbitraryRuleSpec().map(makePlayable);
}
