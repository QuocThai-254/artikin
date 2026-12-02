import "server-only";

import { randomBytes } from "node:crypto";

import { and, desc, eq, gt, inArray, isNull, lt, lte, ne, or, sql } from "drizzle-orm";

import type { Database } from "@/lib/db";
import { describeErrorForLog } from "@/lib/db/log";
import { user as userTable, userModel, type UserModelRow } from "@/lib/db/schema";
import {
  MODEL_CLOUD_MAX_FILE_BYTES,
  MODEL_COMPLETE_CHECK_LIMIT,
  ModelUploadRequestSchema,
  isModelId,
  modelApiPath,
  type CloudModel,
  type CompleteModelResponse,
  type ModelDownloadResponse,
  type ModelLibraryResponse,
  type ReserveModelResponse,
} from "@/lib/model-cloud/contract";

import {
  ModelCloudNotAllowedError,
  ModelCompleteLimitError,
  ModelDownloadQuotaError,
  ModelLimitError,
  ModelSizeConflictError,
  ModelSizeMismatchError,
  ModelStorageFullError,
  ModelStorageNotConfiguredError,
  ModelStorageUnavailableError,
  ModelUploadIncompleteError,
  ModelUploadQuotaError,
  NotFoundError,
  PayloadTooLargeError,
  UnauthorizedError,
  ValidationError,
  formatStorageSize,
} from "../errors";
import type { ModelCloudConfig } from "./config";
import { modelStorageKey, type ModelStorage } from "./storage";
import { SITE_USAGE_SCOPE, addModelUsage, nextUtcMonthStart, readModelUsage, userUsageScope, utcMonthStart } from "./usage";

/**
 * The model cloud library (ADR-073, ARCHITECTURE §9.11, §12): a private, per-account copy of the
 * models a user imports, keyed by the file's SHA-256, so a workspace shows the same model on every
 * device. File bytes go straight between the browser and the storage (`ModelStorage`); this
 * service keeps the `user_model` rows and the quotas.
 *
 * Quotas: an account's models and bytes count ready rows plus pending and deleted ones that still
 * hold their place: their latest upload instruction is valid, plus a grace period for an upload
 * still arriving. An instruction can't be revoked, so a deleted model's row stays — hidden — until
 * its instruction can no longer store a file, and the file it may still store is counted until the
 * lazy cleanup removes both. New reservations lock the account's `user` row, so one account's
 * reservations count one after the other; monthly uploads and download bytes use conditional
 * upserts (`usage.ts`), and the site counter's row lock serializes the site storage check across
 * accounts. Expired pending and deleted rows are ignored and cleaned up lazily, row and file.
 */

export interface ModelCloudUser {
  id: string;
  email: string;
}

export interface ModelCloudService {
  /** `GET /api/models`: ready models, usage and limits — or `{ enabled: false }`. */
  library(user: ModelCloudUser): Promise<ModelLibraryResponse>;
  /** `POST /api/models`: already there (`ready`) or an upload instruction (`upload`). */
  reserve(user: ModelCloudUser, body: unknown): Promise<ReserveModelResponse>;
  /** `POST /api/models/:id/complete`: checks the stored size and marks the model ready. */
  complete(user: ModelCloudUser, id: string): Promise<CompleteModelResponse>;
  /** `GET /api/models/:id/download`: counts the download, returns the URL and a fallback ticket. */
  download(user: ModelCloudUser, id: string): Promise<ModelDownloadResponse>;
  /** `GET /api/models/:id/content?ticket=…`: redeems the single-use ticket and streams the file. */
  openFallback(user: ModelCloudUser, id: string, ticket: string): Promise<{ body: ReadableStream<Uint8Array>; size: number }>;
  /** `DELETE /api/models/:id`: removes the file; nothing to delete is fine (see `modelApiPath`). */
  remove(user: ModelCloudUser, id: string): Promise<void>;
}

