import { compile, initialState } from "@rf/engine";
import { specDiff } from "@rf/spec";
import { canonicalJSON, type RuleSpec } from "@rf/spec/core";
import { getAtPath } from "./explain.js";

/**
 * Expected properties for eval cases (06 §Evaluation suite): assertions about the meaning of a
 * spec, not its exact JSON, so any correct encoding passes.
 */
export type Prop =
  /** A piece exists whose id or name matches (case-insensitive substring for names). */
  | { hasPiece: { id?: string; name?: string } }
  /** Some piece (selected by id or name) has an atom matching every given field. */
  | {
      pieceMove: {
        piece: string;
        kind?: "leap" | "slide" | "hop";
        /** Matches the vector up to the atom's symmetry (and swap for "all"). */
        vector?: [number, number];
        mode?: "move" | "capture" | "both";
        captureStyle?: string;
        hasCondition?: string;
        range?: number;
        jump?: boolean;
        pathClear?: boolean;
      };
    }
  /** Some atom of the piece can produce displacement [dx, dy] (leaps exactly; slides by multiples within range). */
  | { reaches: { piece: string; to: [number, number]; mode?: "move" | "capture" } }
  | { notReaches: { piece: string; to: [number, number]; mode?: "move" | "capture" } }
  /** No atom of the piece can capture. */
  | { noCapture: string }
  /** Pieces of a type on the board at the start (engine initial state). */
  | { startCount: { piece: string; side: "white" | "black"; count?: number; min?: number } }
  | { jsonEquals: { path: string; value: unknown } }
  | { jsonExists: string }
  | { noAbility: string }
  | { noTile: string }
  /** The promotion rule's targets are exactly these pieces. */
  | { promotionTo: string[] }
  | { anyOf: Prop[] }
  | { not: Prop }
  /** A tile of this kind covers the square. */
  | { tileAt: { kind: string; square: string } }
  | { pieceLacksVector: { piece: string; vector: [number, number] } }
  | { pieceRoyal: { piece: string; royal: boolean } }
  | { pieceImmune: { piece: string } }
  | { hasAbility: { kind: string; uses?: number } }
  | { hasTrigger: { on?: string; effect?: string } }
  | { hasTile: { kind: string } }
  | { hasRule: { type: string } }
  | { lacksRule: { type: string } }
  /** A win condition by key; with `value`, its value must contain these fields. */
  | { winIncludes: string | { key: string; value?: unknown } }
  | { noWin: true }
  | { board: { width?: number; height?: number } }
  | { turn: { movesPerTurn?: number; mustCapture?: boolean } }
  | { phases: { min: number } }
  | { drawMaxPlies: number }
  /** Edits: every diff path starts with one of these prefixes. */
  | { onlyChanges: string[] }
  /** Edits: none of the diff paths start with these prefixes. */
  | { unchanged: string[] };

export interface PropResult {
  prop: Prop;
  pass: boolean;
  why?: string;
}

const lc = (s: string) => s.toLowerCase();

const PIECE_ID = /^[A-Z][A-Z0-9]{0,3}$/;

/**
 * Resolve a piece reference. Id-shaped refs ("P", "N") match only that id; names ("Knight",
 * "Archbishop") match whole words of a piece's name, case-insensitive. (A substring match once
 * turned a missing "P" into "Bishop", failing correct answers.)
 */
export function findPieces(spec: RuleSpec, ref: string): string[] {
  if (spec.pieces[ref]) return [ref];
  if (PIECE_ID.test(ref)) return [];
  const escaped = lc(ref).replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const word = new RegExp(`\\b${escaped}\\b`);
  return Object.entries(spec.pieces)
    .filter(([, p]) => p.name && word.test(lc(p.name)))
    .map(([id]) => id);
}

