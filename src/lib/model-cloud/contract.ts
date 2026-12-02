import { z } from "zod";

import { MAX_MODEL_BYTES } from "@/lib/model-import/format";
import { MannequinModelRefSchema, MODEL_FORMATS, MODEL_NAME_MAX_LENGTH } from "@/lib/scene";

/**
 * Model cloud library — HTTP contract (ADR-073, ARCHITECTURE §9.11, §12). A signed-in user's
 * imported model files are kept in a private, per-account store, so a workspace shows the same
 * model on every device. Scenes keep referencing models as `{ source: "local", id, name, format }`;
 * the library is keyed by the same id (the file's SHA-256).
 *
 * Shared by the server (`src/server/model-cloud/**`) and the browser client. Client-safe: no
 * `process.env`, no storage SDK. The server answers with provider-neutral transfer instructions
 * (`{ method, url, headers, expiresAt }`): the browser sends and fetches the file bytes directly,
 * so they never pass through our functions (only `fallbackUrl` streams through one).
 *
 * Upload: `POST /api/models` → `upload` (one `PUT` of the whole file) → `POST /api/models/:id/complete`.
 * Another device: `GET /api/models` → `GET /api/models/:id/download` → `GET url` (or `fallbackUrl`)
 * → check SHA-256 = id → keep the file locally. The server only checks sizes.
 */

const MIB = 1024 * 1024;

/** Content type of every stored file (VRM is GLB). */
export const MODEL_CLOUD_CONTENT_TYPE = "model/gltf-binary";

/** Largest file the library accepts: the import limit (200 MB). Larger → `413 PAYLOAD_TOO_LARGE`. */
export const MODEL_CLOUD_MAX_FILE_BYTES = MAX_MODEL_BYTES;

/** Request bodies of the model API are tiny; larger ones → `413` before parsing. */
export const MODEL_CLOUD_MAX_REQUEST_BYTES = 4 * 1024;

/** Lifetime of an upload instruction (`POST /api/models`). */
export const MODEL_UPLOAD_URL_TTL_SECONDS = 30 * 60;

/**
 * How long a reservation keeps its place after its last upload instruction expired: an upload
 * started in time may still be arriving. Until then the row counts toward the account's models and
 * bytes — also after a delete — because the instruction can still store a file.
 */
export const MODEL_UPLOAD_GRACE_SECONDS = 30 * 60;

/**
 * Lifetime of a direct download URL (`GET /api/models/:id/download` → `url`). Short because it can
 * be fetched again until it expires while the budget counts it once; fetch it at once (an expired
 * URL doesn't cut a download already running).
 */
export const MODEL_DOWNLOAD_URL_TTL_SECONDS = 2 * 60;

/** Lifetime of the single-use fallback ticket of a download (`fallbackUrl`). */
export const MODEL_DOWNLOAD_TICKET_TTL_SECONDS = 15 * 60;

/**
 * Completes per reservation: each one checks the stored file with the storage service. More →
 * `429 MODEL_COMPLETE_LIMIT_REACHED` until the reservation has expired.
 */
export const MODEL_COMPLETE_CHECK_LIMIT = 10;

/**
 * Default limits; the server reads its own from environment variables (ARCHITECTURE §16.1), where
 * `0` switches a kind off. Byte values use binary megabytes, like the 200 MB file limit. The site
 * caps stay below Vercel Hobby's included Blob storage (1 GB-month), operations (2,000 advanced a
 * month) and data transfer (10 GB a month): exceeding those blocks the store for 30 days.
 */
export const MODEL_CLOUD_DEFAULT_LIMITS = {
  /** Models per account, uploads in progress included. */
  userModels: 5,
  /** Bytes per account, uploads in progress included. */
  userBytes: 400 * MIB,
  /** Bytes stored for the whole site. */
  siteBytes: 900 * MIB,
  /** Uploads started per account and UTC month. */
  userUploadsPerMonth: 20,
  /** Uploads started on the whole site per UTC month. */
  siteUploadsPerMonth: 200,
  /** Bytes downloaded per account and UTC month. */
  userDownloadBytesPerMonth: 3 * 1024 * MIB,
  /** Bytes downloaded on the whole site per UTC month. */
  siteDownloadBytesPerMonth: 8 * 1024 * MIB,
} as const;

export type ModelCloudLimitName = keyof typeof MODEL_CLOUD_DEFAULT_LIMITS;

export type ModelCloudLimitSettings = Record<ModelCloudLimitName, number>;

/** Model id: the lowercase hex SHA-256 of the file bytes. */
export const MODEL_ID_PATTERN = /^[0-9a-f]{64}$/;

export function isModelId(value: string): boolean {
  return MODEL_ID_PATTERN.test(value);
}

/**
 * `POST /api/models` body: the model to keep in the library. `id`, `name` and `format` follow the
 * scene's model reference (`id` is lowercased); `size` is the exact file size in bytes — the upload
 * may not exceed it, and completing checks the stored size against it.
 */
