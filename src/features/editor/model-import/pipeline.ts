"use client";

/**
 * Import pipeline & loading of referenced models (S8, client). The file is read, validated, hashed
 * (SHA-256 → the scene reference id), loaded and analysed in memory, and only then stored in this
 * browser's IndexedDB. No step sends the bytes anywhere.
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
  type ModelLibrary,
  availableStorageBytes,
  createIndexedDbModelLibrary,
  createMemoryModelLibrary,
  ensureStorageRoom,
  quotaExceededError,
  requestPersistentStorage,
  sha256Hex,
} from "@/lib/model-import/storage";
import type { MannequinModelRef } from "@/lib/scene";
import { getModelAsset, registerModelAsset, unregisterModelAsset } from "./assets";
import { getModelStatus, setModelStatus } from "./model-status";
import type { ImportedModelAsset } from "./types";

let library: ModelLibrary | null = null;

/** The device's model library (IndexedDB; in-memory when IndexedDB is unavailable). */
export function getModelLibrary(): ModelLibrary {
  if (!library) library = typeof indexedDB === "undefined" ? createMemoryModelLibrary() : createIndexedDbModelLibrary();
  return library;
}

/** Test seam: replace the library (e.g. an in-memory one). */
export function setModelLibrary(next: ModelLibrary | null): void {
  library = next;
}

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

async function loadAsset(id: string, name: string, data: Blob | ArrayBuffer): Promise<ImportedModelAsset> {
  const { loadModelAsset } = await import("./load-model");
  return loadModelAsset({ id, name, data });
}

export interface ImportResult {
  ref: MannequinModelRef;
  asset: ImportedModelAsset;
}

/** Imports a user's file: validate → hash → load & analyse → store locally → register. */
export async function importModelFile(file: File, onStage?: (stage: ImportStage) => void): Promise<ImportResult> {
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
      const meta = { id, name, format: asset.format, size: file.size, importedAt: new Date().toISOString() };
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

/**
 * Makes a referenced model available on this device: loads it from IndexedDB once (status
 * `loading` → `ready`), or marks it `missing` when the file isn't here (the figure shows the
 * mannequin). Safe to call repeatedly.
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
    try {
      const stored = await getModelLibrary().get(id);
      if (!stored) {
        setModelStatus(id, { state: "missing" });
        return;
      }
      size = stored.meta.size;
      const asset = await loadAsset(id, stored.meta.name, stored.data);
      registerModelAsset(asset);
      setModelStatus(id, { state: "ready" });
    } catch (error) {
      setModelStatus(id, { state: "error", message: toModelImportError(error, size).message });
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
  setModelStatus(id, { state: "missing" });
}
