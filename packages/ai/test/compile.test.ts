import { loadPreset } from "@rf/spec";
import { describe, expect, it } from "vitest";
import {
  AIError,
  CLASSIFY_SCHEMA,
  ENVELOPE_SCHEMA,
  MODERATE_SCHEMA,
  SUGGEST_SCHEMA,
  compileRules,
  explainRule,
  memoryCache,
  memoryDailyQuota,
  memoryRateLimiter,
  suggestMods,
  type AISettings,
  type CompileContext,
  type Progress,
  type Runtime,
} from "../src/index.js";
import {
  classify,
  fakeProvider,
  fixtureFetch,
  loadFixtures,
  ok,
  type Step,
  type FixtureResponse,
} from "./helpers.js";

const classic = loadPreset("classic");
const camel = structuredClone(classic);
(camel.pieces.N as { moves: unknown[] }).moves = [
  { kind: "leap", vector: [1, 3], symmetry: "all" },
];
camel.meta.name = "Camel Chess";
/** References a piece that does not exist: fails L1. */
const broken = {
  ...structuredClone(classic),
  rules: [{ type: "promotion", pieces: ["P"], to: ["Z"] }],
};

const settings: AISettings = {
  main: { provider: "gemini", model: "gemini-3.8-flash", key: "AIzaMAINKEY0123456789abcdefghij" },
  mode: "browser",
};

function ctx(steps: Step[], extra: Partial<CompileContext> = {}, rtExtra: Partial<Runtime> = {}) {
  const llm = fakeProvider(steps);
  let t = 0;
  const c: CompileContext = {
    settings,
    actor: "guest-1",
    runtime: {
      fetch: fixtureFetch().fetch,
      now: () => (t += 5),
      providers: { gemini: llm.provider },
      ...rtExtra,
    },
    ...extra,
  };
  return { c, llm };
}

describe("FR-AI-1: natural language to RuleSpec", () => {
  it("FR-AI-1: returns spec, summary, assumptions and a diff vs the current spec; progress in order", async () => {
    const { c, llm } = ctx([
      classify("edit", false, 0),
      ok(camel, { summary: "Knights now leap (1,3).", assumptions: ["Kept the name"] }),
    ]);
    const run = compileRules(
      { text: "Knights move like camels (1,3)", current: classic, mode: "edit" },
      c,
    );
    const stages: string[] = [];
    for await (const p of run as AsyncIterable<Progress>) stages.push(p.stage);
    const r = await run;
    expect(r.status).toBe("ok");
    if (r.status !== "ok") return;
    expect(r.spec.pieces.N?.moves[0]?.vector).toEqual([1, 3]);
    expect(r.summary).toBe("Knights now leap (1,3).");
    expect(r.assumptions).toEqual(["Kept the name"]);
    expect(r.diff.some((d) => d.path.startsWith("pieces.N"))).toBe(true);
    expect(stages).toEqual(["guard", "classify", "compile", "validate", "quick_check", "done"]);
    expect(r.meta).toMatchObject({
      firstTryValid: true,
      repairs: 0,
      cacheHit: false,
      intent: "edit",
    });
    expect(r.meta.calls.map((x) => x.stage)).toEqual(["classify", "compile"]);
    // gemini-3.8-flash has a known price: 1000 in + 200 out per call.
    expect(r.meta.totals.costUsd).toBeCloseTo(2 * ((1000 * 0.75 + 200 * 3.75) / 1e6), 10);
    expect(llm.seen[1]?.system).toContain("## RuleSpec JSON Schema");
  });

  it("FR-AI-1: new variants start from the classic base spec", async () => {
    const { c, llm } = ctx([classify("new_variant", false, 2), ok(camel)]);
    const r = await compileRules({ text: "Camel chess", mode: "new" }, c);
    expect(r.status).toBe("ok");
    expect(llm.seen[1]?.messages[0]?.content).toContain("<base_spec>");
    expect(r.status === "ok" && r.diff).toEqual([]);
  });

  it("FR-AI-1: 'surprise' mode skips classification", async () => {
    const { c, llm } = ctx([ok(camel)]);
    const r = await compileRules({ text: "", current: classic, mode: "surprise" }, c);
    expect(r.status).toBe("ok");
    expect(llm.calls()).toBe(1);
  });
});