export const ModelUploadRequestSchema = z.object({
  id: MannequinModelRefSchema.shape.id,
  name: MannequinModelRefSchema.shape.name,
  format: MannequinModelRefSchema.shape.format,
  size: z.number().int().positive(),
});

export type ModelUploadRequest = z.input<typeof ModelUploadRequestSchema>;

function isSameOriginPath(url: string): boolean {
  return url.startsWith("/") && !url.startsWith("//") && !url.startsWith("/\\");
}

/** `https://…`, or a same-origin path (the local adapter and the fallback stream). */
const TransferUrlSchema = z
  .string()
  .min(1)
  .refine((url) => url.startsWith("https://") || isSameOriginPath(url), "Expected an https:// URL or a same-origin path");

const SameOriginPathSchema = z.string().refine(isSameOriginPath, "Expected a same-origin path");

const ByteCountSchema = z.number().int().nonnegative();

/** A model in the library (ready to download). Timestamps are ISO 8601 strings. */
export const CloudModelSchema = z.object({
  id: z.string().regex(MODEL_ID_PATTERN),
  name: z.string().min(1).max(MODEL_NAME_MAX_LENGTH),
  format: z.enum(MODEL_FORMATS),
  /** File size in bytes. */
  size: z.number().int().positive(),
  createdAt: z.iso.datetime(),
});

export type CloudModel = z.infer<typeof CloudModelSchema>;

/**
 * Where to send or fetch the file bytes: call `fetch(url, { method, headers, body })` with exactly
 * these headers (the browser adds `Content-Length`) and treat any 2xx as success. Valid until
 * `expiresAt`; never store it.
 */
export const TransferInstructionSchema = z.object({
  method: z.enum(["PUT", "GET"]),
  url: TransferUrlSchema,
  headers: z.record(z.string(), z.string()),
  expiresAt: z.iso.datetime(),
});

export type TransferInstruction = z.infer<typeof TransferInstructionSchema>;

/**
 * The account's usage: `models` and `bytes` include uploads in progress and models deleted while
 * their upload instruction could still be used (both hold their place until that instruction
 * expired plus `MODEL_UPLOAD_GRACE_SECONDS`); the monthly counters reset at `resetsAt` (UTC).
 */
export const ModelCloudUsageSchema = z.object({
  models: z.number().int().nonnegative(),
  bytes: ByteCountSchema,
  uploadsThisMonth: z.number().int().nonnegative(),
  downloadBytesThisMonth: ByteCountSchema,
  resetsAt: z.iso.datetime(),
});

export type ModelCloudUsage = z.infer<typeof ModelCloudUsageSchema>;

/** The account's limits (`0` = that kind is switched off). */
export const ModelCloudLimitsSchema = z.object({
  models: z.number().int().nonnegative(),
  bytes: ByteCountSchema,
  /** Largest single file. */
  fileBytes: ByteCountSchema,
  uploadsPerMonth: z.number().int().nonnegative(),
  downloadBytesPerMonth: ByteCountSchema,
});

export type ModelCloudLimits = z.infer<typeof ModelCloudLimitsSchema>;

/**
 * `GET /api/models` → 200. `enabled: false` when the server has no model storage or the account
 * may not use it: the editor then stays silent and keeps models on the device only.
 */
export const ModelLibraryResponseSchema = z.discriminatedUnion("enabled", [
  z.object({ enabled: z.literal(false) }),
  z.object({
    enabled: z.literal(true),
    /** Ready models, newest first. */
    models: z.array(CloudModelSchema),
    usage: ModelCloudUsageSchema,
    limits: ModelCloudLimitsSchema,
  }),
]);

export type ModelLibraryResponse = z.infer<typeof ModelLibraryResponseSchema>;

/**
 * `POST /api/models` → `200 { status: "ready", model }` when the library already has the model
 * (idempotent), else `201 { status: "upload", upload }`: one `PUT` of the whole file, then
 * `POST /api/models/:id/complete`. Asking again while an upload is in progress renews its
 * instruction without counting another upload; asking with another `size` while a reservation of
 * the same id holds its place → `409 MODEL_SIZE_CONFLICT`.
 *
 * If the `PUT` fails, call complete anyway: `200` → the file was already stored; `409
 * MODEL_UPLOAD_INCOMPLETE` → retry the `PUT` until `expiresAt`, then ask again; `422
 * MODEL_SIZE_MISMATCH` → the stored bytes were wrong and are gone, ask again (not counted again);
 * `429 MODEL_COMPLETE_LIMIT_REACHED` → stop until `details.resetsAt`.
 */
export const ReserveModelResponseSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("ready"), model: CloudModelSchema }),
  z.object({
    status: z.literal("upload"),
    upload: TransferInstructionSchema.extend({ method: z.literal("PUT") }),
  }),
]);

export type ReserveModelResponse = z.infer<typeof ReserveModelResponseSchema>;

