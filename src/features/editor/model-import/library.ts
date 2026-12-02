"use client";

import {
  type ModelLibrary,
  createIndexedDbModelLibrary,
  createMemoryModelLibrary,
} from "@/lib/model-import/storage";

let library: ModelLibrary | null = null;

/** The device's model library (IndexedDB; in-memory when IndexedDB is unavailable). */
export function getModelLibrary(): ModelLibrary {
  if (!library)
    library =
      typeof indexedDB === "undefined" ? createMemoryModelLibrary() : createIndexedDbModelLibrary();
  return library;
}

/** Test seam: replace the library (e.g. an in-memory one). */
export function setModelLibrary(next: ModelLibrary | null): void {
  library = next;
}
