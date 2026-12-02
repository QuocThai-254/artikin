"use client";

/**
 * Import pipeline & loading of referenced models (S8, client). The file is read, validated, hashed
 * (SHA-256 → the scene reference id), loaded and analysed in memory, and only then stored in this
 * browser's IndexedDB. Importing sends nothing anywhere; a private copy in the user's account is
 * uploaded only when they choose it (`cloud-state.ts`, ADR-073). A model missing on this device is
 * fetched from that account copy when there is one (signed in), verified against its id.
 *
 * Two kinds of asset share this flow: figure models (a humanoid skeleton the figure's pose drives)
 * and static models (ADR-074: the file as it is, placed, turned and scaled). A file may be loaded as
 * both; each kind has its own asset registry and its own status key.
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
  type StoredModelMeta,
  availableStorageBytes,
  ensureStorageRoom,
  quotaExceededError,
  requestPersistentStorage,
  sha256Hex,
} from "@/lib/model-import/storage";
import type { MannequinModelRef, ModelFormat } from "@/lib/scene";
import { getModelAsset, registerModelAsset, unregisterModelAsset } from "./assets";
import { ensureCloudLibrary, isInAccount, isSignedIn } from "./cloud-state";
import { getModelLibrary } from "./library";
import { getModelStatus, setModelStatus } from "./model-status";
import type { StaticModelAsset } from "./static/load-static-model";
import {
  getStaticModelAsset,
  registerStaticModelAsset,
  staticStatusKey,
  unregisterStaticModelAsset,
} from "./static/static-assets";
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

/** Stage labels of a static model import (there is no skeleton to analyse). */
export const STATIC_IMPORT_STAGE_LABELS: Record<ImportStage, string> = {
  ...IMPORT_STAGE_LABELS,
  load: "Loading the model",
};

/** Lets the browser paint between heavy steps (progress stays visible, input stays responsive). */
const yieldToBrowser = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

interface LoadedAsset {
  id: string;
  format: ModelFormat;
  dispose(): void;
}

/** How one kind of asset is loaded, registered and reported. */
interface AssetKind<A extends LoadedAsset> {
  /** Its key in `model-status.ts`. */
  statusKey(id: string): string;
  load(id: string, name: string, data: Blob | ArrayBuffer): Promise<A>;
  get(id: string): A | undefined;
  register(asset: A): void;
  unregister(id: string): void;
  /** `StoredModelMeta.usage` of files imported as this kind. */
  usage?: "static";
}

const FIGURE_MODELS: AssetKind<ImportedModelAsset> = {
  statusKey: (id) => id,
  load: async (id, name, data) => (await import("./load-model")).loadModelAsset({ id, name, data }),
  get: getModelAsset,
  register: registerModelAsset,
  unregister: unregisterModelAsset,
};

const STATIC_MODELS: AssetKind<StaticModelAsset> = {
  statusKey: staticStatusKey,
  load: async (id, name, data) =>
    (await import("./static/load-static-model")).loadStaticModelAsset({ id, name, data }),
  get: getStaticModelAsset,
  register: registerStaticModelAsset,
  unregister: unregisterStaticModelAsset,
  usage: "static",
};

export interface ImportResult {
  ref: MannequinModelRef;
  asset: ImportedModelAsset;
}

export interface StaticImportResult {
  ref: MannequinModelRef;
  asset: StaticModelAsset;
}

/** Imports a user's file: validate → hash → load (& analyse) → store locally → register. */
async function importFileAs<A extends LoadedAsset>(
  kind: AssetKind<A>,
  file: File,
  onStage?: (stage: ImportStage) => void,
): Promise<{ ref: MannequinModelRef; asset: A }> {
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
    const stored = kind.usage ? await library.get(id) : null;
    // Refuse before the costly load when the browser has no room for a new file.
    if (!(stored ?? (await library.has(id)))) await ensureStorageRoom(file.size);
    onStage?.("load");
    await yieldToBrowser();
    const existing = kind.get(id);
    let asset: A;
    if (existing) {
      bytes = null;
      asset = existing;
    } else {
      // Handed over: no reference stays here, so the parser's copy replaces the bytes in memory.
      const loading = kind.load(id, name, bytes);
      bytes = null;
      asset = await loading;
    }
    onStage?.("store");
    await yieldToBrowser();
    try {
      // A file already kept as a figure model stays one (it can still drive a figure).
      const usage =
        kind.usage && (!stored || stored.meta.usage === kind.usage) ? kind.usage : undefined;
      const meta: StoredModelMeta = {
        id,
        name,
        format: asset.format,
        size: file.size,
        importedAt: new Date().toISOString(),
        ...(usage ? { usage } : {}),
      };
      await library.put(meta, file.slice(0, file.size, MODEL_MIME_TYPE));
    } catch (error) {
      if (!existing) asset.dispose();
      if (error instanceof ModelImportError && error.code === "QUOTA_EXCEEDED") {
        throw quotaExceededError(file.size, await availableStorageBytes());
      }
      throw error;
    }
    if (!existing) kind.register(asset);
    setModelStatus(kind.statusKey(id), { state: "ready" });
    void requestPersistentStorage();
    return { ref: { source: "local", id, name, format: asset.format }, asset };
  } catch (error) {
    throw toModelImportError(error, file.size);
  }
}

/** Imports a user's file as a figure model (a humanoid skeleton the figure's pose drives). */
export function importModelFile(
  file: File,
  onStage?: (stage: ImportStage) => void,
): Promise<ImportResult> {
  return importFileAs(FIGURE_MODELS, file, onStage);
}

