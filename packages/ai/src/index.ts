export const PACKAGE_NAME = "@rf/ai";

export * from "./types.js";
export { AIError, isAIError, scrub, type AIErrorKind } from "./errors.js";
export { STRINGS } from "./strings.js";
export {
  CATALOG,
  DECISION_CATALOG,
  catalogEntry,
  mergeWithCatalog,
  type CatalogEntry,
} from "./catalog.js";
export { estimateCost, priceFor } from "./cost.js";
export {
  PROVIDERS,
  DECISION_PROVIDERS,
  resolveSlots,
  callContext,
  completeOn,
  decideOn,
  type Runtime,
  type ResolvedSlots,
} from "./registry.js";
export { gemini } from "./providers/gemini.js";
export { anthropic } from "./providers/anthropic.js";
export { openai, openrouter } from "./providers/openai.js";
export { openaiCompatible } from "./providers/openaiCompatible.js";
export { jev, geminiDecision } from "./decision/systemOne.js";
export type {
  DecisionAnswer,
  DecisionProvider,
  DecisionQuestion,
  DecisionRequest,
  DecisionResponse,
} from "./decision/types.js";
export {
  THRESHOLDS,
  preflight,
  moderate,
  pickMod,
  type Preflight,
  type ModerationResult,
} from "./decision/tasks.js";
export {
  CLASSIFY_SCHEMA,
  ENVELOPE_SCHEMA,
  MAX_QUESTIONS,
  MODERATE_SCHEMA,
  SUGGEST_SCHEMA,
  parseEnvelope,
  parseJsonField,
  type Envelope,
  type ExtensionProposal,
  type Intent,
  type Question,
} from "./envelope.js";
export { PROMPTS, type PromptName } from "./prompts/generated.js";
export { PROMPT_VERSION, buildCompile, compactSpec, safeJson } from "./prompts/build.js";
export { guard, screenInjection, MAX_REQUEST_CHARS } from "./guard.js";
export {
  compileRules,
  type CompileInput,
  type CompileContext,
  type CompileResult,
  type CompileRun,
  type CompileMode,
  type Progress,
  type QA,
  type RunMeta,
} from "./compile.js";
export { explainRule, explainText, getAtPath } from "./explain.js";
export { suggestMods, mergePatch, type Suggestion } from "./suggest.js";
export { validateSpec } from "./validate.js";
export { Run } from "./run.js";
export { cacheKey, memoryCache, CACHE_TTL_MS, type Cache } from "./cache/index.js";
export { indexedDbCache } from "./cache/indexeddb.js";
export { upstashCache } from "./cache/upstash.js";
export {
  memoryDailyQuota,
  memoryRateLimiter,
  platformTrialConfig,
  type QuotaChecker,
  type RateLimiter,
  type PlatformTrialConfig,
} from "./quota.js";
export { callRecord, totals, type CallRecord } from "./usage.js";
export { checkProperties, checkProp, expandVector, findPieces, type Prop } from "./evalProps.js";
export { COMPATIBILITY, type CompatEntry } from "./compat.generated.js";
