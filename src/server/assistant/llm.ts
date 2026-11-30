import "server-only";

import type { AiModel, AiProviderId } from "./config";

/**
 * OpenAI-compatible Chat Completions client with a model chain (ARCHITECTURE §9.13): plain
 * `fetch` to `${baseUrl}/chat/completions` with a Bearer key. Models are tried in order; a 429,
 * 5xx, timeout or network error moves on to the next one, so the separate free quotas per model
 * add up. Structured output asks for `json_schema`, falls back to `json_object` and then to plain
 * text when a provider rejects it. Logs carry provider, model, status and error class only —
 * never prompts, images, replies or keys.
 */

export type ContentPart =
  | { type: "text"; text: string }
  | { type: "image_url"; image_url: { url: string } };

export interface ChatMessage {
  role: "system" | "user" | "assistant";
  content: string | ContentPart[];
}

export interface JsonOutputSpec {
  /** Schema name (letters, digits, `_`, `-`). */
  name: string;
  schema: Record<string, unknown>;
}

export interface CompletionRequest {
  messages: ChatMessage[];
  maxTokens: number;
  temperature: number;
  /** Ask for a JSON object matching this schema (structured output). */
  json?: JsonOutputSpec;
  /** Per-attempt timeout. */
  timeoutMs: number;
}

export interface CompletionResult {
  text: string;
  provider: AiProviderId;
  model: string;
}

export type AttemptFailureKind = "rate-limited" | "unavailable" | "timeout" | "rejected" | "auth";

export interface AttemptFailure {
  provider: AiProviderId;
  model: string;
  kind: AttemptFailureKind;
  status?: number;
  retryAfterSeconds?: number;
}

/** The whole chain failed: `busy` (rate limits/outages), `timeout`, or `provider` (rejections). */
export class LlmChainError extends Error {
  readonly kind: "busy" | "timeout" | "provider";
  readonly retryAfterSeconds: number;
  readonly failures: readonly AttemptFailure[];
  /** A model refused the API key (401, 403, or a 400 that names the key). */
  readonly authFailed: boolean;

  constructor(failures: readonly AttemptFailure[], deadlineReached = false) {
    const kinds = new Set(failures.map((failure) => failure.kind));
    const kind =
      kinds.has("rate-limited") || kinds.has("unavailable")
        ? "busy"
        : kinds.has("timeout") || deadlineReached
          ? "timeout"
          : "provider";
    super(`The model chain failed (${kind}).`);
    this.name = "LlmChainError";
    this.kind = kind;
    this.failures = failures;
    this.authFailed = kinds.has("auth");
    const waits = failures.map((failure) => failure.retryAfterSeconds).filter((value): value is number => value !== undefined && value > 0);
    this.retryAfterSeconds = Math.min(3600, Math.max(5, waits.length > 0 ? Math.min(...waits) : 60));
  }
}

export interface LlmClientOptions {
  fetch?: typeof fetch;
  now?: () => number;
  /** Epoch ms after which no new attempt starts (keeps the request under `maxDuration`). */
  deadline?: number;
}

export type JsonMode = "schema" | "object" | "none";

/** Minimum time an attempt needs; with less left before the deadline the chain stops. */
const MIN_ATTEMPT_MS = 2_000;

/**
 * Reasoning models (Gemini 3+, gpt-oss) spend part of `max_tokens` on thinking; this allowance
 * keeps short answers from being cut off (the prompts ask for brevity).
 */
export const REASONING_ALLOWANCE_TOKENS = 1024;

/**
 * Model families tuned for their default temperature: their vendors advise against lowering it
 * (Gemini 3+ can loop or degrade below 1.0), so the requested temperature is not sent to them.
 */
const DEFAULT_TEMPERATURE_MODELS = /(?:^|\/)(?:gemini-(?:[3-9]|\d{2,})|gpt-oss)/i;

function retryAfterSeconds(header: string | null, nowMs: number): number | undefined {
  if (!header) return undefined;
  const seconds = Number(header);
  if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds));
  const date = Date.parse(header);
  return Number.isFinite(date) ? Math.max(0, Math.ceil((date - nowMs) / 1000)) : undefined;
}

