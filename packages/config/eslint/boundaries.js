import { fileURLToPath } from "node:url";

// Single source of truth for the dependency direction (specs/03 §Monorepo layout):
//   spec <- engine <- validation, bot <- apps. Packages never import apps.
// Values are the @rf/* packages each package may import.
export const ALLOWED_DEPS = {
  spec: [],
  engine: ["spec"],
  // validation runs bot-vs-bot games for L3 and the Balanced badge (M3)
  validation: ["spec", "engine", "bot"],
  bot: ["spec", "engine"],
  // ai runs the repair loop with engine + validation findings (06)
  ai: ["spec", "engine", "validation"],
  protocol: ["spec", "engine"],
  db: ["spec"],
  ui: ["spec", "engine"],
};

// Packages that may use only specific subpaths of an allowed dependency.
// The engine stays zero-dependency: @rf/spec/core is Zod-free, bare @rf/spec is not (decided M1).
export const SUBPATH_ONLY = { engine: { spec: ["core"] } };

export const APP_PACKAGES = ["web", "realtime"];
export const ALL_PACKAGES = Object.keys(ALLOWED_DEPS);

/** Flat-config blocks: one per package, forbidding every @rf/* import it is not allowed to use. */
export function boundaryConfigs() {
  return ALL_PACKAGES.map((pkg) => {
    const forbidden = [
      ...ALL_PACKAGES.filter((p) => p !== pkg && !ALLOWED_DEPS[pkg].includes(p)),
      ...APP_PACKAGES,
    ];
    return {
      name: `rf/boundaries/${pkg}`,
      files: [`packages/${pkg}/src/**/*.{ts,tsx}`],
      rules: {
        "no-restricted-imports": [
          "error",
          {
            patterns: [
              {
                group: forbidden.flatMap((p) => [`@rf/${p}`, `@rf/${p}/*`]),
                message: `@rf/${pkg} may only import: ${ALLOWED_DEPS[pkg].map((p) => `@rf/${p}`).join(", ") || "nothing from @rf/*"} (specs/03 dependency rule).`,
              },
              ...Object.entries(SUBPATH_ONLY[pkg] ?? {}).map(([dep, subpaths]) => ({
                // A regex, because gitignore-style negation cannot re-include a subpath of an excluded root.
                regex: `^@rf/${dep}(?!/(?:${subpaths.join("|")})$)(?:/.*)?$`,
                message: `@rf/${pkg} may only import ${subpaths.map((s) => `@rf/${dep}/${s}`).join(", ")} from @rf/${dep} (specs/03).`,
              })),
            ],
          },
        ],
        // Catches relative imports that climb out of the package (e.g. ../../bot/src/x).
        "import-x/no-restricted-paths": [
          "error",
          {
            basePath: fileURLToPath(new URL("../../..", import.meta.url)),
            zones: [
              {
                target: `./packages/${pkg}/`,
                from: "./apps/",
                message: "Packages never import apps.",
              },
              ...ALL_PACKAGES.filter((p) => p !== pkg).map((p) => ({
                target: `./packages/${pkg}/`,
                from: `./packages/${p}/`,
                message: `Import @rf/${p} by package name, never by relative path.`,
              })),
            ],
          },
        ],
      },
    };
  });
}
