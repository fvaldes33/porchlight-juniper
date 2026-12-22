import { sql } from "drizzle-orm";
import { check, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

import { ACCESS_MODES } from "./settings-form";

/**
 * The site's settings: exactly one row (id = 1), edited in /admin (setup
 * wizard and Settings). See settings.server.ts for what each column means
 * and what deliberately stays a Worker secret instead.
 *
 * The caregiver PIN is stored as PBKDF2-SHA256: hash, salt and iteration
 * count are all set or all null (no PIN).
 */
export const settings = sqliteTable(
  "settings",
  {
    id: integer("id").primaryKey(),
    setupComplete: integer("setup_complete", { mode: "boolean" }).notNull().default(false),
    accessMode: text("access_mode", { enum: ACCESS_MODES }).notNull().default("network"),
    caregiverEnabled: integer("caregiver_enabled", { mode: "boolean" }).notNull().default(false),
    caregiverPinHash: text("caregiver_pin_hash"),
    caregiverPinSalt: text("caregiver_pin_salt"),
    caregiverPinIterations: integer("caregiver_pin_iterations"),
    assistantEnabled: integer("assistant_enabled", { mode: "boolean" }).notNull().default(true),
    /** One of ASSISTANT_MODELS; null means the default. */
    assistantModel: text("assistant_model"),
    updatedAt: integer("updated_at").notNull(),
  },
  (table) => [
    check("settings_single_row", sql`${table.id} = 1`),
    check("settings_access_mode", sql`${table.accessMode} IN ('network', 'invite', 'public')`),
    check(
      "settings_caregiver_pin_complete",
      sql`(${table.caregiverPinHash} IS NULL) = (${table.caregiverPinSalt} IS NULL) AND (${table.caregiverPinHash} IS NULL) = (${table.caregiverPinIterations} IS NULL)`,
    ),
  ],
);

/**
 * Home networks: in `network` and `invite` mode, requests from these
 * addresses or ranges open the guide. `entry` is canonical (app/lib/ip.ts
 * `normalizeEntry`), so the same network can't be added twice.
 */
export const networks = sqliteTable("networks", {
  id: text("id").primaryKey(),
  label: text("label").notNull(),
  entry: text("entry").notNull().unique(),
  createdAt: integer("created_at").notNull(),
});
