import type { Extraction } from "../extract/schema.js";

/** A hand-verified extraction. The same shape as the model's output, by design. */
export type GroundTruth = Extraction;

export type CellStatus = "match" | "mismatch" | "missing" | "extra";

export type BenchmarkCellResult = {
  plan: string;
  tier: string;
  expected_cents: number | null;
  actual_cents: number | null;
  status: CellStatus;
  diff_cents?: number;
};

export type BenchmarkResult = {
  case_label: string;
  carrier: string;
  model: string;
  prompt_version: string;

  cell_total: number;
  cell_match: number;
  cell_mismatch: number;
  cell_missing: number;
  cell_extra: number;
  /** match / cell_total */
  accuracy: number;

  cells: BenchmarkCellResult[];
  duration_ms: number;
  cost_usd: number;
};

export type BenchmarkCase = {
  label: string;
  carrier: string;
  /** Path to the source document, relative to the fixtures directory. */
  documentPath: string;
  /** Path to the hand-verified ground truth JSON. */
  groundTruthPath: string;
};