/** All vectors an atom covers after applying its symmetry. */
export function expandVector(v: readonly [number, number], symmetry: string): string[] {
  const [x, y] = v;
  const out = new Set<string>([`${x},${y}`]);
  if (symmetry === "x" || symmetry === "xy" || symmetry === "all") out.add(`${-x},${y}`);
  if (symmetry === "y" || symmetry === "xy" || symmetry === "all") out.add(`${x},${-y}`);
  if (symmetry === "xy" || symmetry === "all") out.add(`${-x},${-y}`);
  if (symmetry === "all") for (const s of [...out]) out.add(s.split(",").reverse().join(","));
  return [...out];
}

function atoms(spec: RuleSpec, ref: string) {
  return findPieces(spec, ref).flatMap((id) => spec.pieces[id]?.moves ?? []);
}

const oneKey = (o: object) => Object.keys(o)[0] ?? "";

/** Partial deep match: every field in `expected` equals the one in `actual` (arrays compared as sets of JSON). */
function contains(actual: unknown, expected: unknown): boolean {
  if (Array.isArray(expected)) {
    if (!Array.isArray(actual)) return false;
    const a = new Set(actual.map((x) => canonicalJSON(x)));
    return expected.every((x) => a.has(canonicalJSON(x))) && actual.length === expected.length;
  }
  if (typeof expected === "object" && expected !== null) {
    if (typeof actual !== "object" || actual === null) return false;
    return Object.entries(expected).every(([k, v]) =>
      contains((actual as Record<string, unknown>)[k], v),
    );
  }
  if (actual === undefined || expected === undefined) return actual === expected;
  return canonicalJSON(actual) === canonicalJSON(expected);
}

type AtomLike = RuleSpec["pieces"][string]["moves"][number];

function atomReaches(a: AtomLike, dx: number, dy: number, mode?: "move" | "capture"): boolean {
  if (mode && a.mode !== mode && a.mode !== "both") return false;
  for (const s of expandVector(a.vector, a.symmetry)) {
    const [vx, vy] = s.split(",").map(Number) as [number, number];
    if (a.kind === "leap") {
      if (vx === dx && vy === dy) return true;
      continue;
    }
    // slide and hop travel along the vector: displacement k·v for k ≥ 1 (≤ range when set)
    const k = vx !== 0 ? dx / vx : dy / vy;
    if (
      Number.isInteger(k) &&
      k >= 1 &&
      vx * k === dx &&
      vy * k === dy &&
      (a.range === undefined || k <= a.range)
    )
      return true;
  }
  return false;
}

function startCounts(spec: RuleSpec): Map<string, number> | null {
  const c = compile(spec);
  if (!c.ok) return null;
  const s = initialState(c.value, [1, 2, 3, 4]);
  const m = new Map<string, number>();
  for (const p of s.pieces) {
    if (!p || p.square < 0) continue;
    const k = `${p.side === 0 ? "white" : "black"}:${p.type}`;
    m.set(k, (m.get(k) ?? 0) + 1);
  }
  return m;
}

