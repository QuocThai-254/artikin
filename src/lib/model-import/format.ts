/**
 * Model file validation before anything is parsed (S8, pure): size limit, GLB container, glTF 2.0,
 * VRM detection and unsupported compression extensions. Only binary glTF (`.glb`) and `.vrm` (which
 * is GLB) are accepted.
 */

import { MODEL_NAME_MAX_LENGTH, type ModelFormat } from "@/lib/scene";

const MIB = 1024 * 1024;

/**
 * Largest accepted file: 200 MB (owner request 2026-11-30; 50 MB before). It guards memory and
 * storage on the user's device; the account library (ADR-073) keeps files up to the same size.
 */
export const MAX_MODEL_BYTES = 200 * MIB;

/** Above this size the import dialog warns that importing is slow and memory-hungry (the old limit). */
export const LARGE_MODEL_BYTES = 50 * MIB;

/** The limit as people read it: "200 MB". */
export const MAX_MODEL_SIZE_LABEL = `${MAX_MODEL_BYTES / MIB} MB`;

/** "163 KB", "48.3 MB" (binary units, like the limit; MB rounded up, so over the limit never reads as equal). */
export function formatModelSize(bytes: number): string {
  if (bytes < MIB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(Math.ceil((bytes / MIB) * 10) / 10).toFixed(1)} MB`;
}

const GLB_MAGIC = 0x46546c67; // "glTF"
const CHUNK_JSON = 0x4e4f534a; // "JSON"

export type ModelImportErrorCode =
  | "EMPTY_FILE"
  | "TOO_LARGE"
  | "NOT_GLB"
  | "UNSUPPORTED_GLTF_VERSION"
  | "CORRUPT_FILE"
  | "UNSUPPORTED_EXTENSION"
  | "EXTERNAL_RESOURCES"
  | "NO_SKELETON"
  | "UNSUPPORTED_RIG"
  /** Static models (ADR-074): the file has no mesh to show. */
  | "NO_GEOMETRY"
  | "LOAD_FAILED"
  | "OUT_OF_MEMORY"
  | "STORAGE_UNAVAILABLE"
  | "QUOTA_EXCEEDED";

export class ModelImportError extends Error {
  readonly code: ModelImportErrorCode;

  constructor(code: ModelImportErrorCode, message: string) {
    super(message);
    this.name = "ModelImportError";
    this.code = code;
  }
}

/** Refuses a file by its size alone, before it is read (empty, or over `MAX_MODEL_BYTES`). */
export function checkModelFileSize(size: number): void {
  if (size <= 0) throw new ModelImportError("EMPTY_FILE", "The file is empty.");
  if (size > MAX_MODEL_BYTES) {
    throw new ModelImportError(
      "TOO_LARGE",
      `The file is ${formatModelSize(size)}; the limit is ${MAX_MODEL_SIZE_LABEL}.`,
    );
  }
}

/** Allocation failures: V8 throws a `RangeError` ("Array buffer allocation failed"), others say "out of memory". */
export function isOutOfMemoryError(error: unknown): boolean {
  if (error instanceof RangeError) return true;
  return (
    error instanceof Error && /out of memory|allocation failed|allocation size/i.test(error.message)
  );
}

/**
 * The error to show for a failed import or load: import errors as they are, the device running out
 * of memory, a file that can no longer be read, else the loader's own message.
 */
export function toModelImportError(error: unknown, size: number): ModelImportError {
  if (error instanceof ModelImportError) return error;
  if (isOutOfMemoryError(error)) {
    return new ModelImportError(
      "OUT_OF_MEMORY",
      `This device ran out of memory while loading the model (${formatModelSize(size)}). Close other tabs and try again, or use a smaller file — large textures need the most memory.`,
    );
  }
  const name = error instanceof DOMException || error instanceof Error ? error.name : "";
  if (name === "NotReadableError" || name === "NotFoundError") {
    return new ModelImportError(
      "LOAD_FAILED",
      "The file could not be read — it may have been moved or changed. Choose it again.",
    );
  }
  const detail = error instanceof Error && error.message ? `: ${error.message}` : ".";
  return new ModelImportError("LOAD_FAILED", `The model could not be loaded${detail}`);
}

/** Compression extensions that would need external decoders (never downloaded): refused. */
const UNSUPPORTED_REQUIRED_EXTENSIONS: Record<string, string> = {
  KHR_draco_mesh_compression: "Draco mesh compression",
  KHR_texture_basisu: "Basis Universal (KTX2) textures",
};

export interface ModelFileInfo {
  format: ModelFormat;
  /** VRM spec family, or null for a plain glTF humanoid. */
  vrm: "1.0" | "0.x" | null;
  /** Parsed glTF JSON chunk (untrusted). */
  json: Record<string, unknown>;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function startsWithText(bytes: Uint8Array, text: string): boolean {
  if (bytes.byteLength < text.length) return false;
  for (let i = 0; i < text.length; i++) if (bytes[i] !== text.charCodeAt(i)) return false;
  return true;
}

/** Validates a model file and reads its glTF JSON; throws `ModelImportError`. */
export function inspectModelFile(bytes: Uint8Array): ModelFileInfo {
  checkModelFileSize(bytes.byteLength);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.byteLength < 20 || view.getUint32(0, true) !== GLB_MAGIC) {
    let first = 0;
    while (first < bytes.byteLength && first < 64 && /\s/.test(String.fromCharCode(bytes[first])))
      first += 1;
    if (bytes[first] === 0x7b) {
      throw new ModelImportError(
        "NOT_GLB",
        "This looks like a text glTF (.gltf). Export the model as binary glTF (.glb) or VRM.",
      );
    }
    if (startsWithText(bytes, "Kaydara FBX Binary")) {
      throw new ModelImportError(
        "NOT_GLB",
        "FBX files aren't supported. Convert the model to binary glTF (.glb) or VRM first.",
      );
    }
    throw new ModelImportError("NOT_GLB", "This isn't a VRM or GLB file.");
  }
  const version = view.getUint32(4, true);
  if (version !== 2)
    throw new ModelImportError(
      "UNSUPPORTED_GLTF_VERSION",
      `glTF version ${version} isn't supported (glTF 2.0 only).`,
    );
  const total = view.getUint32(8, true);
  const jsonLength = view.getUint32(12, true);
  if (
    total > bytes.byteLength ||
    view.getUint32(16, true) !== CHUNK_JSON ||
    20 + jsonLength > bytes.byteLength
  ) {
    throw new ModelImportError("CORRUPT_FILE", "The file is truncated or damaged.");
  }
  let json: unknown;
  try {
    json = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(bytes.subarray(20, 20 + jsonLength)),
    );
  } catch {
    throw new ModelImportError("CORRUPT_FILE", "The file's glTF data is damaged.");
  }
  if (
    !isRecord(json) ||
    !isRecord(json.asset) ||
    typeof json.asset.version !== "string" ||
    !json.asset.version.startsWith("2.")
  ) {
    throw new ModelImportError("UNSUPPORTED_GLTF_VERSION", "Only glTF 2.0 models are supported.");
  }
  const required = Array.isArray(json.extensionsRequired)
    ? json.extensionsRequired.filter((e): e is string => typeof e === "string")
    : [];
  for (const extension of required) {
    const label = UNSUPPORTED_REQUIRED_EXTENSIONS[extension];
    if (label) {
      throw new ModelImportError(
        "UNSUPPORTED_EXTENSION",
        `This file uses ${label}, which isn't supported. Re-export the model without it.`,
      );
    }
  }
  const extensions = isRecord(json.extensions) ? json.extensions : {};
  // A GLB may point at external files; loading them would make network requests — refused.
  for (const key of ["buffers", "images"] as const) {
    const list = Array.isArray(json[key]) ? (json[key] as unknown[]) : [];
    for (const item of list) {
      const uri = isRecord(item) ? item.uri : undefined;
      if (typeof uri === "string" && !uri.startsWith("data:")) {
        throw new ModelImportError(
          "EXTERNAL_RESOURCES",
          "This file refers to external files. Export a self-contained GLB or VRM (embedded textures).",
        );
      }
    }
  }
  const vrm = isRecord(extensions.VRMC_vrm) ? "1.0" : isRecord(extensions.VRM) ? "0.x" : null;
  return { format: vrm ? "vrm" : "glb", vrm, json };
}

/** Display name from a file name: no path, no control characters, collapsed spaces, ≤ 80 chars. */
export function sanitizeModelName(fileName: string): string {
  const base = fileName.split(/[\\/]/).pop() ?? "";
  let out = "";
  for (const ch of base) {
    const code = ch.charCodeAt(0);
    out += code < 0x20 || code === 0x7f ? " " : ch;
  }
  out = out.replace(/\s+/g, " ").trim();
  if (out.length > MODEL_NAME_MAX_LENGTH) out = out.slice(0, MODEL_NAME_MAX_LENGTH).trim();
  return out || "Imported model";
}
