import "server-only";

import path from "node:path";

import { z } from "zod";

import {
  MODEL_CLOUD_DEFAULT_LIMITS,
  MODEL_DOWNLOAD_TICKET_TTL_SECONDS,
  MODEL_DOWNLOAD_URL_TTL_SECONDS,
  MODEL_UPLOAD_GRACE_SECONDS,
  MODEL_UPLOAD_URL_TTL_SECONDS,
  type ModelCloudLimitSettings,
} from "@/lib/model-cloud/contract";
import { MODEL_CLOUD_TEST_HEADER, ModelCloudTestOverridesSchema } from "@/lib/model-cloud/testing";

import { ValidationError } from "../errors";

/**
 * Model cloud library configuration from environment variables (ADR-073, ARCHITECTURE §16.1).
 *
 * `MODEL_STORAGE` picks the storage: `auto` (default) uses Vercel Blob only in a production build
 * running on Vercel (`VERCEL=1`) with a connected store (`BLOB_STORE_ID` with OIDC, or
 * `BLOB_READ_WRITE_TOKEN`), else the library is off; `local` keeps files under `MODEL_STORAGE_DIR`
 * (default `.data/model-blobs`) for development and E2E — never on Vercel; `off` disables it.
 * Development, tests and E2E therefore never load the Blob SDK, which could otherwise try to refresh
 * an OIDC token through the Vercel CLI and reach the network.
 */

export type ModelStorageKind = "vercel-blob" | "local";

export interface ModelCloudConfig {
  /** The active storage, or `null` when the library is off. */
  storage: ModelStorageKind | null;
  /** Directory of the local adapter. */
  localDir: string;
  /** Lowercased emails that may use the library; `null` = every signed-in user. */
  allowedEmails: ReadonlySet<string> | null;
  limits: ModelCloudLimitSettings;
  uploadUrlTtlMs: number;
  /** Direct download URLs. */
  downloadUrlTtlMs: number;
  /** A download's single-use fallback ticket. */
  downloadTicketTtlMs: number;
  /**
   * How long an expired upload instruction keeps holding its place (a slow upload may still
   * finish); deleted rows whose instruction could still be used count until then too.
   */
  pendingGraceMs: number;
}

/** Grace period of a pending upload after its instruction expired. */
export const DEFAULT_PENDING_GRACE_SECONDS = MODEL_UPLOAD_GRACE_SECONDS;

const MIB = 1024 * 1024;

const blankToUndefined = (value: unknown) => (typeof value === "string" && value.trim() === "" ? undefined : value);

const optionalText = z.preprocess(
  (value) => (typeof value === "string" && value.trim() !== "" ? value.trim() : undefined),
  z.string().optional(),
);

const countLimit = (fallback: number) =>
  z.preprocess(blankToUndefined, z.coerce.number().int().min(0).max(1_000_000).default(fallback));

/** Whole binary megabytes in the environment, bytes in the configuration. */
const megabyteLimit = (fallbackBytes: number) =>
  z
    .preprocess(blankToUndefined, z.coerce.number().int().min(0).max(100_000_000).default(fallbackBytes / MIB))
    .transform((megabytes) => megabytes * MIB);

const ModelCloudEnvSchema = z.object({
  MODEL_STORAGE: z.preprocess(
    (value) => (typeof value === "string" && value.trim() !== "" ? value.trim().toLowerCase() : undefined),
    z.enum(["auto", "local", "off"]).default("auto"),
  ),
  MODEL_STORAGE_DIR: optionalText,
  MODEL_CLOUD_ALLOWED_EMAILS: optionalText,
  MODEL_CLOUD_USER_MODEL_LIMIT: countLimit(MODEL_CLOUD_DEFAULT_LIMITS.userModels),
  MODEL_CLOUD_USER_STORAGE_MB: megabyteLimit(MODEL_CLOUD_DEFAULT_LIMITS.userBytes),
  MODEL_CLOUD_SITE_STORAGE_MB: megabyteLimit(MODEL_CLOUD_DEFAULT_LIMITS.siteBytes),
  MODEL_CLOUD_USER_MONTHLY_UPLOAD_LIMIT: countLimit(MODEL_CLOUD_DEFAULT_LIMITS.userUploadsPerMonth),
  MODEL_CLOUD_SITE_MONTHLY_UPLOAD_LIMIT: countLimit(MODEL_CLOUD_DEFAULT_LIMITS.siteUploadsPerMonth),
  MODEL_CLOUD_USER_MONTHLY_DOWNLOAD_MB: megabyteLimit(MODEL_CLOUD_DEFAULT_LIMITS.userDownloadBytesPerMonth),
  MODEL_CLOUD_SITE_MONTHLY_DOWNLOAD_MB: megabyteLimit(MODEL_CLOUD_DEFAULT_LIMITS.siteDownloadBytesPerMonth),
  VERCEL: optionalText,
  NODE_ENV: optionalText,
  BLOB_STORE_ID: optionalText,
  BLOB_READ_WRITE_TOKEN: optionalText,
});

type ModelCloudEnv = z.infer<typeof ModelCloudEnvSchema>;

function resolveStorage(vars: ModelCloudEnv): ModelStorageKind | null {
  const onVercel = vars.VERCEL === "1";
  if (vars.MODEL_STORAGE === "off") return null;
  if (vars.MODEL_STORAGE === "local") return onVercel ? null : "local";
  const storeConnected = Boolean(vars.BLOB_STORE_ID || vars.BLOB_READ_WRITE_TOKEN);
  return onVercel && vars.NODE_ENV === "production" && storeConnected ? "vercel-blob" : null;
}

