import { z } from "zod";

import { MODEL_CLOUD_DEFAULT_LIMITS, type ModelCloudLimitName } from "./contract";

/**
 * E2E-only request header of the model API. Only builds made with `NEXT_PUBLIC_E2E=1` (never on
 * Vercel) read it; every other build ignores it. It lets one API test switch storage off, set an
 * allowlist, change limits (e.g. `0` to reach a site cap without touching other tests' data) or
 * shorten lifetimes, for that request only. The value is JSON matching the schema below.
 */
export const MODEL_CLOUD_TEST_HEADER = "x-artikin-test-model-cloud";

const LIMIT_NAMES = Object.keys(MODEL_CLOUD_DEFAULT_LIMITS) as [ModelCloudLimitName, ...ModelCloudLimitName[]];

const LimitValueSchema = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);

export const ModelCloudTestOverridesSchema = z
  .object({
    storage: z.literal("off").optional(),
    allowedEmails: z.array(z.string().trim().toLowerCase().min(1).max(254)).max(20).optional(),
    limits: z.partialRecord(z.enum(LIMIT_NAMES), LimitValueSchema).optional(),
    uploadUrlTtlSeconds: z.number().int().min(1).max(3600).optional(),
    downloadUrlTtlSeconds: z.number().int().min(1).max(3600).optional(),
    /** Lifetime of a download's fallback ticket (default 15 min). */
    downloadTicketTtlSeconds: z.number().int().min(1).max(3600).optional(),
    /** How long an expired upload instruction keeps holding its place (default 30 min). */
    pendingGraceSeconds: z.number().int().min(0).max(3600).optional(),
  })
  .strict();

export type ModelCloudTestOverrides = z.infer<typeof ModelCloudTestOverridesSchema>;
