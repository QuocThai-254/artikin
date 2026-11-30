import { API_ERROR_CODES, type ApiErrorCode } from "@/features/workspaces/contract";

import { type AssistantKeyCheckResponse, type AssistantRequestBody, type AssistantResponse, type AssistantUsage, OWN_KEY_HEADER } from "./contract";

/**
 * Typed browser client for the assistant API (`/api/assistant`, `/api/assistant/key-check`,
 * ARCHITECTURE §12). Same-origin requests with the session cookie, always JSON. The user's own
 * Gemini key, when given, goes only into the `X-Artikin-AI-Key` header. Errors are thrown as
 * `AssistantApiError` (aborts are re-thrown unchanged).
 */

export type AssistantApiErrorCode = ApiErrorCode | "NETWORK_ERROR" | "UNKNOWN";

export class AssistantApiError extends Error {
  /** HTTP status; `0` when the server could not be reached. */
  readonly status: number;
  readonly code: AssistantApiErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(init: { status: number; code: AssistantApiErrorCode; message: string; details?: Record<string, unknown> }) {
    super(init.message);
    this.name = "AssistantApiError";
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
  }
}

export interface AssistantApiClient {
  /** `ownKey`: run this request on the user's own Gemini key. */
  send(body: AssistantRequestBody, options?: { signal?: AbortSignal; ownKey?: string }): Promise<AssistantResponse>;
  usage(options?: { signal?: AbortSignal }): Promise<AssistantUsage>;
  /** Asks the server to check the key with the provider before it is saved. */
  checkOwnKey(key: string, options?: { signal?: AbortSignal }): Promise<AssistantKeyCheckResponse>;
}

const FALLBACK_MESSAGES: Record<number, string> = {
  401: "Your session has ended. Sign in again to use the assistant.",
  413: "This photo is too large. Try a smaller one.",
  504: "The AI provider took too long to answer. Please try again.",
};

const isAbortError = (error: unknown) => error instanceof DOMException && error.name === "AbortError";

function isApiErrorCode(value: unknown): value is ApiErrorCode {
  return typeof value === "string" && (API_ERROR_CODES as readonly string[]).includes(value);
}

function toApiError(status: number, payload: unknown): AssistantApiError {
  const error = typeof payload === "object" && payload !== null && "error" in payload ? (payload as { error: unknown }).error : undefined;
  if (typeof error === "object" && error !== null) {
    const { code, message, details } = error as Record<string, unknown>;
    if (isApiErrorCode(code) && typeof message === "string") {
      return new AssistantApiError({
        status,
        code,
        message,
        ...(typeof details === "object" && details !== null ? { details: details as Record<string, unknown> } : {}),
      });
    }
  }
  return new AssistantApiError({ status, code: "UNKNOWN", message: FALLBACK_MESSAGES[status] ?? "Something went wrong. Please try again." });
}

export function createAssistantApiClient(options: { baseUrl?: string; fetch?: typeof fetch } = {}): AssistantApiClient {
  const baseUrl = options.baseUrl ?? "";

  async function request<T>(
    method: "GET" | "POST",
    path: string,
    body: unknown,
    { signal, ownKey }: { signal?: AbortSignal | undefined; ownKey?: string | undefined } = {},
  ): Promise<T> {
    const fetchImpl = options.fetch ?? globalThis.fetch;
    let response: Response;
    try {
      response = await fetchImpl(`${baseUrl}${path}`, {
        method,
        headers: {
          Accept: "application/json",
          ...(method === "POST" ? { "Content-Type": "application/json" } : {}),
          ...(ownKey ? { [OWN_KEY_HEADER]: ownKey } : {}),
        },
        ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        credentials: "same-origin",
        cache: "no-store",
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new AssistantApiError({ status: 0, code: "NETWORK_ERROR", message: "Can't reach the server. Check your connection and try again." });
    }
    let payload: unknown = undefined;
    try {
      payload = await response.json();
    } catch (error) {
      if (isAbortError(error)) throw error;
    }
    if (!response.ok) throw toApiError(response.status, payload);
    return payload as T;
  }

  return {
    send: (body, sendOptions) =>
      request<AssistantResponse>("POST", "/api/assistant", body, { signal: sendOptions?.signal, ownKey: sendOptions?.ownKey }),
    async usage(usageOptions) {
      return (await request<{ usage: AssistantUsage }>("GET", "/api/assistant", undefined, { signal: usageOptions?.signal })).usage;
    },
    checkOwnKey: (key, checkOptions) =>
      request<AssistantKeyCheckResponse>("POST", "/api/assistant/key-check", {}, { signal: checkOptions?.signal, ownKey: key }),
  };
}

/** Default client for same-origin use in Client Components. */
export const assistantApi = createAssistantApiClient();
