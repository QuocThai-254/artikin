import "server-only";

import { randomBytes } from "node:crypto";

import type * as BlobSdkModule from "@vercel/blob";

import {
  MODEL_CLOUD_CONTENT_TYPE,
  MODEL_CLOUD_MAX_FILE_BYTES,
} from "@/lib/model-cloud/contract";

import { storageUnavailable, type ModelStorage, type UploadInstruction } from "./storage";

/**
 * Vercel Blob adapter of the model library (ADR-073): a **private** store; the server only mints
 * presigned URLs (`issueSignedToken` + `presignUrl`), checks sizes (`head`), deletes (`del`) and
 * streams the fallback download (`get`). Authentication comes from the platform: Vercel's OIDC
 * token of the request with `BLOB_STORE_ID`, or `BLOB_READ_WRITE_TOKEN`.
 *
 * The SDK is imported lazily, only when this adapter is used — i.e. only in a production build on
 * Vercel (`config.ts`): development, tests and E2E never load it (tests inject a fake).
 *
 * Store-wide delegation tokens (one for `put`, one for `get`) are kept for up to an hour and reused
 * for every URL — presigning itself is a local HMAC — so handing out URLs costs no Blob operation.
 * Their signing secrets never leave the server; each URL is signed for one pathname, operation,
 * expiry and (uploads) size cap and content type.
 */

export type VercelBlobSdk = Pick<
  typeof BlobSdkModule,
  "issueSignedToken" | "presignUrl" | "parseStoreIdFromDelegationToken" | "head" | "get" | "del" | "BlobNotFoundError"
>;

/** Blob API version spoken by @vercel/blob 2.9.0 (`BLOB_API_VERSION`, sent as `x-api-version`). */
export const VERCEL_BLOB_API_VERSION = "13";

/** Each control-plane call (token, head, delete) is abandoned after this — the SDK retries until then. */
const CONTROL_TIMEOUT_MS = 5_000;
/** Lifetime requested for a delegation token (the API's default). */
const DELEGATION_LIFETIME_MS = 60 * 60 * 1000;
/** A delegation must outlive the URL signed with it by at least this much. */
const DELEGATION_MARGIN_MS = 60 * 1000;

/**
 * Headers of one direct browser `PUT`, exactly what the SDK's own browser upload sends
 * (`@vercel/blob/client` `uploadPresigned` → `requestApi`, non-multipart, with upload progress):
 * the request id and attempt, the store id, the API version, the body length, the access and the
 * content type. No `authorization`: the URL carries the presigned delegation and signature.
 */
export function vercelBlobPutHeaders(storeId: string, size: number, requestId: string): Record<string, string> {
  return {
    "x-api-blob-request-id": requestId,
    "x-vercel-blob-store-id": storeId,
    "x-api-blob-request-attempt": "0",
    "x-api-version": VERCEL_BLOB_API_VERSION,
    "x-content-length": String(size),
    "x-vercel-blob-access": "private",
    "x-content-type": MODEL_CLOUD_CONTENT_TYPE,
  };
}

type Operation = "put" | "get";

interface Delegation {
  token: { delegationToken: string; clientSigningToken: string };
  validUntil: number;
  storeId: string;
}

export interface VercelBlobStorageOptions {
  /** Loads the SDK (default: `import("@vercel/blob")`); tests pass a fake. */
  loadSdk?: () => Promise<VercelBlobSdk>;
  /** Clock in milliseconds (tests). */
  now?: () => number;
}

