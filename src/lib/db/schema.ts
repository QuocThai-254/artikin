import { sql } from "drizzle-orm";
import {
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
