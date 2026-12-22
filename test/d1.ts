/**
 * A real local D1 for tests: wrangler's getPlatformProxy (Miniflare, in
 * memory), migrated with the same drizzle/ migrations production uses.
 *
 * One database per test run. `freshDb()` empties every table and hands
 * out a new handle, so each test starts clean and the per-database settings
 * cache (settings.server.ts) never carries over between tests.
 */
import { migrate } from "drizzle-orm/d1/migrator";
import { getPlatformProxy } from "wrangler";

import { database } from "../app/db/index.server";
import { networks, settings, stays } from "../app/db/schema";

type Proxy = Awaited<ReturnType<typeof getPlatformProxy<{ DB: D1Database }>>>;

let started: Promise<Proxy> | undefined;

async function start(): Promise<Proxy> {
  const proxy = await getPlatformProxy<{ DB: D1Database }>({ configPath: "test/wrangler.test.jsonc", persist: false, remoteBindings: false });
  await migrate(database(proxy.env.DB), { migrationsFolder: "drizzle" });
  return proxy;
}

// Every test file in the run shares this database, so it closes when the
// run ends, not after the first file.
process.once("beforeExit", async () => {
  const proxy = await started;
  await proxy?.dispose();
});

/** An empty, migrated database under a new handle. */
export async function freshDb(): Promise<D1Database> {
  started ??= start();
  const proxy = await started;
  const d1 = proxy.env.DB;
  const db = database(d1);
  await db.batch([db.delete(settings), db.delete(networks), db.delete(stays)]);
  const handle: D1Database = {
    prepare: (query) => d1.prepare(query),
    batch: (statements) => d1.batch(statements),
    exec: (query) => d1.exec(query),
    withSession: (constraint) => d1.withSession(constraint),
    dump: () => d1.dump(),
  };
  return handle;
}

/** A D1 whose every query fails, for the fail-closed tests. */
export const brokenDb = {
  prepare() {
    throw new Error("D1 is down");
  },
  batch() {
    throw new Error("D1 is down");
  },
} as unknown as D1Database;
