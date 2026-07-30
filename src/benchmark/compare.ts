import type { Extraction } from "../extract/schema.js";
import type { BenchmarkCellResult } from "./types.js";

/**
 * Scoring for extraction accuracy.
 *
 * The unit of measurement is the **rate cell** — one (plan x tier x amount)
 * tuple — not the document. Document-level scoring ("did it get the letter
 * right?") is uselessly coarse: a letter with forty cells and one wrong number
 * scores 0%, identically to one that failed entirely, so it cannot tell an
 * improvement from a rewrite. Cell-level scoring makes a prompt change's effect
 * legible.
 *
 * Four outcomes, deliberately distinguished:
 *
 *   match     keys align, amounts equal        — correct
 *   mismatch  keys align, amounts differ       — WRONG NUMBER: the dangerous one
 *   missing   ground truth has it, output doesn't — dropped a row
 *   extra     output has it, ground truth doesn't — hallucinated a row
 *
 * Collapsing these into one number hides that a mismatch is far worse than a
 * miss: a dropped row is visibly absent downstream, while a wrong number looks
 * exactly like a right one.
 */

type Cell = { plan: string; tier: string; cents: number };

function flatten(ext: Extraction): Cell[] {
  const cells: Cell[] = [];
  for (const plan of ext.plans) {
    const planKey = plan.plan_name.trim().toLowerCase();
    for (const rate of plan.rates) {
      cells.push({ plan: planKey, tier: rate.tier, cents: rate.amount_cents });
    }
  }
  return cells;
}

function key(c: { plan: string; tier: string }): string {
  return `${c.plan}::${c.tier}`;
}

export type ComparisonSummary = {
  cell_total: number;
  cell_match: number;
  cell_mismatch: number;
  cell_missing: number;
  cell_extra: number;
  accuracy: number;
  cells: BenchmarkCellResult[];
};

export function compareExtractions(
  truth: Extraction,
  actual: Extraction,
): ComparisonSummary {
  const truthCells = flatten(truth);
  const actualCells = flatten(actual);
  const truthMap = new Map(truthCells.map((c) => [key(c), c]));
  const actualMap = new Map(actualCells.map((c) => [key(c), c]));

  const cells: BenchmarkCellResult[] = [];
  let match = 0;
  let mismatch = 0;
  let missing = 0;
  let extra = 0;

  for (const tc of truthCells) {
    const ac = actualMap.get(key(tc));

    if (!ac) {
      missing++;
      cells.push({
        plan: tc.plan,
        tier: tc.tier,
        expected_cents: tc.cents,
        actual_cents: null,
        status: "missing",
      });
    } else if (ac.cents === tc.cents) {
      // Exact integer equality. Amounts are cents, so there is no tolerance to
      // tune — "close enough" on a rate table is just wrong.
      match++;
      cells.push({
        plan: tc.plan,
        tier: tc.tier,
        expected_cents: tc.cents,
        actual_cents: ac.cents,
        status: "match",
      });
    } else {
      mismatch++;
      cells.push({
        plan: tc.plan,
        tier: tc.tier,
        expected_cents: tc.cents,
        actual_cents: ac.cents,
        status: "mismatch",
        diff_cents: ac.cents - tc.cents,
      });
    }
  }

  for (const ac of actualCells) {
    if (!truthMap.has(key(ac))) {
      extra++;
      cells.push({
        plan: ac.plan,
        tier: ac.tier,
        expected_cents: null,
        actual_cents: ac.cents,
        status: "extra",
      });
    }
  }

  const total = truthCells.length;

  return {
    cell_total: total,
    cell_match: match,
    cell_mismatch: mismatch,
    cell_missing: missing,
    cell_extra: extra,
    // Denominator is ground-truth cells, so hallucinated extras cannot inflate
    // the score — they are reported separately and never earn credit.
    accuracy: total === 0 ? 0 : match / total,
    cells,
  };
}
