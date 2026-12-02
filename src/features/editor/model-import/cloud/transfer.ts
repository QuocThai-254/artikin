/**
 * Model file transfers to and from the account library (S8): uploads with XHR (fetch can't report
 * upload progress) sending the file Blob itself — read from disk by the browser, no copy in memory —
 * and downloads as a stream into one buffer of the file's size, with progress. Imported on demand.
 */

import { MAX_MODEL_BYTES } from "@/lib/model-import/format";
import type { TransferInstruction } from "@/lib/model-cloud/contract";

import { ModelCloudError, NETWORK_ERROR_MESSAGE, errorFromResponse, isAbortError } from "./api";

export interface TransferOptions {
  /** Bytes done and the total (null: unknown). */
  onProgress?: (loaded: number, total: number | null) => void;
  signal?: AbortSignal;
}

const abortError = () => new DOMException("The transfer was cancelled.", "AbortError");

const isSameOrigin = (url: string) => {
  try {
    return new URL(url, window.location.href).origin === window.location.origin;
  } catch {
    return false;
  }
};

/** Sends `blob` as the upload instruction says (exactly its headers); resolves on any 2xx. */
export function uploadBlob(
  blob: Blob,
  upload: Pick<TransferInstruction, "method" | "url" | "headers">,
  options: TransferOptions = {},
): Promise<void> {
  return new Promise((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(abortError());
      return;
    }
    const xhr = new XMLHttpRequest();
    xhr.open(upload.method, upload.url);
    // Cookies only for our own routes (the local storage adapter); storage hosts get their token in the headers.
    xhr.withCredentials = isSameOrigin(upload.url);
    for (const [name, value] of Object.entries(upload.headers)) xhr.setRequestHeader(name, value);
    const onAbort = () => xhr.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const settle = () => options.signal?.removeEventListener("abort", onAbort);
    xhr.upload.onprogress = (event) =>
      options.onProgress?.(event.loaded, event.lengthComputable ? event.total : blob.size);
    xhr.onload = () => {
      settle();
      if (xhr.status >= 200 && xhr.status < 300) {
        options.onProgress?.(blob.size, blob.size);
        resolve();
        return;
      }
      let payload: unknown;
      try {
        payload = JSON.parse(xhr.responseText);
      } catch {
        payload = undefined;
      }
      reject(errorFromResponse(xhr.status, payload));
    };
    xhr.onerror = () => {
      settle();
      reject(
        new ModelCloudError({
          status: 0,
          code: "NETWORK_ERROR",
          message: "The upload was interrupted. Check your connection and try again.",
        }),
      );
    };
    xhr.onabort = () => {
      settle();
      reject(abortError());
    };
    xhr.send(blob);
  });
}

async function readBody(
  response: Response,
  expectedSize: number | null,
  options: TransferOptions,
): Promise<Uint8Array> {
  const header = Number(response.headers.get("content-length"));
  const total = Number.isFinite(header) && header > 0 ? header : expectedSize;
  if (total !== null && total > MAX_MODEL_BYTES) {
    throw new ModelCloudError({
      status: response.status,
      code: "TOO_LARGE",
      message: "The file in your account is larger than this page can load.",
    });
  }
  const reader = response.body?.getReader();
  if (!reader) {
    const bytes = new Uint8Array(await response.arrayBuffer());
    options.onProgress?.(bytes.byteLength, bytes.byteLength);
    return bytes;
  }
  // One buffer of the announced size; chunks are copied in as they arrive.
  let buffer = new Uint8Array(total ?? 1024 * 1024);
  let loaded = 0;
  options.onProgress?.(0, total);
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (loaded + value.byteLength > buffer.byteLength) {
      if (loaded + value.byteLength > MAX_MODEL_BYTES) {
        await reader.cancel();
        throw new ModelCloudError({
          status: response.status,
          code: "TOO_LARGE",
          message: "The file in your account is larger than this page can load.",
        });
      }
      const grown = new Uint8Array(
        Math.min(MAX_MODEL_BYTES, Math.max(buffer.byteLength * 2, loaded + value.byteLength)),
      );
      grown.set(buffer.subarray(0, loaded));
      buffer = grown;
    }
    buffer.set(value, loaded);
    loaded += value.byteLength;
    options.onProgress?.(loaded, total);
  }
  return loaded === buffer.byteLength ? buffer : buffer.slice(0, loaded);
}

/**
 * Downloads a file from `url`; when it can't be reached at all (network or CORS failure), once more
 * from `fallbackUrl`. HTTP errors are not retried: the server's message is the answer.
 */
export async function downloadBytes(
  links: { url: string; fallbackUrl: string | null },
  options: TransferOptions & { expectedSize?: number | null; fetch?: typeof fetch } = {},
): Promise<Uint8Array> {
  const fetchImpl = options.fetch ?? globalThis.fetch;
  const get = (url: string) =>
    fetchImpl(url, {
      credentials: "same-origin",
      cache: "no-store",
      ...(options.signal ? { signal: options.signal } : {}),
    });
  let response: Response;
  try {
    response = await get(links.url);
  } catch (error) {
    if (isAbortError(error) || !links.fallbackUrl) {
      if (isAbortError(error)) throw error;
      throw new ModelCloudError({
        status: 0,
        code: "NETWORK_ERROR",
        message: NETWORK_ERROR_MESSAGE,
      });
    }
    try {
      response = await get(links.fallbackUrl);
    } catch (retryError) {
      if (isAbortError(retryError)) throw retryError;
      throw new ModelCloudError({
        status: 0,
        code: "NETWORK_ERROR",
        message: NETWORK_ERROR_MESSAGE,
      });
    }
  }
  if (!response.ok) {
    let payload: unknown;
    try {
      payload = await response.json();
    } catch {
      payload = undefined;
    }
    throw errorFromResponse(response.status, payload);
  }
  try {
    return await readBody(response, options.expectedSize ?? null, options);
  } catch (error) {
    if (isAbortError(error) || error instanceof ModelCloudError) throw error;
    if (options.signal?.aborted) throw abortError();
    throw new ModelCloudError({
      status: 0,
      code: "NETWORK_ERROR",
      message: "The download was interrupted. Check your connection and try again.",
    });
  }
}