function parseAllowedEmails(value: string | undefined): ReadonlySet<string> | null {
  const emails = (value ?? "")
    .split(",")
    .map((email) => email.trim().toLowerCase())
    .filter(Boolean);
  return emails.length > 0 ? new Set(emails) : null;
}

/** Reads the configuration from an environment (pure; `getModelCloudConfig` memoizes). Throws when invalid. */
export function readModelCloudConfig(
  env: Readonly<Record<string, string | undefined>> = process.env,
  cwd = process.cwd(),
): ModelCloudConfig {
  const parsed = ModelCloudEnvSchema.safeParse(env);
  if (!parsed.success) {
    const names = [...new Set(parsed.error.issues.map((issue) => String(issue.path[0] ?? "?")))];
    throw new Error(`Invalid model cloud environment: ${names.join(", ")}`);
  }
  const vars = parsed.data;
  return {
    storage: resolveStorage(vars),
    localDir: path.resolve(cwd, vars.MODEL_STORAGE_DIR ?? path.join(".data", "model-blobs")),
    allowedEmails: parseAllowedEmails(vars.MODEL_CLOUD_ALLOWED_EMAILS),
    limits: {
      userModels: vars.MODEL_CLOUD_USER_MODEL_LIMIT,
      userBytes: vars.MODEL_CLOUD_USER_STORAGE_MB,
      siteBytes: vars.MODEL_CLOUD_SITE_STORAGE_MB,
      userUploadsPerMonth: vars.MODEL_CLOUD_USER_MONTHLY_UPLOAD_LIMIT,
      siteUploadsPerMonth: vars.MODEL_CLOUD_SITE_MONTHLY_UPLOAD_LIMIT,
      userDownloadBytesPerMonth: vars.MODEL_CLOUD_USER_MONTHLY_DOWNLOAD_MB,
      siteDownloadBytesPerMonth: vars.MODEL_CLOUD_SITE_MONTHLY_DOWNLOAD_MB,
    },
    uploadUrlTtlMs: MODEL_UPLOAD_URL_TTL_SECONDS * 1000,
    downloadUrlTtlMs: MODEL_DOWNLOAD_URL_TTL_SECONDS * 1000,
    downloadTicketTtlMs: MODEL_DOWNLOAD_TICKET_TTL_SECONDS * 1000,
    pendingGraceMs: DEFAULT_PENDING_GRACE_SECONDS * 1000,
  };
}

const DISABLED_LIMITS: ModelCloudLimitSettings = {
  userModels: 0,
  userBytes: 0,
  siteBytes: 0,
  userUploadsPerMonth: 0,
  siteUploadsPerMonth: 0,
  userDownloadBytesPerMonth: 0,
  siteDownloadBytesPerMonth: 0,
};

let cached: ModelCloudConfig | undefined;

/**
 * The server's configuration (memoized). An invalid environment switches the library off and logs
 * the offending variable names once (never their values).
 */
export function getModelCloudConfig(): ModelCloudConfig {
  if (cached) return cached;
  try {
    cached = readModelCloudConfig();
  } catch (error) {
    console.error(`[models] ${error instanceof Error ? error.message : "Invalid configuration"}; the model library is off.`);
    cached = {
      ...readModelCloudConfig({}),
      storage: null,
      limits: DISABLED_LIMITS,
    };
  }
  return cached;
}

/** Test helper: forget the memoized configuration. */
export function resetModelCloudConfigForTests(): void {
  cached = undefined;
}

/**
 * Builds made with `NEXT_PUBLIC_E2E=1` (inlined at build time; never on Vercel) apply the E2E
 * override header (`src/lib/model-cloud/testing.ts`) to one request. Other builds ignore it.
 */
export function applyTestOverrides(
  config: ModelCloudConfig,
  headers: Headers,
  e2e = process.env.NEXT_PUBLIC_E2E === "1" && process.env.VERCEL !== "1",
): ModelCloudConfig {
  const raw = e2e ? headers.get(MODEL_CLOUD_TEST_HEADER) : null;
  if (!raw) return config;
  let value: unknown;
  try {
    value = JSON.parse(raw);
  } catch {
    throw new ValidationError(`The ${MODEL_CLOUD_TEST_HEADER} header is not valid JSON.`);
  }
  const parsed = ModelCloudTestOverridesSchema.safeParse(value);
  if (!parsed.success) throw new ValidationError(`Invalid ${MODEL_CLOUD_TEST_HEADER} header: ${z.prettifyError(parsed.error)}`);
  const overrides = parsed.data;
  return {
    ...config,
    storage: overrides.storage === "off" ? null : config.storage,
    allowedEmails: overrides.allowedEmails ? new Set(overrides.allowedEmails) : config.allowedEmails,
    limits: { ...config.limits, ...overrides.limits },
    uploadUrlTtlMs: overrides.uploadUrlTtlSeconds === undefined ? config.uploadUrlTtlMs : overrides.uploadUrlTtlSeconds * 1000,
    downloadUrlTtlMs:
      overrides.downloadUrlTtlSeconds === undefined ? config.downloadUrlTtlMs : overrides.downloadUrlTtlSeconds * 1000,
    downloadTicketTtlMs:
      overrides.downloadTicketTtlSeconds === undefined ? config.downloadTicketTtlMs : overrides.downloadTicketTtlSeconds * 1000,
    pendingGraceMs: overrides.pendingGraceSeconds === undefined ? config.pendingGraceMs : overrides.pendingGraceSeconds * 1000,
  };
}
