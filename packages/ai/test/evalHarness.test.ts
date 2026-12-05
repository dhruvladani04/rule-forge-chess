import { loadPreset } from "@rf/spec";
import { describe, expect, it } from "vitest";
import {
  labelFor,
  renderCompatTs,
  renderCompatibilityMd,
  runCase,
  runSuite,
  sampleCases,
  spread,
  summarize,
  type CaseOutcome,
  type EvalCase,
  type RunCaseContext,
} from "../src/eval/harness.js";
import { AIError, type AISettings } from "../src/index.js";
import { CASES } from "../evals/cases.mjs";
import { classify, fakeProvider, fixtureFetch, ok, type Step } from "./helpers.js";

const classic = loadPreset("classic");
const camel = structuredClone(classic);
(camel.pieces.N as { moves: unknown[] }).moves = [
  { kind: "leap", vector: [1, 3], symmetry: "all" },
];
const broken = {
  ...structuredClone(classic),
  rules: [{ type: "promotion", pieces: ["P"], to: ["Z"] }],
};

const settings: AISettings = {
  main: { provider: "gemini", model: "gemini-3.8-flash", key: "AIzaEVALKEY0123456789abcdefghijk" },
  mode: "proxy",
};

function ctx(steps: Step[]): { c: RunCaseContext; calls: () => number } {
  const llm = fakeProvider(steps);
  let t = 0;
  return {
    c: {
      settings,
      runtime: {
        fetch: fixtureFetch().fetch,
        now: () => (t += 10),
        providers: { gemini: llm.provider },
      },
    },
    calls: llm.calls,
  };
}

const camelCase: EvalCase = {
  id: "t01",
  category: "edit",
  mode: "edit",
  current: "classic",
  expect: "ok",
  complexity: 0,
  text: "Knights leap (1,3)",
  props: [
    { reaches: { piece: "N", to: [1, 3] } },
    { notReaches: { piece: "N", to: [1, 2] } },
    { onlyChanges: ["pieces.N"] },
  ],
};

const ask: Step = () => ({
  json: {
    status: "clarify",
    summary: "?",
    questions: [{ id: "who", q: "Who?", options: ["Both", "White"], default: "Both" }],
  },
});

describe("06: eval harness (offline, scripted provider)", () => {
  it("06: a first-try valid edit is graded against its properties, with cost and models", async () => {
    const { c } = ctx([classify("edit", false, 0), ok(camel)]);
    const o = await runCase(camelCase, c);
    expect(o).toMatchObject({
      status: "ok",
      firstTryValid: true,
      afterRepairValid: true,
      propsPassed: 3,
      propsTotal: 3,
      repairs: 0,
      calls: 2,
    });
    expect(o.costUsd).toBeCloseTo(2 * ((1000 * 0.75 + 200 * 3.75) / 1e6), 10);
    expect(o.models).toEqual(["gemini:gemini-3.8-flash"]);
    expect(o.ms).toBeGreaterThan(0);
  });

  it("06: questions are answered with the defaults and still count as first try", async () => {
    const { c, calls } = ctx([classify("edit", true, 2), ask, ok(camel)]);
    const o = await runCase(camelCase, c);
    expect(o).toMatchObject({
      status: "ok",
      clarified: true,
      firstTryValid: true,
      afterRepairValid: true,
      calls: 3,
    });
    expect(calls()).toBe(3);
  });

  it("06: a repaired spec is valid after repair but not first try; property failures are listed", async () => {
    const { c } = ctx([classify("edit", false, 1), ok(broken), ok(classic)]);
    const o = await runCase(camelCase, c);
    expect(o).toMatchObject({
      status: "ok",
      firstTryValid: false,
      afterRepairValid: true,
      repairs: 1,
      propsPassed: 1,
    });
    expect(o.propFailures.join(" ")).toContain("cannot reach");
  });

  it("06: rejects score as valid only when refused; a spec for an off-topic request fails", async () => {
    const offTopic: EvalCase = {
      ...camelCase,
      id: "r",
      category: "reject",
      expect: "reject",
      props: [],
      text: "Write a poem",
    };
    expect((await runCase(offTopic, ctx([classify("off_topic")]).c)).afterRepairValid).toBe(true);
    const o = await runCase(offTopic, ctx([classify("edit"), ok(camel)]).c);
    expect(o).toMatchObject({ status: "ok", firstTryValid: false, afterRepairValid: false });
  });

  it("06: provider errors become status error with the scrubbed message, not a crash", async () => {
    const { c } = ctx([() => new AIError("auth", "gemini", { status: 401 })]);
    const o = await runCase(camelCase, c);
    expect(o.status).toBe("error");
    expect(o.error?.kind).toBe("auth");
    expect(JSON.stringify(o)).not.toContain(settings.main.key);
  });

  it("06: runSuite keeps case order and honours shouldStop", async () => {
    const steps: Step[] = [];
    for (let i = 0; i < 6; i++) steps.push(classify("edit", false, 0), ok(camel));
    const { c } = ctx(steps);
    const seen: string[] = [];
    const out = await runSuite(
      [camelCase, { ...camelCase, id: "t02" }, { ...camelCase, id: "t03" }],
      c,
      {
        concurrency: 1,
        onCase: (o) => seen.push(o.id),
        shouldStop: () => seen.length >= 2,
      },
    );
    expect(out.map((o) => o.id)).toEqual(["t01", "t02"]);
  });

  it("06: smoke samples keep the category mix", () => {
    const s = sampleCases(CASES, 20);
    expect(s).toHaveLength(20);
    expect(new Set(s.map((c) => c.category)).size).toBe(6);
    expect(new Set(s.map((c) => c.id)).size).toBe(20);
  });
});

