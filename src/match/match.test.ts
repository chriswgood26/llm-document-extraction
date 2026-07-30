import { describe, it, expect } from "vitest";
import { levenshtein, levenshteinSimilarity } from "./levenshtein.js";
import {
  tokenize,
  jaccardSimilarity,
  planNameSimilarity,
  PLAN_NAME_MATCH_THRESHOLD,
} from "./jaccard.js";

describe("levenshtein", () => {
  it("returns 0 for identical strings", () => {
    expect(levenshtein("choice", "choice")).toBe(0);
  });

  it("returns the other length when one string is empty", () => {
    expect(levenshtein("", "choice")).toBe(6);
    expect(levenshtein("choice", "")).toBe(6);
  });

  it("counts single-character edits", () => {
    expect(levenshtein("choise", "choice")).toBe(1); // substitution
    expect(levenshtein("choce", "choice")).toBe(1); // insertion
    expect(levenshtein("chooice", "choice")).toBe(1); // deletion
  });

  it("is symmetric", () => {
    expect(levenshtein("kitten", "sitting")).toBe(levenshtein("sitting", "kitten"));
  });

  it("matches the textbook distance for kitten/sitting", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
  });
});

describe("levenshteinSimilarity", () => {
  it("scores identical strings 1 and two empty strings 1", () => {
    expect(levenshteinSimilarity("choice", "choice")).toBe(1);
    expect(levenshteinSimilarity("", "")).toBe(1);
  });

  it("scores a one-character typo close to 1", () => {
    expect(levenshteinSimilarity("Choise 1500", "Choice 1500")).toBeGreaterThan(0.9);
  });
});

describe("tokenize", () => {
  it("lowercases and splits on non-alphanumerics", () => {
    expect(tokenize("BCBS Choice-1500 (PPO)")).toEqual(["bcbs", "choice", "1500", "ppo"]);
  });

  it("returns an empty array for empty input", () => {
    expect(tokenize("")).toEqual([]);
    expect(tokenize("---")).toEqual([]);
  });
});

describe("jaccardSimilarity", () => {
  it("is insensitive to token order", () => {
    expect(jaccardSimilarity("Gold PPO 1500", "1500 PPO Gold")).toBe(1);
  });

  it("scores partial token overlap between 0 and 1", () => {
    const s = jaccardSimilarity("BCBS Choice 1500 PPO", "Choice 1500");
    expect(s).toBeGreaterThan(0);
    expect(s).toBeLessThan(1);
  });

  it("scores disjoint strings 0", () => {
    expect(jaccardSimilarity("Gold PPO", "Silver HMO")).toBe(0);
  });

  it("treats two empty strings as identical and one empty as disjoint", () => {
    expect(jaccardSimilarity("", "")).toBe(1);
    expect(jaccardSimilarity("Gold PPO", "")).toBe(0);
  });
});

describe("planNameSimilarity", () => {
  it("catches spelling drift that token overlap misses", () => {
    // "choise" and "choice" share no tokens — Jaccard alone would score this
    // poorly; edit distance carries it.
    expect(jaccardSimilarity("choise 1500", "choice 1500")).toBeLessThan(1);
    expect(planNameSimilarity("Choise 1500", "Choice 1500")).toBeGreaterThan(0.85);
  });

  it("catches a carrier-name prefix that edit distance misses", () => {
    // The prefix inflates edit distance badly; token overlap carries this one.
    expect(levenshteinSimilarity("bcbs choice 1500 ppo", "choice 1500")).toBeLessThan(0.6);
    expect(
      planNameSimilarity("BCBS Choice 1500 PPO", "Choice 1500"),
    ).toBeGreaterThanOrEqual(PLAN_NAME_MATCH_THRESHOLD);
  });

  it("keeps genuinely different plans below the match threshold", () => {
    expect(
      planNameSimilarity("Gold PPO 1500", "Silver HMO 5000"),
    ).toBeLessThan(PLAN_NAME_MATCH_THRESHOLD);
  });

  it("documents the thin margin between a real match and a coincidence", () => {
    // Two unrelated plans of similar length still score ~0.4, because edit
    // distance gives any same-length pair a nontrivial floor. The combined
    // score is therefore a candidate filter, not proof of a match — this test
    // exists to make that margin fail loudly if either measure changes.
    const realMatch = planNameSimilarity("BCBS Choice 1500 PPO", "Choice 1500");
    const coincidence = planNameSimilarity("Gold PPO 1500", "Silver HMO 5000");

    expect(realMatch - coincidence).toBeLessThan(0.2);
    expect(realMatch).toBeGreaterThan(coincidence);

    // Token overlap separates the two cleanly where the combined score does not.
    expect(jaccardSimilarity("bcbs choice 1500 ppo", "choice 1500")).toBeGreaterThan(0);
    expect(jaccardSimilarity("gold ppo 1500", "silver hmo 5000")).toBe(0);
  });
});
