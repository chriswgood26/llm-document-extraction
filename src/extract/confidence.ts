import type { Extraction } from "./schema.js";

/**
 * Deterministic sanity checks applied after extraction.
 *
 * The model reports its own confidence, but self-reported confidence is not
 * calibrated — a cleanly-printed table produces a clean, confident, and
 * occasionally wrong number. These heuristics catch a specific failure mode the
 * model is blind to: a value that parsed perfectly but is not plausible as a
 * monthly insurance rate.
 *
 * They only ever downgrade confidence. Nothing here rewrites an amount — a
 * flagged cell goes to human review, it does not get silently "corrected".
 */

/** $50/mo floor for a single-employee medical rate. Below this is a transcription error. */
const MIN_REASONABLE_MONTHLY_CENTS = 5_000;

/** A dependent tier above this multiple of the employee-only rate is implausible. */
const MAX_TIER_MULTIPLE_OF_EE = 3;

/** Below this, the line-of-coverage assignment is too uncertain to trust. */
const LOW_LINE_CONFIDENCE = 0.8;

export function flagLowConfidence(extraction: Extraction): Extraction {
  const plans = extraction.plans.map((plan) => {
    const eeRate = plan.rates.find((r) => r.tier === "EE")?.amount_cents;

    const rates = plan.rates.map((rate) => {
      // Preserve an existing low-confidence flag and its reason untouched —
      // the model's own doubt is more specific than anything inferred here.
      if (rate.confidence === "low") return rate;

      if (rate.amount_cents < MIN_REASONABLE_MONTHLY_CENTS) {
        return {
          ...rate,
          confidence: "low" as const,
          confidence_reason:
            rate.confidence_reason ??
            `Rate below $${MIN_REASONABLE_MONTHLY_CENTS / 100}/mo — likely transcription error`,
        };
      }

      if (
        eeRate !== undefined &&
        rate.tier !== "EE" &&
        rate.amount_cents > eeRate * MAX_TIER_MULTIPLE_OF_EE
      ) {
        return {
          ...rate,
          confidence: "low" as const,
          confidence_reason:
            rate.confidence_reason ??
            `Rate is more than ${MAX_TIER_MULTIPLE_OF_EE}x the employee-only rate ` +
              `($${(rate.amount_cents / 100).toFixed(2)} vs $${(eeRate / 100).toFixed(2)}) — manual check recommended`,
        };
      }

      return rate;
    });

    return { ...plan, rates };
  });

  return { ...extraction, plans };
}

/** How many cells and plan-line assignments need human review. */
export function countLowConfidence(extraction: Extraction): number {
  const cells = extraction.plans.reduce(
    (total, plan) => total + plan.rates.filter((r) => r.confidence === "low").length,
    0,
  );
  const lines = extraction.plans.filter(
    (p) => p.line_confidence < LOW_LINE_CONFIDENCE,
  ).length;
  return cells + lines;
}
