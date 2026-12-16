import type { Database } from "@/lib/types";
import { ensureDirectoryShape } from "@/lib/services/memberships";
import { forgetSnapshot, loadDatabase, syncDatabase, transact } from "./postgres";

/**
 * Application data store backed by PostgreSQL, safe to run on several servers at once.
 *
 * Services read through getDb() and change data through mutate(). Each server keeps a working copy of the operational
 * tables; getDb() first pulls the rows other servers changed (data_changes feed), at most once per SYNC_MS. mutate()
 * takes a database-wide write lock, syncs, applies the change and writes only the rows that changed, in one transaction,
 * so two servers can never overwrite each other. If a save fails, the working copy is discarded and reloaded.
 *
 * Audit, verification, email and webhook-delivery logs are not held in memory: see logs.ts.
 * The schema and seed data are owned by db/postgres/*.sql (npm run db:migrate).
 */

/** How stale a read may be with respect to changes made by other servers. */
const SYNC_MS = Math.max(0, Number(process.env.AIVEERA_SYNC_MS ?? 100));
/** The change feed is kept for a day; a server idle for longer reloads everything. */
const RELOAD_AFTER_MS = 12 * 3600_000;

const state = globalThis as typeof globalThis & {
  __aiveeraDb?: Database | null;
  __aiveeraQueue?: Promise<unknown>;
  __aiveeraSyncedAt?: number;
  __aiveeraSync?: Promise<Database> | null;
};

function enqueue<T>(task: () => Promise<T>): Promise<T> {
  const previous = state.__aiveeraQueue ?? Promise.resolve();
  const run = previous.then(task, task);
  state.__aiveeraQueue = run.then(() => undefined, () => undefined);
  return run;
}

async function load(): Promise<Database> {
  const db = await loadDatabase();
  ensureDirectoryShape(db);
  state.__aiveeraDb = db;
  state.__aiveeraSyncedAt = Date.now();
  return db;
}

async function current(): Promise<Database> {
  const idle = Date.now() - (state.__aiveeraSyncedAt ?? 0);
  return state.__aiveeraDb && idle < RELOAD_AFTER_MS ? state.__aiveeraDb : load();
}

/** Read access to the current data. */
export function getDb(): Promise<Database> {
  const db = state.__aiveeraDb;
  if (db && Date.now() - (state.__aiveeraSyncedAt ?? 0) < SYNC_MS) return Promise.resolve(db);
  // concurrent readers share one sync; it runs in the mutation queue so it never sees a half-applied change
  return (state.__aiveeraSync ??= enqueue(async () => {
    try {
      const before = state.__aiveeraDb;
      const working = await current();
      if (before === working) await syncDatabase(working);
      state.__aiveeraSyncedAt = Date.now();
      return working;
    } catch (error) {
      invalidateDb();
      throw error;
    } finally {
      state.__aiveeraSync = null;
    }
  }));
}

/** Applies a change and persists it atomically. Throws (and rolls back) if the change cannot be saved. */
export function mutate<T>(fn: (db: Database) => T): Promise<T> {
  return enqueue(async () => {
    const db = await current();
    try {
      const result = await transact(db, fn);
      state.__aiveeraSyncedAt = Date.now();
      return result;
    } catch (error) {
      // the working copy may now hold changes that were not committed — discard it
      invalidateDb();
      throw error;
    }
  });
}

/** Drops the working copy so the next access reloads from PostgreSQL (e.g. after `npm run db:reset`). */
export function invalidateDb() {
  state.__aiveeraDb = null;
  forgetSnapshot();
}
