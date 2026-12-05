import { Worker } from "node:worker_threads";
import { loadPreset, normalize } from "@rf/spec";
import {
  applyMove,
  compile,
  initialState,
  legalMoves,
  moveKey,
  moveToString,
  stateToJSON,
  type CompiledRules,
  type GameState,
  type Move,
} from "@rf/engine";
import { describe, expect, it } from "vitest";
import { adaptiveDepth, chooseMove, evaluate, hasRandomRules } from "../src/index.js";

const K = {
  name: "K",
  royal: true,
  moves: [
    { kind: "leap", vector: [1, 0], symmetry: "all" },
    { kind: "leap", vector: [1, 1], symmetry: "all" },
  ],
};
const Q = {
  name: "Q",
  value: 9,
  moves: [
    { kind: "slide", vector: [1, 0], symmetry: "all" },
    { kind: "slide", vector: [1, 1], symmetry: "all" },
  ],
};
const R = { name: "R", value: 5, moves: [{ kind: "slide", vector: [1, 0], symmetry: "all" }] };

function position(
  place: Record<string, string>,
  extra: Record<string, unknown> = {},
  sideToMove: 0 | 1 = 0,
) {
  const list = Object.entries(place).map(([at, ch]) => ({
    at,
    piece: ch.toUpperCase(),
    side: ch === ch.toUpperCase() ? "white" : "black",
  }));
  const n = normalize({ pieces: { K, Q, R }, ...extra, setup: { placement: { pieces: list } } });
  if (!n.spec) throw new Error(JSON.stringify(n.errors));
  const c = compile(n.spec);
  if (!c.ok) throw new Error(JSON.stringify(c.errors));
  const s: GameState = { ...initialState(c.value, [1, 2, 3, 4]), sideToMove: sideToMove };
  return { rules: c.value, s };
}
const text = (rules: CompiledRules, m: Move | null) => (m ? moveToString(rules, m) : "none");

describe("FR-BOT-1: levels play legal moves within budget", () => {
  const rules = compile(loadPreset("classic"));
  if (!rules.ok) throw new Error("classic");
  const s = initialState(rules.value, [1, 2, 3, 4]);
  for (const level of ["easy", "medium", "hard"] as const) {
    it(`FR-BOT-1: ${level} returns a legal move from the classic start`, () => {
      const r = chooseMove(rules.value, s, { level });
      const keys = legalMoves(rules.value, s).map(moveKey);
      expect(r.move && keys.includes(moveKey(r.move))).toBe(true);
    });
  }
  it("FR-BOT-1: time mode respects the budget with an injected clock", () => {
    let t = 0;
    const r = chooseMove(rules.value, s, {
      level: "hard",
      mode: "time",
      timeMs: 1500,
      now: () => (t += 1),
    });
    expect(r.move).not.toBeNull();
    expect(r.nodes).toBeLessThan(1600 * 64 + 64); // the clock is polled every 64 nodes
  });
});

describe("FR-BOT-2: variant-aware evaluation", () => {
  it("FR-BOT-2: material counts and is symmetric between the two points of view", () => {
    const { rules, s } = position({ a1: "R", h1: "K", a8: "k" });
    expect(evaluate(rules, s, 0)).toBeGreaterThan(400);
    expect(evaluate(rules, s, 1)).toBe(-evaluate(rules, s, 0));
  });
  it("FR-BOT-2: goal progress rewards getting closer to a reach zone", () => {
    const near = position(
      { a7: "R", h1: "K", h8: "k" },
      { win: [{ reach: { piece: "R", zone: "far_rank" } }, { capture_royal: true }] },
    );
    const far = position(
      { a2: "R", h1: "K", h8: "k" },
      { win: [{ reach: { piece: "R", zone: "far_rank" } }, { capture_royal: true }] },
    );
    expect(evaluate(near.rules, near.s, 0)).toBeGreaterThan(evaluate(far.rules, far.s, 0));
  });
  it("FR-BOT-2: unused ability uses are worth a little", () => {
    const a = position(
      { a1: "R", h1: "K", h8: "k" },
      { abilities: [{ id: "tp", kind: "teleport", uses: 2 }] },
    );
    const b = position({ a1: "R", h1: "K", h8: "k" });
    expect(evaluate(a.rules, { ...a.s, abilityUses: [{ tp: 2 }, { tp: 0 }] }, 0)).toBeGreaterThan(
      evaluate(b.rules, b.s, 0),
    );
  });
});