export function createVercelBlobStorage({
  loadSdk = () => import("@vercel/blob"),
  now = Date.now,
}: VercelBlobStorageOptions = {}): ModelStorage {
  let sdkPromise: Promise<VercelBlobSdk> | undefined;
  const sdk = () => {
    sdkPromise ??= loadSdk().catch((error: unknown) => {
      sdkPromise = undefined;
      throw error;
    });
    return sdkPromise;
  };
  const delegations = new Map<Operation, Promise<Delegation>>();

  async function loaded(operation: string): Promise<VercelBlobSdk> {
    try {
      return await sdk();
    } catch (error) {
      throw storageUnavailable(operation, error);
    }
  }

  async function issue(operation: Operation): Promise<Delegation> {
    const blob = await sdk();
    const issued = await blob.issueSignedToken({
      pathname: "*",
      operations: [operation],
      validUntil: now() + DELEGATION_LIFETIME_MS,
      ...(operation === "put"
        ? { maximumSizeInBytes: MODEL_CLOUD_MAX_FILE_BYTES, allowedContentTypes: [MODEL_CLOUD_CONTENT_TYPE] }
        : {}),
      abortSignal: AbortSignal.timeout(CONTROL_TIMEOUT_MS),
    });
    return {
      token: { delegationToken: issued.delegationToken, clientSigningToken: issued.clientSigningToken },
      validUntil: issued.validUntil,
      storeId: blob.parseStoreIdFromDelegationToken(issued.delegationToken),
    };
  }

  /** A delegation valid until at least `until` (+ margin): the cached one, or a new one. */
  async function delegation(operation: Operation, until: number): Promise<Delegation> {
    const cached = delegations.get(operation);
    if (cached) {
      const current = await cached.catch(() => null);
      if (current && current.validUntil >= until + DELEGATION_MARGIN_MS) return current;
    }
    const next = issue(operation);
    delegations.set(operation, next);
    try {
      return await next;
    } catch (error) {
      if (delegations.get(operation) === next) delegations.delete(operation);
      throw error;
    }
  }

  return {
    kind: "vercel-blob",

    async createUpload(key, size, expiresAt): Promise<UploadInstruction> {
      try {
        const blob = await sdk();
        const granted = await delegation("put", expiresAt.getTime());
        const { presignedUrl } = await blob.presignUrl(granted.token, {
          operation: "put",
          pathname: key,
          access: "private",
          validUntil: expiresAt.getTime(),
          maximumSizeInBytes: size,
          allowedContentTypes: [MODEL_CLOUD_CONTENT_TYPE],
          allowOverwrite: false,
          addRandomSuffix: false,
        });
        const requestId = `${granted.storeId}:${now()}:${randomBytes(6).toString("hex")}`;
        return {
          method: "PUT",
          url: presignedUrl,
          headers: vercelBlobPutHeaders(granted.storeId, size, requestId),
          expiresAt: expiresAt.toISOString(),
        };
      } catch (error) {
        throw storageUnavailable("presign upload", error);
      }
    },

    async createDownloadUrl(key, expiresAt) {
      try {
        const blob = await sdk();
        const granted = await delegation("get", expiresAt.getTime());
        const { presignedUrl } = await blob.presignUrl(granted.token, {
          operation: "get",
          pathname: key,
          access: "private",
          validUntil: expiresAt.getTime(),
        });
        return presignedUrl;
      } catch (error) {
        throw storageUnavailable("presign download", error);
      }
    },

    async stat(key) {
      const blob = await loaded("head");
      try {
        const info = await blob.head(key, { abortSignal: AbortSignal.timeout(CONTROL_TIMEOUT_MS) });
        return { size: info.size };
      } catch (error) {
        if (error instanceof blob.BlobNotFoundError) return null;
        throw storageUnavailable("head", error);
      }
    },

    async read(key) {
      const blob = await loaded("get");
      try {
        const result = await blob.get(key, { access: "private" });
        if (!result || result.statusCode !== 200) return null;
        return { body: result.stream, size: result.blob.size };
      } catch (error) {
        if (error instanceof blob.BlobNotFoundError) return null;
        throw storageUnavailable("get", error);
      }
    },

    async remove(keys) {
      if (keys.length === 0) return;
      const blob = await loaded("delete");
      try {
        await blob.del([...keys], { abortSignal: AbortSignal.timeout(CONTROL_TIMEOUT_MS) });
      } catch (error) {
        if (error instanceof blob.BlobNotFoundError) return;
        throw storageUnavailable("delete", error);
      }
    },
  };
}
