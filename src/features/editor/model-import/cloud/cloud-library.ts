"use client";

/**
 * Account model library — network side (S8; loaded on demand by `cloud-state.ts`, contract
 * `@/lib/model-cloud/contract`). Keeps a model of this device in the account (reserve → upload the
 * file Blob → complete), fetches the account's copy for a device that lacks it (verified against
 * its SHA-256 id), lists and deletes copies. A failed upload never touches the local import.
 */

import type { CloudModel } from "@/lib/model-cloud/contract";
import { ModelImportError } from "@/lib/model-import/format";
import { sha256Hex } from "@/lib/model-import/storage";

import { type ModelCloudApi, ModelCloudError, createModelCloudApi, isAbortError } from "./api";
import { downloadBytes, uploadBlob } from "./transfer";
import { type UploadStatus, cloudLibrary, resetCloudLibrary } from "../cloud-state";
import { getModelLibrary } from "../library";

let api: ModelCloudApi = createModelCloudApi();

/** Test seam: replace the API client (null: the real one). */
export function setModelCloudApi(next: ModelCloudApi | null): void {
  api = next ?? createModelCloudApi();
}

export const HASH_MISMATCH_MESSAGE =
  "The file from your account doesn't match this model, so it was discarded. Try again; if it keeps happening, delete the model from your account and keep it there again from a device that has it.";

/** Uploads (PUT attempts) per "keep in my account" before giving up with the last error. */
const MAX_PUT_ATTEMPTS = 3;

/** Messages written for people (API, transfer and import errors); anything else gets `fallback`. */
const messageOf = (error: unknown, fallback: string) =>
  (error instanceof ModelCloudError || error instanceof ModelImportError) && error.message
    ? error.message
    : fallback;

function setUpload(id: string, status: UploadStatus | null): void {
  const uploads = { ...cloudLibrary.getState().uploads };
  if (status) uploads[id] = status;
  else delete uploads[id];
  cloudLibrary.setState({ uploads });
}

function setModel(id: string, model: CloudModel | null): void {
  const models = { ...cloudLibrary.getState().models };
  if (model) models[id] = model;
  else delete models[id];
  cloudLibrary.setState({ models });
}

/** Reads the account's list; `enabled: false` (or no route) keeps the feature hidden. */
export async function refreshList(): Promise<void> {
  cloudLibrary.setState({ loading: true });
  try {
    const list = await api.list();
    if (!list.enabled) {
      resetCloudLibrary("disabled");
      return;
    }
    cloudLibrary.setState({
      availability: "enabled",
      loading: false,
      error: null,
      models: Object.fromEntries(list.models.map((m) => [m.id, m])),
      usage: list.usage,
      limits: list.limits,
    });
  } catch (error) {
    if (error instanceof ModelCloudError && (error.status === 401 || error.status === 404)) {
      resetCloudLibrary(error.status === 401 ? "signed-out" : "disabled");
      return;
    }
    cloudLibrary.setState({
      availability: "error",
      loading: false,
      error: messageOf(error, "Your account's models couldn't be listed."),
    });
  }
}

/** Reserve → PUT → complete, following the contract's retry rules; resolves to the kept model. */
async function upload(
  id: string,
  blob: Blob,
  request: { name: string; format: CloudModel["format"]; size: number },
): Promise<CloudModel> {
  let attempts = 0;
  let putError: unknown = null;
  for (;;) {
    const reserved = await api.reserve({ id, ...request });
    if (reserved.status === "ready") return reserved.model;
    const instruction = reserved.upload;
    for (;;) {
      if (attempts >= MAX_PUT_ATTEMPTS)
        throw (
          putError ??
          new ModelCloudError({
            status: 0,
            code: "UPLOAD_FAILED",
            message: "The upload failed. Try again.",
          })
        );
      attempts += 1;
      putError = null;
      try {
        await uploadBlob(blob, instruction, {
          onProgress: (loaded, total) =>
            setUpload(id, {
              state: "uploading",
              progress: total ? Math.floor((loaded / total) * 100) / 100 : null,
            }),
        });
      } catch (error) {
        if (isAbortError(error)) throw error;
        putError = error;
      }
      // Complete also after a failed PUT: the file may have arrived anyway.
      try {
        return await api.complete(id);
      } catch (error) {
        const code = error instanceof ModelCloudError ? error.code : "";
        if (code === "MODEL_UPLOAD_INCOMPLETE" && Date.parse(instruction.expiresAt) > Date.now())
          continue;
        if (code === "MODEL_UPLOAD_INCOMPLETE" || code === "MODEL_SIZE_MISMATCH") break;
        throw error;
      }
    }
  }
}

