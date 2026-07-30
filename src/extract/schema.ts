import { z } from "zod";

/**
 * The extraction target: rate tables from a group health insurance renewal
 * letter. Each carrier formats these differently, which is the whole problem —
 * the same concept ("employee plus spouse") appears as a dozen different
 * strings across carriers, and downstream code needs one canonical form.
 */

export const TIERS = [
  "EE", // Employee only
  "EE+SP", // Employee + spouse
  "EE+CH", // Employee + child(ren)
  "EE+F", // Employee + family
  "EE+1", // Employee + 1 (flat composite)
  "EE+2+", // Employee + 2 or more (flat composite)
  "other",
] as const;
export type Tier = (typeof TIERS)[number];

/**
 * Note the absence of "HSA". An HSA-qualified plan is an HDHP — "HSA-qualified"
 * describes a tax attribute, not a plan type, and carriers use the two labels
 * interchangeably in plan names. Keeping both in the enum meant "HSA" stayed
 * "HSA" while "HSA Plan" folded to "HDHP", so the same plan sorted two
 * different ways depending on how the carrier wrote it.
 */
export const PLAN_TYPES = [
  "HMO",
  "PPO",
  "EPO",
  "POS",
  "HDHP",
  "Indemnity",
  "other",
] as const;
export type PlanType = (typeof PLAN_TYPES)[number];

export const LINE_TYPES = ["medical", "dental", "vision", "life", "other"] as const;
export type LineType = (typeof LINE_TYPES)[number];

/**
 * Role of an extracted plan within the letter:
 * - current:     what the group has today (carrier restated the old rates)
 * - renewal:     what the carrier is offering for the new period (the default)
 * - alternative: a different plan the carrier is pitching alongside the renewal
 */
export const OFFER_ROLES = ["current", "renewal", "alternative", "other"] as const;
export type OfferRole = (typeof OFFER_ROLES)[number];

const confidenceEnum = z.enum(["high", "medium", "low"]);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Must be YYYY-MM-DD");

/**
 * Normalize a carrier's tier label to a canonical `Tier`.
 *
 * Separators are stripped from both the incoming label and the alias keys before
 * lookup, so "Sub + Child(ren)", "SUB&CHILDREN", "Sub Children", and
 * "sub_children" all resolve to the same entry.
 *
 * Returns the raw label alongside the normalized one — an unrecognized tier maps
 * to "other" but keeps its original text, so a new carrier format shows up as a
 * reviewable value rather than silently disappearing.
 */
export function normalizeTier(val: string): { raw: string; normalized: Tier } {
  const key = val.replace(/[\s.()_\-+&]/g, "").toUpperCase();
  return { raw: val, normalized: STRIPPED_TIER_ALIASES[key] ?? "other" };
}

/**
 * Carrier tier labels, mapped to canonical tiers.
 *
 * Written with `+` separators for readability only — lookup is punctuation-blind
 * (see `STRIPPED_TIER_ALIASES`), so a single entry covers every separator a
 * carrier might use. That is why there are no `&` duplicates here: an earlier
 * version carried both forms of every row, which doubled the table and made it
 * easy to add one variant and forget the other.
 */