/** `POST /api/models/:id/complete` → 200 (also when it was already complete). Body: `{}`. */
export const CompleteModelResponseSchema = z.object({ model: CloudModelSchema });

export type CompleteModelResponse = z.infer<typeof CompleteModelResponseSchema>;

/**
 * `GET /api/models/:id/download` → 200; counts `size` against this month's download budgets.
 * `url` is a direct `GET` (no headers needed) valid until `expiresAt` — two minutes, so fetch it at
 * once. `fallbackUrl` streams the same bytes through the site (same origin, signed-in) for browsers
 * where the direct `GET` fails; it works once, for `MODEL_DOWNLOAD_TICKET_TTL_SECONDS`, and is not
 * counted again. Verify the SHA-256 of the bytes against the id before using them.
 */
export const ModelDownloadResponseSchema = z.object({
  url: TransferUrlSchema,
  size: z.number().int().positive(),
  name: z.string().min(1).max(MODEL_NAME_MAX_LENGTH),
  format: z.enum(MODEL_FORMATS),
  expiresAt: z.iso.datetime(),
  fallbackUrl: SameOriginPathSchema,
});

export type ModelDownloadResponse = z.infer<typeof ModelDownloadResponseSchema>;

/**
 * Error codes of the model API, besides the shared `UNAUTHORIZED`, `NOT_FOUND`,
 * `VALIDATION_ERROR`, `PAYLOAD_TOO_LARGE` (`details.field: "size"` for a file over the limit),
 * `FORBIDDEN` (a cross-site request) and `INTERNAL` (ARCHITECTURE §12).
 */
export const MODEL_CLOUD_ERROR_CODES = [
  /** 409 — the account's model count or bytes; `details: ModelLimitDetails`. */
  "MODEL_LIMIT_REACHED",
  /** 409 — the site's storage cap. */
  "MODEL_STORAGE_FULL",
  /** 429 — monthly uploads; `details: ModelQuotaDetails`. */
  "MODEL_UPLOAD_QUOTA_REACHED",
  /** 429 — monthly download bytes; `details: ModelQuotaDetails`. */
  "MODEL_DOWNLOAD_QUOTA_REACHED",
  /** 403 — the account isn't on the site's allowlist. */
  "MODEL_CLOUD_NOT_ALLOWED",
  /** 503 — the server has no model storage. */
  "MODEL_STORAGE_NOT_CONFIGURED",
  /** 503 — the storage service failed; try again later. */
  "MODEL_STORAGE_UNAVAILABLE",
  /** 409 — complete was called before the file arrived. */
  "MODEL_UPLOAD_INCOMPLETE",
  /** 422 — the stored file's size differs from the declared one; it was removed. */
  "MODEL_SIZE_MISMATCH",
  /** 409 — a reservation of this model with another size holds its place; `details: ModelSizeConflictDetails`. */
  "MODEL_SIZE_CONFLICT",
  /** 429 — complete was called too often for one reservation; `details: ModelCompleteLimitDetails`. */
  "MODEL_COMPLETE_LIMIT_REACHED",
] as const;

export type ModelCloudErrorCode = (typeof MODEL_CLOUD_ERROR_CODES)[number];

/** `409 MODEL_LIMIT_REACHED` details (`count`/`used` include uploads in progress). */
export type ModelLimitDetails =
  | { kind: "count"; limit: number; count: number }
  | { kind: "bytes"; limit: number; used: number; size: number };

/** `429 MODEL_UPLOAD_QUOTA_REACHED` / `MODEL_DOWNLOAD_QUOTA_REACHED` details. */
export interface ModelQuotaDetails {
  /** The account's budget or the whole site's. */
  scope: "user" | "site";
  limit: number;
  /** Start of the next UTC month. */
  resetsAt: string;
}

/** `422 MODEL_SIZE_MISMATCH` details. */
export interface ModelSizeMismatchDetails {
  expected: number;
  actual: number;
}

/** `409 MODEL_SIZE_CONFLICT` details. */
export interface ModelSizeConflictDetails {
  /** Size of the reservation that holds its place. */
  expected: number;
  /** The size asked for. */
  actual: number;
  /** When that reservation stops holding its place. */
  resetsAt: string;
}

/** `429 MODEL_COMPLETE_LIMIT_REACHED` details. */
export interface ModelCompleteLimitDetails {
  limit: number;
  /** When the reservation has expired and the model can be saved again. */
  resetsAt: string;
}

export const MODELS_API_PATH = "/api/models";

/**
 * `DELETE` (idempotent, 204). A model deleted while its upload instruction could still be used
 * leaves the list at once but keeps counting until that instruction expired plus
 * `MODEL_UPLOAD_GRACE_SECONDS`; then its file is removed for good.
 */
export function modelApiPath(id: string): string {
  return `${MODELS_API_PATH}/${encodeURIComponent(id)}`;
}

export function modelCompletePath(id: string): string {
  return `${modelApiPath(id)}/complete`;
}

export function modelDownloadPath(id: string): string {
  return `${modelApiPath(id)}/download`;
}
