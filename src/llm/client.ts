import Anthropic from "@anthropic-ai/sdk";

/**
 * Model aliases. Use these constants everywhere; never inline the string —
 * a typo'd model ID fails at request time with a 404, and inline strings make
 * a model sweep a find-and-replace instead of a config change.
 */
export const MODEL_OPUS = "claude-opus-5";
export const MODEL_SONNET = "claude-sonnet-5";
export const MODEL_HAIKU = "claude-haiku-4-5";

export const DEFAULT_MODEL = MODEL_OPUS;

/**
 * Prices per 1M tokens, USD. Kept centralized so cost telemetry updates in one
 * place when Anthropic changes pricing.
 *
 * Cache reads bill at ~0.1x input; cache writes at ~1.25x input (5-minute TTL).
 * Those multipliers are why `cachedSystemBlock` below is worth the complexity:
 * on a system prompt in the tens of thousands of tokens, the difference between
 * a cache hit and a cache miss dominates the per-call cost.
 */
export const PRICING: Record<
  string,
  { input: number; output: number; cacheRead: number; cacheWrite: number }
> = {
  [MODEL_OPUS]: { input: 5.0, output: 25.0, cacheRead: 0.5, cacheWrite: 6.25 },
  [MODEL_SONNET]: { input: 3.0, output: 15.0, cacheRead: 0.3, cacheWrite: 3.75 },
  [MODEL_HAIKU]: { input: 1.0, output: 5.0, cacheRead: 0.1, cacheWrite: 1.25 },
};

export type TokenUsage = {
  input_tokens: number;
  output_tokens: number;
  cache_read_input_tokens?: number | null;
  cache_creation_input_tokens?: number | null;
};

/**
 * Cost of a single call, in USD.
 *
 * Returns 0 for an unknown model rather than throwing: an unpriced model should
 * degrade telemetry, not take down the extraction path that telemetry observes.
 */
export function costUsd(model: string, usage: TokenUsage): number {
  const p = PRICING[model];
  if (!p) return 0;
  const m = 1_000_000;
  return (
    (usage.input_tokens * p.input) / m +
    (usage.output_tokens * p.output) / m +
    ((usage.cache_read_input_tokens ?? 0) * p.cacheRead) / m +
    ((usage.cache_creation_input_tokens ?? 0) * p.cacheWrite) / m
  );
}

let cached: Anthropic | null = null;

/**
 * Lazily constructed so that importing this module — which the unit tests do,
 * for `costUsd` and the model constants — does not require an API key.
 */
export function anthropic(): Anthropic {
  if (cached) return cached;
  const apiKey = process.env["ANTHROPIC_API_KEY"];
  if (!apiKey) {
    throw new Error(
      "ANTHROPIC_API_KEY is not set. Copy .env.example to .env and fill it in.",
    );
  }
  cached = new Anthropic({ apiKey });
  return cached;
}

/**
 * A system block marked for prompt caching.
 *
 * The extraction system prompt is a large block of per-format reference material
 * that is byte-identical across every call. Marking it cached turns that from a
 * full-price input cost on every request into a ~0.1x cache read.
 *
 * Caching is a prefix match, so this only works because nothing volatile — no
 * timestamps, no per-document IDs — is interpolated ahead of it.
 */
export function cachedSystemBlock(text: string): Anthropic.TextBlockParam {
  return {
    type: "text",
    text,
    cache_control: { type: "ephemeral" },
  };
}

/** A PDF document block. Claude reads PDFs natively — no third-party OCR step. */
export function pdfDocumentBlock(base64: string): Anthropic.DocumentBlockParam {
  return {
    type: "document",
    source: { type: "base64", media_type: "application/pdf", data: base64 },
  };
}
