import type { ApiErrorCode } from "@/features/workspaces/contract";
import type {
  ModelCompleteLimitDetails,
  ModelLimitDetails,
  ModelQuotaDetails,
  ModelSizeConflictDetails,
  ModelSizeMismatchDetails,
} from "@/lib/model-cloud/contract";

/**
 * Expected (client-caused) errors of the server layer. Route handlers turn them into
 * `{ error: { code, message, details? } }` responses (`src/server/http.ts`, ARCHITECTURE §12);
 * anything else becomes a logged `500 INTERNAL` without internals in the body.
 * Messages are user-facing English sentences.
 */
export class AppError extends Error {
  readonly code: ApiErrorCode;
  readonly status: number;
  readonly details: Record<string, unknown> | undefined;

  constructor(
    code: ApiErrorCode,
    status: number,
    message: string,
    details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = new.target.name;
    this.code = code;
    this.status = status;
    this.details = details;
  }
}

export class UnauthorizedError extends AppError {
  constructor(message = "Sign in to continue.") {
    super("UNAUTHORIZED", 401, message);
  }
}

/** Also used for workspaces owned by someone else, so their existence never leaks. */
export class NotFoundError extends AppError {
  constructor(message = "Workspace not found.") {
    super("NOT_FOUND", 404, message);
  }
}

export interface ValidationIssue {
  /** Dot path into the request body, e.g. `scene.mannequins.0.name`; `""` for the body itself. */
  path: string;
  message: string;
}

export class ValidationError extends AppError {
  readonly issues: ValidationIssue[];

  constructor(message: string, issues: ValidationIssue[] = []) {
    super("VALIDATION_ERROR", 400, message, issues.length > 0 ? { issues } : undefined);
    this.issues = issues;
  }
}

export class PayloadTooLargeError extends AppError {
  constructor(message: string, details: { field: string; maxBytes: number; bytes?: number }) {
    super("PAYLOAD_TOO_LARGE", 413, message, details);
  }
}

export class WorkspaceLimitError extends AppError {
  readonly limit: number;

  constructor(limit: number, count: number) {
    super(
      "WORKSPACE_LIMIT_REACHED",
      409,
      `You can have up to ${limit} workspaces. Delete one to create another.`,
      { limit, count },
    );
    this.limit = limit;
  }
}

/** The personal figure preset quota ("My presets", `MAX_PRESETS_PER_USER`). */
export class PresetLimitError extends AppError {
  readonly limit: number;

  constructor(limit: number, count: number) {
    super(
      "PRESET_LIMIT_REACHED",
      409,
      `You can have up to ${limit} presets. Delete one to save another.`,
      { limit, count },
    );
    this.limit = limit;
  }
}

/** Optimistic-concurrency failure; `details.updatedAt` is the current token. */
export class WorkspaceConflictError extends AppError {
  readonly updatedAt: string;

  constructor(updatedAt: string) {
    super(
      "CONFLICT",
      409,
      "This workspace was changed in another tab or device. Reload it or overwrite it with your version.",
      { updatedAt },
    );
    this.updatedAt = updatedAt;
  }
}

// --- AI assistant (PROJECT F16, ARCHITECTURE §9.13) ------------------------------------------------

/** No provider key resolves the supervisor and guide roles (the UI hides the assistant then). */
export class AssistantNotConfiguredError extends AppError {
  constructor(message = "The assistant isn't set up on this server.") {
    super("AI_NOT_CONFIGURED", 503, message);
  }
}

/** Free-tier terms: not offered in the EEA, Switzerland or the UK (`AI_REGION_RESTRICTION`). */
export class AssistantRegionError extends AppError {
  constructor() {
    super("AI_REGION_UNAVAILABLE", 403, "The assistant isn't available in your region.");
  }
}

export type AssistantQuotaKind = "chat" | "pose";

/**
 * A daily quota is used up — the user's or the whole site's free one, or the user's cap for
 * requests with their own key (`own-key`); it resets at `resetsAt` (UTC).
 */
export class AssistantQuotaError extends AppError {
  constructor(kind: AssistantQuotaKind, scope: "user" | "global" | "own-key", resetsAt: string) {
    const what = kind === "pose" ? "photo readings" : "assistant messages";
    super(
      "AI_QUOTA_REACHED",
      429,
      scope === "user"
        ? `You've used today's ${what}. They reset at midnight UTC.`
        : scope === "own-key"
          ? `You've used today's ${what} with your own key on Artikin. They reset at midnight UTC.`
          : `Today's ${what} for everyone are used up. They reset at midnight UTC.`,
      { kind, scope, resetsAt },
    );
  }
}

