import { loadPreset } from "@rf/spec";
import { describe, expect, it } from "vitest";
import { CASES } from "../evals/cases.mjs";
import { checkProperties, type Prop } from "../src/index.js";

const isEditProp = (p: Prop) => "onlyChanges" in p || "unchanged" in p;

describe("06: eval suite (150 cases)", () => {
  it("06: 150 unique cases in the planned mix", () => {
    expect(CASES).toHaveLength(150);
    expect(new Set(CASES.map((c) => c.id)).size).toBe(150);
    const mix: Record<string, number> = {};
    for (const c of CASES) mix[c.category] = (mix[c.category] ?? 0) + 1;
    expect(mix).toEqual({
      edit: 40,
      new: 40,
      mechanic: 30,
      ambiguous: 15,
      reject: 10,
      preserve: 15,
    });
  });

  it("06: edits start from a loadable preset; rejects carry no properties", () => {
    for (const c of CASES) {
      if (c.mode === "edit") expect(c.current, c.id).not.toBeNull();
      if (c.current) expect(() => loadPreset(c.current ?? ""), c.id).not.toThrow();
      if (c.expect === "reject") expect(c.props, c.id).toEqual([]);
      else if (c.category !== "ambiguous") expect(c.props.length, c.id).toBeGreaterThan(0);
    }
  });

  it("06: every property is in the vocabulary and is not already true of the starting spec", () => {
    const vacuous: string[] = [];
    for (const c of CASES) {
      const base = loadPreset(c.current ?? "classic");
      const r = checkProperties(base, c.props, c.current ? base : undefined);
      for (const x of r.results)
        expect(x.why, `${c.id} ${JSON.stringify(x.prop)}`).not.toBe("unknown property");
      // Edit cases: the request must change something, so at least one non-diff prop fails on the input.
      const semantic = r.results.filter((x) => !isEditProp(x.prop));
      if (c.current && semantic.length > 0 && semantic.every((x) => x.pass)) vacuous.push(c.id);
    }
    expect(vacuous).toEqual([]);
  });
});
