import js from "@eslint/js";
import tseslint from "typescript-eslint";
import importX from "eslint-plugin-import-x";
import react from "eslint-plugin-react";
import globals from "globals";
import { boundaryConfigs } from "./boundaries.js";

// Deterministic code: the engine and the Zod-free spec core it imports.
const ENGINE_FILES = [
  "packages/engine/src/**/*.ts",
  "packages/spec/src/core/**/*.ts",
  // Bot and validation must stay deterministic too (07 §Determinism); clocks are injected.
  "packages/bot/src/**/*.ts",
  "packages/validation/src/**/*.ts",
];

export default tseslint.config(
  {
    ignores: [
      "**/dist/**",
      "**/.next/**",
      "**/.turbo/**",
      "**/.wrangler/**",
      "**/node_modules/**",
      "**/next-env.d.ts",
      "prototype/**",
      "specs/**",
      "prompts/**",
      // Boundary fixtures are linted on purpose by packages/config/test, never by pnpm lint.
      "packages/config/test/fixtures/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.strict,
  {
    plugins: { "import-x": importX },
    settings: { "import-x/resolver": { node: { extensions: [".ts", ".tsx", ".js", ".mjs"] } } },
    languageOptions: { globals: { ...globals.node } },
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/consistent-type-imports": "error",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_", ignoreRestSiblings: true },
      ],
    },
  },
  ...boundaryConfigs(),
  {
    // Golden rule 3: engine purity. Randomness only via the seeded RNG in state; no clock.
    name: "rf/engine-purity",
    files: ENGINE_FILES,
    // Worker entry files are the only place a real clock (performance.now) is read.
    ignores: ["packages/*/src/worker/**"],
    rules: {
      "no-restricted-globals": [
        "error",
        { name: "Date", message: "Engine must be deterministic: no Date (NFR-6)." },
        {
          name: "performance",
          message: "Engine must be deterministic: no performance.now (NFR-6).",
        },
        { name: "fetch", message: "Engine has no I/O." },
        { name: "process", message: "Engine has no I/O." },
      ],
      "no-restricted-properties": [
        "error",
        { object: "Math", property: "random", message: "Use the seeded RNG in state (NFR-6)." },
        {
          object: "globalThis",
          property: "Date",
          message: "Engine must be deterministic (NFR-6).",
        },
      ],
      "no-restricted-syntax": [
        "error",
        {
          selector: "NewExpression[callee.name='Date']",
          message: "Engine must be deterministic (NFR-6).",
        },
      ],
    },
  },
  {
    // @rf/ai is isomorphic (06, ADR-004): the same code runs in the browser with the user's key.
    // Node built-ins only in the server subpath (@rf/ai/server, e.g. DNS for the SSRF guard).
    name: "rf/ai-isomorphic",
    files: ["packages/ai/src/**/*.ts"],
    ignores: ["packages/ai/src/server/**"],
    rules: { "import-x/no-nodejs-modules": "error" },
  },
  {
    // i18n-ready: no hard-coded UI text in components; strings live in packages/ui/src/strings.
    name: "rf/no-literal-ui-text",
    files: ["apps/web/**/*.tsx", "packages/ui/src/**/*.tsx"],
    plugins: { react },
    settings: { react: { version: "19" } },
    rules: { "react/jsx-no-literals": ["error", { noStrings: false }] },
  },
  {
    files: ["**/*.test.ts", "**/*.test.tsx"],
    rules: {
      "no-restricted-globals": "off",
      "no-restricted-properties": "off",
      "no-restricted-syntax": "off",
    },
  },
);
