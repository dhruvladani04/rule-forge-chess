import { migrate } from "../migrate/index.js";
import { PROTOTYPE_PRESETS } from "../migrate/prototype-presets.js";
import type { NormalizeResult } from "../normalize.js";
import { normalize } from "../normalize.js";
import type { RuleSpec } from "../schema/ruleSpec.js";
import { classic } from "./classic.js";
import { kingOfTheHill, mergeMasters, ruleRoulette } from "./new.js";

export interface PresetInfo {
  id: string;
  tag: string;
  /** Shown on the homepage (FR-HOME-2). classic_prototype is a parity fixture only. */
  homepage: boolean;
  /** Raw input + how to bring it to v1 (normalize for v1 data, migrate for prototype data). */
  load: () => NormalizeResult;
}

const v1 = (make: () => unknown) => () => normalize(make());
const proto = (id: string) => () => migrate(PROTOTYPE_PRESETS[id]?.());

export const PRESETS: readonly PresetInfo[] = [
  { id: "classic", tag: "Baseline", homepage: true, load: v1(classic) },
  { id: "camel_charge", tag: "Crowd favourite", homepage: true, load: proto("camel") },
  { id: "shapeshifters", tag: "Chaotic", homepage: true, load: proto("shift") },
  { id: "portal_garden", tag: "Board mechanics", homepage: true, load: proto("garden") },
  { id: "pocket_amazons", tag: "Quick game", homepage: true, load: proto("amazon") },
  { id: "rule_roulette", tag: "Rules that change", homepage: true, load: v1(ruleRoulette) },
  { id: "king_of_the_hill", tag: "Territory", homepage: true, load: v1(kingOfTheHill) },
  { id: "merge_masters", tag: "Fusion", homepage: true, load: v1(mergeMasters) },
  { id: "classic_prototype", tag: "Parity fixture", homepage: false, load: proto("classic") },
];

/** A preset as a normalized spec. Throws only if a shipped preset is broken (a bug, caught by tests). */
export function loadPreset(id: string): RuleSpec {
  const preset = PRESETS.find((p) => p.id === id);
  if (!preset) throw new Error(`Unknown preset "${id}".`);
  const { spec, errors } = preset.load();
  if (!spec)
    throw new Error(
      `Preset "${id}" is invalid: ${errors.map((e) => `${e.code} at ${e.path}`).join(", ")}`,
    );
  return spec;
}
