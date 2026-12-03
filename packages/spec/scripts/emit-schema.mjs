// Build step (FR-SPEC-5): write the RuleSpec v1 JSON Schema next to the compiled code.
import { writeFileSync } from "node:fs";
import { toJsonSchema } from "../dist/index.js";

const out = new URL("../dist/rulespec.schema.json", import.meta.url);
writeFileSync(out, JSON.stringify(toJsonSchema(), null, 2) + "\n");
console.log("wrote dist/rulespec.schema.json");
