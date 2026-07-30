import { describe, it, expect } from "vitest";
import type Anthropic from "@anthropic-ai/sdk";
import { extract, stripFences, ExtractionError } from "./extract.js";
import { MODEL_SONNET } from "../llm/client.js";

const VALID_PAYLOAD = {
  carrier: "Test Carrier",
  group_id: "G-1234",
  effective_date: "2027-01-01",
  plans: [
    {
      plan_name: "Gold PPO 1500",
      plan_type: "Choice Gold 1500 PPO",
      line_type: "medical",
      line_confidence: 0.95,
      rates: [
        { tier: "Employee", amount_cents: 52340, confidence: "high" },
        { tier: "Sub + Child(ren)", amount_cents: 98600, confidence: "high" },
      ],
    },
  ],
};

/**
 * A stub standing in for the Anthropic client.
 *
 * The extraction pipeline is deterministic given a response body, so every
 * branch below is exercised without a network call, an API key, or a bill.
 */
function stubClient(responseText: string): Pick<Anthropic, "messages"> {
  return {
    messages: {
      create: async () =>
        ({
          id: "msg_test",
          type: "message",
          role: "assistant",
          model: MODEL_SONNET,
          content: [{ type: "text", text: responseText, citations: null }],
          stop_reason: "end_turn",
          stop_sequence: null,
          usage: {
            input_tokens: 1200,
            output_tokens: 300,
            cache_read_input_tokens: 18000,
            cache_creation_input_tokens: 0,
          },
        }) as unknown as Anthropic.Message,
    } as unknown as Anthropic["messages"],
  };
}

const doc = { kind: "text", text: "renewal letter body" } as const;

describe("stripFences", () => {
  it("unwraps a ```json fence", () => {
    expect(stripFences('```json\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it("unwraps a bare ``` fence", () => {
    expect(stripFences('```\n{"a":1}\n```')).toBe('{"a":1}');
  });

  it("leaves unfenced JSON untouched", () => {
    expect(stripFences('{"a":1}')).toBe('{"a":1}');
  });

  it("does not strip a fence that only appears mid-string", () => {
    const s = 'prefix ```json\n{"a":1}\n``` suffix';
    expect(stripFences(s)).toBe(s);
  });
});

describe("extract", () => {
  it("parses, validates, and normalizes a well-formed response", async () => {
    const result = await extract({
      document: doc,
      model: MODEL_SONNET,
      client: stubClient(JSON.stringify(VALID_PAYLOAD)),
    });

    expect(result.extraction.carrier).toBe("Test Carrier");
    // Free-text plan type coerced to the canonical enum
    expect(result.extraction.plans[0]!.plan_type).toBe("PPO");
    // Carrier tier labels normalized, raw text retained
    expect(result.extraction.plans[0]!.rates[0]!.tier).toBe("EE");
    expect(result.extraction.plans[0]!.rates[1]!.tier).toBe("EE+CH");
    expect(result.extraction.plans[0]!.rates[1]!.tier_raw).toBe("Sub + Child(ren)");
  });

  it("recovers when the model wraps its JSON in a markdown fence", async () => {
    const result = await extract({
      document: doc,
      model: MODEL_SONNET,
      client: stubClient("```json\n" + JSON.stringify(VALID_PAYLOAD) + "\n```"),
    });

    expect(result.extraction.carrier).toBe("Test Carrier");
  });

  it("reports cost and cache usage from the response", async () => {
    const result = await extract({
      document: doc,
      model: MODEL_SONNET,
      client: stubClient(JSON.stringify(VALID_PAYLOAD)),
    });

    expect(result.usage.cache_read_input_tokens).toBe(18000);
    expect(result.costUsd).toBeGreaterThan(0);
    // 18k cached tokens bill at ~0.1x, so the call stays far below what the
    // same prompt would cost uncached.
    expect(result.costUsd).toBeLessThan(0.02);
  });

  it("raises parse_failed on non-JSON output", async () => {
    await expect(
      extract({
        document: doc,
        model: MODEL_SONNET,
        client: stubClient("I could not read this document."),
      }),
    ).rejects.toMatchObject({ code: "parse_failed" });
  });

  it("raises schema_failed on valid JSON of the wrong shape", async () => {
    // Distinguishing this from parse_failed is the point: same HTTP result,
    // different root cause, different fix.
    await expect(
      extract({
        document: doc,
        model: MODEL_SONNET,
        client: stubClient(JSON.stringify({ carrier: "Test", plans: [] })), // no effective_date
      }),
    ).rejects.toMatchObject({ code: "schema_failed" });
  });

  it("raises api_failed and preserves the underlying error", async () => {
    const boom = new Error("connection reset");
    const failing = {
      messages: {
        create: async () => {
          throw boom;
        },
      } as unknown as Anthropic["messages"],
    };

    const err = await extract({ document: doc, client: failing }).catch((e) => e);

    expect(err).toBeInstanceOf(ExtractionError);
    expect(err.code).toBe("api_failed");
    expect(err.cause).toBe(boom);
  });

  it("applies confidence heuristics to the validated output", async () => {
    const suspicious = {
      ...VALID_PAYLOAD,
      plans: [
        {
          ...VALID_PAYLOAD.plans[0],
          rates: [{ tier: "Employee", amount_cents: 400, confidence: "high" }],
        },
      ],
    };

    const result = await extract({
      document: doc,
      model: MODEL_SONNET,
      client: stubClient(JSON.stringify(suspicious)),
    });

    expect(result.extraction.plans[0]!.rates[0]!.confidence).toBe("low");
  });
});