describe("FR-BOT-1/2: tactics", () => {
  it("FR-BOT-1: every level takes a free queen", () => {
    const { rules, s } = position({ a1: "R", h1: "K", a5: "q", h8: "k" });
    for (const level of ["easy", "medium", "hard"] as const)
      expect(text(rules, chooseMove(rules, s, { level }).move)).toBe("a1a5");
  });
  it("FR-BOT-1: Medium and Hard find mate in one (back-rank)", () => {
    // K g6 covers g7/h7; Ra8 is mate.
    const { rules, s } = position({ a1: "R", g6: "K", h8: "k" }, {}, 0);
    for (const level of ["medium", "hard"] as const) {
      const r = chooseMove(rules, s, { level });
      expect(text(rules, r.move), level).toBe("a1a8");
      const after = applyMove(rules, s, r.move as Move).state;
      expect(legalMoves(rules, after).length, level).toBe(0);
    }
  });
  it("FR-BOT-1: Medium does not hang its knight to a recapture (regression: noise on bounds)", () => {
    const c = compile(loadPreset("classic"));
    if (!c.ok) throw new Error("classic");
    let s = initialState(c.value, [2, 2, 3, 4]);
    for (const t of ["g1f3", "c7c5", "c2c4", "b8a6", "d2d4", "a6b4", "e2e4"]) {
      s = applyMove(
        c.value,
        s,
        legalMoves(c.value, s).find((m) => moveToString(c.value, m) === t) as Move,
      ).state;
    }
    expect(text(c.value, chooseMove(c.value, s, { level: "medium" }).move)).not.toBe("b4c2");
  });
});

describe("FR-BOT-3: abilities", () => {
  // A teleport onto the reach zone wins at once.
  const spec = {
    abilities: [{ id: "tp", kind: "teleport", uses: 1 }],
    win: [{ reach: { piece: "R", zone: ["h8"] } }, { capture_royal: true }],
  };
  it("FR-BOT-3: Medium and Hard use a winning teleport; Easy never uses abilities", () => {
    const { rules, s } = position({ a1: "R", a2: "K", c3: "k" }, spec);
    for (const level of ["medium", "hard"] as const)
      expect(text(rules, chooseMove(rules, s, { level }).move)).toBe("@tp a1>h8");
    expect(chooseMove(rules, s, { level: "easy" }).move?.kind).toBe("move");
  });
});

describe("FR-BOT-4/5: adaptive depth and chance nodes", () => {
  it("FR-BOT-4: depth drops as branching or trigger density rises", () => {
    const c = compile(loadPreset("classic"));
    const m = compile(loadPreset("merge_masters"));
    if (!c.ok || !m.ok) throw new Error("presets");
    expect(adaptiveDepth(c.value, 20, 20000, 10)).toBeGreaterThan(
      adaptiveDepth(c.value, 400, 20000, 10),
    );
    expect(adaptiveDepth(m.value, 20, 20000, 10)).toBe(adaptiveDepth(c.value, 20, 20000, 10) - 1);
  });
  it("FR-BOT-5: rulesets with seeded randomness are detected and still searched", () => {
    const { rules, s } = position(
      { a1: "R", h1: "K", h8: "k" },
      {
        triggers: [
          {
            id: "coin",
            on: { every_plies: 1 },
            if: [{ random: { p: 0.5 } }],
            do: [{ message: { text: "x" } }],
          },
        ],
      },
    );
    expect(hasRandomRules(rules)).toBe(true);
    expect(chooseMove(rules, s, { level: "medium" }).move).not.toBeNull();
  });
});

describe("FR-BOT-6/7: abort and determinism", () => {
  const c = compile(loadPreset("classic"));
  if (!c.ok) throw new Error("classic");
  const s = initialState(c.value, [3, 3, 3, 3]);
  it("FR-BOT-6: an aborted search still returns a legal move", () => {
    const signal = { aborted: true };
    const r = chooseMove(c.value, s, { level: "hard", signal });
    expect(r.aborted).toBe(true);
    expect(legalMoves(c.value, s).map(moveKey)).toContain(moveKey(r.move as Move));
  });
  it("FR-BOT-6: a stop flag set by another thread stops the search", () => {
    const flag = new Int32Array(new SharedArrayBuffer(4));
    Atomics.store(flag, 0, 1);
    expect(chooseMove(c.value, s, { level: "hard", stopFlag: flag }).aborted).toBe(true);
  });
  it("FR-BOT-7: same seed and node budget → same move, for every level", () => {
    for (const level of ["easy", "medium", "hard"] as const) {
      const a = chooseMove(c.value, s, { level, seed: 9 });
      const b = chooseMove(c.value, s, { level, seed: 9 });
      expect(moveKey(a.move as Move)).toBe(moveKey(b.move as Move));
      expect(a.nodes).toBe(b.nodes);
    }
  });
});

describe("FR-BOT-8: runs in a worker", () => {
  it("FR-BOT-8: a Node worker_threads round trip returns a legal move", async () => {
    const spec = loadPreset("classic");
    const c = compile(spec);
    if (!c.ok) throw new Error("classic");
    const s = initialState(c.value, [1, 2, 3, 4]);
    // Run the built entry (the package builds before tests in turbo).
    const worker = new Worker(new URL("../dist/worker/node-worker.js", import.meta.url));
    const reply = await new Promise<{ type: string; move: Move }>((resolve, reject) => {
      worker.once("message", resolve);
      worker.once("error", reject);
      worker.postMessage({
        type: "choose",
        id: 1,
        spec,
        state: stateToJSON(s),
        options: { level: "medium" },
      });
    });
    await worker.terminate();
    expect(reply.type).toBe("result");
    expect(legalMoves(c.value, s).map(moveKey)).toContain(moveKey(reply.move));
  });
});
