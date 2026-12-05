import type { Atom, Effect, TriggerEvent, WinCondition } from "@rf/spec/core";
import { expandVector } from "./geometry.js";
import type { CompiledRules, RulebookSection } from "./types.js";

// Plain-English rulebook (FR-ENG-22), ported from the prototype's describeAtom/rulebook and
// extended for v1. English only for now; a strings module arrives with i18n (specs/12).

const ordinal = (n: number) =>
  `${n}${n % 10 === 1 && n !== 11 ? "st" : n % 10 === 2 && n !== 12 ? "nd" : n % 10 === 3 && n !== 13 ? "rd" : "th"}`;
const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

function dirName(x: number, y: number): string {
  const v = y > 0 ? "forward" : y < 0 ? "backward" : "";
  const h = x > 0 ? "right" : x < 0 ? "left" : "";
  return v && h ? `${v}-${h}` : v || h;
}

export function describeAtom(a: Atom): string {
  const dirs = expandVector(a.vector[0], a.vector[1], a.symmetry);
  const nd = dirs.length;
  const orth = dirs.every(([x, y]) => x === 0 || y === 0);
  const diag = dirs.every(([x, y]) => Math.abs(x) === Math.abs(y));
  const mag = Math.max(Math.abs(a.vector[0]), Math.abs(a.vector[1]));
  let t: string;
  const where =
    nd === 4 && orth
      ? "orthogonally"
      : nd === 4 && diag
        ? "diagonally"
        : nd === 8
          ? "in all 8 directions"
          : dirs.map(([x, y]) => dirName(x, y)).join(" or ");
  if (a.kind === "slide") {
    t = `slides ${where}${a.range ? `, up to ${plural(a.range, "square")}` : ""}`;
  } else if (a.kind === "hop") {
    t = `hops ${where} over exactly one piece${a.range ? ` (up to ${plural(a.range, "square")})` : ""}`;
  } else if ((orth || diag) && nd === 1) {
    t = `steps ${plural(mag, "square")} ${dirName(dirs[0]?.[0] ?? 0, dirs[0]?.[1] ?? 0)}`;
  } else if (nd === 4 && (orth || diag)) {
    t = `steps ${plural(mag, "square")} ${orth ? "orthogonally" : "diagonally"}`;
  } else if (nd === 1) {
    t = `leaps (${Math.abs(a.vector[0])},${Math.abs(a.vector[1])}) ${dirName(dirs[0]?.[0] ?? 0, dirs[0]?.[1] ?? 0)}`;
  } else {
    t = `leaps (${Math.abs(a.vector[0])},${Math.abs(a.vector[1])}) in ${nd === 8 ? "all 8 orientations" : `${nd} directions`}`;
  }
  const tags: string[] = [];
  if (a.mode === "move") tags.push("moves only");
  else if (a.mode === "capture") tags.push("captures only");
  if (a.jump) tags.push("jumps over pieces");
  if (a.pathClear) tags.push("path must be clear");
  if (a.captureStyle === "jump_over") tags.push("captures the pieces it jumps");
  if (a.captureStyle === "withdraw") tags.push("captures by moving away");
  if (a.captureStyle === "none") tags.push("never captures");
  for (const c of a.conditions) {
    if ("first_move" in c) tags.push("first move only");
    else if ("on_rank" in c)
      tags.push(`only from rank ${Array.isArray(c.on_rank) ? c.on_rank.join("/") : c.on_rank}`);
    else if ("min_ply" in c) tags.push(`from ply ${c.min_ply}`);
    else if ("ply_parity" in c) tags.push(`on ${c.ply_parity} plies`);
    else if ("on_tile" in c) tags.push(`only from a ${c.on_tile} tile`);
    else if ("has_tag" in c) tags.push(`only when tagged ${c.has_tag}`);
    else if ("adjacent_friend" in c) tags.push("only next to a friend");
    else if ("not" in c) tags.push("with a negated condition");
  }
  return t + (tags.length ? ` (${tags.join(", ")})` : "");
}

