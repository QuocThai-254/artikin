/**
 * Local model library (S8): model files stay in this browser's IndexedDB, keyed by the SHA-256
 * digest of their bytes. Nothing here talks to the network (an opt-in account copy is the cloud
 * client's job, ADR-073); scenes only store the `{ source: "local", id, name, format }` reference.
 * Files are stored and returned as Blobs, so storing a picked file needs no copy of it in memory.
 */

import type { ModelFormat } from "@/lib/scene";

import { ModelImportError, formatModelSize } from "./format";

/** MIME type of stored model files (VRM is GLB). */
export const MODEL_MIME_TYPE = "model/gltf-binary";

export interface StoredModelMeta {
  /** Lowercase hex SHA-256 of the file. */
  id: string;
  name: string;
  format: ModelFormat;
  /** File size in bytes. */
  size: number;
  /** ISO date-time of the (last) import. */
  importedAt: string;
  /**
   * "static": imported as a static model (ADR-074), e.g. because it has no humanoid skeleton.
   * Absent: a figure model. Optional, so records stored before it was added stay valid.
   */
  usage?: "static";
}

export interface ModelLibrary {
  /** Metadata of every stored model, newest first (file bytes are not read). */
  list(): Promise<StoredModelMeta[]>;
  has(id: string): Promise<boolean>;
  /** The stored file (not read yet) and its metadata, or null when the model is not on this device. */
  get(id: string): Promise<{ meta: StoredModelMeta; data: Blob } | null>;
  /** Stores (or replaces) a model; throws `ModelImportError` (QUOTA_EXCEEDED, STORAGE_UNAVAILABLE, LOAD_FAILED). */
  put(meta: StoredModelMeta, data: Blob): Promise<void>;
  remove(id: string): Promise<void>;
}

/** Lowercase hex SHA-256 (Web Crypto). */
export async function sha256Hex(bytes: ArrayBuffer | Uint8Array): Promise<string> {
  const data = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest("SHA-256", data as Uint8Array<ArrayBuffer>);
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** Room kept beyond the file itself (metadata, database overhead). */
const STORAGE_MARGIN_BYTES = 1024 * 1024;

/** The QUOTA_EXCEEDED error; names both sizes when they are known (null: unknown). */
export function quotaExceededError(size: number | null, free: number | null): ModelImportError {
  const what =
    size === null
      ? "Not enough browser storage for this model."
      : free === null
        ? `Not enough browser storage: this model needs ${formatModelSize(size)}.`
        : `Not enough browser storage: this model needs ${formatModelSize(size)}, and only ${formatModelSize(free)} is free for Artikin in this browser.`;
  return new ModelImportError(
    "QUOTA_EXCEEDED",
    `${what} Remove models you no longer use (Saved models) or free up disk space, then try again.`,
  );
}

/** Free space this site may still use in the browser's storage, or null when the browser doesn't say. */
export async function availableStorageBytes(): Promise<number | null> {
  const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
  if (typeof storage?.estimate !== "function") return null;
  try {
    const { quota, usage } = await storage.estimate();
    if (typeof quota !== "number" || typeof usage !== "number") return null;
    return Math.max(0, quota - usage);
  } catch {
    return null;
  }
}

/** Refuses (QUOTA_EXCEEDED, with both sizes) a file the browser's storage has no room for. */
export async function ensureStorageRoom(size: number): Promise<void> {
  const free = await availableStorageBytes();
  if (free !== null && free < size + STORAGE_MARGIN_BYTES) throw quotaExceededError(size, free);
}

/**
 * Asks the browser to keep this site's storage when the disk runs low, so stored models aren't
 * evicted (best effort: browsers decide, some ask the user). Resolves to whether storage is persistent.
 */
export async function requestPersistentStorage(): Promise<boolean> {
  const storage = typeof navigator === "undefined" ? undefined : navigator.storage;
  if (typeof storage?.persist !== "function") return false;
  try {
    if (typeof storage.persisted === "function" && (await storage.persisted())) return true;
    return await storage.persist();
  } catch {
    return false;
  }
}

const sortNewestFirst = (list: StoredModelMeta[]) =>
  list.sort((a, b) => b.importedAt.localeCompare(a.importedAt));

/** In-memory library (tests, and browsers without IndexedDB for the current session only). */
export function createMemoryModelLibrary(): ModelLibrary {
  const files = new Map<string, { meta: StoredModelMeta; data: Blob }>();
  return {
    list: async () => sortNewestFirst([...files.values()].map((f) => ({ ...f.meta }))),
    has: async (id) => files.has(id),
    get: async (id) => {
      const f = files.get(id);
      return f ? { meta: { ...f.meta }, data: f.data } : null;
    },
    put: async (meta, data) => {
      files.set(meta.id, { meta: { ...meta }, data });
    },
    remove: async (id) => {
      files.delete(id);
    },
  };
}

const DB_VERSION = 1;
const META = "meta";
const FILES = "files";

function request<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}

