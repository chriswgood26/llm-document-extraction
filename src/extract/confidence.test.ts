import { describe, it, expect } from "vitest";
import { flagLowConfidence, countLowConfidence } from "./confidence.js";
import { ExtractionSchema, type Extraction } from "./schema.js";

function build(
  rates: { tier: string; cents: number; confidence?: "high" | "low"; reason?: string }[],
  lineConfidence = 1,
): Extraction {
  return ExtractionSchema.parse({
    carrier: "Test Carrier",
    effective_date: "2027-01-01",
    plans: [
      {
        plan_name: "Gold PPO",
        plan_type: "PPO",
        line_type: "medical",
        line_confidence: lineConfidence,
        rates: rates.map((r) => ({
          tier: r.tier,
          amount_cents: r.cents,
          confidence: r.confidence ?? "high",
          confidence_reason: r.reason ?? null,
        })),
      },
    ],
  });
}

describe("flagLowConfidence", () => {
  it("flags an implausibly small rate as a likely transcription error", () => {
    // $5.00/mo for employee-only medical is not a real rate — almost always a
    // decimal-point misread ($500.00 -> $5.00).
    const flagged = flagLowConfidence(build([{ tier: "EE", cents: 500 }]));
    const cell = flagged.plans[0]!.rates[0]!;

    expect(cell.confidence).toBe("low");
    expect(cell.confidence_reason).toMatch(/transcription error/i);
  });

  it("flags a dependent tier priced more than 3x the employee-only rate", () => {
    const flagged = flagLowConfidence(
      build([
        { tier: "EE", cents: 50000 },
        { tier: "EE+F", cents: 200000 }, // 4x
      ]),
    );

    expect(flagged.plans[0]!.rates[0]!.confidence).toBe("high");
    expect(flagged.plans[0]!.rates[1]!.confidence).toBe("low");
    expect(flagged.plans[0]!.rates[1]!.confidence_reason).toMatch(/employee-only rate/i);
  });

  it("leaves a plausible family multiple alone", () => {
    const flagged = flagLowConfidence(
      build([
        { tier: "EE", cents: 50000 },
        { tier: "EE+F", cents: 140000 }, // 2.8x — normal
      ]),
    );

    expect(flagged.plans[0]!.rates.every((r) => r.confidence === "high")).toBe(true);
  });

  it("never overwrites a reason the model already supplied", () => {
    const flagged = flagLowConfidence(
      build([{ tier: "EE", cents: 500, confidence: "low", reason: "Scan was illegible" }]),
    );

    expect(flagged.plans[0]!.rates[0]!.confidence_reason).toBe("Scan was illegible");
  });

  it("never rewrites an amount — it only downgrades confidence", () => {
    // The critical invariant: a suspicious value is flagged for review, never
    // silently "corrected" into something that looks trustworthy.
    const flagged = flagLowConfidence(build([{ tier: "EE", cents: 500 }]));
    expect(flagged.plans[0]!.rates[0]!.amount_cents).toBe(500);
  });

  it("skips the ratio check when no employee-only rate is present", () => {
    // Composite-rate plans have no EE row; the check must not misfire or throw.
    const flagged = flagLowConfidence(build([{ tier: "EE+1", cents: 300000 }]));
    expect(flagged.plans[0]!.rates[0]!.confidence).toBe("high");
  });

  it("cascades: a misread employee rate flags every dependent tier with it", () => {
    // The ratio check measures dependent tiers against the EE rate, so when EE
    // itself is wrong ($500.00 misread as $5.00) every other tier looks
    // implausible relative to it and the whole plan is flagged.
    //
    // That is the desired outcome — if the anchor rate is wrong, no rate on the
    // plan should be trusted — but it means a flagged-cell count is a signal to
    // review the plan, not a count of independently wrong numbers.
    const flagged = flagLowConfidence(
      build([
        { tier: "EE", cents: 500 },
        { tier: "EE+SP", cents: 100000 },
        { tier: "EE+F", cents: 170000 },
      ]),
    );

    expect(flagged.plans[0]!.rates.every((r) => r.confidence === "low")).toBe(true);
    expect(countLowConfidence(flagged)).toBe(3);
  });
});

describe("countLowConfidence", () => {
  it("counts flagged cells and uncertain line assignments together", () => {
    const extraction = flagLowConfidence(
      build(
        [
          { tier: "EE", cents: 2000 }, // flagged: below the $50/mo floor
          { tier: "EE+SP", cents: 5500 }, // fine: 2.75x the EE rate
        ],
        0.5, // line_confidence below the 0.8 threshold
      ),
    );

    expect(countLowConfidence(extraction)).toBe(2); // 1 cell + 1 line
  });

  it("returns 0 for a clean extraction", () => {
    const extraction = flagLowConfidence(
      build([{ tier: "EE", cents: 50000 }, { tier: "EE+SP", cents: 100000 }]),
    );
    expect(countLowConfidence(extraction)).toBe(0);
  });
});