/**
 * Every model of the chain is rate-limited or unavailable; `details.retryAfter` in seconds.
 * `ownKey`: the user's own key is at its limit (`details.ownKey: true`).
 */
export class AssistantBusyError extends AppError {
  constructor(retryAfter: number, ownKey = false) {
    super(
      "AI_BUSY",
      503,
      ownKey
        ? "Your Gemini key has reached its limit for now. Please try again later."
        : "The assistant is busy right now. Please try again in a minute.",
      ownKey ? { retryAfter, ownKey: true } : { retryAfter },
    );
  }
}

/** The user's own key is malformed or the provider refused it (`details.reason`). Never echoes the key. */
export class AssistantOwnKeyError extends AppError {
  constructor(reason: "format" | "rejected") {
    super(
      "AI_USER_KEY_INVALID",
      400,
      reason === "format"
        ? "This doesn't look like a Gemini API key. Copy the whole key from Google AI Studio."
        : "Google didn't accept your Gemini key. Check it or replace it with a new one.",
      { reason },
    );
  }
}

/** Too many key checks by this user in the current hour (keeps the check from testing keys in bulk). */
export class AssistantKeyCheckLimitError extends AppError {
  constructor(resetsAt: string) {
    super("AI_KEY_CHECK_LIMIT", 429, "You've checked too many keys in the last hour. Please try again later.", { resetsAt });
  }
}

export class AssistantProviderError extends AppError {
  constructor(message = "The AI provider couldn't answer. Please try again later.") {
    super("AI_PROVIDER_ERROR", 502, message);
  }
}

export class AssistantTimeoutError extends AppError {
  constructor() {
    super("AI_TIMEOUT", 504, "The AI provider took too long to answer. Please try again.");
  }
}

/** A side-effecting request that another site made the browser send, or a bad storage signature. */
export class ForbiddenError extends AppError {
  constructor(message = "This request isn't allowed.") {
    super("FORBIDDEN", 403, message);
  }
}

// --- Model cloud library (ADR-073, ARCHITECTURE §9.11) ---------------------------------------------
// The editor shows these messages as they are, so they are written as UI copy: what happened, what
// to do, and that the model keeps working on the device it was imported on.

const MIB = 1024 * 1024;
const GIB = 1024 * MIB;
const MONTH_NAMES = [
  "January", "February", "March", "April", "May", "June",
  "July", "August", "September", "October", "November", "December",
];

/** "400 MB", "120.6 MB", "3 GB", "820 KB" — binary units like the 200 MB file limit, rounded up. */
export function formatStorageSize(bytes: number): string {
  if (bytes <= 0) return "0 MB";
  if (bytes < MIB) return `${Math.ceil(bytes / 1024)} KB`;
  const [value, unit] = bytes < GIB ? [bytes / MIB, "MB"] : [bytes / GIB, "GB"];
  const rounded = Math.ceil(value * 10) / 10;
  return `${Number.isInteger(rounded) ? rounded : rounded.toFixed(1)} ${unit}`;
}

/** "January 1, 2027" (UTC). */
export function formatResetDate(iso: string): string {
  const date = new Date(iso);
  return `${MONTH_NAMES[date.getUTCMonth()]} ${date.getUTCDate()}, ${date.getUTCFullYear()}`;
}

/** "about a minute", "about 25 minutes" — waits of up to an hour or so, rounded up. */
export function formatWait(ms: number): string {
  const minutes = Math.max(1, Math.ceil(ms / 60_000));
  return minutes === 1 ? "about a minute" : `about ${minutes} minutes`;
}

const STAYS_ON_DEVICE = "The model still works on this device.";

/**
 * The account's model count or bytes (uploads in progress included). `deletedCountsForMs`: the
 * account deleted a model recently that still counts — that long — because its upload
 * instruction could still be used.
 */
export class ModelLimitError extends AppError {
  constructor(details: ModelLimitDetails, deletedCountsForMs?: number) {
    const deleted =
      deletedCountsForMs === undefined ? "" : ` A model you deleted recently still counts for ${formatWait(deletedCountsForMs)}.`;
    const message =
      details.limit === 0
        ? `Saving models to your account is switched off on this site. ${STAYS_ON_DEVICE}`
        : details.kind === "count"
          ? `Your account already keeps ${details.limit} models, the limit. Delete one in Saved models to keep this one too.${deleted} ${STAYS_ON_DEVICE}`
          : `Your account can keep ${formatStorageSize(details.limit)} of models: ${formatStorageSize(details.used)} are used and this one needs ${formatStorageSize(details.size)}. Delete a model in Saved models to make room.${deleted} ${STAYS_ON_DEVICE}`;
    super("MODEL_LIMIT_REACHED", 409, message, details);
  }
}

