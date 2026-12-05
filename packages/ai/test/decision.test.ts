import { describe, expect, it } from "vitest";
import {
  THRESHOLDS,
  geminiDecision,
  jev,
  moderate,
  pickMod,
  preflight,
  type AISettings,
  type DecisionQuestion,
  type Runtime,
} from "../src/index.js";
import {
  at,
  classify,
  ctxWith,
  fakeProvider,
  fixtureFetch,
  loadFixtures,
  type FixtureResponse,
} from "./helpers.js";

const D = loadFixtures("decision");
const Q: Record<string, DecisionQuestion> = {
  intent: { type: "choice", instructions: "Which?", criteria: { edit: "e", new_variant: "n" } },
  needs_clarification: {
    type: "noul",
    instructions: "Ambiguous?",
    criteria: { yes: "differs", no: "same" },
  },
  complexity: { type: "score", instructions: "How complex?", criteria: ["a", "b", "c"] },
};

describe("06: decision adapters (System One)", () => {
  it("06: Jev request shape — Bearer auth, state, noul criteria true/false; answers normalised", async () => {
    const { fetch, requests } = fixtureFetch(D.jev_ok as FixtureResponse);
    const r = await jev.decide(
      { model: "jev-1.14.0", input: "ctx", questions: Q },
      "ts-key-0123456789",
      ctxWith(fetch, { mode: "proxy" }),
    );
    const sent = requests[0];
    expect(sent?.url).toBe("https://api.typesafe.ai/v1/systemone");
    expect(sent?.headers.authorization).toBe("Bearer ts-key-0123456789");
    expect(at(sent?.body, "state")).toBe("ctx");
    expect(at(sent?.body, "questions.needs_clarification.criteria")).toEqual({
      true: "differs",
      false: "same",
    });
    expect(r.model).toBe("jev-1.14.0");
    expect(r.usage).toEqual({ inputTokens: 410, outputTokens: 9 });
    expect(r.answers.intent).toMatchObject({ label: "edit", confidence: 0.93 });
    expect(r.answers.needs_clarification).toMatchObject({
      label: "no",
      yes: 0.12,
      confidence: 0.88,
    });
    expect(r.answers.complexity).toMatchObject({ label: "0", score: 0.2, confidence: 0.81 });
  });

  it("06: Gemini Decision request shape — x-goog-api-key, input, true_description/false_description", async () => {
    const { fetch, requests } = fixtureFetch(D.gemini_ok as FixtureResponse);
    const r = await geminiDecision.decide(
      { model: "gemini-decision-1", input: "ctx", questions: Q },
      "AIzaKEY0123456789abcdefghijklmnop",
      ctxWith(fetch, { mode: "proxy" }),
    );
    expect(requests[0]?.url).toBe("https://generativelanguage.googleapis.com/v1beta/decisions");
    expect(requests[0]?.headers["x-goog-api-key"]).toBe("AIzaKEY0123456789abcdefghijklmnop");
    expect(at(requests[0]?.body, "input")).toBe("ctx");
    expect(at(requests[0]?.body, "questions.needs_clarification.criteria")).toEqual({
      true_description: "differs",
      false_description: "same",
    });
    expect(r.usage).toEqual({ inputTokens: 380, outputTokens: 0 });
    // No versioned id in the response: the pinned request model is recorded.
    expect(r.model).toBe("gemini-decision-1");
    expect(r.answers.intent?.label).toBe("off_topic");
  });

  it("13: decision APIs are server-proxy only; browser mode never calls them", async () => {
    const { fetch, requests } = fixtureFetch(D.jev_ok as FixtureResponse);
    await expect(
      jev.decide({ model: "m", input: "x", questions: Q }, "k", ctxWith(fetch)),
    ).rejects.toMatchObject({ kind: "unsupported" });
    expect(requests).toHaveLength(0);
  });

  it("06: errors — Gemini safety block, Jev 401/422/529", async () => {
    const run = async (p: typeof jev, fx: string) => {
      const { fetch } = fixtureFetch(D[fx] as FixtureResponse);
      return p
        .decide(
          { model: "m", input: "x", questions: Q },
          "k123456789",
          ctxWith(fetch, { mode: "proxy" }),
        )
        .catch((e: unknown) => e);
    };
    expect(await run(geminiDecision, "gemini_safety")).toMatchObject({ kind: "blocked" });
    expect(await run(jev, "jev_unauthorized")).toMatchObject({ kind: "auth" });
    expect(await run(jev, "jev_422")).toMatchObject({ kind: "bad_request" });
    expect(await run(jev, "jev_overloaded")).toMatchObject({ kind: "server" });
  });

  it("06: rejects bad question keys and too few options before calling", async () => {
    const { fetch, requests } = fixtureFetch(D.jev_ok as FixtureResponse);
    const c = ctxWith(fetch, { mode: "proxy" });
    await expect(
      jev.decide(
        { model: "m", input: "x", questions: { "bad key!": Q.intent as DecisionQuestion } },
        "k",
        c,
      ),
    ).rejects.toMatchObject({ kind: "bad_request" });
    await expect(
      jev.decide(
        {
          model: "m",
          input: "x",
          questions: { one: { type: "choice", instructions: "?", criteria: { a: "" } } },
        },
        "k",
        c,
      ),
    ).rejects.toMatchObject({ kind: "bad_request" });
    expect(requests).toHaveLength(0);
  });
});

