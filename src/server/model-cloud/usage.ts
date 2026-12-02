import "server-only";

import { and, eq, sql } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { modelUsage } from "@/lib/db/schema";

/**
 * Monthly model library counters (ADR-073, ARCHITECTURE §5, §9.11) in `model_usage`, per account
 * (`user:<id>`) and for the whole site (`global`), per UTC month: `uploads` counts new upload
 * reservations, `download_bytes` the bytes of the downloads handed out. Increments are
 * `INSERT … ON CONFLICT … DO UPDATE SET amount = amount + n WHERE amount + n <= limit RETURNING`:
 * no row comes back when the limit would be passed, and the row lock serializes concurrent
 * requests, so a limit is never exceeded. Run both scopes in one transaction; a refusal rolls back.
 */

export type ModelUsageKind = "uploads" | "download_bytes";

export const SITE_USAGE_SCOPE = "global";

/** Accounts are `user:<id>`, so no user id can collide with `global`. */
export function userUsageScope(userId: string): string {
  return `user:${userId}`;
}

/** `YYYY-MM-01` of the UTC month. */
export function utcMonthStart(now: Date): string {
  return `${now.toISOString().slice(0, 7)}-01`;
}

/** The first day of the next UTC month, ISO 8601. */
export function nextUtcMonthStart(now: Date): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1)).toISOString();
}

type Executor = Database | Parameters<Parameters<Database["transaction"]>[0]>[0];

/**
 * Adds `amount` to a counter unless that would pass `limit` (`0` = switched off); returns the new
 * total, or `null` when refused.
 */
export async function addModelUsage(
  tx: Executor,
  scope: string,
  kind: ModelUsageKind,
  month: string,
  amount: number,
  limit: number,
): Promise<number | null> {
  // The `WHERE` only guards updates: a first row must fit on its own.
  if (limit <= 0 || amount > limit) return null;
  const rows = await tx
    .insert(modelUsage)
    .values({ scope, month, kind, amount })
    .onConflictDoUpdate({
      target: [modelUsage.scope, modelUsage.month, modelUsage.kind],
      set: { amount: sql`${modelUsage.amount} + ${amount}` },
      setWhere: sql`${modelUsage.amount} + ${amount} <= ${limit}`,
    })
    .returning({ amount: modelUsage.amount });
  return rows[0]?.amount ?? null;
}

/** The account's counters of the current month (one query). */
export async function readModelUsage(
  db: Executor,
  userId: string,
  now: Date,
): Promise<{ uploads: number; downloadBytes: number }> {
  const rows = await db
    .select({ kind: modelUsage.kind, amount: modelUsage.amount })
    .from(modelUsage)
    .where(and(eq(modelUsage.scope, userUsageScope(userId)), eq(modelUsage.month, utcMonthStart(now))));
  const of = (kind: ModelUsageKind) => rows.find((row) => row.kind === kind)?.amount ?? 0;
  return { uploads: of("uploads"), downloadBytes: of("download_bytes") };
}
