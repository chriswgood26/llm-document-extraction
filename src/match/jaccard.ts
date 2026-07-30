import { levenshteinSimilarity } from "./levenshtein.js";

/**
 * Token-set similarity.
 *
 * Used alongside Levenshtein to score plan-name matches, because the two catch
 * different kinds of drift:
 *
 *   Levenshtein — spelling drift:  "Choise 1500"        vs "Choice 1500"
 *   Jaccard     — token reorder /  "BCBS Choice 1500 PPO" vs "Choice 1500"
 *                 prefix swap
 *
 * Either alone produces false negatives on real carrier data. A carrier that
 * prefixes its own name in one document and omits it in the next scores badly
 * on edit distance but near-perfectly on token overlap.
 */

export function tokenize(input: string): string[] {
  if (!input) return [];
  return input
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((t) => t.length > 0);
}

export function jaccardSimilarity(a: string, b: string): number {
  const tokensA = new Set(tokenize(a));
  const tokensB = new Set(tokenize(b));
  if (tokensA.size === 0 && tokensB.size === 0) return 1;
  if (tokensA.size === 0 || tokensB.size === 0) return 0;

  let intersection = 0;
  for (const t of tokensA) {
    if (tokensB.has(t)) intersection++;
  }
  const union = tokensA.size + tokensB.size - intersection;
  return union === 0 ? 0 : intersection / union;
}

/**
 * Combined plan-name similarity: the more forgiving of the two measures.
 *
 * Max rather than mean, deliberately. The two detect different failures, so a
 * strong signal from either is real evidence of a match; averaging lets one
 * measure's blind spot drag down the other's correct answer.
 */
export function planNameSimilarity(a: string, b: string): number {
  const normA = tokenize(a).join(" ");
  const normB = tokenize(b).join(" ");
  return Math.max(
    jaccardSimilarity(normA, normB),
    levenshteinSimilarity(normA, normB),
  );
}

/**
 * Above this, two plan names are treated as the same plan.
 *
 * The margin here is genuinely thin. A carrier-prefixed match
 * ("BCBS Choice 1500 PPO" vs "Choice 1500") scores ~0.5, while two entirely
 * unrelated plans of similar length ("Gold PPO 1500" vs "Silver HMO 5000")
 * still score ~0.4 — edit distance alone gives any two same-length strings a
 * nontrivial floor.
 *
 * So this is a floor for *candidates*, not an accept-on-sight cutoff. Callers
 * should rank candidates and take the best, rather than accepting the first
 * name that clears the bar. If the two plans being compared are known to come
 * from the same carrier, requiring token overlap (`jaccardSimilarity > 0`)
 * separates them far more cleanly than the combined score does.
 */
export const PLAN_NAME_MATCH_THRESHOLD = 0.5;