const main = { provider: "gemini" as const, model: "gemini-3.8-flash", key: "main-key-123" };

function setup(decisionFx: FixtureResponse[], llmSteps: Parameters<typeof fakeProvider>[0]) {
  const { fetch, requests } = fixtureFetch(...decisionFx);
  const llm = fakeProvider(llmSteps);
  const rt: Runtime = { fetch, retries: 0, providers: { gemini: llm.provider } };
  const settings: AISettings = {
    main,
    mode: "proxy",
    decision: { provider: "jev", model: "jev-1.14.0", key: "jev-key-123" },
  };
  return { rt, settings, requests, llm };
}

describe("06: decision tasks", () => {
  it("06: intent, clarify gate and complexity go out in ONE request; confident answers skip the LLM", async () => {
    const { rt, settings, requests, llm } = setup(
      [D.jev_ok as FixtureResponse],
      [classify("off_topic")],
    );
    const p = await preflight(rt, settings, "make rooks jump", true);
    expect(requests).toHaveLength(1);
    expect(Object.keys(at(requests[0]?.body, "questions") as object).sort()).toEqual([
      "complexity",
      "intent",
      "needs_clarification",
    ]);
    expect(llm.calls()).toBe(0);
    expect(p).toMatchObject({
      intent: "edit",
      needsClarification: false,
      complexity: 0,
      source: { intent: "decision", clarify: "decision", complexity: "decision" },
      decisionModel: "jev-1.14.0",
    });
    expect(p.calls[0]).toMatchObject({ stage: "decide", provider: "jev", model: "jev-1.14.0" });
    expect(p.calls[0]?.costUsd).toBeCloseTo((410 * 0.042) / 1e6, 12);
  });

  it("06: answers below their thresholds fall back to the Fast LLM", async () => {
    expect(THRESHOLDS).toEqual({
      intent: 0.75,
      clarify: 0.7,
      complexity: 0.7,
      moderation: 0.85,
      modPick: 0.6,
    });
    const { rt, settings, llm } = setup(
      [D.jev_unsure as FixtureResponse],
      [classify("new_variant", true, 2)],
    );
    const p = await preflight(rt, settings, "something", false);
    expect(llm.calls()).toBe(1);
    expect(p).toMatchObject({
      intent: "new_variant",
      needsClarification: true,
      complexity: 2,
      source: { intent: "llm", clarify: "llm", complexity: "llm" },
    });
  });

  it("06: a decision API outage falls back to the LLM; a bad decision key is surfaced", async () => {
    const down = setup([D.jev_overloaded as FixtureResponse], [classify("edit", false, 1)]);
    expect((await preflight(down.rt, down.settings, "x", true)).source.intent).toBe("llm");
    const bad = setup([D.jev_unauthorized as FixtureResponse], [classify("edit")]);
    await expect(preflight(bad.rt, bad.settings, "x", true)).rejects.toMatchObject({
      kind: "auth",
    });
  });

  it("06: browser mode uses the Fast LLM only", async () => {
    const { rt, settings, requests, llm } = setup(
      [D.jev_ok as FixtureResponse],
      [classify("explain")],
    );
    const p = await preflight(rt, { ...settings, mode: "browser" }, "how do pawns move?", true);
    expect(requests).toHaveLength(0);
    expect(llm.calls()).toBe(1);
    expect(p.intent).toBe("explain");
  });

  it("06/14: moderation auto-hides only at ≥ 0.85; otherwise the LLM verdict queues", async () => {
    const hide = setup([D.gemini_moderation_hide as FixtureResponse], []);
    const s = {
      ...hide.settings,
      decision: {
        provider: "gemini_decision" as const,
        model: "gemini-decision-1",
        key: "AIzaK0123456789",
      },
    };
    expect(await moderate(hide.rt, s, "you are an idiot")).toMatchObject({
      action: "hide",
      category: "harassment",
      source: "decision",
    });
    const unsure = setup(
      [
        {
          status: 200,
          body: { answers: { violates_policy: { type: "noul", noul: 0.6 } }, usage: {} },
        },
      ],
      [() => ({ json: { violates: true, category: "spam" } })],
    );
    expect(await moderate(unsure.rt, unsure.settings, "buy cheap coins")).toMatchObject({
      action: "queue",
      category: "spam",
      source: "llm",
    });
  });

  it("06: mod pick uses the decision model at ≥ 0.6, else the LLM", async () => {
    const mods = [
      { id: "camel", description: "Knights become camels" },
      { id: "fog", description: "Fog of war" },
    ];
    const good = setup(
      [
        {
          status: 200,
          body: {
            model: "jev-1.14.0",
            answers: {
              best_mod: { type: "choice", choice: "fog", confidence: 0.7, probabilities: {} },
            },
            usage: {},
          },
        },
      ],
      [],
    );
    expect(await pickMod(good.rt, good.settings, "close game", mods)).toMatchObject({
      id: "fog",
      source: "decision",
    });
    const weak = setup(
      [
        {
          status: 200,
          body: {
            model: "jev-1.14.0",
            answers: {
              best_mod: { type: "choice", choice: "fog", confidence: 0.4, probabilities: {} },
            },
            usage: {},
          },
        },
      ],
      [() => ({ json: { id: "camel" } })],
    );
    expect(await pickMod(weak.rt, weak.settings, "close game", mods)).toMatchObject({
      id: "camel",
      source: "llm",
    });
  });
});