describe("FR-AI-2: adaptive autonomy", () => {
  const ask: Step = () => ({
    json: {
      status: "clarify",
      summary: "A couple of choices.",
      questions: [
        { id: "who", q: "Who gets the ability?", options: ["Both", "White"], default: "Both" },
        { id: "when", q: "Before or after moving?", options: ["Before", "After"], default: "nope" },
        { id: "bad", q: "Only one option", options: ["x"], default: "x" },
        { id: "q3", q: "Stack?", options: ["Yes", "No"], default: "No" },
        { id: "q4", q: "Fourth?", options: ["A", "B"], default: "A" },
      ],
    },
  });

  it("FR-AI-2: at most 3 well-formed questions, each with a default among its options", async () => {
    const { c } = ctx([classify("edit", true, 2), ask]);
    const r = await compileRules({ text: "Add a teleport", current: classic, mode: "edit" }, c);
    expect(r.status).toBe("clarify");
    if (r.status !== "clarify") return;
    expect(r.questions).toHaveLength(3);
    expect(r.questions.map((q) => q.id)).toEqual(["who", "when", "q3"]);
    for (const q of r.questions) expect(q.options).toContain(q.default);
    expect(r.questions[1]?.default).toBe("Before");
  });

  it("FR-AI-2: answers skip classification and forbid more questions; a second ask gets the defaults", async () => {
    const { c, llm } = ctx([ask, ok(camel)]);
    const r = await compileRules(
      {
        text: "Add a teleport",
        current: classic,
        mode: "edit",
        answers: [{ q: "Who gets the ability?", answer: "Both" }],
      },
      c,
    );
    expect(r.status).toBe("ok");
    expect(llm.calls()).toBe(2);
    const first = llm.seen[0]?.messages[0]?.content ?? "";
    expect(first).toContain("<answers>");
    expect(first).toContain("<no_questions/>");
    expect(llm.seen[1]?.messages[0]?.content).toContain("Before or after moving?");
    if (r.status === "ok") {
      expect(r.assumptions.some((a) => a.includes("Before or after moving?"))).toBe(true);
      expect(r.meta.firstTryValid).toBe(true);
    }
  });

  it("FR-AI-2: a confident 'no clarification needed' forbids questions up front", async () => {
    const { c, llm } = ctx([classify("edit", false, 1), ok(camel)]);
    await compileRules({ text: "Knights leap (1,3)", current: classic, mode: "edit" }, c);
    expect(llm.seen[1]?.messages[0]?.content).toContain("<no_questions/>");
  });
});

describe("FR-AI-3: repair loop", () => {
  it("FR-AI-3: structured findings go back to the model; repaired output is accepted", async () => {
    const { c, llm } = ctx([classify("edit"), ok(broken), ok(camel)]);
    const r = await compileRules({ text: "x", current: classic, mode: "edit" }, c);
    expect(r.status).toBe("ok");
    expect(r.meta).toMatchObject({ repairs: 1, firstTryValid: false });
    const repairMsg = llm.seen[2]?.messages.at(-1)?.content ?? "";
    expect(repairMsg).toContain("<findings>");
    expect(repairMsg).toMatch(/"code":"[A-Z_]+"/);
    expect(llm.seen[2]?.messages.at(-2)?.role).toBe("assistant");
    // Same system text as compile, so provider prompt caching applies.
    expect(llm.seen[2]?.system).toBe(llm.seen[1]?.system);
  });

  it("FR-AI-3: at most 2 repair rounds, then 'failed' with findings and the last attempt", async () => {
    const { c, llm } = ctx([classify("edit"), ok(broken), ok(broken), ok(broken), ok(camel)]);
    const r = await compileRules({ text: "x", current: classic, mode: "edit" }, c);
    expect(r.status).toBe("failed");
    expect(llm.calls()).toBe(4);
    if (r.status === "failed") {
      expect(r.findings.length).toBeGreaterThan(0);
      expect(r.lastSpec).toBeDefined();
      expect(r.meta.repairs).toBe(2);
    }
  });

  it("FR-AI-3: unusable output (no JSON) is repaired like an invalid spec", async () => {
    const { c } = ctx([
      classify("edit"),
      () => new AIError("invalid_output", "gemini", { detail: "no JSON" }),
      ok(camel),
    ]);
    const r = await compileRules({ text: "x", current: classic, mode: "edit" }, c);
    expect(r).toMatchObject({ status: "ok", meta: { repairs: 1 } });
  });

  it("FR-AI-7: a bad key is not hidden behind repairs", async () => {
    const { c } = ctx([classify("edit"), () => new AIError("auth", "gemini")]);
    await expect(
      compileRules({ text: "x", current: classic, mode: "edit" }, c),
    ).rejects.toMatchObject({
      kind: "auth",
    });
  });
});

