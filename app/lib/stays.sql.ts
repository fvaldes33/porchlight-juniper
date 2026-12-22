import { sql } from "drizzle-orm";
import { check, index, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * Stays: private guest links for invite mode (stays.server.ts). Nothing
 * secret is stored: the link is an HMAC of the id, made on demand.
 * Dates are calendar days (YYYY-MM-DD); timestamps are epoch milliseconds.
 */
export const stays = sqliteTable(
  "stays",
  {
    id: text("id").primaryKey(),
    label: text("label").notNull(),
    /** First night. */
    startsOn: text("starts_on").notNull(),
    /** Check-out day. */
    endsOn: text("ends_on").notNull(),
    createdAt: integer("created_at").notNull(),
    revokedAt: integer("revoked_at"),
  },
  (table) => [
    index("stays_starts_on_idx").on(table.startsOn),
    check("stays_dates_in_order", sql`${table.endsOn} >= ${table.startsOn}`),
  ],
);
