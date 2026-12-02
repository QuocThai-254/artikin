/**
 * Browser client for the account model library (S3's `/api/models`; contract in
 * `@/lib/model-cloud/contract`, ADR-073, ARCHITECTURE §9.11): list, reserve (upload instruction),
 * complete, download links and delete. Same-origin JSON requests with the session cookie; every
 * response is validated. Errors carry the server's user-facing message.
 *
 * Imported on demand (cloud-library.ts), so it stays out of the editor's initial bundle.
 */

import type { z } from "zod";

import {
  type CloudModel,
  CompleteModelResponseSchema,
  MODELS_API_PATH,
  type ModelDownloadResponse,
  ModelDownloadResponseSchema,
  type ModelLibraryResponse,
  ModelLibraryResponseSchema,
  type ModelUploadRequest,
  type ReserveModelResponse,
  ReserveModelResponseSchema,
  modelApiPath,
  modelCompletePath,
  modelDownloadPath,
} from "@/lib/model-cloud/contract";

/** An API, network or transfer failure; `message` is ready to show. `status` 0: no response. */
export class ModelCloudError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details: Record<string, unknown> | undefined;

  constructor(init: {
    status: number;
    code: string;
    message: string;
    details?: Record<string, unknown>;
  }) {
    super(init.message);
    this.name = "ModelCloudError";
    this.status = init.status;
    this.code = init.code;
    this.details = init.details;
  }
}

const FALLBACK_MESSAGES: Record<number, string> = {
  401: "Your session has ended. Sign in again to use the models in your account.",
  403: "Your account can't keep models right now.",
  404: "This model isn't in your account any more.",
  413: "This model is too large for your account.",
  429: "Too many requests. Wait a moment and try again.",
  503: "Model storage is unavailable right now. Try again later.",
};

export const NETWORK_ERROR_MESSAGE = "Can't reach the server. Check your connection and try again.";

export const isAbortError = (error: unknown): boolean =>
  error instanceof DOMException && error.name === "AbortError";

/** The API's error body (`{ error: { code, message, details } }`), else a message for the status. */
export function errorFromResponse(status: number, payload: unknown): ModelCloudError {
  const error =
    typeof payload === "object" && payload !== null
      ? (payload as { error?: unknown }).error
      : undefined;
  if (typeof error === "object" && error !== null) {
    const { code, message, details } = error as Record<string, unknown>;
    if (typeof message === "string" && message.trim()) {
      return new ModelCloudError({
        status,
        code: typeof code === "string" ? code : "UNKNOWN",
        message,
        ...(typeof details === "object" && details !== null
          ? { details: details as Record<string, unknown> }
          : {}),
      });
    }
  }
  return new ModelCloudError({
    status,
    code: "UNKNOWN",
    message:
      FALLBACK_MESSAGES[status] ?? `The server couldn't complete the request (HTTP ${status}).`,
  });
}

export interface ModelCloudApi {
  list(options?: { signal?: AbortSignal }): Promise<ModelLibraryResponse>;
  /** `ready`: the account has the file already; `upload`: send it, then `complete`. */
  reserve(body: ModelUploadRequest): Promise<ReserveModelResponse>;
  complete(id: string): Promise<CloudModel>;
  download(id: string, options?: { signal?: AbortSignal }): Promise<ModelDownloadResponse>;
  /** Deletes the account's copy; one that is already gone counts as deleted. */
  remove(id: string): Promise<void>;
}

export function createModelCloudApi(options: { fetch?: typeof fetch } = {}): ModelCloudApi {
  async function request<T>(
    method: "GET" | "POST" | "DELETE",
    path: string,
    schema: z.ZodType<T> | null,
    body?: unknown,
    signal?: AbortSignal,
  ): Promise<T> {
    const fetchImpl = options.fetch ?? globalThis.fetch;
    let response: Response;
    try {
      response = await fetchImpl(path, {
        method,
        headers:
          method === "POST"
            ? { Accept: "application/json", "Content-Type": "application/json" }
            : { Accept: "application/json" },
        ...(method === "POST" ? { body: JSON.stringify(body ?? {}) } : {}),
        credentials: "same-origin",
        cache: "no-store",
        ...(signal ? { signal } : {}),
      });
    } catch (error) {
      if (isAbortError(error)) throw error;
      throw new ModelCloudError({
        status: 0,
        code: "NETWORK_ERROR",
        message: NETWORK_ERROR_MESSAGE,
      });
    }
    if (response.status === 204) return undefined as T;
    let payload: unknown;
    try {
      payload = await response.json();
    } catch (error) {
      if (isAbortError(error)) throw error;
    }
    if (!response.ok) throw errorFromResponse(response.status, payload);
    if (!schema) return undefined as T;
    const parsed = schema.safeParse(payload);
    if (!parsed.success) {
      throw new ModelCloudError({
        status: response.status,
        code: "BAD_RESPONSE",
        message:
          "The server sent an answer this page doesn't understand. Reload the page and try again.",
      });
    }
    return parsed.data;
  }

  return {
    list: (o) => request("GET", MODELS_API_PATH, ModelLibraryResponseSchema, undefined, o?.signal),
    reserve: (body) => request("POST", MODELS_API_PATH, ReserveModelResponseSchema, body),
    complete: async (id) =>
      (await request("POST", modelCompletePath(id), CompleteModelResponseSchema, {})).model,
    download: (id, o) =>
      request("GET", modelDownloadPath(id), ModelDownloadResponseSchema, undefined, o?.signal),
    async remove(id) {
      try {
        await request("DELETE", modelApiPath(id), null);
      } catch (error) {
        if (error instanceof ModelCloudError && error.status === 404) return;
        throw error;
      }
    },
  };
}
