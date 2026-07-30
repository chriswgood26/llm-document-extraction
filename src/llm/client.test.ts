import { describe, it, expect } from "vitest";
import {
  costUsd,
  cachedSystemBlock,
  PRICING,
  MODEL_OPUS,
  MODEL_SONNET,
  MODEL_HAIKU,
} from "./client.js";

describe("costUsd", () => {
  it("prices input and output tokens at the model's published rates", () => {
    // 1M input + 1M output on Sonnet at $3 / $15.
    const cost = costUsd(MODEL_SONNET, {
      input_tokens: 1_000_000,
      output_tokens: 1_000_000,
    });
    expect(cost).toBeCloseTo(18.0, 6);
  });

  it("prices cache reads at a tenth of input", () => {
    const uncached = costUsd(MODEL_SONNET, { input_tokens: 1_000_000, output_tokens: 0 });
    const cached = costUsd(MODEL_SONNET, {
      input_tokens: 0,
      output_tokens: 0,
      cache_read_input_tokens: 1_000_000,
    });
    expect(cached).toBeCloseTo(uncached / 10, 6);
  });

  it("prices cache writes above raw input", () => {
    const uncached = costUsd(MODEL_OPUS, { input_tokens: 1_000_000, output_tokens: 0 });
    const written = costUsd(MODEL_OPUS, {
      input_tokens: 0,
      output_tokens: 0,
      cache_creation_input_tokens: 1_000_000,
    });
    // A write costs more than a plain read of the same tokens — caching only
    // pays off across repeated calls, which is why the extraction prompt is
    // stable enough to reuse.
    expect(written).toBeGreaterThan(uncached);
  });

  it("treats absent cache fields as zero", () => {
    const explicit = costUsd(MODEL_HAIKU, {
      input_tokens: 1000,
      output_tokens: 500,
      cache_read_input_tokens: 0,
      cache_creation_input_tokens: 0,
    });
    const implicit = costUsd(MODEL_HAIKU, { input_tokens: 1000, output_tokens: 500 });
    expect(implicit).toBe(explicit);
  });

  it("tolerates null cache fields from the SDK", () => {
    expect(() =>
      costUsd(MODEL_HAIKU, {
        input_tokens: 100,
        output_tokens: 50,
        cache_read_input_tokens: null,
        cache_creation_input_tokens: null,
      }),
    ).not.toThrow();
  });

  it("returns 0 for an unpriced model instead of throwing", () => {
    // Telemetry degrades; the extraction path it observes keeps working.
    expect(costUsd("some-future-model", { input_tokens: 1000, output_tokens: 1000 })).toBe(0);
  });

  it("returns 0 for a zero-token call", () => {
    expect(costUsd(MODEL_OPUS, { input_tokens: 0, output_tokens: 0 })).toBe(0);
  });
});

describe("PRICING", () => {
  it("prices output above input for every model", () => {
    for (const [model, p] of Object.entries(PRICING)) {
      expect(p.output, model).toBeGreaterThan(p.input);
    }
  });

  it("keeps cache reads cheaper and cache writes dearer than input", () => {
    for (const [model, p] of Object.entries(PRICING)) {
      expect(p.cacheRead, model).toBeLessThan(p.input);
      expect(p.cacheWrite, model).toBeGreaterThan(p.input);
    }
  });
});

describe("cachedSystemBlock", () => {
  it("marks the block ephemeral so the prefix is cached", () => {
    expect(cachedSystemBlock("prompt")).toEqual({
      type: "text",
      text: "prompt",
      cache_control: { type: "ephemeral" },
    });
  });
});
