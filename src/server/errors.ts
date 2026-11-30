import type { ApiErrorCode } from "@/features/workspaces/contract";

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