/** The site's storage cap (`MODEL_CLOUD_SITE_STORAGE_MB`). */
export class ModelStorageFullError extends AppError {
  constructor() {
    super(
      "MODEL_STORAGE_FULL",
      409,
      "Artikin's model storage is full right now, so this model wasn't saved to your account. It stays on this device and works as usual.",
    );
  }
}

/** Uploads this UTC month — the account's or the whole site's. */
export class ModelUploadQuotaError extends AppError {
  constructor(details: ModelQuotaDetails) {
    const reset = formatResetDate(details.resetsAt);
    const message =
      details.limit === 0
        ? `Saving models to your account is switched off on this site. ${STAYS_ON_DEVICE}`
        : details.scope === "user"
          ? `You've saved ${details.limit} models to your account this month, the most per month. You can save more from ${reset}. ${STAYS_ON_DEVICE}`
          : `Artikin has reached this month's limit for saving models. You can save models again from ${reset}. ${STAYS_ON_DEVICE}`;
    super("MODEL_UPLOAD_QUOTA_REACHED", 429, message, { ...details });
  }
}

/** Downloaded bytes this UTC month — the account's or the whole site's. */
export class ModelDownloadQuotaError extends AppError {
  constructor(details: ModelQuotaDetails) {
    const reset = formatResetDate(details.resetsAt);
    const importHere = "You can still import the model file on this device.";
    const message =
      details.limit === 0
        ? `Downloading models from your account is switched off on this site. ${importHere}`
        : details.scope === "user"
          ? `You've downloaded ${formatStorageSize(details.limit)} of models from your account this month, the limit. Downloads work again from ${reset}. ${importHere}`
          : `Artikin has used up this month's model downloads for everyone. Downloads work again from ${reset}. ${importHere}`;
    super("MODEL_DOWNLOAD_QUOTA_REACHED", 429, message, { ...details });
  }
}

/** The account isn't on `MODEL_CLOUD_ALLOWED_EMAILS`. */
export class ModelCloudNotAllowedError extends AppError {
  constructor() {
    super(
      "MODEL_CLOUD_NOT_ALLOWED",
      403,
      "Saving models to your account isn't available for this account. Imported models keep working on the device you import them on.",
    );
  }
}

/** No model storage on this server (`MODEL_STORAGE`, ARCHITECTURE §16.1). */
export class ModelStorageNotConfiguredError extends AppError {
  constructor() {
    super(
      "MODEL_STORAGE_NOT_CONFIGURED",
      503,
      "This site doesn't keep models in accounts. Imported models keep working on the device you import them on.",
    );
  }
}

/** The storage service failed (details are logged without data). */
export class ModelStorageUnavailableError extends AppError {
  constructor() {
    super(
      "MODEL_STORAGE_UNAVAILABLE",
      503,
      `Artikin's model storage isn't responding right now. Try again in a few minutes. ${STAYS_ON_DEVICE}`,
    );
  }
}

/** Complete was called before the file arrived. */
export class ModelUploadIncompleteError extends AppError {
  constructor() {
    super("MODEL_UPLOAD_INCOMPLETE", 409, "The model file hasn't finished uploading. Upload it again.");
  }
}

/** The stored file's size differs from the declared one; it has been removed. */
export class ModelSizeMismatchError extends AppError {
  constructor(details: ModelSizeMismatchDetails) {
    super(
      "MODEL_SIZE_MISMATCH",
      422,
      "The uploaded file doesn't match the model, so it was removed. Save the model to your account again.",
      { ...details },
    );
  }
}

/** A reservation of the same model with another size still holds its place. */
export class ModelSizeConflictError extends AppError {
  constructor(details: ModelSizeConflictDetails, now: Date) {
    const wait = formatWait(Date.parse(details.resetsAt) - now.getTime());
    super(
      "MODEL_SIZE_CONFLICT",
      409,
      `This model is already being saved to your account as a file of another size. Try again in ${wait}. ${STAYS_ON_DEVICE}`,
      { ...details },
    );
  }
}

/** Complete was called too often for one reservation (each call checks the storage). */
export class ModelCompleteLimitError extends AppError {
  constructor(details: ModelCompleteLimitDetails, now: Date) {
    const wait = formatWait(Date.parse(details.resetsAt) - now.getTime());
    super(
      "MODEL_COMPLETE_LIMIT_REACHED",
      429,
      `Saving this model to your account was tried too many times. Try again in ${wait}. ${STAYS_ON_DEVICE}`,
      { ...details },
    );
  }
}