const TIER_ALIASES: Record<string, Tier> = {
  // Employee only
  EMPLOYEE: "EE", EE: "EE", EEONLY: "EE", EMPONLY: "EE", EMPLOYEEONLY: "EE",
  SUBSCRIBER: "EE", SUB: "EE", EMP: "EE", SELFONLY: "EE", SELF: "EE",

  // Employee + spouse
  "EE+SP": "EE+SP", "EE+SPOUSE": "EE+SP",
  "EMP+SPOUSE": "EE+SP", "EMPLOYEE+SPOUSE": "EE+SP",
  "SUB+SPOUSE": "EE+SP", "SUBSCRIBER+SPOUSE": "EE+SP",
  "SELF+SPOUSE": "EE+SP",

  // Employee + child(ren)
  "EE+CH": "EE+CH", "EE+CHILD": "EE+CH", "EE+CHILDREN": "EE+CH",
  "EMP+CHILD": "EE+CH", "EMP+CHILDREN": "EE+CH",
  "EMPLOYEE+CHILD": "EE+CH", "EMPLOYEE+CHILDREN": "EE+CH",
  "SUB+CHILD": "EE+CH", "SUB+CHILDREN": "EE+CH",
  "SUBSCRIBER+CHILD": "EE+CH", "SUBSCRIBER+CHILDREN": "EE+CH",
  "SELF+CHILD": "EE+CH", "SELF+CHILDREN": "EE+CH",

  // Family
  "EE+F": "EE+F", "EE+FAM": "EE+F", "EE+FAMILY": "EE+F", FAMILY: "EE+F",
  "EMP+FAMILY": "EE+F", "EMPLOYEE+FAMILY": "EE+F",
  SUBFAMILY: "EE+F", SUBSCRIBERFAMILY: "EE+F", SELFFAMILY: "EE+F",
  "EE+SPOUSE+CHILD": "EE+F", "EE+SPOUSE+CHILDREN": "EE+F",
  "EMP+SPOUSE+CHILD": "EE+F", "EMP+SPOUSE+CHILDREN": "EE+F",
  "SUB+SPOUSE+CHILD": "EE+F", "SUB+SPOUSE+CHILDREN": "EE+F",
  "SUBSCRIBER+SPOUSE+CHILD": "EE+F", "SUBSCRIBER+SPOUSE+CHILDREN": "EE+F",

  // Flat composite tiers. Deliberately distinct from the spelled-out forms
  // above: a composite EE+1 rate is not the same product as an employee+spouse
  // rate, and collapsing them changes what a group gets quoted.
  "EE+1": "EE+1",
  "EE+2+": "EE+2+", "EE+2ORMORE": "EE+2+",
};

/** The same table with separators removed from the keys, built once at load. */
const STRIPPED_TIER_ALIASES: Record<string, Tier> = Object.fromEntries(
  Object.entries(TIER_ALIASES).map(([k, v]) => [k.replace(/[+&]/g, ""), v]),
);

/**
 * Coerce a free-text plan type to a canonical `PlanType`.
 * Substring matching catches "HMO Gold 1500" and "Choice PPO" alike.
 */
export function coercePlanType(val: string): PlanType {
  const v = val.toUpperCase().replace(/\s+/g, "");
  if ((PLAN_TYPES as readonly string[]).includes(v)) return v as PlanType;
  if (v.includes("HMO")) return "HMO";
  if (v.includes("PPO")) return "PPO";
  if (v.includes("EPO")) return "EPO";
  if (v.includes("POS")) return "POS";
  if (v.includes("HDHP") || v.includes("HSA")) return "HDHP";
  return "other";
}

/**
 * One rate cell: a (plan x tier x monthly amount) tuple.
 *
 * Amounts are integer cents. Never floats — a rate table that round-trips
 * through binary floating point will disagree with the carrier's PDF by a penny
 * often enough to matter, and the benchmark compares for exact equality.
 */
export const RateCellSchema = z
  .object({
    tier: z.string(),
    amount_cents: z.number().int().min(0),
    confidence: confidenceEnum,
    confidence_reason: z.string().nullish(),
  })
  .transform((v) => {
    const { raw, normalized } = normalizeTier(v.tier);
    return {
      tier: normalized,
      tier_raw: raw,
      amount_cents: v.amount_cents,
      confidence: v.confidence,
      confidence_reason: v.confidence_reason ?? null,
    };
  });

export const PlanSchema = z.object({
  plan_name: z.string().min(1),
  plan_type: z
    .enum(PLAN_TYPES)
    .or(z.string().transform((v) => coercePlanType(v))),
  network: z
    .string()
    .nullish()
    .transform((v) => v ?? ""),
  rates: z.array(RateCellSchema),
  line_type: z.enum(LINE_TYPES),
  line_confidence: z.number().min(0).max(1),
  offer_role: z.enum(OFFER_ROLES).default("renewal"),
});

export const ExtractionSchema = z.object({
  carrier: z.string().min(1),
  group_id: z.string().nullish(),
  group_name: z.string().nullish(),
  effective_date: isoDate,
  previous_effective_date: isoDate.nullish(),
  plans: z.array(PlanSchema),
  overall_rate_change_pct: z.number().nullable().default(null),
  notes: z.array(z.string()).default([]),
  is_non_renewal: z.boolean().default(false),
});

export type Extraction = z.infer<typeof ExtractionSchema>;
export type Plan = z.infer<typeof PlanSchema>;
export type RateCell = z.infer<typeof RateCellSchema>;
