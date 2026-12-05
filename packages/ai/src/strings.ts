/** User-facing text for @rf/ai (i18n-ready: every message the UI may show lives here). */
export const STRINGS = {
  errors: {
    auth: "The {provider} key was rejected. Check that it is correct and still active.",
    quota: "Your {provider} account has run out of quota or credit. Check billing with {provider}.",
    rate_limit: "{provider} is rate-limiting requests. Wait a moment and try again.",
    model_not_found: "{provider} does not offer the model you picked. Choose another model.",
    bad_request: "{provider} could not process the request.",
    blocked: "{provider} blocked this request for safety reasons. Try rephrasing it.",
    network: "Could not reach {provider}. Check your connection.",
    timeout: "{provider} took too long to answer. Try again.",
    invalid_output: "The model's answer was not usable. Try again or pick a stronger model.",
    unsupported: "This is not available with the current {provider} setup.",
    server: "{provider} had a temporary problem. Try again shortly.",
  },
  compile: {
    empty: "Describe the rule you want first.",
    tooLong: "That request is too long. Keep it under {max} characters.",
    offTopic: "I can only help with chess rules and variants.",
    quotaUsed: "You have used today's free AI compiles. Add your own API key to keep going.",
    rateLimited: "Too many requests. Wait a minute and try again.",
    failed: "The AI could not produce a valid variant after {n} repair attempts.",
    defaultApplied: 'Used the default "{answer}" for: {question}',
  },
} as const;

export type ErrorKindString = keyof typeof STRINGS.errors;

/** Fill `{name}` placeholders. */
export function fmt(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (m, k: string) => (k in vars ? String(vars[k]) : m));
}
