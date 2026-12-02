"use client";

/**
 * Import pipeline & loading of referenced models (S8, client). The file is read, validated, hashed
 * (SHA-256 → the scene reference id), loaded and analysed in memory, and only then stored in this
 * browser's IndexedDB. Importing sends nothing anywhere; a private copy in the user's account is
 * uploaded only when they choose it (`cloud-state.ts`, ADR-073). A model missing on this device is
 * fetched from that account copy when there is one (signed in), verified against its id.
 *
 * Memory (files up to 200 MB): the file is read once; the hash uses those bytes, then they are handed
 * to the loader, which drops them as soon as the parser has its own copy. The file is stored as a
 * slice of itself, so the browser copies it from disk rather than from memory.
 */

import {
  ModelImportError,
  checkModelFileSize,
  inspectModelFile,
  sanitizeModelName,
  toModelImportError,
} from "@/lib/model-import/format";
import {
  MODEL_MIME_TYPE,
  availableStorageBytes,
  ensureStorageRoom,
  quotaExceededError,
  requestPersistentStorage,
  sha256Hex,
} from "@/lib/model-import/storage";
import type { MannequinModelRef } from "@/lib/scene";
import { getModelAsset, registerModelAsset, unregisterModelAsset } from "./assets";
import { ensureCloudLibrary, isInAccount, isSignedIn } from "./cloud-state";
import { getModelLibrary } from "./library";
import { getModelStatus, setModelStatus } from "./model-status";
import type { ImportedModelAsset } from "./types";

export { getModelLibrary, setModelLibrary } from "./library";

export type ImportStage = "read" | "check" | "hash" | "load" | "store";

export const IMPORT_STAGE_LABELS: Record<ImportStage, string> = {
  read: "Reading the file",
  check: "Checking the format",
  hash: "Fingerprinting the file",
  load: "Loading and analysing the skeleton",
  store: "Saving on this device",
};

/** Lets the browser paint between heavy steps (progress stays visible, input stays responsive). */
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

async function loadAsset(
  id: string,
  name: string,
  data: Blob | ArrayBuffer,
): Promise<ImportedModelAsset> {
  const { loadModelAsset } = await import("./load-model");
  return loadModelAsset({ id, name, data });
}

export interface ImportResult {
  ref: MannequinModelRef;
  asset: ImportedModelAsset;
}

/** Imports a user's file: validate → hash → load & analyse → store locally → register. */
export async function importModelFile(
  file: File,
  onStage?: (stage: ImportStage) => void,
): Promise<ImportResult> {
  checkModelFileSize(file.size);
  try {
    onStage?.("read");
    let bytes: ArrayBuffer | null = await file.arrayBuffer();
    onStage?.("check");
    await yieldToBrowser();
    inspectModelFile(new Uint8Array(bytes));
    onStage?.("hash");
    const id = await sha256Hex(bytes);
    const name = sanitizeModelName(file.name);
    const library = getModelLibrary();
    // Refuse before the costly load when the browser has no room for a new file.
    if (!(await library.has(id))) await ensureStorageRoom(file.size);
    onStage?.("load");
    await yieldToBrowser();
    const existing = getModelAsset(id);
    let asset: ImportedModelAsset;
    if (existing) {
      bytes = null;
      asset = existing;
    } else {
      // Handed over: no reference stays here, so the parser's copy replaces the bytes in memory.
      const loading = loadAsset(id, name, bytes);
      bytes = null;
      asset = await loading;
    }
    onStage?.("store");
    await yieldToBrowser();
    try {
      const meta = {
        id,
        name,
        format: asset.format,
        size: file.size,
        importedAt: new Date().toISOString(),
      };
      await library.put(meta, file.slice(0, file.size, MODEL_MIME_TYPE));
    } catch (error) {
      if (!existing) asset.dispose();
      if (error instanceof ModelImportError && error.code === "QUOTA_EXCEEDED") {
        throw quotaExceededError(file.size, await availableStorageBytes());
      }
      throw error;
    }
    if (!existing) registerModelAsset(asset);
    setModelStatus(id, { state: "ready" });
    void requestPersistentStorage();
    return { ref: { source: "local", id, name, format: asset.format }, asset };
  } catch (error) {
    throw toModelImportError(error, file.size);
  }
}