export interface ModelCloudServiceOptions {
  db: Database;
  config: ModelCloudConfig;
  /** `null` when the library is off. */
  storage: ModelStorage | null;
  now?: () => Date;
}

/** Expired pending and deleted rows of any account removed after each new reservation (lazy cleanup). */
const CLEANUP_BATCH = 10;
/** Fallback tickets: 24 random bytes, base64url. */
const TICKET_PATTERN = /^[A-Za-z0-9_-]{32}$/;

type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];

interface PlaceRow {
  status: UserModelRow["status"];
  uploadExpiresAt: Date | null;
}

/** A reservation of the model that is asked for again. */
interface HeldRow extends PlaceRow {
  sizeBytes: number;
  completeChecks: number;
}

function notFound(): NotFoundError {
  return new NotFoundError("Model not found.");
}

const latest = (a: Date | null, b: Date) => (a !== null && a.getTime() > b.getTime() ? a : b);

function toCloudModel(row: { id: string; name: string; format: "vrm" | "glb"; sizeBytes: number; createdAt: Date }): CloudModel {
  return { id: row.id, name: row.name, format: row.format, size: row.sizeBytes, createdAt: row.createdAt.toISOString() };
}

function parseUploadRequest(body: unknown) {
  const parsed = ModelUploadRequestSchema.safeParse(body ?? {});
  if (!parsed.success) {
    throw new ValidationError(
      "Check the model's id, name, format and size.",
      parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
    );
  }
  return parsed.data;
}

