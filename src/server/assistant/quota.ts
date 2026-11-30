import "server-only";

import { and, eq, sql } from "drizzle-orm";

import type { AssistantUsage } from "@/features/assistant/contract";
import type { Database } from "@/lib/db";
import { aiUsage } from "@/lib/db/schema";

import { AssistantKeyCheckLimitError, AssistantQuotaError, type AssistantQuotaKind } from "../errors";
import type { AssistantLimits } from "./config";

/**
 * Daily assistant quotas (UTC days) per user and for the whole site, in `ai_usage`
 * (ARCHITECTURE §9.13). One transaction increments the user's and the global counter with
 * `INSERT … ON CONFLICT … DO UPDATE SET count = count + 1 WHERE count < limit RETURNING count`:
 * no row comes back at the limit, and a refused global increment rolls the user's back. Row locks
 * of the upsert serialize concurrent requests, so a limit is never exceeded. Requests with the
 * user's own key count only under `own-key:user:<id>` (never the free counters), and key checks
 * under one scope per UTC hour; both reuse the `chat` / `pose` kinds, so the table is unchanged.
 * Manual prune: `DELETE FROM ai_usage WHERE day < current_date - 30;`
 */

export const GLOBAL_USAGE_SCOPE = "global";
/** Key checks a user may run per UTC hour. */
export const KEY_CHECKS_PER_HOUR = 10;

/** Users' counters are `user:<id>`, so no user id can collide with `global`. */
export function userUsageScope(userId: string): string {
  return `user:${userId}`;
}

/** The user's counters for requests made with their own key. */
export function ownKeyUsageScope(userId: string): string {
  return `own-key:user:${userId}`;
}

/** The user's key checks in one UTC hour (`HH`). */
export function keyCheckScope(userId: string, now: Date): string {
  return `key-check:${now.toISOString().slice(11, 13)}:user:${userId}`;
}

/** `YYYY-MM-DD` of the UTC day. */
export function utcDay(now: Date): string {
  return now.toISOString().slice(0, 10);
}

/** The next UTC midnight, ISO 8601. */
export function nextUtcMidnight(now: Date): string {
  const next = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1));
  return next.toISOString();
}

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

async function increment(tx: Transaction, scope: string, kind: AssistantQuotaKind, day: string, limit: number): Promise<number | null> {
  if (limit <= 0) return null;
  const rows = await tx
    .insert(aiUsage)
    .values({ scope, day, kind, count: 1 })
    .onConflictDoUpdate({
      target: [aiUsage.scope, aiUsage.day, aiUsage.kind],
      set: { count: sql`${aiUsage.count} + 1` },
      setWhere: sql`${aiUsage.count} < ${limit}`,
    })
    .returning({ count: aiUsage.count });
  return rows[0]?.count ?? null;
}

export interface ConsumeQuotaInput {
  userId: string;
  kind: AssistantQuotaKind;
  limits: AssistantLimits;
  now?: Date;
}

/** Counts one use; throws `AssistantQuotaError` (429) when the user's or the global limit is reached. */
export async function consumeAssistantQuota(db: Database, input: ConsumeQuotaInput): Promise<number> {
  const now = input.now ?? new Date();
  const day = utcDay(now);
  const resetsAt = nextUtcMidnight(now);
  return db.transaction(async (tx) => {
    const used = await increment(tx, userUsageScope(input.userId), input.kind, day, input.limits.user[input.kind]);
    if (used === null) throw new AssistantQuotaError(input.kind, "user", resetsAt);
    const global = await increment(tx, GLOBAL_USAGE_SCOPE, input.kind, day, input.limits.global[input.kind]);
    if (global === null) throw new AssistantQuotaError(input.kind, "global", resetsAt);
    return used;
  });
}

/** Counts one use of the user's own key (the free counters stay untouched); 429 at the own-key cap. */
export async function consumeOwnKeyQuota(db: Database, input: ConsumeQuotaInput): Promise<number> {
  const now = input.now ?? new Date();
  return db.transaction(async (tx) => {
    const used = await increment(tx, ownKeyUsageScope(input.userId), input.kind, utcDay(now), input.limits.ownKey[input.kind]);
    if (used === null) throw new AssistantQuotaError(input.kind, "own-key", nextUtcMidnight(now));
    return used;
  });
}

/** Counts one key check; throws `AssistantKeyCheckLimitError` (429) after `KEY_CHECKS_PER_HOUR` in this UTC hour. */
export async function consumeKeyCheck(db: Database, userId: string, now = new Date()): Promise<number> {
  return db.transaction(async (tx) => {
    const used = await increment(tx, keyCheckScope(userId, now), "chat", utcDay(now), KEY_CHECKS_PER_HOUR);
    if (used === null) {
      const nextHour = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate(), now.getUTCHours() + 1));
      throw new AssistantKeyCheckLimitError(nextHour.toISOString());
    }
    return used;
  });
}

/** The user's counters today (one query), for the panel's "remaining today". */
export async function readAssistantUsage(db: Database, userId: string, limits: AssistantLimits, now = new Date()): Promise<AssistantUsage> {
  const rows = await db
    .select({ kind: aiUsage.kind, count: aiUsage.count })
    .from(aiUsage)
    .where(and(eq(aiUsage.scope, userUsageScope(userId)), eq(aiUsage.day, utcDay(now))));
  const used = (kind: AssistantQuotaKind) => rows.find((row) => row.kind === kind)?.count ?? 0;
  return {
    chat: { used: used("chat"), limit: limits.user.chat },
    pose: { used: used("pose"), limit: limits.user.pose },
    resetsAt: nextUtcMidnight(now),
  };
}
