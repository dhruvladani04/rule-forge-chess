import type { LLMProvider } from "../types.js";
import { chatComplete, listChatModels, type WireOptions } from "./openaiWire.js";
import { runProbe } from "./probe.js";

const OPENAI: WireOptions = {
  provider: "openai",
  baseUrl: "https://api.openai.com/v1",
  maxTokensField: "max_completion_tokens",
};

export const openai: LLMProvider = {
  id: "openai",
  listModels: (key, ctx) => listChatModels(key, ctx, OPENAI),
  complete: (req, key, ctx) => chatComplete(req, key, ctx, OPENAI),
  probe: (model, key, ctx) => runProbe((r, k, c) => chatComplete(r, k, c, OPENAI), model, key, ctx),
};

const OPENROUTER: WireOptions = {
  provider: "openrouter",
  baseUrl: "https://openrouter.ai/api/v1",
  maxTokensField: "max_tokens",
};

export const openrouter: LLMProvider = {
  id: "openrouter",
  listModels: (key, ctx) => listChatModels(key, ctx, OPENROUTER),
  complete: (req, key, ctx) => chatComplete(req, key, ctx, OPENROUTER),
  probe: (model, key, ctx) =>
    runProbe((r, k, c) => chatComplete(r, k, c, OPENROUTER), model, key, ctx),
};