/** Imports a user's file as a static model (ADR-074): shown as it is, any skeleton or none. */
export function importStaticModelFile(
  file: File,
  onStage?: (stage: ImportStage) => void,
): Promise<StaticImportResult> {
  return importFileAs(STATIC_MODELS, file, onStage);
}

const pending = new Map<string, Promise<void>>();
const downloads = new Map<string, AbortController>();

/**
 * The account's copy of a model, downloaded with progress (status `downloading`), verified (its
 * SHA-256 must be the id) and kept on this device; null when the account has no copy.
 */
async function loadFromAccount<A extends LoadedAsset>(
  kind: AssetKind<A>,
  id: string,
): Promise<A | null> {
  if (!isSignedIn()) return null;
  await ensureCloudLibrary();
  if (!isInAccount(id)) return null;
  const key = kind.statusKey(id);
  const controller = new AbortController();
  downloads.set(key, controller);
  try {
    setModelStatus(key, { state: "downloading", progress: 0 });
    const cloud = await import("./cloud/cloud-library");
    let copy = await cloud.fetchFromAccount(id, {
      signal: controller.signal,
      onProgress: (loaded, total) => {
        if (!controller.signal.aborted) {
          setModelStatus(key, {
            state: "downloading",
            progress: total ? Math.floor((loaded / total) * 100) / 100 : null,
          });
        }
      },
    });
    if (!copy) return null;
    setModelStatus(key, { state: "loading" });
    const name = sanitizeModelName(copy.name);
    const size = copy.bytes.byteLength;
    try {
      // Kept on this device, so the next visit doesn't download it again (no room: this visit only).
      await ensureStorageRoom(size);
      const meta: StoredModelMeta = {
        id,
        name,
        format: copy.format,
        size,
        importedAt: new Date().toISOString(),
        ...(kind.usage ? { usage: kind.usage } : {}),
      };
      await getModelLibrary().put(
        meta,
        new Blob([copy.bytes as Uint8Array<ArrayBuffer>], { type: MODEL_MIME_TYPE }),
      );
      void requestPersistentStorage();
    } catch {
      // The model still shows; it isn't kept.
    }
    // Handed over to the loader, which drops the bytes once the parser has its own copy.
    const loading = kind.load(id, name, copy.bytes.buffer as ArrayBuffer);
    copy = null;
    return await loading;
  } finally {
    downloads.delete(key);
  }
}

/**
 * Makes a referenced model available on this device: from IndexedDB, else from the user's account
 * (signed in, cloud on; status `downloading` → `loading` → `ready`), else marks it `missing`. Safe
 * to call repeatedly.
 */
function ensureLoadedAs<A extends LoadedAsset>(kind: AssetKind<A>, id: string): Promise<void> {
  const key = kind.statusKey(id);
  if (kind.get(id)) {
    if (getModelStatus(key)?.state !== "ready") setModelStatus(key, { state: "ready" });
    return Promise.resolve();
  }
  const running = pending.get(key);
  if (running) return running;
  setModelStatus(key, { state: "loading" });
  const task = (async () => {
    let size = 0;
    let fromAccount = false;
    try {
      const stored = await getModelLibrary().get(id);
      if (stored) {
        size = stored.meta.size;
        const asset = await kind.load(id, stored.meta.name, stored.data);
        kind.register(asset);
        setModelStatus(key, { state: "ready" });
        return;
      }
      fromAccount = true;
      const asset = await loadFromAccount(kind, id);
      if (!asset) {
        setModelStatus(key, { state: "missing" });
        return;
      }
      kind.register(asset);
      setModelStatus(key, { state: "ready" });
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setModelStatus(key, { state: "missing", inAccount: true });
        return;
      }
      // Account errors (quotas, storage, a damaged copy) are written for people already.
      const message =
        error instanceof Error && error.name === "ModelCloudError"
          ? error.message
          : toModelImportError(error, size).message;
      setModelStatus(key, { state: "error", message, retry: fromAccount });
    } finally {
      pending.delete(key);
    }
  })();
  pending.set(key, task);
  return task;
}

/** A figure's model on this device, else from the account, else `missing` (the figure shows the mannequin). */
export function ensureModelLoaded(id: string): Promise<void> {
  return ensureLoadedAs(FIGURE_MODELS, id);
}

/** A static model's file on this device, else from the account, else `missing` (a placeholder box shows). */
export function ensureStaticModelLoaded(id: string): Promise<void> {
  return ensureLoadedAs(STATIC_MODELS, id);
}

/** Stops a running download from the account (the figure keeps the mannequin; "Download" is offered). */
export function cancelModelDownload(id: string): void {
  downloads.get(FIGURE_MODELS.statusKey(id))?.abort();
}

/** Stops a running download of a static model's file (its placeholder stays; "Download" is offered). */
export function cancelStaticModelDownload(id: string): void {
  downloads.get(STATIC_MODELS.statusKey(id))?.abort();
}

/** Removes a model from this device (figures fall back to the mannequin, static models to a placeholder). */
export async function removeModelFromDevice(id: string): Promise<void> {
  await getModelLibrary().remove(id);
  const inAccount = isInAccount(id);
  for (const kind of [FIGURE_MODELS, STATIC_MODELS] as AssetKind<LoadedAsset>[]) {
    kind.unregister(id);
    setModelStatus(kind.statusKey(id), { state: "missing", inAccount });
  }
}
