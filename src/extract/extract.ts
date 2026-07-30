import type Anthropic from "@anthropic-ai/sdk";
import {
  anthropic,
  DEFAULT_MODEL,
  cachedSystemBlock,
  pdfDocumentBlock,
  costUsd,
} from "../llm/client.js";
import { ExtractionSchema, type Extraction } from "./schema.js";
import { flagLowConfidence } from "./confidence.js";
import { SYSTEM_PROMPT, USER_INSTRUCTION, PROMPT_VERSION } from "./prompt.js";

export type ExtractionErrorCode = "api_failed" | "parse_failed" | "schema_failed";

/**
 * Extraction failures are typed by stage, because the three call for different
 * responses: `api_failed` is retryable, `parse_failed` usually means the output
 * was truncated (raise max_tokens), and `schema_failed` means the model returned
 * well-formed JSON of the wrong shape — a prompt problem, not a transport one.
 */
export class ExtractionError extends Error {
  constructor(
    public readonly code: ExtractionErrorCode,
    message: string,
    public override readonly cause?: unknown,
  ) {
    super(message);
    this.name = "ExtractionError";
  }
}

/** A document to extract from: a base64 PDF, or plain text. */
export type DocumentSource =
  | { kind: "pdf"; base64: string }
  | { kind: "text"; text: string };

export type ExtractInput = {
  document: DocumentSource;
  model?: string;
  /**
   * Injectable for tests and for benchmark runs against a recorded transcript.
   * Structurally typed to just the surface used, so a stub needs one method.
   */
  client?: Pick<Anthropic, "messages">;
  /**
   * Per-carrier format notes, injected as a second cached system block when a
   * known carrier's profile exists. Kept separate from SYSTEM_PROMPT so the
   * shared prefix stays byte-identical across carriers and keeps its cache;
   * a single concatenated block would give every carrier a distinct prefix and
   * a permanent cache miss.
   */
  carrierNotes?: string | null;
};

export type ExtractResult = {
  extraction: Extraction;
  promptVersion: string;
  model: string;
  usage: {
    input_tokens: number;
    output_tokens: number;
    cache_read_input_tokens: number;
    cache_creation_input_tokens: number;
  };
  costUsd: number;
  durationMs: number;
  rawResponseText: string;
};

export async function extract(input: ExtractInput): Promise<ExtractResult> {
  const client = input.client ?? anthropic();
  const model = input.model ?? DEFAULT_MODEL;
  const started = Date.now();

  const documentBlock: Anthropic.ContentBlockParam =
    input.document.kind === "pdf"
      ? pdfDocumentBlock(input.document.base64)
      : { type: "text", text: input.document.text };

  let response: Anthropic.Message;
  try {
    response = await client.messages.create({
      model,
      // Generous, because thinking and response text share this budget. A tight
      // limit truncates mid-JSON and surfaces as parse_failed, which reads like
      // a model problem but is a configuration one.
      max_tokens: 16000,
      system: input.carrierNotes
        ? [cachedSystemBlock(SYSTEM_PROMPT), cachedSystemBlock(input.carrierNotes)]
        : [cachedSystemBlock(SYSTEM_PROMPT)],
      messages: [
        {
          role: "user",
          content: [documentBlock, { type: "text", text: USER_INSTRUCTION }],
        },
      ],
    });
  } catch (err) {
    throw new ExtractionError("api_failed", "Anthropic API call failed", err);
  }

  const text = response.content
    .filter((b): b is Anthropic.TextBlock => b.type === "text")
    .map((b) => b.text)
    .join("");

  let parsed: unknown;
  try {
    parsed = JSON.parse(stripFences(text).trim());
  } catch (err) {
    throw new ExtractionError("parse_failed", "Model did not return valid JSON", err);
  }

  // Validate before anything downstream touches it. The model is a probabilistic
  // producer of a strict contract; the schema is where that contract is enforced.
  const validation = ExtractionSchema.safeParse(parsed);
  if (!validation.success) {
    throw new ExtractionError(
      "schema_failed",
      "Response failed schema validation",
      validation.error,
    );
  }

  const usage = {
    input_tokens: response.usage.input_tokens,
    output_tokens: response.usage.output_tokens,
    cache_read_input_tokens: response.usage.cache_read_input_tokens ?? 0,
    cache_creation_input_tokens: response.usage.cache_creation_input_tokens ?? 0,
  };

  return {
    extraction: flagLowConfidence(validation.data),
    promptVersion: PROMPT_VERSION,
    model,
    usage,
    costUsd: costUsd(model, usage),
    durationMs: Date.now() - started,
    rawResponseText: text,
  };
}

/**
 * Strip a markdown code fence if the model wrapped its JSON in one.
 * The prompt asks it not to; this handles the case where it does anyway.
 */
export function stripFences(s: string): string {
  const fence = s.match(/^```(?:json)?\s*\n([\s\S]*?)\n```\s*$/);
  return fence?.[1] ?? s;
}