function done(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onabort = () => reject(tx.error ?? new Error("IndexedDB transaction aborted"));
    tx.onerror = () => reject(tx.error ?? new Error("IndexedDB transaction failed"));
  });
}

function toImportError(error: unknown): ModelImportError {
  if (error instanceof ModelImportError) return error;
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  if (name === "QuotaExceededError") return quotaExceededError(null, null);
  if (name === "NotReadableError") {
    // The picked file changed or moved before it was stored.
    return new ModelImportError(
      "LOAD_FAILED",
      "The file could not be read — it may have been moved or changed. Choose it again.",
    );
  }
  return new ModelImportError(
    "STORAGE_UNAVAILABLE",
    "This browser doesn't allow storing models (private window or storage disabled).",
  );
}

/** IndexedDB library ("artikin-models": `meta` and `files` stores, keyed by id). */
export function createIndexedDbModelLibrary(dbName = "artikin-models"): ModelLibrary {
  let opening: Promise<IDBDatabase> | null = null;
  const open = () => {
    if (!opening) {
      opening = new Promise<IDBDatabase>((resolve, reject) => {
        if (typeof indexedDB === "undefined") {
          reject(
            new ModelImportError("STORAGE_UNAVAILABLE", "This browser has no IndexedDB storage."),
          );
          return;
        }
        const req = indexedDB.open(dbName, DB_VERSION);
        req.onupgradeneeded = () => {
          const db = req.result;
          if (!db.objectStoreNames.contains(META)) db.createObjectStore(META, { keyPath: "id" });
          if (!db.objectStoreNames.contains(FILES)) db.createObjectStore(FILES, { keyPath: "id" });
        };
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
        req.onblocked = () =>
          reject(
            new ModelImportError("STORAGE_UNAVAILABLE", "Model storage is busy in another tab."),
          );
      }).catch((error: unknown) => {
        opening = null;
        throw toImportError(error);
      });
    }
    return opening;
  };

  return {
    async list() {
      const db = await open();
      const tx = db.transaction(META, "readonly");
      const all = (await request(tx.objectStore(META).getAll())) as StoredModelMeta[];
      return sortNewestFirst(all);
    },
    async has(id) {
      const db = await open();
      const tx = db.transaction(META, "readonly");
      return (await request(tx.objectStore(META).count(id))) > 0;
    },
    async get(id) {
      const db = await open();
      const tx = db.transaction([META, FILES], "readonly");
      const [meta, file] = await Promise.all([
        request(tx.objectStore(META).get(id)) as Promise<StoredModelMeta | undefined>,
        request(tx.objectStore(FILES).get(id)) as Promise<{ id: string; data: Blob } | undefined>,
      ]);
      if (!meta || !file) return null;
      return { meta, data: file.data };
    },
    async put(meta, data) {
      try {
        const db = await open();
        const tx = db.transaction([META, FILES], "readwrite");
        // Same record shape as before (`{ id, data: Blob }`); a picked file is stored as a slice of
        // itself, so the browser copies it from disk instead of from memory.
        tx.objectStore(FILES).put({ id: meta.id, data });
        tx.objectStore(META).put({ ...meta });
        await done(tx);
      } catch (error) {
        throw toImportError(error);
      }
    },
    async remove(id) {
      const db = await open();
      const tx = db.transaction([META, FILES], "readwrite");
      tx.objectStore(FILES).delete(id);
      tx.objectStore(META).delete(id);
      await done(tx);
    },
  };
}
