/**
 * Model capability knowledge for Explainix. Pure module — unit tested.
 *
 * Only used for *budgeting* (how much code context may be sent to a model);
 * Explainix never silently switches models. Unknown models get a
 * deliberately conservative window so we never overflow them.
 */

const FALLBACK_WINDOW_TOKENS = 32_768;

/** Known context-window sizes (in tokens), matched by model-id prefix. */
const WINDOW_RULES: { pattern: RegExp; tokens: number }[] = [
  { pattern: /^o[1-9]/, tokens: 200_000 },          // o1 / o3 / o4 reasoning models
  { pattern: /^glm-4\.6/, tokens: 200_000 },
  { pattern: /^glm-4/, tokens: 128_000 },
  { pattern: /^gpt-5/, tokens: 128_000 },
  { pattern: /^gpt-4\.1/, tokens: 128_000 },
  { pattern: /^gpt-4o/, tokens: 128_000 },
  { pattern: /^(gpt-4-turbo|gpt-4-32k|chatgpt-4o)/, tokens: 128_000 },
  { pattern: /^gpt-4/, tokens: 8_192 },
  { pattern: /^gpt-3\.5/, tokens: 16_385 },
];

/** Conservative context window (tokens) for the given model id. */
export function contextWindowTokens(modelId: string): number {
  const id = (modelId || '').toLowerCase().trim();
  for (const rule of WINDOW_RULES) {
    if (rule.pattern.test(id)) {
      return rule.tokens;
    }
  }
  return FALLBACK_WINDOW_TOKENS;
}

/**
 * Effective character budget for code context sent with one request.
 * ~3 characters per token for mixed code/prose, keeping ~40% headroom for
 * the system prompt, the question checklist and the generated explanation.
 */
export function effectiveContextChars(maxContextChars: number, modelId: string): number {
  const tokens = contextWindowTokens(modelId);
  const budget = Math.floor(tokens * 3 * 0.6);
  return Math.max(2_000, Math.min(Math.max(2_000, maxContextChars), budget));
}

/** True when the model id looks structurally valid (non-empty, no spaces). */
export function isValidModelId(modelId: string): boolean {
  const id = (modelId || '').trim();
  return id.length > 0 && id.length <= 128 && !/[\s]/.test(id) && !/[<>]/.test(id);
}