describe("FR-AI-4/5 and rejects", () => {
  it("FR-AI-4: explain intent answers in text; explainRule reads the rule at a path", async () => {
    const { c, llm } = ctx([classify("explain"), () => ({ text: "Knights jump in an L." })]);
    const r = await compileRules(
      { text: "How do knights move?", current: classic, mode: "edit" },
      c,
    );
    expect(r).toMatchObject({ status: "answer", text: "Knights jump in an L." });
    const ex = fakeProvider([() => ({ text: "  The rook slides any distance.  " })]);
    const e = await explainRule(
      { fetch: fixtureFetch().fetch, providers: { gemini: ex.provider } },
      settings,
      classic,
      "pieces.R",
    );
    expect(e.text).toBe("The rook slides any distance.");
    expect(ex.seen[0]?.messages[0]?.content).toContain('"Rook"');
    expect(llm.calls()).toBe(2);
    await expect(
      explainRule(
        { fetch: fixtureFetch().fetch, providers: { gemini: ex.provider } },
        settings,
        classic,
        "pieces.ZZ",
      ),
    ).rejects.toThrow(RangeError);
  });

  it("FR-AI-5: an extension proposal comes back with the closest playable spec", async () => {
    const extension = {
      name: "fog_of_war",
      semantics: "Hide enemy pieces",
      parameters: {},
      examples: [],
    };
    const { c } = ctx([
      classify("edit"),
      () => ({
        json: { status: "extension", summary: "Closest version.", spec: classic, extension },
      }),
    ]);
    const r = await compileRules({ text: "fog of war", current: classic, mode: "edit" }, c);
    expect(r).toMatchObject({ status: "ok", extension: { name: "fog_of_war" } });
  });

  it("06: off-topic requests are rejected before compiling; model rejects pass through", async () => {
    const off = ctx([classify("off_topic")]);
    expect(await compileRules({ text: "write me a poem", mode: "new" }, off.c)).toMatchObject({
      status: "reject",
      code: "off_topic",
    });
    expect(off.llm.calls()).toBe(1);
    const model = ctx([
      classify("edit"),
      () => ({ json: { status: "reject", summary: "", reason: "Not chess." } }),
    ]);
    expect(
      await compileRules({ text: "x", current: classic, mode: "edit" }, model.c),
    ).toMatchObject({
      status: "reject",
      reason: "Not chess.",
      code: "model",
    });
  });

  it("06: empty and over-long requests are rejected by the guard without a model call", async () => {
    const { c, llm } = ctx([ok(camel)]);
    expect(await compileRules({ text: "  ", mode: "new" }, c)).toMatchObject({ code: "empty" });
    expect(await compileRules({ text: "x".repeat(2001), mode: "new" }, c)).toMatchObject({
      code: "too_long",
    });
    expect(llm.calls()).toBe(0);
  });
});

describe("FR-AI-6: quotas, rate limits and cache", () => {
  it("FR-AI-6: the trial quota stops compiles once used up, without calling the model", async () => {
    const quota = memoryDailyQuota(1);
    const { c, llm } = ctx([classify("edit"), ok(camel)], { quota });
    expect((await compileRules({ text: "a", current: classic, mode: "edit" }, c)).status).toBe(
      "ok",
    );
    const calls = llm.calls();
    expect(await compileRules({ text: "b", current: classic, mode: "edit" }, c)).toMatchObject({
      status: "reject",
      code: "quota",
    });
    expect(llm.calls()).toBe(calls);
  });

  it("FR-AI-6: the per-user rate limit applies in proxy mode", async () => {
    const { c } = ctx([classify("edit"), ok(camel)], {
      settings: { ...settings, mode: "proxy" },
      rateLimiter: memoryRateLimiter(1),
    });
    expect((await compileRules({ text: "a", current: classic, mode: "edit" }, c)).status).toBe(
      "ok",
    );
    expect(await compileRules({ text: "b", current: classic, mode: "edit" }, c)).toMatchObject({
      code: "rate_limited",
    });
  });

  it("NFR-7: a repeated request is served from the cache with no model calls", async () => {
    const cache = memoryCache(() => 0);
    const { c, llm } = ctx([classify("edit"), ok(camel)], { cache });
    await compileRules({ text: "Knights  leap (1,3)", current: classic, mode: "edit" }, c);
    const before = llm.calls();
    const r = await compileRules(
      { text: "Knights leap (1,3) ", current: classic, mode: "edit" },
      c,
    );
    expect(llm.calls()).toBe(before);
    expect(r).toMatchObject({ status: "ok", meta: { cacheHit: true, calls: [] } });
  });
});

describe("06: complexity routing", () => {
  it("06: a confident complexity-0 decision compiles on the Fast slot; otherwise Main", async () => {
    const D = loadFixtures("decision");
    const fastLlm = fakeProvider([ok(camel)], "openai");
    const mainLlm = fakeProvider([ok(camel)]);
    const s: AISettings = {
      main: settings.main,
      fast: { provider: "openai", model: "fast-model", key: "sk-fastkey0123456789" },
      decision: { provider: "jev", model: "jev-1.14.0", key: "jev-key-123" },
      mode: "proxy",
    };
    const r = await compileRules(
      { text: "Knights leap (1,3)", current: classic, mode: "edit" },
      {
        settings: s,
        actor: "u1",
        runtime: {
          fetch: fixtureFetch(D.jev_ok as FixtureResponse).fetch,
          retries: 0,
          providers: { gemini: mainLlm.provider, openai: fastLlm.provider },
        },
      },
    );
    expect(r.status).toBe("ok");
    expect(fastLlm.calls()).toBe(1);
    expect(mainLlm.calls()).toBe(0);
    expect(r.meta.calls.map((x) => `${x.stage}:${x.provider}`)).toEqual([
      "decide:jev",
      "compile:openai",
    ]);
  });
});

