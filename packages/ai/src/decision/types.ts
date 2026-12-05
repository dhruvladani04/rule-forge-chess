import type { CallContext, DecisionProviderId, Usage } from "../types.js";

/** Question shapes shared by both System One decision APIs (06 §Decision models). */
export type DecisionQuestion =
  | { type: "noul"; instructions: string; criteria?: { yes: string; no: string } }
  | { type: "choice"; instructions: string; criteria: Record<string, string> }
  | { type: "score"; instructions: string; criteria: string[] };

export interface DecisionAnswer {
  type: DecisionQuestion["type"];
  /** noul → "yes"/"no"; choice → option key; score → nearest level index as a string. */
  label: string;
  probabilities: Record<string, number>;
  confidence: number;
  /** Expected score (score questions). */
  score?: number;
  /** Probability of "yes" (noul questions). */
  yes?: number;
}

export interface DecisionRequest {
  model: string;
  /** Shared context; our questions refer to it. Always data, never instructions. */
  input: string;
  questions: Record<string, DecisionQuestion>;
}

export interface DecisionResponse {
  answers: Record<string, DecisionAnswer>;
  /** Versioned id reported by the provider (aliases move; 06). */
  model: string;
  usage: Usage;
}

export interface DecisionProvider {
  id: DecisionProviderId;
  decide(req: DecisionRequest, key: string, ctx: CallContext): Promise<DecisionResponse>;
}

export const QUESTION_KEY_RE = /^[A-Za-z0-9_-]{1,64}$/;
