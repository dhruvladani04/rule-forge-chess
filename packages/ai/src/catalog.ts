import type { DecisionProviderId, ModelInfo, Price, ProviderId, Task } from "./types.js";

/**
 * Curated capability and price table, merged with each provider's live model list (06).
 * Prices change: every entry carries the date and the page it came from. Unknown prices stay
 * unknown (no cost estimate is shown) rather than guessed (CLAUDE.md rule 7).
 */
export interface CatalogEntry {
  id: string;
  label: string;
  structuredOutput: boolean;
  recommendedFor: Task[];
  price?: Price;
  /** Context window in tokens, when documented. */
  contextWindow?: number;
}

export interface ProviderCatalog {
  asOf: string;
  source: string;
  /** Suggested slot defaults; null when no verified default exists (the user picks from the live list). */
  defaults: { main: string | null; fast: string | null };
  models: CatalogEntry[];
}

const ALL: Task[] = ["compile", "repair", "suggest", "explain", "classify", "moderate"];
const FAST: Task[] = ["explain", "classify", "moderate"];

export const CATALOG: Record<ProviderId, ProviderCatalog> = {
  gemini: {
    asOf: "2026-12-05",
    source:
      "https://ai.google.dev/gemini-api/docs/pricing (Standard tier, prices through 2026-12-31)",
    defaults: { main: "gemini-3.8-flash", fast: "gemini-3.5-flash-lite" },
    models: [
      {
        id: "gemini-3.8-flash",
        label: "Gemini 3.8 Flash",
        structuredOutput: true,
        recommendedFor: ALL,
        price: { in: 0.75, out: 3.75, cachedIn: 0.075 },
      },
      {
        id: "gemini-3.6-flash",
        label: "Gemini 3.6 Flash",
        structuredOutput: true,
        recommendedFor: ALL,
        price: { in: 0.75, out: 3.75 },
      },
      {
        id: "gemini-3.5-flash-lite",
        label: "Gemini 3.5 Flash-Lite",
        structuredOutput: true,
        recommendedFor: FAST,
        price: { in: 0.3, out: 2.5 },
      },
      {
        id: "gemini-3.1-flash-lite",
        label: "Gemini 3.1 Flash-Lite",
        structuredOutput: true,
        recommendedFor: FAST,
        price: { in: 0.25, out: 1.5 },
      },
      {
        id: "gemini-3.1-pro-preview",
        label: "Gemini 3.1 Pro (preview)",
        structuredOutput: true,
        recommendedFor: ["compile", "repair", "suggest"],
        price: { in: 2, out: 12, cachedIn: 0.2 },
      },
      {
        id: "gemini-4-hydrogen",
        label: "Gemini 4 Hydrogen",
        structuredOutput: true,
        recommendedFor: ["compile", "repair", "suggest"],
        price: { in: 1.5, out: 7.5 },
      },
      {
        id: "gemini-4-neon",
        label: "Gemini 4 Neon",
        structuredOutput: true,
        recommendedFor: ["compile", "repair", "suggest"],
        price: { in: 3, out: 15 },
      },
      {
        id: "gemini-4-carbon",
        label: "Gemini 4 Carbon",
        structuredOutput: true,
        recommendedFor: ["compile", "repair", "suggest"],
        price: { in: 4, out: 20 },
      },
    ],
  },
  // No verified model ids or prices yet for these: the live list is the source, prices unknown.
  anthropic: {
    asOf: "2026-12-05",
    source: "live /v1/models list",
    defaults: { main: null, fast: null },
    models: [],
  },
  openai: {
    asOf: "2026-12-05",
    source: "live /v1/models list",
    defaults: { main: null, fast: null },
    models: [],
  },
  // OpenRouter's live list includes per-token prices, so the catalog stays empty.
  openrouter: {
    asOf: "2026-12-05",
    source: "live /api/v1/models list (includes pricing)",
    defaults: { main: null, fast: null },
    models: [],
  },
  openai_compatible: {
    asOf: "2026-12-05",
    source: "user-supplied endpoint",
    defaults: { main: null, fast: null },
    models: [],
  },
};

export interface DecisionCatalogEntry {
  /** Pinned model id (aliases move with releases, 06). */
  model: string;
  price: Price;
  source: string;
}

export const DECISION_CATALOG: Record<DecisionProviderId, DecisionCatalogEntry> = {
  jev: {
    model: "jev-1.14.0",
    price: { in: 0.042, out: 0 },
    source: "https://docs.typesafe.ai/models.md (2026-12-05: input only, output free)",
  },
  gemini_decision: {
    model: "gemini-decision-1",
    price: { in: 0.1, out: 0 },
    source: "https://ai.google.dev/gemini-api/docs/pricing (2026-12-05: input only; verify)",
  },
};

export function catalogEntry(provider: ProviderId, model: string): CatalogEntry | undefined {
  const id = model.replace(/^models\//, "");
  return CATALOG[provider].models.find((m) => m.id === id);
}

/** Merge a live list with the curated table: live models first, curated data fills gaps. */
export function mergeWithCatalog(
  provider: ProviderId,
  live: {
    id: string;
    label?: string;
    contextWindow?: number;
    price?: Price;
    structured?: boolean;
  }[],
): ModelInfo[] {
  return live.map((m) => {
    const c = catalogEntry(provider, m.id);
    const price = m.price ?? c?.price;
    const ctxw = m.contextWindow ?? c?.contextWindow;
    return {
      id: m.id,
      label: m.label ?? c?.label ?? m.id,
      structuredOutput: m.structured ?? c?.structuredOutput ?? false,
      recommendedFor: c?.recommendedFor ?? [],
      live: true,
      ...(price ? { costPer1M: price } : {}),
      ...(ctxw ? { contextWindow: ctxw } : {}),
    };
  });
}