describe("06: suggestMods", () => {
  it("06: each suggestion is a validated merge patch; broken ones are dropped", async () => {
    const llm = fakeProvider([
      () => ({
        json: {
          mods: [
            {
              title: "Camels",
              description: "Knights leap (1,3).",
              patch: {
                pieces: { N: { moves: [{ kind: "leap", vector: [1, 3], symmetry: "all" }] } },
              },
            },
            {
              title: "Broken",
              description: "Bad id.",
              patch: { rules: [{ type: "promotion", pieces: ["P"], to: ["Z"] }] },
            },
            { title: "No-op", description: "Nothing.", patch: {} },
          ],
        },
      }),
    ]);
    const r = await suggestMods(
      { fetch: fixtureFetch().fetch, providers: { gemini: llm.provider } },
      settings,
      classic,
      3,
    );
    expect(r.suggestions.map((s) => s.title)).toEqual(["Camels"]);
    expect(r.dropped).toBe(2);
    expect(r.suggestions[0]?.spec.pieces.N?.moves[0]?.vector).toEqual([1, 3]);
  });
});

describe("06: open objects travel as JSON strings (regression: Gemini returned spec {})", () => {
  /** Every object node in a provider schema must declare its properties. */
  function bareObjects(node: unknown, path = "$"): string[] {
    if (typeof node !== "object" || node === null) return [];
    const n = node as Record<string, unknown>;
    const here = n.type === "object" && !n.properties ? [path] : [];
    return [
      ...here,
      ...Object.entries(n).flatMap(([k, v]) =>
        typeof v === "object" ? bareObjects(v, `${path}.${k}`) : [],
      ),
    ];
  }

  it("06: no provider schema has an object without declared properties", () => {
    for (const s of [ENVELOPE_SCHEMA, CLASSIFY_SCHEMA, MODERATE_SCHEMA, SUGGEST_SCHEMA])
      expect(bareObjects(s.schema), s.name).toEqual([]);
  });

  it("06: spec_json is parsed into the spec", async () => {
    const { c } = ctx([
      classify("edit", false, 0),
      () => ({
        json: {
          status: "ok",
          summary: "Camels.",
          assumptions: [],
          spec_json: JSON.stringify(camel),
        },
      }),
    ]);
    const r = await compileRules({ text: "Knights move (1,3)", current: classic, mode: "edit" }, c);
    expect(r.status).toBe("ok");
    expect(r.status === "ok" && r.spec.pieces.N?.moves[0]?.vector).toEqual([1, 3]);
    expect(r.meta.firstTryValid).toBe(true);
  });

  it("FR-AI-3: invalid spec_json becomes an INVALID_SPEC_JSON finding and is repaired", async () => {
    const { c, llm } = ctx([
      classify("edit", false, 0),
      () => ({ json: { status: "ok", summary: "x", assumptions: [], spec_json: '{"pieces": {' } }),
      () => ({
        json: { status: "ok", summary: "x", assumptions: [], spec_json: JSON.stringify(camel) },
      }),
    ]);
    const r = await compileRules({ text: "Knights move (1,3)", current: classic, mode: "edit" }, c);
    expect(r).toMatchObject({ status: "ok", meta: { repairs: 1, firstTryValid: false } });
    expect(JSON.stringify(llm.seen[2]?.messages)).toContain("INVALID_SPEC_JSON");
  });

  it("06: suggestions accept patch_json; an unparseable patch drops only that mod", async () => {
    const llm = fakeProvider([
      () => ({
        json: {
          mods: [
            {
              title: "Camels",
              description: "Knights leap (1,3).",
              patch_json: JSON.stringify({
                pieces: { N: { moves: [{ kind: "leap", vector: [1, 3], symmetry: "all" }] } },
              }),
            },
            { title: "Garbled", description: "Bad JSON.", patch_json: "{nope" },
          ],
        },
      }),
    ]);
    const r = await suggestMods(
      { fetch: fixtureFetch().fetch, providers: { gemini: llm.provider } },
      settings,
      classic,
      3,
    );
    expect(r.suggestions.map((s) => s.title)).toEqual(["Camels"]);
    expect(r.dropped).toBe(1);
  });
});
