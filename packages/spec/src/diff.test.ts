import { describe, expect, it } from "vitest";
import { specDiff } from "./diff.js";
import { loadPreset } from "./presets/index.js";

describe("FR-SPEC-12: specDiff", () => {
  it("FR-SPEC-12: a spec has no diff with itself", () => {
    const s = loadPreset("rule_roulette");
    expect(specDiff(s, structuredClone(s))).toEqual([]);
  });

  it("FR-SPEC-12: a changed atom is reported at its exact path", () => {
    const a = loadPreset("classic");
    const b = structuredClone(a);
    if (b.pieces.N?.moves[0]) b.pieces.N.moves[0].vector = [1, 3];
    expect(specDiff(a, b)).toEqual([
      { path: "pieces.N.moves.0.vector.1", op: "change", before: 2, after: 3 },
    ]);
  });

  it("FR-SPEC-12: triggers are matched by id, so add/remove/reorder read naturally", () => {
    const a = loadPreset("rule_roulette");
    const b = structuredClone(a);
    b.triggers.reverse();
    expect(specDiff(a, b)).toEqual([]);
    const removed = b.triggers.pop();
    const diff = specDiff(a, b);
    expect(diff).toEqual([{ path: `triggers[id=${removed?.id}]`, op: "remove", before: removed }]);
    expect(specDiff(b, a)).toEqual([
      { path: `triggers[id=${removed?.id}]`, op: "add", after: removed },
    ]);
  });

  it("FR-SPEC-12: added and removed keys are reported", () => {
    expect(specDiff({ a: 1 }, { b: 2 })).toEqual([
      { path: "a", op: "remove", before: 1 },
      { path: "b", op: "add", after: 2 },
    ]);
  });
});