export function createModelCloudService({ db, config, storage, now: clock = () => new Date() }: ModelCloudServiceOptions): ModelCloudService {
  const { limits } = config;

  const isAllowed = (user: ModelCloudUser) =>
    !config.allowedEmails || config.allowedEmails.has(user.email.trim().toLowerCase());

  function requireStorage(): ModelStorage {
    if (!config.storage || !storage) throw new ModelStorageNotConfiguredError();
    return storage;
  }

  function requireAccess(user: ModelCloudUser): ModelStorage {
    const store = requireStorage();
    if (!isAllowed(user)) throw new ModelCloudNotAllowedError();
    return store;
  }

  /** When the row's latest upload instruction can no longer store a file: its expiry plus the grace period. */
  const releaseOf = (row: { uploadExpiresAt: Date | null }) =>
    row.uploadExpiresAt === null ? null : new Date(row.uploadExpiresAt.getTime() + config.pendingGraceMs);

  /** Whether the row's latest upload instruction may still store a file (an upload still arriving included). */
  const mayStillUpload = (row: { uploadExpiresAt: Date | null }, at: Date) =>
    (releaseOf(row)?.getTime() ?? 0) > at.getTime();

  /** Ready rows; pending and deleted rows while their latest instruction may still store a file. */
  const holdsPlace = (row: PlaceRow, at: Date) => row.status === "ready" || mayStillUpload(row, at);

  /** SQL for `mayStillUpload` and its opposite. */
  const graceStart = (at: Date) => new Date(at.getTime() - config.pendingGraceMs);
  const uploadStillPossible = (at: Date) => gt(userModel.uploadExpiresAt, graceStart(at));
  const uploadOver = (at: Date) => lte(userModel.uploadExpiresAt, graceStart(at));

  /**
   * A reservation of the same model holds its place: another size is refused (its instruction
   * could otherwise store a file the account isn't charged for), and so is renewing a pending
   * one that used up its completes.
   */
  function refuseHeldReservation(row: HeldRow, size: number, at: Date): void {
    const resetsAt = (releaseOf(row) ?? at).toISOString();
    if (row.sizeBytes !== size) throw new ModelSizeConflictError({ expected: row.sizeBytes, actual: size, resetsAt }, at);
    if (row.status === "pending" && row.completeChecks >= MODEL_COMPLETE_CHECK_LIMIT) {
      throw new ModelCompleteLimitError({ limit: MODEL_COMPLETE_CHECK_LIMIT, resetsAt }, at);
    }
  }

  /** How long the soonest of the account's recently deleted models still counts (for the limit message). */
  function deletedCountsFor(rows: readonly PlaceRow[], at: Date): number | undefined {
    const waits = rows
      .filter((row) => row.status === "deleted")
      .map((row) => (releaseOf(row)?.getTime() ?? at.getTime()) - at.getTime());
    return waits.length > 0 ? Math.min(...waits) : undefined;
  }

  /** Counts a new upload this UTC month for the account and for the site, or refuses it (429). */
  async function countUpload(tx: Transaction, userId: string, at: Date): Promise<void> {
    const month = utcMonthStart(at);
    const resetsAt = nextUtcMonthStart(at);
    if ((await addModelUsage(tx, userUsageScope(userId), "uploads", month, 1, limits.userUploadsPerMonth)) === null) {
      throw new ModelUploadQuotaError({ scope: "user", limit: limits.userUploadsPerMonth, resetsAt });
    }
    // The site counter's row lock also serializes the site storage check across accounts.
    if ((await addModelUsage(tx, SITE_USAGE_SCOPE, "uploads", month, 1, limits.siteUploadsPerMonth)) === null) {
      throw new ModelUploadQuotaError({ scope: "site", limit: limits.siteUploadsPerMonth, resetsAt });
    }
  }

  const ownRow = (userId: string, id: string) => and(eq(userModel.userId, userId), eq(userModel.id, id));

  async function findRow(userId: string, id: string) {
    const rows = await db.select().from(userModel).where(ownRow(userId, id));
    return rows[0];
  }

  /** Deletes files after the database dropped their rows; a failure leaves an orphan, logged. */
  async function removeQuietly(store: ModelStorage, keys: readonly string[]): Promise<void> {
    if (keys.length === 0) return;
    try {
      await store.remove(keys);
    } catch (error) {
      // Provider failures are logged by the adapter.
      if (!(error instanceof ModelStorageUnavailableError)) {
        console.error(`[models] Removing files failed: ${describeErrorForLog(error)}`);
      }
    }
  }

  /** An expired reservation: drops it (unless it was renewed meanwhile) and its file → 404. */
  async function dropExpiredUpload(store: ModelStorage, row: { userId: string; id: string }, at: Date): Promise<never> {
    const dropped = await db
      .delete(userModel)
      .where(and(ownRow(row.userId, row.id), eq(userModel.status, "pending"), uploadOver(at)))
      .returning({ storageKey: userModel.storageKey });
    await removeQuietly(
      store,
      dropped.map((gone) => gone.storageKey),
    );
    throw new NotFoundError("This upload has expired. Save the model to your account again.");
  }

  /** Bytes stored on the whole site (rows holding their place). */
  async function siteStoredBytes(tx: Transaction, at: Date): Promise<number> {
    const [row] = await tx
      .select({ total: sql<number>`coalesce(sum(${userModel.sizeBytes}), 0)`.mapWith(Number) })
      .from(userModel)
      .where(or(eq(userModel.status, "ready"), uploadStillPossible(at)));
    return row?.total ?? 0;
  }

  /** Lazily removes a few expired pending and deleted rows of any account, and their files. */
  async function cleanUpExpiredUploads(store: ModelStorage, at: Date): Promise<void> {
    const expired = and(inArray(userModel.status, ["pending", "deleted"]), uploadOver(at));
    try {
      const candidates = await db
        .select({ userId: userModel.userId, id: userModel.id })
        .from(userModel)
        .where(expired)
        .limit(CLEANUP_BATCH);
      if (candidates.length === 0) return;
      const deleted = await db
        .delete(userModel)
        .where(and(expired, or(...candidates.map((row) => ownRow(row.userId, row.id)))))
        .returning({ storageKey: userModel.storageKey });
      await removeQuietly(
        store,
        deleted.map((row) => row.storageKey),
      );
    } catch (error) {
      console.error(`[models] Cleanup of expired uploads failed: ${describeErrorForLog(error)}`);
    }
  }

  return {
    async library(user) {
      if (!config.storage || !storage || !isAllowed(user)) return { enabled: false };
      const at = clock();
      const rows = await db
        .select({
          id: userModel.id,
          name: userModel.name,
          format: userModel.format,
          sizeBytes: userModel.sizeBytes,
          status: userModel.status,
          uploadExpiresAt: userModel.uploadExpiresAt,
          createdAt: userModel.createdAt,
        })
        .from(userModel)
        .where(eq(userModel.userId, user.id))
        .orderBy(desc(userModel.createdAt));
      const usage = await readModelUsage(db, user.id, at);
      const holding = rows.filter((row) => holdsPlace(row, at));
      return {
        enabled: true,
        models: rows.filter((row) => row.status === "ready").map(toCloudModel),
        usage: {
          models: holding.length,
          bytes: holding.reduce((total, row) => total + row.sizeBytes, 0),
          uploadsThisMonth: usage.uploads,
          downloadBytesThisMonth: usage.downloadBytes,
          resetsAt: nextUtcMonthStart(at),
        },
        limits: {
          models: limits.userModels,
          bytes: limits.userBytes,
          fileBytes: MODEL_CLOUD_MAX_FILE_BYTES,
          uploadsPerMonth: limits.userUploadsPerMonth,
          downloadBytesPerMonth: limits.userDownloadBytesPerMonth,
        },
      };
    },

    async reserve(user, body) {
      const store = requireAccess(user);
      const input = parseUploadRequest(body);
      if (input.size > MODEL_CLOUD_MAX_FILE_BYTES) {
        throw new PayloadTooLargeError(
          `The file is ${formatStorageSize(input.size)}; the limit is ${formatStorageSize(MODEL_CLOUD_MAX_FILE_BYTES)}.`,
          { field: "size", maxBytes: MODEL_CLOUD_MAX_FILE_BYTES, bytes: input.size },
        );
      }
      const key = modelStorageKey(user.id, input.id);
      const at = clock();

      const existing = await findRow(user.id, input.id);
      if (existing?.status === "ready") return { status: "ready", model: toCloudModel(existing) };
      // Refused before presigning; the transaction checks again.
      if (existing && holdsPlace(existing, at)) refuseHeldReservation(existing, input.size, at);

      // Presigning has no side effects; an instruction for a refused reservation is just dropped.
      const expiresAt = new Date(at.getTime() + config.uploadUrlTtlMs);
      const upload = await store.createUpload(key, input.size, expiresAt);
      const staleKeys: string[] = [];
      let reservedNew = false;

      const result = await db.transaction(async (tx): Promise<ReserveModelResponse> => {
        const owner = await tx.select({ id: userTable.id }).from(userTable).where(eq(userTable.id, user.id)).for("update");
        if (owner.length === 0) throw new UnauthorizedError();
        const rows = await tx
          .select({
            id: userModel.id,
            name: userModel.name,
            format: userModel.format,
            sizeBytes: userModel.sizeBytes,
            status: userModel.status,
            storageKey: userModel.storageKey,
            uploadExpiresAt: userModel.uploadExpiresAt,
            completeChecks: userModel.completeChecks,
            createdAt: userModel.createdAt,
          })
          .from(userModel)
          .where(eq(userModel.userId, user.id));
        const row = rows.find((candidate) => candidate.id === input.id);
        if (row?.status === "ready") return { status: "ready", model: toCloudModel(row) };

        if (row && holdsPlace(row, at)) {
          refuseHeldReservation(row, input.size, at);
          // The row stands for every instruction handed out for it, so it keeps the latest expiry.
          const uploadExpiresAt = latest(row.uploadExpiresAt, expiresAt);
          if (row.status === "pending") {
            // Asking again during an upload renews its instruction; it keeps its place and isn't counted again.
            await tx
              .update(userModel)
              .set({ name: input.name, format: input.format, uploadExpiresAt, updatedAt: at })
              .where(ownRow(user.id, input.id));
            return { status: "upload", upload };
          }
          // Deleted recently: saving it again is a new upload, in the place the row still holds.
          await countUpload(tx, user.id, at);
          await tx
            .update(userModel)
            .set({
              name: input.name,
              format: input.format,
              status: "pending",
              uploadExpiresAt,
              completeChecks: 0,
              createdAt: at,
              updatedAt: at,
            })
            .where(ownRow(user.id, input.id));
          reservedNew = true;
          return { status: "upload", upload };
        }

        // This account's rows that no longer hold their place go, this model's included.
        const gone = rows.filter((candidate) => candidate.status !== "ready" && !holdsPlace(candidate, at));
        if (gone.length > 0) {
          await tx
            .delete(userModel)
            .where(and(eq(userModel.userId, user.id), inArray(userModel.id, gone.map((candidate) => candidate.id))));
          staleKeys.push(...gone.map((candidate) => candidate.storageKey));
        }

        const others = rows.filter((candidate) => candidate.id !== input.id && holdsPlace(candidate, at));
        if (others.length >= limits.userModels) {
          throw new ModelLimitError({ kind: "count", limit: limits.userModels, count: others.length }, deletedCountsFor(others, at));
        }
        const used = others.reduce((total, candidate) => total + candidate.sizeBytes, 0);
        if (used + input.size > limits.userBytes) {
          throw new ModelLimitError({ kind: "bytes", limit: limits.userBytes, used, size: input.size }, deletedCountsFor(others, at));
        }

        await countUpload(tx, user.id, at);
        if ((await siteStoredBytes(tx, at)) + input.size > limits.siteBytes) throw new ModelStorageFullError();

        await tx.insert(userModel).values({
          userId: user.id,
          id: input.id,
          name: input.name,
          format: input.format,
          sizeBytes: input.size,
          storageKey: key,
          status: "pending",
          uploadExpiresAt: expiresAt,
          createdAt: at,
          updatedAt: at,
        });
        reservedNew = true;
        return { status: "upload", upload };
      });

      // Only after the commit: a refused reservation rolled its deletions back.
      await removeQuietly(store, staleKeys);
      if (reservedNew) await cleanUpExpiredUploads(store, at);
      return result;
    },

    async complete(user, id) {
      const store = requireAccess(user);
      if (!isModelId(id)) throw notFound();
      const at = clock();
      const pendingRow = and(ownRow(user.id, id), eq(userModel.status, "pending"));
      // Each complete asks the storage about the file: a reservation gets a few of them.
      const [row] = await db
        .update(userModel)
        .set({ completeChecks: sql`${userModel.completeChecks} + 1` })
        .where(and(pendingRow, lt(userModel.completeChecks, MODEL_COMPLETE_CHECK_LIMIT)))
        .returning();
      if (!row) {
        const current = await findRow(user.id, id);
        if (current?.status === "ready") return { model: toCloudModel(current) };
        if (current?.status !== "pending") throw notFound();
        if (!holdsPlace(current, at)) return dropExpiredUpload(store, current, at);
        throw new ModelCompleteLimitError(
          { limit: MODEL_COMPLETE_CHECK_LIMIT, resetsAt: (releaseOf(current) ?? at).toISOString() },
          at,
        );
      }
      if (!holdsPlace(row, at)) return dropExpiredUpload(store, row, at);
      const stored = await store.stat(row.storageKey);
      if (!stored) throw new ModelUploadIncompleteError();
      if (stored.size !== row.sizeBytes) {
        await store.remove([row.storageKey]);
        // The row keeps its place: its instruction can still store a file, which the lazy cleanup
        // removes if the upload is never completed.
        throw new ModelSizeMismatchError({ expected: row.sizeBytes, actual: stored.size });
      }
      const [updated] = await db.update(userModel).set({ status: "ready", updatedAt: at }).where(pendingRow).returning();
      if (updated) return { model: toCloudModel(updated) };
      const concurrent = await findRow(user.id, id);
      if (concurrent?.status === "ready") return { model: toCloudModel(concurrent) };
      throw notFound();
    },

    async download(user, id) {
      const store = requireAccess(user);
      if (!isModelId(id)) throw notFound();
      const at = clock();
      const row = await findRow(user.id, id);
      if (!row || row.status !== "ready") throw notFound();
      const expiresAt = new Date(at.getTime() + config.downloadUrlTtlMs);
      const url = await store.createDownloadUrl(row.storageKey, expiresAt);
      const ticket = randomBytes(24).toString("base64url");
      const ticketExpiresAt = new Date(at.getTime() + config.downloadTicketTtlMs);
      const month = utcMonthStart(at);
      const resetsAt = nextUtcMonthStart(at);
      await db.transaction(async (tx) => {
        const size = row.sizeBytes;
        if ((await addModelUsage(tx, userUsageScope(user.id), "download_bytes", month, size, limits.userDownloadBytesPerMonth)) === null) {
          throw new ModelDownloadQuotaError({ scope: "user", limit: limits.userDownloadBytesPerMonth, resetsAt });
        }
        if ((await addModelUsage(tx, SITE_USAGE_SCOPE, "download_bytes", month, size, limits.siteDownloadBytesPerMonth)) === null) {
          throw new ModelDownloadQuotaError({ scope: "site", limit: limits.siteDownloadBytesPerMonth, resetsAt });
        }
        const updated = await tx
          .update(userModel)
          .set({ downloadTicket: ticket, downloadTicketExpiresAt: ticketExpiresAt })
          .where(and(ownRow(user.id, id), eq(userModel.status, "ready")))
          .returning({ id: userModel.id });
        // Deleted meanwhile: nothing is counted.
        if (updated.length === 0) throw notFound();
      });
      return {
        url,
        size: row.sizeBytes,
        name: row.name,
        format: row.format,
        expiresAt: expiresAt.toISOString(),
        fallbackUrl: `${modelApiPath(id)}/content?ticket=${ticket}`,
      };
    },

    async openFallback(user, id, ticket) {
      const store = requireAccess(user);
      const expired = new NotFoundError("This download link has expired or was already used. Download the model again.");
      if (!isModelId(id) || !TICKET_PATTERN.test(ticket)) throw expired;
      const [row] = await db
        .update(userModel)
        .set({ downloadTicket: null, downloadTicketExpiresAt: null })
        .where(
          and(
            ownRow(user.id, id),
            eq(userModel.status, "ready"),
            eq(userModel.downloadTicket, ticket),
            gt(userModel.downloadTicketExpiresAt, clock()),
          ),
        )
        .returning({ storageKey: userModel.storageKey });
      if (!row) throw expired;
      const object = await store.read(row.storageKey);
      if (!object) throw notFound();
      return object;
    },

    async remove(user, id) {
      // Not allowlist-gated: an account can always remove its own files.
      const store = requireStorage();
      if (!isModelId(id)) throw notFound();
      const row = await findRow(user.id, id);
      // Nothing to delete — also for another account's id, so nothing leaks — or deleted already.
      if (!row || row.status === "deleted") return;
      await store.remove([row.storageKey]);
      const at = clock();
      const live = and(ownRow(user.id, id), ne(userModel.status, "deleted"));
      // An upload instruction can't be revoked: while it may still store a file, the row stays,
      // hidden and counted, and the lazy cleanup removes that file later. Both statements decide
      // on the row as it is then, so a reservation made meanwhile is never dropped uncounted.
      const kept = await db
        .update(userModel)
        .set({ status: "deleted", downloadTicket: null, downloadTicketExpiresAt: null, updatedAt: at })
        .where(and(live, uploadStillPossible(at)))
        .returning({ id: userModel.id });
      if (kept.length === 0) {
        await db.delete(userModel).where(and(live, or(isNull(userModel.uploadExpiresAt), uploadOver(at))));
      }
    },
  };
}
