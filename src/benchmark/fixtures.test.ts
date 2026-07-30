import { describe, it, expect } from "vitest";
import { readFileSync, existsSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ExtractionSchema } from "../extract/schema.js";
import type { BenchmarkCase } from "./types.js";

/**
 * Validates the benchmark suite without spending an API call.
 *
 * A fixture that has drifted out of schema — or a case pointing at a file that
 * was renamed — would otherwise only surface partway through a paid benchmark
 * run. Catching it in `npm test` keeps that failure free and fast.
 */

const here = path.dirname(fileURLToPath(import.meta.url));
const FIXTURE_ROOT = path.resolve(here, "../../fixtures/benchmark");

const cases: BenchmarkCase[] = JSON.parse(
  readFileSync(path.join(FIXTURE_ROOT, "cases.json"), "utf8"),
);

describe("benchmark fixtures", () => {
  it("declares at least one case", () => {
    expect(cases.length).toBeGreaterThan(0);
  });

  it("uses unique case labels", () => {
    const labels = cases.map((c) => c.label);
    expect(new Set(labels).size).toBe(labels.length);
  });

  describe.each(cases)("$label", (testCase) => {
    it("points at a source document that exists and is non-empty", () => {
      const p = path.resolve(FIXTURE_ROOT, testCase.documentPath);
      expect(existsSync(p), p).toBe(true);
      expect(readFileSync(p).byteLength).toBeGreaterThan(0);
    });

    it("has ground truth that satisfies the extraction schema", () => {
      const p = path.resolve(FIXTURE_ROOT, testCase.groundTruthPath);
      expect(existsSync(p), p).toBe(true);

      const result = ExtractionSchema.safeParse(
        JSON.parse(readFileSync(p, "utf8")),
      );
      // Surface the actual validation error rather than a bare `false`.
      expect(result.success ? null : result.error.issues).toBeNull();
    });

    it("has ground truth with at least one scoreable rate cell", () => {
      // A case with no cells scores 0/0 and silently contributes nothing to the
      // suite accuracy — worse than a failing case, because it looks fine.
      const parsed = ExtractionSchema.parse(
        JSON.parse(
          readFileSync(path.resolve(FIXTURE_ROOT, testCase.groundTruthPath), "utf8"),
        ),
      );
      const cells = parsed.plans.reduce((n, p) => n + p.rates.length, 0);

      if (parsed.is_non_renewal) {
        expect(cells).toBe(0); // a termination notice legitimately has none
      } else {
        expect(cells).toBeGreaterThan(0);
      }
    });

    it("has ground truth with no tier that failed to normalize", () => {
      // An "other" tier in ground truth means a carrier label the alias table
      // doesn't know. That is a gap to close, not a value to bake into the
      // expected output — every ground-truth cell should key to a real tier.
      const parsed = ExtractionSchema.parse(
        JSON.parse(
          readFileSync(path.resolve(FIXTURE_ROOT, testCase.groundTruthPath), "utf8"),
        ),
      );

      const unmapped = parsed.plans.flatMap((p) =>
        p.rates.filter((r) => r.tier === "other").map((r) => r.tier_raw),
      );
      expect(unmapped).toEqual([]);
    });
  });
});
