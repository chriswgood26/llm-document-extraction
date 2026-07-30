import { describe, it, expect } from "vitest";
import {
  normalizeTier,
  coercePlanType,
  ExtractionSchema,
  RateCellSchema,
} from "./schema.js";

describe("normalizeTier", () => {
  it("collapses punctuation, spacing, and case variants to one tier", () => {
    // Every one of these appears in real carrier documents.
    for (const label of [
      "Sub + Child(ren)",
      "SUBSCRIBER+CHILDREN",
      "subscriber & children",
      "Employee + Child",
      "EE+CH",
      "emp_children",
    ]) {
      expect(normalizeTier(label).normalized, label).toBe("EE+CH");
    }
  });

  it("maps the many spellings of employee-only", () => {
    for (const label of ["Employee", "EE", "Subscriber", "Self Only", "Emp"]) {
      expect(normalizeTier(label).normalized, label).toBe("EE");
    }
  });

  it("keeps flat composite tiers distinct from their spelled-out equivalents", () => {
    // EE+1 is a composite rate, not "employee + spouse" — conflating them
    // would silently change what a group is quoted.
    expect(normalizeTier("EE+1").normalized).toBe("EE+1");
    expect(normalizeTier("EE + Spouse").normalized).toBe("EE+SP");
    expect(normalizeTier("EE+2 or more").normalized).toBe("EE+2+");
  });

  it("falls back to 'other' but preserves the raw label for review", () => {
    const result = normalizeTier("Employee + Domestic Partner");
    expect(result.normalized).toBe("other");
    expect(result.raw).toBe("Employee + Domestic Partner");
  });
});

describe("coercePlanType", () => {
  it("extracts a plan type embedded in a longer marketing name", () => {
    expect(coercePlanType("Choice Gold 1500 PPO")).toBe("PPO");
    expect(coercePlanType("BlueCare HMO Select")).toBe("HMO");
  });

  it("folds HSA-qualified plans into HDHP", () => {
    expect(coercePlanType("HSA")).toBe("HDHP");
    expect(coercePlanType("High Deductible HDHP")).toBe("HDHP");
  });

  it("falls back to 'other' for an unrecognized type", () => {
    expect(coercePlanType("Concierge Direct Primary Care")).toBe("other");
  });
});

describe("RateCellSchema", () => {
  it("normalizes the tier while retaining the original text", () => {
    const cell = RateCellSchema.parse({
      tier: "Sub + Child(ren)",
      amount_cents: 90000,
      confidence: "high",
    });

    expect(cell.tier).toBe("EE+CH");
    expect(cell.tier_raw).toBe("Sub + Child(ren)");
  });

  it("rejects a non-integer amount", () => {
    // Guards the invariant the benchmark's exact-equality comparison depends on.
    expect(() =>
      RateCellSchema.parse({ tier: "EE", amount_cents: 500.5, confidence: "high" }),
    ).toThrow();
  });

  it("rejects a negative amount", () => {
    expect(() =>
      RateCellSchema.parse({ tier: "EE", amount_cents: -1, confidence: "high" }),
    ).toThrow();
  });
});

describe("ExtractionSchema", () => {
  const minimal = {
    carrier: "Test Carrier",
    effective_date: "2027-01-01",
    plans: [],
  };

  it("applies documented defaults for omitted optional fields", () => {
    const parsed = ExtractionSchema.parse(minimal);
    expect(parsed.overall_rate_change_pct).toBeNull();
    expect(parsed.notes).toEqual([]);
    expect(parsed.is_non_renewal).toBe(false);
  });

  it("defaults a plan's offer_role to renewal", () => {
    const parsed = ExtractionSchema.parse({
      ...minimal,
      plans: [
        {
          plan_name: "Gold PPO",
          plan_type: "PPO",
          line_type: "medical",
          line_confidence: 1,
          rates: [],
        },
      ],
    });
    expect(parsed.plans[0]!.offer_role).toBe("renewal");
  });

  it("rejects a non-ISO effective date", () => {
    expect(() =>
      ExtractionSchema.parse({ ...minimal, effective_date: "01/01/2027" }),
    ).toThrow();
  });

  it("rejects a line_confidence outside 0..1", () => {
    expect(() =>
      ExtractionSchema.parse({
        ...minimal,
        plans: [
          {
            plan_name: "Gold PPO",
            plan_type: "PPO",
            line_type: "medical",
            line_confidence: 1.5,
            rates: [],
          },
        ],
      }),
    ).toThrow();
  });
});