function describeEvent(rules: CompiledRules, e: TriggerEvent): string {
  const nm = (id: string | undefined) =>
    !id || id === "*" ? "a piece" : (rules.base.pieces[id]?.name ?? id);
  if ("every_plies" in e)
    return `Every ${ordinal(e.every_plies)} ply${e.offset ? ` (from ply ${e.offset})` : ""}`;
  if ("on_capture" in e) return `When ${nm(e.on_capture.by)} captures ${nm(e.on_capture.of)}`;
  if ("on_move" in e) return `When ${nm(e.on_move.piece)} moves`;
  if ("on_enter_tile" in e) return `When a piece enters a ${e.on_enter_tile.kind} tile`;
  if ("on_promote" in e) return "When a piece promotes";
  if ("on_piece_count" in e)
    return `When ${e.on_piece_count.side}'s ${nm(e.on_piece_count.piece)} count matches`;
  if ("on_turn_start" in e) return "At the start of each turn";
  return `When ${nm(e.on_piece_lost.piece)} is lost`;
}

function describeEffect(rules: CompiledRules, e: Effect): string {
  const nm = (id: string) => (id === "*" ? "pieces" : (rules.base.pieces[id]?.name ?? id));
  if ("transform" in e)
    return `${nm(e.transform.from)} (${e.transform.scope}) become ${nm(e.transform.to)}`;
  if ("respawn" in e) return `it returns after ${plural(e.respawn.delayTurns, "turn")}`;
  if ("spawn" in e) return `${plural(e.spawn.count, nm(e.spawn.piece))} appear for ${e.spawn.side}`;
  if ("remove" in e)
    return `${e.remove.piece ? nm(e.remove.piece) : "pieces"} (${e.remove.scope}) are removed`;
  if ("merge" in e)
    return `${nm(e.merge.a)} and an adjacent ${nm(e.merge.b)} fuse into ${nm(e.merge.into)}`;
  if ("split" in e)
    return `${nm(e.split.piece)} splits into ${nm(e.split.into[0])} and ${nm(e.split.into[1])}`;
  if ("tile" in e)
    return `${e.tile.kind} tiles ${e.tile.op === "add" ? "appear" : e.tile.op === "remove" ? "disappear" : "move"}`;
  if ("grant_ability" in e)
    return `${e.grant_ability.side} gains ${plural(e.grant_ability.uses, "use")} of ${e.grant_ability.ability}`;
  if ("swap_rule_phase" in e) return `the rules switch to phase "${e.swap_rule_phase.phase}"`;
  return `“${e.message.text}”`;
}

function describeWin(rules: CompiledRules, w: WinCondition): string {
  const nm = (id: string) => (id === "*" ? "any piece" : (rules.base.pieces[id]?.name ?? id));
  if ("checkmate" in w) return "Checkmate the opponent's royal piece.";
  if ("capture_royal" in w) return "Capture the opponent's royal piece.";
  if ("eliminate" in w) return "Eliminate every enemy piece.";
  if ("reach" in w)
    return `Move ${nm(w.reach.piece)} onto ${w.reach.zone === "far_rank" ? "the opponent's back rank" : w.reach.zone.join(", ")}.`;
  if ("capture_count" in w) return `Capture ${plural(w.capture_count, "enemy piece")} first.`;
  if ("control" in w)
    return `Hold ${w.control.squares.join(", ")} with ${nm(w.control.piece)} at the end of ${plural(w.control.turns, "of your turns")} in a row.`;
  if ("survive" in w)
    return `${w.survive.side === "white" ? "White" : "Black"} wins by surviving ${plural(w.survive.plies, "ply")}.`;
  return `A side whose last ${nm(w.last_piece_standing)} is gone loses.`;
}

