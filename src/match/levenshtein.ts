/**
 * Single-row dynamic-programming Levenshtein distance.
 *
 * Standalone rather than a dependency: the only consumers are the two plan-name
 * matchers in this package, and a ~30-line function does not justify the supply
 * chain of a third-party module.
 *
 * Complexity: O(n*m) time, O(min(n,m)) space.
 */
export function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const n = a.length;
  const m = b.length;
  if (n === 0) return m;
  if (m === 0) return n;

  // Iterate over the longer string so the row buffers are min(n,m) wide.
  const [shorter, longer] = n <= m ? [a, b] : [b, a];
  const sLen = shorter.length;
  const lLen = longer.length;

  let prev = new Array<number>(sLen + 1);
  let curr = new Array<number>(sLen + 1);
  for (let i = 0; i <= sLen; i++) prev[i] = i;

  for (let j = 1; j <= lLen; j++) {
    curr[0] = j;
    for (let i = 1; i <= sLen; i++) {
      const cost = shorter[i - 1] === longer[j - 1] ? 0 : 1;
      curr[i] = Math.min(
        curr[i - 1]! + 1, // insertion
        prev[i]! + 1, // deletion
        prev[i - 1]! + cost, // substitution
      );
    }
    const tmp = prev;
    prev = curr;
    curr = tmp;
  }

  return prev[sLen]!;
}

/** Levenshtein distance normalized to a 0..1 similarity score. */
export function levenshteinSimilarity(a: string, b: string): number {
  const maxLen = Math.max(a.length, b.length);
  if (maxLen === 0) return 1;
  return 1 - levenshtein(a, b) / maxLen;
}
