import "server-only";

import type { z } from "zod";

import type { AiModel } from "./config";
import { type CompletionRequest, type LlmClientOptions, completeWithChain } from "./llm";

/**
 * Lenient JSON extraction for model output: strips code fences and surrounding prose, then parses
 * the outermost object. Throws `SyntaxError` when there is none.
 */
export function extractJson(text: string): unknown {
  const trimmed = text.trim();
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(trimmed);
  const candidates = [fenced?.[1]?.trim(), trimmed];
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      return JSON.parse(candidate);
    } catch {
      const start = candidate.indexOf("{");
      const end = candidate.lastIndexOf("}");
      if (start >= 0 && end > start) {
        try {
          return JSON.parse(candidate.slice(start, end + 1));
        } catch {
          // try the next candidate
        }
      }
    }
  }
  throw new SyntaxError("The model output contains no JSON object.");
}

export class InvalidModelOutputError extends Error {
  constructor() {
    super("The model output did not match the expected shape.");
    this.name = "InvalidModelOutputError";
  }
}

/**
 * A structured completion: the chain's text is extracted leniently and validated with `schema`;
 * on invalid output the call is retried `retries` more times. Throws `InvalidModelOutputError`
 * (or the chain's `LlmChainError`).
 */
export async function completeJson<T>(
  chain: readonly AiModel[],
  request: CompletionRequest,
  schema: z.ZodType<T>,
  options: LlmClientOptions & { retries?: number } = {},
): Promise<{ value: T; provider: string; model: string }> {
  const retries = options.retries ?? 1;
  for (let round = 0; round <= retries; round += 1) {
    const result = await completeWithChain(chain, request, options);
    let raw: unknown;
    try {
      raw = extractJson(result.text);
    } catch {
      console.warn(`[assistant] ${result.provider}:${result.model} returned no JSON (round ${round + 1})`);
      continue;
    }
    const parsed = schema.safeParse(raw);
    if (parsed.success) return { value: parsed.data, provider: result.provider, model: result.model };
    console.warn(`[assistant] ${result.provider}:${result.model} returned invalid JSON (round ${round + 1})`);
  }
  throw new InvalidModelOutputError();
}