describe("06: eval summary and compatibility table", () => {
  const mk = (id: string, over: Partial<CaseOutcome>): CaseOutcome => ({
    id,
    category: "edit",
    complexity: 0,
    expect: "ok",
    status: "ok",
    clarified: false,
    firstTryValid: true,
    afterRepairValid: true,
    repairs: 0,
    propsPassed: 2,
    propsTotal: 2,
    propFailures: [],
    calls: 2,
    inputTokens: 1000,
    outputTokens: 100,
    costUsd: 0.01,
    ms: 1000,
    models: ["gemini:m"],
    ...over,
  });

  it("06: labels follow the 06 thresholds", () => {
    expect(labelFor(0.85, 0.97)).toBe("recommended");
    expect(labelFor(0.84, 0.99)).toBe("works");
    expect(labelFor(0.9, 0.8)).toBe("works");
    expect(labelFor(0.9, 0.79)).toBe("not_recommended");
  });

  it("NFR-7: spread gives min, median, p95 and max", () => {
    expect(spread([])).toBeNull();
    const s = spread(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(s).toEqual({ min: 1, median: 50, p95: 95, max: 100 });
  });

  it("06: summary rates, categories, rejects and cost by complexity", () => {
    const outs = [
      mk("a", {}),
      mk("b", { firstTryValid: false, repairs: 1, propsPassed: 1, costUsd: 0.03, complexity: 2 }),
      mk("c", {
        status: "failed",
        firstTryValid: false,
        afterRepairValid: false,
        propsPassed: 0,
        repairs: 2,
        category: "new",
      }),
      mk("d", {
        category: "reject",
        expect: "reject",
        status: "reject",
        propsTotal: 0,
        propsPassed: 0,
      }),
    ];
    const s = summarize(outs, {
      provider: "gemini",
      model: "m",
      runAt: "2026-12-05T00:00:00Z",
      promptVersion: "v",
      suiteSize: 4,
    });
    expect(s).toMatchObject({
      cases: 4,
      full: true,
      firstTryValid: 0.5,
      afterRepairValid: 0.75,
      rejectAccuracy: 1,
      avgRepairs: 0.75,
      label: "not_recommended",
    });
    expect(s.propertyPassRate).toBe(0.5); // 3 of 6 over the three non-reject cases
    expect(s.casesAllPropsPass).toBeCloseTo(1 / 3, 4);
    expect(s.byCategory.edit).toEqual({ cases: 2, firstTryValid: 1, afterRepairValid: 2 });
    expect(s.costUsd.total).toBeCloseTo(0.06);
    expect(s.costUsd.byComplexity["2"]?.median).toBe(0.03);
    expect(s.costUsd.byComplexity["1"]).toBeNull();
    const unknown = summarize([...outs, mk("e", { costUsd: null })], {
      provider: "g",
      model: "m",
      runAt: "x",
      promptVersion: "v",
      suiteSize: 150,
    });
    expect(unknown.full).toBe(false);
    expect(unknown.costUsd.total).toBeNull();
  });

  it("06: the table uses only the latest full run per model and the TS module is well formed", () => {
    const base = summarize([mk("a", {})], {
      provider: "gemini",
      model: "m1",
      runAt: "2026-12-01T00:00:00Z",
      promptVersion: "v1",
      suiteSize: 1,
    });
    const newer = { ...base, runAt: "2026-12-05T00:00:00Z", promptVersion: "v2" };
    const partial = { ...base, model: "m2", full: false };
    const md = renderCompatibilityMd([base, newer, partial]);
    expect(md).toContain("| gemini | `m1` | recommended | 100.0% | 100.0% |");
    expect(md).toContain("v2");
    expect(md).not.toContain("m2");
    const ts = renderCompatTs([base, newer]);
    expect(ts).toContain('"runAt": "2026-12-05T00:00:00Z"');
    expect(ts).toContain("export const COMPATIBILITY: readonly CompatEntry[] = [");
    expect(renderCompatibilityMd([])).toContain("no full runs yet");
  });
});
