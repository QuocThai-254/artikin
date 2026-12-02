import "server-only";

import { describeErrorForLog } from "@/lib/db/log";
import { isModelId, type TransferInstruction } from "@/lib/model-cloud/contract";

import { ModelStorageUnavailableError } from "../errors";
import type { ModelStorageKind } from "./config";

/** A transfer instruction for the one upload `PUT`. */
export type UploadInstruction = TransferInstruction & { method: "PUT" };

/**
 * Object storage of the model library (ADR-073): Vercel Blob in production, a local directory in
 * development and E2E. Adapters hand out provider-neutral transfer instructions; file bytes never
 * pass through the API functions except the fallback stream (`read`). Provider failures surface as
 * `ModelStorageUnavailableError` (503), logged without data.
 */
export interface ModelStorage {
  readonly kind: ModelStorageKind;
  /**
   * An instruction for one `PUT` of at most `size` bytes of `model/gltf-binary` to `key`, valid
   * until `expiresAt`. It never overwrites a stored file.
   */
  createUpload(key: string, size: number, expiresAt: Date): Promise<UploadInstruction>;
  /** A direct `GET` URL of `key`, valid until `expiresAt`. */
  createDownloadUrl(key: string, expiresAt: Date): Promise<string>;
  /** The stored file's size, or `null` when there is none. */
  stat(key: string): Promise<{ size: number } | null>;
  /** The stored file as a stream, or `null` when there is none. */
  read(key: string): Promise<{ body: ReadableStream<Uint8Array>; size: number } | null>;
  /** Deletes files; missing ones are ignored. */
  remove(keys: readonly string[]): Promise<void>;
}

/** Better Auth user ids (and test ids) are short ASCII words. */
const USER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/;
const STORAGE_KEY_PATTERN = /^models\/[A-Za-z0-9_-]{1,128}\/[0-9a-f]{64}\.glb$/;

/**
 * `models/<user id>/<sha256>.glb` — derived on the server from the session's user id and a
 * validated model id only, so no client input ever shapes a storage path.
 */
export function modelStorageKey(userId: string, modelId: string): string {
  if (!USER_ID_PATTERN.test(userId) || !isModelId(modelId)) {
    throw new Error("Invalid model storage key input");
  }
  return `models/${userId}/${modelId}.glb`;
}

export function isModelStorageKey(key: string): boolean {
  return STORAGE_KEY_PATTERN.test(key);
}

/** Every file of one account: delete this prefix when the account is deleted. */
export function userModelsPrefix(userId: string): string {
  if (!USER_ID_PATTERN.test(userId)) throw new Error("Invalid user id");
  return `models/${userId}/`;
}

/** Logs a provider failure (class names only) and returns the 503 to throw. */
export function storageUnavailable(operation: string, error: unknown): ModelStorageUnavailableError {
  console.error(`[models] Storage ${operation} failed: ${describeErrorForLog(error)}`);
  return new ModelStorageUnavailableError();
}
