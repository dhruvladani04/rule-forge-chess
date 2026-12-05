import { fileURLToPath } from "node:url";
import { ESLint } from "eslint";
import { describe, expect, it } from "vitest";
import { ALLOWED_DEPS } from "../eslint/boundaries.js";

const ROOT = fileURLToPath(new URL("../../..", import.meta.url));
const FIXTURES = fileURLToPath(new URL("./fixtures/", import.meta.url));

// Lints a fixture *as if it lived* at `asPath`, so the real per-package rules apply.
async function lintAs(fixture: string, asPath: string) {
  const eslint = new ESLint({
    cwd: ROOT,
    overrideConfigFile: fileURLToPath(new URL("../eslint/index.js", import.meta.url)),
    ignore: false,
  });
  const { default: fs } = await import("node:fs");
  const code = fs.readFileSync(`${FIXTURES}${fixture}`, "utf8");
  const [result] = await eslint.lintText(code, { filePath: `${ROOT}${asPath}` });
  return result?.messages ?? [];
}

describe("dependency boundaries (specs/03)", () => {
  it("M0: engine importing @rf/bot is an error", async () => {
    const messages = await lintAs("engine-imports-bot.ts", "packages/engine/src/x.ts");
    expect(messages.some((m) => m.ruleId === "no-restricted-imports")).toBe(true);
  });

  it("M0: a package importing an app is an error", async () => {
    const messages = await lintAs("package-imports-app.ts", "packages/validation/src/x.ts");
    expect(messages.some((m) => m.ruleId === "no-restricted-imports")).toBe(true);
  });

  it("M0: a relative import that climbs out of the package is an error", async () => {
    const messages = await lintAs("engine-relative-escape.ts", "packages/engine/src/x.ts");
    expect(messages.some((m) => m.ruleId === "import-x/no-restricted-paths")).toBe(true);
  });

  it("M0: engine importing @rf/spec/core is clean (was bare @rf/spec before M1)", async () => {
    const messages = await lintAs("engine-ok.ts", "packages/engine/src/x.ts");
    expect(messages.filter((m) => m.severity === 2)).toEqual([]);
  });

  it("M1: engine importing bare @rf/spec (Zod) is an error", async () => {
    const messages = await lintAs("engine-imports-spec-full.ts", "packages/engine/src/x.ts");
    expect(messages.some((m) => m.ruleId === "no-restricted-imports")).toBe(true);
  });

  it("M1: engine importing @rf/spec/core is clean", async () => {
    const messages = await lintAs("engine-imports-spec-core.ts", "packages/engine/src/x.ts");
    expect(messages.filter((m) => m.severity === 2)).toEqual([]);
  });

  it("M1: Math.random inside @rf/spec core is an error", async () => {
    const messages = await lintAs("engine-math-random.ts", "packages/spec/src/core/x.ts");
    expect(messages.some((m) => m.ruleId === "no-restricted-properties")).toBe(true);
  });

  it("M3: validation may import the bot; the bot may not import validation", async () => {
    const ok = await lintAs("validation-imports-bot.ts", "packages/validation/src/x.ts");
    expect(ok.filter((m) => m.severity === 2)).toEqual([]);
    const bad = await lintAs("bot-imports-validation.ts", "packages/bot/src/x.ts");
    expect(bad.some((m) => m.ruleId === "no-restricted-imports")).toBe(true);
  });

  it("M3: Math.random inside the bot is an error (deterministic node-budget mode)", async () => {
    const messages = await lintAs("engine-math-random.ts", "packages/bot/src/x.ts");
    expect(messages.some((m) => m.ruleId === "no-restricted-properties")).toBe(true);
  });

  it("M4: @rf/ai stays isomorphic: node:* imports only under src/server", async () => {
    const bad = await lintAs("ai-imports-node.ts", "packages/ai/src/x.ts");
    expect(bad.some((m) => m.ruleId === "import-x/no-nodejs-modules")).toBe(true);
    const ok = await lintAs("ai-imports-node.ts", "packages/ai/src/server/x.ts");
    expect(ok.filter((m) => m.severity === 2)).toEqual([]);
  });

  it("M0: validation may import engine and spec", async () => {
    const messages = await lintAs("validation-ok.ts", "packages/validation/src/x.ts");
    expect(messages.filter((m) => m.severity === 2)).toEqual([]);
  });

  it("M0: Math.random inside the engine is an error (NFR-6)", async () => {
    const messages = await lintAs("engine-math-random.ts", "packages/engine/src/x.ts");
    expect(messages.some((m) => m.ruleId === "no-restricted-properties")).toBe(true);
  });

  it("M0: new Date() inside the engine is an error (NFR-6)", async () => {
    const messages = await lintAs("engine-date.ts", "packages/engine/src/x.ts");
    expect(
      messages.some(
        (m) => m.ruleId === "no-restricted-syntax" || m.ruleId === "no-restricted-globals",
      ),
    ).toBe(true);
  });

  it("M0: the allowed-dependency map keeps spec as the root of the graph", () => {
    expect(ALLOWED_DEPS.spec).toEqual([]);
    expect(ALLOWED_DEPS.engine).toEqual(["spec"]);
  });
});