export function checkProp(spec: RuleSpec, prop: Prop, current?: RuleSpec): PropResult {
  const r = (pass: boolean, why?: string): PropResult => ({
    prop,
    pass,
    ...(pass || !why ? {} : { why }),
  });
  if ("hasPiece" in prop) {
    const { id, name } = prop.hasPiece;
    const ok = Object.entries(spec.pieces).some(
      ([pid, p]) => (!id || pid === id) && (!name || lc(p.name).includes(lc(name))),
    );
    return r(ok, "no such piece");
  }
  if ("pieceMove" in prop) {
    const m = prop.pieceMove;
    const list = atoms(spec, m.piece);
    if (!list.length) return r(false, `no piece ${m.piece}`);
    const ok = list.some(
      (a) =>
        (!m.kind || a.kind === m.kind) &&
        (!m.vector ||
          expandVector(a.vector, a.symmetry).includes(`${m.vector[0]},${m.vector[1]}`)) &&
        (!m.mode || a.mode === m.mode || a.mode === "both") &&
        (!m.captureStyle || a.captureStyle === m.captureStyle) &&
        (!m.hasCondition || a.conditions.some((c) => oneKey(c) === m.hasCondition)) &&
        (m.range === undefined || a.range === m.range) &&
        (m.jump === undefined || a.jump === m.jump) &&
        (m.pathClear === undefined || a.pathClear === m.pathClear),
    );
    return r(ok, "no matching move");
  }
  if ("pieceLacksVector" in prop) {
    const { piece, vector } = prop.pieceLacksVector;
    const ids = findPieces(spec, piece);
    if (!ids.length) return r(false, `no piece ${piece}`);
    const has = atoms(spec, piece).some((a) =>
      expandVector(a.vector, a.symmetry).includes(`${vector[0]},${vector[1]}`),
    );
    return r(!has, "vector still present");
  }
  if ("pieceRoyal" in prop) {
    const ids = findPieces(spec, prop.pieceRoyal.piece);
    return r(
      ids.length > 0 && ids.every((id) => spec.pieces[id]?.royal === prop.pieceRoyal.royal),
      "royal flag differs",
    );
  }
  if ("pieceImmune" in prop) {
    const ids = findPieces(spec, prop.pieceImmune.piece);
    return r(
      ids.some((id) => {
        const im = spec.pieces[id]?.immune;
        return !!im && ((im.capturedBy?.length ?? 0) > 0 || (im.onTiles?.length ?? 0) > 0);
      }),
      "not immune",
    );
  }
  if ("hasAbility" in prop) {
    const { kind, uses } = prop.hasAbility;
    return r(
      spec.abilities.some((a) => a.kind === kind && (uses === undefined || a.uses === uses)),
      "no such ability",
    );
  }
  if ("hasTrigger" in prop) {
    const { on, effect } = prop.hasTrigger;
    const all = [...spec.triggers];
    return r(
      all.some(
        (t) => (!on || oneKey(t.on) === on) && (!effect || t.do.some((e) => oneKey(e) === effect)),
      ),
      "no such trigger",
    );
  }
  if ("hasTile" in prop)
    return r(
      spec.board.tiles.some((t) => t.kind === prop.hasTile.kind),
      "no such tile",
    );
  if ("hasRule" in prop)
    return r(
      spec.rules.some((x) => x.type === prop.hasRule.type),
      "rule missing",
    );
  if ("lacksRule" in prop)
    return r(
      !spec.rules.some((x) => x.type === prop.lacksRule.type && (x.type !== "check" || x.enforce)),
      "rule still present",
    );
  if ("reaches" in prop || "notReaches" in prop) {
    const q = "reaches" in prop ? prop.reaches : prop.notReaches;
    const list = atoms(spec, q.piece);
    if (!list.length && "reaches" in prop) return r(false, `no piece ${q.piece}`);
    const hit = list.some((a) => atomReaches(a, q.to[0], q.to[1], q.mode));
    return "reaches" in prop ? r(hit, "cannot reach") : r(!hit, "still reaches");
  }
  if ("noCapture" in prop) {
    const list = atoms(spec, prop.noCapture);
    if (!list.length) return r(false, `no piece ${prop.noCapture}`);
    return r(
      list.every((a) => a.mode === "move" || a.captureStyle === "none"),
      "can capture",
    );
  }
  if ("startCount" in prop) {
    const q = prop.startCount;
    const counts = startCounts(spec);
    if (!counts) return r(false, "spec does not compile");
    const ids = findPieces(spec, q.piece);
    const n = ids.reduce((sum, id) => sum + (counts.get(`${q.side}:${id}`) ?? 0), 0);
    const ok = (q.count === undefined || n === q.count) && (q.min === undefined || n >= q.min);
    return r(ok, `found ${n}`);
  }
  if ("jsonEquals" in prop)
    return r(
      contains(getAtPath(spec, prop.jsonEquals.path), prop.jsonEquals.value),
      "value differs",
    );
  if ("jsonExists" in prop) {
    const v = getAtPath(spec, prop.jsonExists);
    return r(v !== undefined && v !== null && !(Array.isArray(v) && v.length === 0), "missing");
  }
  if ("noAbility" in prop)
    return r(!spec.abilities.some((a) => a.kind === prop.noAbility), "ability present");
  if ("noTile" in prop)
    return r(!spec.board.tiles.some((t) => t.kind === prop.noTile), "tile present");
  if ("promotionTo" in prop) {
    const rule = spec.rules.find((x) => x.type === "promotion");
    if (!rule || rule.type !== "promotion") return r(false, "no promotion rule");
    const want = new Set(prop.promotionTo.flatMap((ref) => findPieces(spec, ref)));
    return r(
      want.size === rule.to.length && rule.to.every((x) => want.has(x)),
      `targets ${rule.to.join(",")}`,
    );
  }
  if ("anyOf" in prop) {
    const results = prop.anyOf.map((p) => checkProp(spec, p, current));
    return r(
      results.some((x) => x.pass),
      results
        .map((x) => x.why)
        .filter(Boolean)
        .join(" / "),
    );
  }
  if ("not" in prop) return r(!checkProp(spec, prop.not, current).pass, "negated property holds");
  if ("tileAt" in prop) {
    const { kind, square } = prop.tileAt;
    return r(
      spec.board.tiles.some((t) => t.kind === kind && t.at.includes(square)),
      "no such tile there",
    );
  }
  if ("winIncludes" in prop) {
    const wins = [...(spec.win ?? []), ...spec.phases.flatMap((p) => p.win ?? [])];
    const w = typeof prop.winIncludes === "string" ? { key: prop.winIncludes } : prop.winIncludes;
    return r(
      wins.some(
        (x) =>
          oneKey(x) === w.key &&
          (w.value === undefined || contains((x as Record<string, unknown>)[w.key], w.value)),
      ),
      "win condition missing",
    );
  }
  if ("noWin" in prop)
    return r(
      spec.win === undefined ||
        (spec.win.length === 1 && oneKey(spec.win[0] ?? {}) === "checkmate"),
      "win was set",
    );
  if ("board" in prop) {
    const { width, height } = prop.board;
    return r(
      (width === undefined || spec.board.width === width) &&
        (height === undefined || spec.board.height === height),
      "board size differs",
    );
  }
  if ("turn" in prop) {
    const t = prop.turn;
    return r(
      (t.movesPerTurn === undefined || spec.turn.movesPerTurn === t.movesPerTurn) &&
        (t.mustCapture === undefined || spec.turn.mustCapture === t.mustCapture),
      "turn rules differ",
    );
  }
  if ("phases" in prop) return r(spec.phases.length >= prop.phases.min, "too few phases");
  if ("drawMaxPlies" in prop)
    return r(spec.draw.maxPlies === prop.drawMaxPlies, "maxPlies differs");
  if ("onlyChanges" in prop || "unchanged" in prop) {
    if (!current) return r(false, "no current spec to compare");
    const paths = specDiff(current, spec)
      .map((d) => d.path)
      // Names and descriptions may change with any edit.
      .filter((p) => !p.startsWith("meta."));
    if ("onlyChanges" in prop) {
      const bad = paths.filter((p) => !prop.onlyChanges.some((pre) => p.startsWith(pre)));
      return r(bad.length === 0, `unexpected changes: ${bad.slice(0, 5).join(", ")}`);
    }
    const bad = paths.filter((p) => prop.unchanged.some((pre) => p.startsWith(pre)));
    return r(bad.length === 0, `changed: ${bad.slice(0, 5).join(", ")}`);
  }
  return r(false, "unknown property");
}

export function checkProperties(
  spec: RuleSpec,
  props: readonly Prop[],
  current?: RuleSpec,
): { passed: number; total: number; results: PropResult[] } {
  const results = props.map((p) => checkProp(spec, p, current));
  return { passed: results.filter((x) => x.pass).length, total: results.length, results };
}
