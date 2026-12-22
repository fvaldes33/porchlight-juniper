import { defineConfig } from "drizzle-kit";

/** `bun run db:generate` writes a migration to drizzle/ from app/db/schema.ts. */
export default defineConfig({
  dialect: "sqlite",
  schema: "./app/db/schema.ts",
  out: "./drizzle",
});
