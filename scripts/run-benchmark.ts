#!/usr/bin/env tsx
/**
 * Run the accuracy benchmark.
 *
 *   npm run benchmark
 *   npm run benchmark -- --model claude-sonnet-5
 *   npm run benchmark -- --json > benchmark-results/run.json
 *
 * Requires ANTHROPIC_API_KEY. Every case costs a real API call.
 */
import { readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { runSuite, suiteAccuracy } from "../src/benchmark/runner.js";
import type { BenchmarkCase, BenchmarkResult } from "../src/benchmark/types.js";
import { DEFAULT_MODEL } from "../src/llm/client.js";
import { PROMPT_VERSION } from "../src/extract/prompt.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = path.resolve(here, "../fixtures/benchmark");

function parseArgs(argv: string[]): { model: string; json: boolean } {
  let model = DEFAULT_MODEL;
  let json = false;
  for (let i = 0; i < argv.length; i++) {
    if (argv[i] === "--model" && argv[i + 1]) model = argv[++i]!;
    else if (argv[i] === "--json") json = true;
  }
  return { model, json };
}

function pct(n: number): string {
  return `${(n * 100).toFixed(1)}%`;
}

function printTable(results: BenchmarkResult[]): void {
  const rows = results.map((r) => ({
    case: r.case_label,
    cells: String(r.cell_total),
    ok: String(r.cell_match),
    wrong: String(r.cell_mismatch),
    missed: String(r.cell_missing),
    extra: String(r.cell_extra),
    accuracy: pct(r.accuracy),
    cost: `$${r.cost_usd.toFixed(4)}`,
    ms: String(r.duration_ms),
  }));

  const headers = Object.keys(rows[0] ?? { case: "", accuracy: "" });
  const width = (k: string) =>
    Math.max(k.length, ...rows.map((r) => String(r[k as keyof typeof r]).length));

  const line = (cells: string[]) =>
    cells.map((c, i) => c.padEnd(width(headers[i]!))).join("  ");

  console.log(line(headers));
  console.log(headers.map((h) => "-".repeat(width(h))).join("  "));
  for (const r of rows) {
    console.log(line(headers.map((h) => String(r[h as keyof typeof r]))));
  }
}

async function main(): Promise<void> {
  const { model, json } = parseArgs(process.argv.slice(2));

  const cases: BenchmarkCase[] = JSON.parse(
    await readFile(path.join(FIXTURE_ROOT, "cases.json"), "utf8"),
  );

  if (!json) {
    console.log(`Model:          ${model}`);
    console.log(`Prompt version: ${PROMPT_VERSION}`);
    console.log(`Cases:          ${cases.length}\n`);
  }

  const { results, failures } = await runSuite(cases, {
    fixtureRoot: FIXTURE_ROOT,
    model,
  });

  if (json) {
    console.log(
      JSON.stringify(
        { model, promptVersion: PROMPT_VERSION, results, failures: failures.map(f => ({ label: f.label, error: String(f.error) })) },
        null,
        2,
      ),
    );
  } else {
    printTable(results);

    const totalCost = results.reduce((n, r) => n + r.cost_usd, 0);
    const mismatches = results.reduce((n, r) => n + r.cell_mismatch, 0);

    console.log(`\nOverall accuracy: ${pct(suiteAccuracy(results))}`);
    console.log(`Wrong values:     ${mismatches}`);
    console.log(`Total cost:       $${totalCost.toFixed(4)}`);

    for (const f of failures) {
      console.error(`\nFAILED  ${f.label}: ${f.error}`);
    }
  }

  // Non-zero exit on any hard failure, so CI can gate on it.
  if (failures.length > 0) process.exitCode = 1;
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
