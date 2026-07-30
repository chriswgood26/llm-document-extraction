import { readFile } from "node:fs/promises";
import path from "node:path";
import type Anthropic from "@anthropic-ai/sdk";
import { extract, type DocumentSource } from "../extract/extract.js";
import { ExtractionSchema } from "../extract/schema.js";
import { PROMPT_VERSION } from "../extract/prompt.js";
import { DEFAULT_MODEL } from "../llm/client.js";
import { compareExtractions } from "./compare.js";
import type { BenchmarkCase, BenchmarkResult, GroundTruth } from "./types.js";

export type RunCaseOptions = {
  /** Directory the case's relative paths resolve against. */
  fixtureRoot: string;
  model?: string;
  client?: Pick<Anthropic, "messages">;
  /**
   * Called with each result as it completes.
   *
   * A callback rather than a built-in database write: persistence is the
   * caller's concern, and hard-coding a storage backend here would make the
   * harness untestable and tie it to one deployment's schema.
   */
  onResult?: (result: BenchmarkResult) => void | Promise<void>;
};

async function loadDocument(filePath: string): Promise<DocumentSource> {
  if (path.extname(filePath).toLowerCase() === ".pdf") {
    const buf = await readFile(filePath);
    return { kind: "pdf", base64: buf.toString("base64") };
  }
  return { kind: "text", text: await readFile(filePath, "utf8") };
}

export async function runCase(
  testCase: BenchmarkCase,
  opts: RunCaseOptions,
): Promise<BenchmarkResult> {
  const model = opts.model ?? DEFAULT_MODEL;

  const document = await loadDocument(
    path.resolve(opts.fixtureRoot, testCase.documentPath),
  );

  // Ground truth goes through the same schema as model output. A fixture that
  // has drifted from the schema fails here, loudly, instead of silently scoring
  // every future run against a shape nothing can match.
  const rawTruth = JSON.parse(
    await readFile(path.resolve(opts.fixtureRoot, testCase.groundTruthPath), "utf8"),
  );
  const groundTruth: GroundTruth = ExtractionSchema.parse(rawTruth);

  const result = await extract({
    document,
    model,
    ...(opts.client ? { client: opts.client } : {}),
  });

  const cmp = compareExtractions(groundTruth, result.extraction);

  const out: BenchmarkResult = {
    case_label: testCase.label,
    carrier: testCase.carrier,
    model: result.model,
    prompt_version: PROMPT_VERSION,
    cell_total: cmp.cell_total,
    cell_match: cmp.cell_match,
    cell_mismatch: cmp.cell_mismatch,
    cell_missing: cmp.cell_missing,
    cell_extra: cmp.cell_extra,
    accuracy: cmp.accuracy,
    cells: cmp.cells,
    duration_ms: result.durationMs,
    cost_usd: result.costUsd,
  };

  await opts.onResult?.(out);
  return out;
}

/**
 * Run every case sequentially and return the results.
 *
 * Sequential on purpose. Concurrent runs race the prompt cache — the first
 * request is still writing the cached system prefix while the others start, so
 * they all pay full input price and the measured cost is wrong. On a suite this
 * size the wall-clock cost of serializing is worth the accurate telemetry.
 *
 * A failing case does not abort the suite: it is recorded as a zero-accuracy
 * result so one bad fixture cannot hide the score of everything after it.
 */
export async function runSuite(
  cases: BenchmarkCase[],
  opts: RunCaseOptions,
): Promise<{ results: BenchmarkResult[]; failures: { label: string; error: unknown }[] }> {
  const results: BenchmarkResult[] = [];
  const failures: { label: string; error: unknown }[] = [];

  for (const testCase of cases) {
    try {
      results.push(await runCase(testCase, opts));
    } catch (error) {
      failures.push({ label: testCase.label, error });
    }
  }

  return { results, failures };
}

/** Cell-weighted accuracy across a suite — not the mean of per-case accuracies. */
export function suiteAccuracy(results: BenchmarkResult[]): number {
  const total = results.reduce((n, r) => n + r.cell_total, 0);
  const matched = results.reduce((n, r) => n + r.cell_match, 0);
  return total === 0 ? 0 : matched / total;
}
