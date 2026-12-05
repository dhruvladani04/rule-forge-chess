import { readFileSync, readdirSync } from "node:fs";
import { loadPreset, normalize } from "@rf/spec";
import { canonicalJSON } from "@rf/spec/core";
import { describe, expect, it } from "vitest";
import {
  PROMPTS,
  PROMPT_VERSION,
  buildCompile,
  compactSpec,
  type PromptName,
} from "../src/index.js";
import { EXAMPLE_PRESETS, compileSystem } from "../src/prompts/build.js";

const DIR = new URL("../prompts/", import.meta.url);
const HEADER = /^<!-- prompt: ([a-z_]+) v(\d+) -->\r?\n/;

describe("06: prompt templates", () => {
  it("06: generated.ts is up to date with prompts/*.md (run pnpm --filter @rf/ai gen:prompts)", () => {
    const files = readdirSync(DIR).filter((f) => f.endsWith(".md"));
    expect(Object.keys(PROMPTS).sort()).toEqual(files.map((f) => f.slice(0, -3)).sort());
    for (const f of files) {
      const raw = readFileSync(new URL(f, DIR), "utf8").replace(/\r\n/g, "\n");
      const m = HEADER.exec(raw);
      expect(m, `${f} header`).not.toBeNull();
      const p = PROMPTS[f.slice(0, -3) as PromptName];
      expect(p.version).toBe(Number(m?.[2]));
      expect(p.text).toBe(raw.slice(m?.[0].length).trim());
    }
  });

  it("06: the six required prompts exist and are versioned", () => {
    for (const n of ["classify", "compile", "repair", "explain", "suggest", "moderate"] as const)
      expect(PROMPTS[n].version).toBeGreaterThanOrEqual(1);
    expect(PROMPT_VERSION).toMatch(/^compile\.v\d+\+repair\.v\d+\+classify\.v\d+$/);
  });

  it("06: compile prompt has the security boundary, JSON Schema, 6 worked examples, win rule and question limit", () => {
    const s = compileSystem();
    expect(s).toContain("## Security boundary");
    expect(s).toContain("## RuleSpec JSON Schema");
    expect(s).toContain('"pieces"');
    expect(EXAMPLE_PRESETS).toHaveLength(6);
    expect(s.match(/### Example \d+:/g)).toHaveLength(6);
    expect(s).toContain("Only set `win` when the player says how a game is won");
    expect(s).toContain("at most **3** questions");
    expect(s).toContain("gameplay-changing ambiguity");
  });

  it("06: edits carry the current spec and a preserve-everything instruction", () => {
    const p = buildCompile({ text: "x", mode: "edit", current: loadPreset("camel_charge") });
    expect(p.messages[0]?.content).toContain("<current_spec>");
    expect(p.messages[0]?.content).not.toContain("<base_spec>");
    expect(p.system).toContain("Edits change only what was asked");
  });

  it("06: compacted presets normalize back to exactly the same spec", () => {
    for (const id of [
      "classic",
      "camel_charge",
      "shapeshifters",
      "portal_garden",
      "pocket_amazons",
      "rule_roulette",
      "king_of_the_hill",
      "merge_masters",
    ]) {
      const spec = loadPreset(id);
      const c = compactSpec(spec);
      expect(JSON.stringify(c).length).toBeLessThan(JSON.stringify(spec).length);
      expect(canonicalJSON(normalize(c).spec)).toBe(canonicalJSON(spec));
    }
  });
});