export function rulebook(rules: CompiledRules): RulebookSection[] {
  const spec = rules.spec;
  const S: RulebookSection[] = [];
  S.push({
    title: "Overview",
    lines: [
      `${spec.meta.name}: ${rules.width}×${rules.height} board, White moves first.`,
      spec.meta.description,
    ].filter(Boolean),
  });
  const tiles = spec.board.tiles.map(
    (t) =>
      `${plural(t.at.length, `${t.kind.replace("_", " ")} square`)}${t.owner !== "any" ? ` (${t.owner})` : ""}`,
  );
  if (tiles.length) S.push({ title: "Board", lines: tiles });
  S.push({
    title: "Pieces",
    lines: rules.pieceTypes.map((id) => {
      const p = rules.base.pieces[id];
      const def = spec.pieces[id];
      const moves = def?.moves.length ? def.moves.map(describeAtom).join("; ") : "cannot move";
      return `${p?.name ?? id}${p?.royal ? " (royal)" : ""}, value ${p && p.value >= 1000 ? "∞" : p?.value}: ${moves}.`;
    }),
  });
  const special: string[] = [];
  const turn = spec.turn;
  if (turn.movesPerTurn > 1)
    special.push(
      `Each turn has ${plural(turn.movesPerTurn, "move")}${rules.base.checkEnforced ? "; giving check ends the turn" : ""}.`,
    );
  if (turn.mustCapture) special.push("Capturing is compulsory when possible.");
  if (turn.passAllowed) special.push("You may pass instead of moving.");
  for (const r of spec.rules) {
    if (r.type === "promotion")
      special.push(
        `${r.pieces.join("/")} reaching ${r.zone === "far_rank" ? "the far rank" : "a promotion zone"} promotes to ${r.to.join(" / ")}.`,
      );
    if (r.type === "castling") special.push(`Castling: ${r.royal} with ${r.partner}.`);
    if (r.type === "en_passant") special.push(`En passant applies to ${r.pieces.join("/")}.`);
  }
  special.push(
    rules.base.checkEnforced
      ? "Check is enforced: you may not leave your royal piece capturable."
      : "Check is not enforced.",
  );
  S.push({ title: "Special rules", lines: special });
  if (spec.triggers.length) {
    S.push({
      title: "Triggers",
      lines: spec.triggers.map(
        (t) =>
          `${t.label || describeEvent(rules, t.on)}: ${t.do.map((e) => describeEffect(rules, e)).join("; ")}.`,
      ),
    });
  }
  if (spec.phases.length)
    S.push({
      title: "Phases",
      lines: spec.phases.map(
        (p) =>
          `Phase "${p.id}" changes ${[p.pieces && "pieces", p.rules && "rules", p.win && "how to win"].filter(Boolean).join(", ") || "nothing"}.`,
      ),
    });
  if (spec.abilities.length) {
    S.push({
      title: "Abilities",
      lines: spec.abilities.map(
        (a) =>
          `${a.label || a.kind}: ${plural(a.uses, "use")} per player${a.cooldownTurns ? `, cooldown ${plural(a.cooldownTurns, "turn")}` : ""}${a.consumesTurn && a.kind !== "double_move" ? ", uses your move" : ""}.`,
      ),
    });
  }
  const draw = spec.draw;
  S.push({
    title: "How to win",
    lines: [
      ...rules.base.win.map((w) => describeWin(rules, w)),
      `Drawn after ${draw.maxPlies} plies${draw.repetition ? ` or when a position repeats ${draw.repetition} times` : ""}.`,
    ],
  });
  return S;
}

/** Mechanic tags for discovery and search (FR-ENG-22, 14). */
export function features(rules: CompiledRules): string[] {
  const spec = rules.spec;
  const f = new Set<string>([`${rules.width}x${rules.height}`]);
  for (const t of spec.board.tiles) f.add(`${t.kind}s`);
  if (spec.board.mask) f.add("shaped_board");
  for (const def of Object.values(spec.pieces)) {
    for (const a of def.moves) {
      if (a.kind === "hop") f.add("hoppers");
      if (a.captureStyle !== "replace") f.add(a.captureStyle);
    }
    if (def.immune) f.add("immunity");
  }
  for (const r of spec.rules) if (r.type !== "check") f.add(r.type);
  if (rules.base.checkEnforced) f.add("check");
  for (const t of spec.triggers) for (const e of t.do) f.add(Object.keys(e)[0] ?? "");
  for (const a of spec.abilities) f.add(a.kind);
  if (spec.phases.length) f.add("phases");
  for (const w of rules.base.win) f.add(Object.keys(w)[0] ?? "");
  if (spec.turn.movesPerTurn > 1) f.add("multi_move");
  f.delete("");
  return [...f].sort();
}
