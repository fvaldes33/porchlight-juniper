/**
 * The D1 database (`DB` in wrangler.jsonc) through Drizzle.
 *
 * Schema: app/db/schema.ts. Migrations: drizzle/, generated with
 * `bun run db:generate` and applied with wrangler (`bun run db:migrate:local`,
 * which `bun run dev` runs first, and `bun run deploy` for the live database).
 */
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";

import * as schema from "./schema";

export type Database = DrizzleD1Database<typeof schema>;

export function database(d1: D1Database): Database {
  return drizzle(d1, { schema });
}
