import { readFileSync, readdirSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { Ajv2020 } from "ajv/dist/2020.js";
import { describe, expect, it } from "vitest";
import { toJsonSchema } from "./jsonSchema.js";
import { PRESETS } from "./presets/index.js";

const ajv = new Ajv2020({ strict: false, allErrors: true });
const validate = ajv.compile(toJsonSchema());

describe("FR-SPEC-5: JSON Schema export", () => {
  it("FR-SPEC-5: is a draft 2020-12 object schema", () => {
    const schema = toJsonSchema();
    expect(schema.$schema).toContain("2020-12");
    expect(schema.type).toBe("object");
  });

  for (const p of PRESETS) {
    it(`FR-SPEC-5: accepts the normalized preset "${p.id}"`, () => {
      const spec = p.load().spec;
      expect(validate(spec), JSON.stringify(validate.errors)).toBe(true);
    });
  }

  it("FR-SPEC-5: accepts every valid fixture (input form, defaults omitted)", () => {
    const dir = fileURLToPath(new URL("../fixtures/valid/", import.meta.url));
    for (const f of readdirSync(dir)) {
      const data: unknown = JSON.parse(readFileSync(dir + f, "utf8"));
      expect(validate(data), `${f}: ${JSON.stringify(validate.errors)}`).toBe(true);
    }
  });

  it("FR-SPEC-5: rejects out-of-range and malformed values", () => {
    expect(validate({ board: { width: 17 } })).toBe(false);
    expect(validate({ pieces: { k: {} } })).toBe(false);
    expect(validate({ win: [{ checkmate: true, extra: 1 }] })).toBe(false);
  });
});
