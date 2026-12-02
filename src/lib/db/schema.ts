import { sql } from "drizzle-orm";
import {
  bigint,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uuid,
  varchar,
} from "drizzle-orm/pg-core";

// Relative imports only: drizzle-kit loads this file outside Next.js (no `@/` alias).
import type { FigurePresetData } from "../mannequin/presets/figure-preset";
import type { SceneDocument } from "../scene/schema";
import { FIGURE_PRESET_NAME_MAX_LENGTH, WORKSPACE_NAME_MAX_LENGTH } from "../config";
import { user } from "./auth-schema";

/**
 * Database schema — source of truth for migrations (`npm run db:generate`, ARCHITECTURE §5).
 * Better Auth tables are generated into `auth-schema.ts` by `npm run auth:generate`; never
 * hand-edit their columns.
 */
export * from "./auth-schema";

/**
 * A saved scene owned by a user (ARCHITECTURE §5). Timestamps use millisecond precision
 * (`timestamptz(3)`) so that `updated_at` round-trips exactly through JavaScript `Date` and ISO
 * strings — it is the optimistic-concurrency token of `PATCH /api/workspaces/:id` (§6.4).
 */
export const workspace = pgTable(
  "workspace",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: varchar("name", { length: WORKSPACE_NAME_MAX_LENGTH }).notNull(),
    scene: jsonb("scene").$type<SceneDocument>().notNull(),
    sceneVersion: integer("scene_version").notNull(),
    thumbnail: text("thumbnail"),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (table) => [
    index("workspace_user_updated_idx").on(table.userId, table.updatedAt.desc()),
    check("workspace_name_not_blank", sql`char_length(btrim(${table.name})) > 0`),
  ],
);

export type WorkspaceRow = typeof workspace.$inferSelect;
export type NewWorkspaceRow = typeof workspace.$inferInsert;

/**
 * A personal figure preset ("My presets", PROJECT F15, ARCHITECTURE §5): a figure's body and
 * optionally its pose, owned by a user and reusable in any of their workspaces. `data` is the
 * normalized preset document (`figure-preset.ts`, at most 16 KB); `data_version` its `version`.
 * Same timestamp precision and per-user ordering as `workspace`.
 */
export const figurePreset = pgTable(
  "figure_preset",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: varchar("name", { length: FIGURE_PRESET_NAME_MAX_LENGTH }).notNull(),
    data: jsonb("data").$type<FigurePresetData>().notNull(),
    dataVersion: integer("data_version").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (table) => [
    index("figure_preset_user_updated_idx").on(table.userId, table.updatedAt.desc()),
    check("figure_preset_name_not_blank", sql`char_length(btrim(${table.name})) > 0`),
  ],
);

export type FigurePresetRow = typeof figurePreset.$inferSelect;
export type NewFigurePresetRow = typeof figurePreset.$inferInsert;

/**
 * Daily AI assistant usage counters (PROJECT F16, ARCHITECTURE §5, §9.13): one row per scope
 * (`user:<id>`, or `global` for the whole site), UTC day and kind (`chat` per request, `pose` per
 * photo reading). Incremented with a conditional upsert, so a limit holds under concurrency. No
 * foreign key: rows are tiny and pruned by day (`DELETE FROM ai_usage WHERE day < …`).
 */
export const aiUsage = pgTable(
  "ai_usage",
  {
    scope: text("scope").notNull(),
    day: date("day", { mode: "string" }).notNull(),
    kind: text("kind").notNull(),
    count: integer("count").notNull().default(0),
  },
  (table) => [
    primaryKey({ name: "ai_usage_pk", columns: [table.scope, table.day, table.kind] }),
    check("ai_usage_kind_valid", sql`${table.kind} in ('chat', 'pose')`),
  ],
);

export type AiUsageRow = typeof aiUsage.$inferSelect;