const uploading = new Map<string, Promise<boolean>>();

/** See `keepModelInAccount` in `cloud-state.ts`. */
export function keepInAccount(id: string, file?: Blob): Promise<boolean> {
  const running = uploading.get(id);
  if (running) return running;
  const task = (async () => {
    setUpload(id, { state: "uploading", progress: 0 });
    try {
      if (cloudLibrary.getState().availability !== "enabled") await refreshList();
      if (cloudLibrary.getState().availability !== "enabled") {
        throw new ModelCloudError({
          status: 0,
          code: "UNAVAILABLE",
          message: "Your account can't keep models right now.",
        });
      }
      const stored = await getModelLibrary().get(id);
      if (!stored) {
        throw new ModelCloudError({
          status: 0,
          code: "NOT_ON_DEVICE",
          message: "This model isn't on this device any more, so it can't be uploaded.",
        });
      }
      const { meta } = stored;
      const model = await upload(id, file ?? stored.data, {
        name: meta.name,
        format: meta.format,
        size: meta.size,
      });
      setModel(id, model);
      setUpload(id, null);
      // Usage as the server counts it.
      void refreshList();
      return true;
    } catch (error) {
      setUpload(id, {
        state: "failed",
        message: messageOf(error, "The upload failed. Try again."),
      });
      return false;
    } finally {
      uploading.delete(id);
    }
  })();
  uploading.set(id, task);
  return task;
}

export interface AccountCopy {
  /** The file, verified: its SHA-256 is the model id. */
  bytes: Uint8Array;
  name: string;
  format: CloudModel["format"];
}

/**
 * The account's copy of a model, or null when the account has none (cloud off, never kept, or
 * deleted meanwhile). Throws `ModelCloudError` (with a message) or an `AbortError`.
 */
export async function fetchFromAccount(
  id: string,
  options: {
    onProgress?: (loaded: number, total: number | null) => void;
    signal?: AbortSignal;
  } = {},
): Promise<AccountCopy | null> {
  const state = cloudLibrary.getState();
  if (state.availability !== "enabled" || !state.models[id]) return null;
  let links;
  try {
    links = await api.download(id, { signal: options.signal });
  } catch (error) {
    if (error instanceof ModelCloudError && error.status === 404) {
      setModel(id, null);
      return null;
    }
    throw error;
  }
  const bytes = await downloadBytes(links, {
    expectedSize: links.size,
    onProgress: options.onProgress,
    signal: options.signal,
  });
  if ((await sha256Hex(bytes)) !== id) {
    throw new ModelCloudError({ status: 0, code: "HASH_MISMATCH", message: HASH_MISMATCH_MESSAGE });
  }
  return { bytes, name: links.name, format: links.format };
}

/** Deletes the account's copy; throws `ModelCloudError` with a message. */
export async function deleteFromAccount(id: string): Promise<void> {
  try {
    await api.remove(id);
  } catch (error) {
    throw error instanceof ModelCloudError
      ? error
      : new ModelCloudError({
          status: 0,
          code: "UNKNOWN",
          message: "The model couldn't be deleted from your account.",
        });
  }
  setModel(id, null);
  void refreshList();
}