function endpointOf(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, "")}/chat/completions`;
}

export function bodyOf(model: AiModel, request: CompletionRequest, mode: JsonMode): Record<string, unknown> {
  return {
    model: model.model,
    messages: request.messages,
    max_tokens: request.maxTokens + REASONING_ALLOWANCE_TOKENS,
    ...(DEFAULT_TEMPERATURE_MODELS.test(model.model) ? {} : { temperature: request.temperature }),
    ...(request.json && mode === "schema"
      ? { response_format: { type: "json_schema", json_schema: { name: request.json.name, schema: request.json.schema, strict: true } } }
      : {}),
    ...(request.json && mode === "object" ? { response_format: { type: "json_object" } } : {}),
    // Gemini 3/4 always think; keep it short (accepted by its OpenAI-compatible endpoint).
    ...(model.provider.id === "gemini" ? { reasoning_effort: "low" } : {}),
  };
}

/** The assistant text of a Chat Completions response (string or text parts). */
export function messageTextOf(payload: unknown): string {
  const choices = (payload as { choices?: unknown } | null)?.choices;
  const first = Array.isArray(choices) ? (choices[0] as { message?: { content?: unknown } } | undefined) : undefined;
  const content = first?.message?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (part && typeof part === "object" && typeof (part as { text?: unknown }).text === "string" ? (part as { text: string }).text : ""))
      .join("");
  }
  return "";
}

/** Error bodies that blame the API key (Gemini answers a bad key with 400 `API_KEY_INVALID`). */
const KEY_ERROR = /API_KEY_INVALID|API key not valid|API_KEY_EXPIRED|API key expired|API_KEY_SERVICE_BLOCKED|invalid[ _-]?api[ _-]?key|incorrect api key/i;

/** The start of an error body (≤ 4 KB), only to classify it; never logged. */
export async function errorBodyStart(response: Response, maxBytes = 4096): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) return "";
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (total < maxBytes) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
  } catch {
    // an aborted or broken body classifies as no text
  } finally {
    await reader.cancel().catch(() => undefined);
  }
  const bytes = new Uint8Array(Math.min(total, maxBytes));
  let offset = 0;
  for (const chunk of chunks) {
    const part = chunk.subarray(0, bytes.length - offset);
    bytes.set(part, offset);
    offset += part.byteLength;
    if (offset >= bytes.length) break;
  }
  return new TextDecoder().decode(bytes);
}

/** Whether a failed response says the API key was refused (401, 403, or a 400 naming the key). */
export async function isKeyRejection(response: Response): Promise<boolean> {
  if (response.status === 401 || response.status === 403) {
    await response.body?.cancel().catch(() => undefined);
    return true;
  }
  if (response.status !== 400) return false;
  return KEY_ERROR.test(await errorBodyStart(response));
}

async function attempt(
  model: AiModel,
  request: CompletionRequest,
  mode: JsonMode,
  timeoutMs: number,
  options: Required<Pick<LlmClientOptions, "fetch" | "now">>,
): Promise<{ ok: true; text: string } | { ok: false; failure: AttemptFailure; jsonRejected: boolean }> {
  const base = { provider: model.provider.id, model: model.model };
  let response: Response;
  try {
    response = await options.fetch(endpointOf(model.provider.baseUrl), {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json",
        Authorization: `Bearer ${model.provider.apiKey}`,
        ...model.provider.headers,
      },
      body: JSON.stringify(bodyOf(model, request, mode)),
      signal: AbortSignal.timeout(timeoutMs),
      cache: "no-store",
    });
  } catch (error) {
    const timedOut = error instanceof DOMException && (error.name === "TimeoutError" || error.name === "AbortError");
    return { ok: false, failure: { ...base, kind: timedOut ? "timeout" : "unavailable" }, jsonRejected: false };
  }
  if (response.status === 429) {
    await response.body?.cancel().catch(() => undefined);
    return {
      ok: false,
      failure: { ...base, kind: "rate-limited", status: 429, retryAfterSeconds: retryAfterSeconds(response.headers.get("retry-after"), options.now()) },
      jsonRejected: false,
    };
  }
  if (!response.ok) {
    if (await isKeyRejection(response)) {
      // A refused key fails every JSON mode the same way: no retry with another format.
      return { ok: false, failure: { ...base, kind: "auth", status: response.status }, jsonRejected: false };
    }
    await response.body?.cancel().catch(() => undefined);
    const kind: AttemptFailureKind = response.status >= 500 || response.status === 408 ? "unavailable" : "rejected";
    // A 400 to a structured-output request is most often an unsupported `response_format`.
    return { ok: false, failure: { ...base, kind, status: response.status }, jsonRejected: response.status === 400 && mode !== "none" };
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    return { ok: false, failure: { ...base, kind: "unavailable", status: response.status }, jsonRejected: false };
  }
  const text = messageTextOf(payload).trim();
  if (!text) return { ok: false, failure: { ...base, kind: "unavailable", status: response.status }, jsonRejected: false };
  return { ok: true, text };
}

/**
 * Runs one completion over the chain. Throws `LlmChainError` when every model failed or the
 * deadline left no time for another attempt.
 */
export async function completeWithChain(
  chain: readonly AiModel[],
  request: CompletionRequest,
  options: LlmClientOptions = {},
): Promise<CompletionResult> {
  const deps = { fetch: options.fetch ?? globalThis.fetch, now: options.now ?? Date.now };
  const failures: AttemptFailure[] = [];
  for (const model of chain) {
    const modes: JsonMode[] = request.json ? ["schema", "object", "none"] : ["none"];
    for (const mode of modes) {
      const left = options.deadline === undefined ? request.timeoutMs : options.deadline - deps.now();
      if (left < MIN_ATTEMPT_MS) throw new LlmChainError(failures, true);
      const result = await attempt(model, request, mode, Math.min(request.timeoutMs, left), deps);
      if (result.ok) return { text: result.text, provider: model.provider.id, model: model.model };
      console.warn(
        `[assistant] ${model.provider.id}:${model.model} failed: ${result.failure.kind}${result.failure.status ? ` ${result.failure.status}` : ""}${mode !== "none" ? ` (json ${mode})` : ""}`,
      );
      if (!result.jsonRejected) {
        failures.push(result.failure);
        break;
      }
    }
  }
  throw new LlmChainError(failures);
}
