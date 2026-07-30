import { describe, it, expect } from "vitest";
import { compareExtractions } from "./compare.js";
import { ExtractionSchema, type Extraction } from "../extract/schema.js";

function build(
  plans: { name: string; rates: [string, number][] }[],
): Extraction {
  return ExtractionSchema.parse({
    carrier: "Test Carrier",
    effective_date: "2027-01-01",
    plans: plans.map((p) => ({
      plan_name: p.name,
      plan_type: "PPO",
      line_type: "medical",
      line_confidence: 1,
      rates: p.rates.map(([tier, cents]) => ({
        tier,
        amount_cents: cents,
        confidence: "high",
      })),
    })),
  });
}

describe("compareExtractions", () => {
  it("scores a perfect extraction as 1.0", () => {
    const truth = build([{ name: "Gold PPO", rates: [["EE", 50000], ["EE+F", 140000]] }]);
    const r = compareExtractions(truth, truth);

    expect(r.accuracy).toBe(1);
    expect(r.cell_match).toBe(2);
    expect(r.cell_total).toBe(2);
    expect(r.cell_mismatch).toBe(0);
  });

  it("reports a wrong amount as a mismatch with a signed diff", () => {
    const truth = build([{ name: "Gold PPO", rates: [["EE", 50000]] }]);
    const actual = build([{ name: "Gold PPO", rates: [["EE", 50100]] }]);

    const r = compareExtractions(truth, actual);

    expect(r.cell_mismatch).toBe(1);
    expect(r.cell_match).toBe(0);
    expect(r.accuracy).toBe(0);
    expect(r.cells[0]).toMatchObject({
      status: "mismatch",
      expected_cents: 50000,
      actual_cents: 50100,
      diff_cents: 100,
    });
  });

  it("distinguishes a dropped row (missing) from an invented one (extra)", () => {
    const truth = build([{ name: "Gold PPO", rates: [["EE", 50000], ["EE+SP", 100000]] }]);
    const actual = build([{ name: "Gold PPO", rates: [["EE", 50000], ["EE+CH", 90000]] }]);

    const r = compareExtractions(truth, actual);

    expect(r.cell_match).toBe(1);
    expect(r.cell_missing).toBe(1); // EE+SP was in truth, not in output
    expect(r.cell_extra).toBe(1); // EE+CH was invented
  });

  it("does not let hallucinated extras inflate accuracy", () => {
    // One correct cell, three invented ones. Accuracy is measured against
    // ground truth, so the extras earn no credit and cannot push it above 1.
    const truth = build([{ name: "Gold PPO", rates: [["EE", 50000]] }]);
    const actual = build([
      {
        name: "Gold PPO",
        rates: [["EE", 50000], ["EE+SP", 1], ["EE+CH", 2], ["EE+F", 3]],
      },
    ]);

    const r = compareExtractions(truth, actual);

    expect(r.accuracy).toBe(1); // the one real cell is correct
    expect(r.cell_total).toBe(1);
    expect(r.cell_extra).toBe(3); // ...but three fabrications are surfaced
  });

  it("matches plan names case-insensitively and ignoring surrounding whitespace", () => {
    const truth = build([{ name: "Gold PPO", rates: [["EE", 50000]] }]);
    const actual = build([{ name: "  gold ppo  ", rates: [["EE", 50000]] }]);

    expect(compareExtractions(truth, actual).accuracy).toBe(1);
  });

  it("matches across differing carrier tier spellings", () => {
    // The schema normalizes both to EE+SP before comparison, so a carrier that
    // writes "Subscriber + Spouse" scores the same as one writing "EE+SP".
    const truth = build([{ name: "Gold PPO", rates: [["EE+SP", 100000]] }]);
    const actual = build([{ name: "Gold PPO", rates: [["Subscriber + Spouse", 100000]] }]);

    expect(compareExtractions(truth, actual).accuracy).toBe(1);
  });

  it("returns 0 rather than NaN when ground truth has no cells", () => {
    const empty = build([]);
    const r = compareExtractions(empty, empty);

    expect(r.accuracy).toBe(0);
    expect(Number.isNaN(r.accuracy)).toBe(false);
  });

  it("counts every truth cell as missing when extraction returns nothing", () => {
    const truth = build([{ name: "Gold PPO", rates: [["EE", 50000], ["EE+F", 140000]] }]);
    const r = compareExtractions(truth, build([]));

    expect(r.cell_missing).toBe(2);
    expect(r.accuracy).toBe(0);
  });

  it("keeps cells from different plans separate even at identical tiers", () => {
    const truth = build([
      { name: "Gold PPO", rates: [["EE", 50000]] },
      { name: "Silver HMO", rates: [["EE", 40000]] },
    ]);
    const actual = build([
      { name: "Gold PPO", rates: [["EE", 50000]] },
      { name: "Silver HMO", rates: [["EE", 50000]] }, // wrong: copied Gold's rate
    ]);

    const r = compareExtractions(truth, actual);

    expect(r.cell_match).toBe(1);
    expect(r.cell_mismatch).toBe(1);
    expect(r.accuracy).toBe(0.5);
  });
});