const pending = new Map<string, Promise<void>>();
const downloads = new Map<string, AbortController>();

/**
 * The account's copy of a model, downloaded with progress (status `downloading`), verified (its
 * SHA-256 must be the id) and kept on this device; null when the account has no copy.
 */
async function loadFromAccount(id: string): Promise<ImportedModelAsset | null> {
  if (!isSignedIn()) return null;
  await ensureCloudLibrary();
  if (!isInAccount(id)) return null;
  const controller = new AbortController();
  downloads.set(id, controller);
  try {
    setModelStatus(id, { state: "downloading", progress: 0 });
    const cloud = await import("./cloud/cloud-library");
    let copy = await cloud.fetchFromAccount(id, {
      signal: controller.signal,
      onProgress: (loaded, total) => {
        if (!controller.signal.aborted) {
          setModelStatus(id, {
            state: "downloading",
            progress: total ? Math.floor((loaded / total) * 100) / 100 : null,
          });
        }
      },
    });
    if (!copy) return null;
    setModelStatus(id, { state: "loading" });
    const name = sanitizeModelName(copy.name);
    const size = copy.bytes.byteLength;
    try {
      // Kept on this device, so the next visit doesn't download it again (no room: this visit only).
      await ensureStorageRoom(size);
      const meta = { id, name, format: copy.format, size, importedAt: new Date().toISOString() };
      await getModelLibrary().put(
        meta,
        new Blob([copy.bytes as Uint8Array<ArrayBuffer>], { type: MODEL_MIME_TYPE }),
      );
      void requestPersistentStorage();
    } catch {
      // The model still shows; it isn't kept.
    }
    // Handed over to the loader, which drops the bytes once the parser has its own copy.
    const loading = loadAsset(id, name, copy.bytes.buffer as ArrayBuffer);
    copy = null;
    return await loading;
  } finally {
    downloads.delete(id);
  }
}

/** Stops a running download from the account (the figure keeps the mannequin; "Download" is offered). */
export function cancelModelDownload(id: string): void {
  downloads.get(id)?.abort();
}

/**
 * Makes a referenced model available on this device: from IndexedDB, else from the user's account
 * (signed in, cloud on; status `downloading` → `loading` → `ready`), else marks it `missing` (the
 * figure shows the mannequin). Safe to call repeatedly.
 */
export function ensureModelLoaded(id: string): Promise<void> {
  if (getModelAsset(id)) {
    if (getModelStatus(id)?.state !== "ready") setModelStatus(id, { state: "ready" });
    return Promise.resolve();
  }
  const running = pending.get(id);
  if (running) return running;
  setModelStatus(id, { state: "loading" });
  const task = (async () => {
    let size = 0;
    let fromAccount = false;
    try {
      const stored = await getModelLibrary().get(id);
      if (stored) {
        size = stored.meta.size;
        const asset = await loadAsset(id, stored.meta.name, stored.data);
        registerModelAsset(asset);
        setModelStatus(id, { state: "ready" });
        return;
      }
      fromAccount = true;
      const asset = await loadFromAccount(id);
      if (!asset) {
        setModelStatus(id, { state: "missing" });
        return;
      }
      registerModelAsset(asset);
      setModelStatus(id, { state: "ready" });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setModelStatus(id, { state: "missing", inAccount: true });
        return;
      }
      // Account errors (quotas, storage, a damaged copy) are written for people already.
      const message =
        error instanceof Error && error.name === "ModelCloudError"
          ? error.message
          : toModelImportError(error, size).message;
      setModelStatus(id, { state: "error", message, retry: fromAccount });
    } finally {
      pending.delete(id);
    }
  })();
  pending.set(id, task);
  return task;
}

/** Removes a model from this device (figures using it fall back to the mannequin). */
export async function removeModelFromDevice(id: string): Promise<void> {
  await getModelLibrary().remove(id);
  unregisterModelAsset(id);
  setModelStatus(id, { state: "missing", inAccount: isInAccount(id) });
}