/**
 * Length of `user_model.name`: `MODEL_NAME_MAX_LENGTH` of `src/lib/scene/schema.ts`, which
 * drizzle-kit cannot load (it imports through the `@/` alias).
 */
const MODEL_NAME_COLUMN_LENGTH = 80;

/**
 * A model file in a user's private model library (ADR-073, ARCHITECTURE §5, §9.11), keyed by the
 * user and the file's SHA-256 (`id`). The bytes live in object storage at `storage_key`
 * (`models/<user id>/<id>.glb`, derived on the server only, never from client input).
 * `upload_expires_at` is the expiry of the latest upload instruction (kept on `ready` rows). A
 * `pending` row holds its place in the quotas until then plus a grace period and is cleaned up
 * lazily afterwards; a `ready` row can be downloaded; a `deleted` row is a model deleted while its
 * instruction could still store a file: hidden, it keeps counting until the same moment, and the
 * lazy cleanup then removes it and that file. `complete_checks` counts completes (storage checks)
 * of the current reservation. `download_ticket` is the single-use ticket of the latest download's
 * fallback stream.
 */
export const userModel = pgTable(
  "user_model",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    id: text("id").notNull(),
    name: varchar("name", { length: MODEL_NAME_COLUMN_LENGTH }).notNull(),
    format: text("format").$type<"vrm" | "glb">().notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    storageKey: text("storage_key").notNull(),
    status: text("status").$type<"pending" | "ready" | "deleted">().notNull(),
    uploadExpiresAt: timestamp("upload_expires_at", { withTimezone: true, precision: 3 }),
    completeChecks: integer("complete_checks").notNull().default(0),
    downloadTicket: text("download_ticket"),
    downloadTicketExpiresAt: timestamp("download_ticket_expires_at", { withTimezone: true, precision: 3 }),
    createdAt: timestamp("created_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true, precision: 3 }).notNull().defaultNow(),
  },
  (table) => [
    primaryKey({ name: "user_model_pk", columns: [table.userId, table.id] }),
    index("user_model_status_expiry_idx").on(table.status, table.uploadExpiresAt),
    check("user_model_id_sha256", sql`${table.id} ~ '^[0-9a-f]{64}$'`),
    check("user_model_format_valid", sql`${table.format} in ('vrm', 'glb')`),
    check("user_model_status_valid", sql`${table.status} in ('pending', 'ready', 'deleted')`),
    // Pending and deleted rows always expire, so the lazy cleanup always removes them.
    check("user_model_expiry_present", sql`${table.status} = 'ready' or ${table.uploadExpiresAt} is not null`),
    check("user_model_size_positive", sql`${table.sizeBytes} > 0`),
    check("user_model_name_not_blank", sql`char_length(btrim(${table.name})) > 0`),
  ],
);

export type UserModelRow = typeof userModel.$inferSelect;

/**
 * Monthly model library counters (ADR-073, ARCHITECTURE §5, §9.11): one row per scope (`user:<id>`
 * or `global` for the whole site), UTC month (its first day) and kind — `uploads` (new upload
 * reservations) or `download_bytes` (bytes of the downloads handed out). Like `ai_usage`,
 * increments are conditional upserts, so a limit holds under concurrency; no foreign key.
 * Manual prune: `DELETE FROM model_usage WHERE month < current_date - 62;`
 */
export const modelUsage = pgTable(
  "model_usage",
  {
    scope: text("scope").notNull(),
    month: date("month", { mode: "string" }).notNull(),
    kind: text("kind").$type<"uploads" | "download_bytes">().notNull(),
    amount: bigint("amount", { mode: "number" }).notNull().default(0),
  },
  (table) => [
    primaryKey({ name: "model_usage_pk", columns: [table.scope, table.month, table.kind] }),
    check("model_usage_kind_valid", sql`${table.kind} in ('uploads', 'download_bytes')`),
  ],
);

export type ModelUsageRow = typeof modelUsage.$inferSelect;
