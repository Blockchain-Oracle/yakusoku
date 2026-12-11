// The database: PGlite in ./.data when DATABASE_URL is unset (a judge's machine), postgres.js when
// it is set (Coolify). One schema, one migrations folder. Everything lives on globalThis because
// Next can evaluate a module more than once; nothing opens at import time (build workers import it).

import { mkdirSync, existsSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import path from "node:path";
import type { PgDatabase, PgQueryResultHKT } from "drizzle-orm/pg-core";
import { sql, type SQL } from "drizzle-orm";
import * as schema from "./schema";
import { getConfig } from "../server/config";

export type Db = PgDatabase<PgQueryResultHKT, typeof schema>;

export type DbHandle = {
  driver: "pglite" | "postgres";
  db: Db;
  /** Subscribe to a NOTIFY channel; returns an unsubscribe function. */
  listen(channel: string, onPayload: (payload: string) => void): Promise<() => Promise<void>>;
  /** Run fn while holding a session-level advisory lock (Postgres); PGlite is single-process. */
  withLock<T>(name: string, fn: () => Promise<T>): Promise<T>;
  /** Try to hold a lock for as long as the process lives; true if this process now holds it. */
  tryHoldLock(name: string): Promise<boolean>;
  close(): Promise<void>;
};

const g = globalThis as unknown as { __ykDb?: Promise<DbHandle> };

/** Rows from db.execute, whichever driver ran it (PGlite returns {rows}, postgres.js an array). */
export function rowsOf<T>(result: unknown): T[] {
  if (Array.isArray(result)) return result as T[];
  const r = result as { rows?: T[] };
  return r.rows ?? [];
}

export async function execRows<T>(db: Db, query: SQL): Promise<T[]> {
  return rowsOf<T>(await db.execute(query));
}

const MIGRATIONS = () => path.join(/*turbopackIgnore: true*/ process.cwd(), "drizzle");

export function getDb(): Promise<DbHandle> {
  if (!g.__ykDb) {
    g.__ykDb = open().catch((e) => {
      g.__ykDb = undefined;
      throw e;
    });
  }
  return g.__ykDb;
}

async function open(): Promise<DbHandle> {
  const cfg = getConfig();
  return cfg.databaseUrl ? openPostgres(cfg.databaseUrl) : openPglite(cfg.dataDir);
}

// ---- PGlite: one process only, guarded by a lock file ----------------------------------------

function holdDataLock(dataDir: string) {
  const lockFile = path.join(/*turbopackIgnore: true*/ dataDir, "pg.lock");
  if (existsSync(lockFile)) {
    try {
      const { pid, beat } = JSON.parse(readFileSync(lockFile, "utf8")) as { pid: number; beat: number };
      let alive = false;
      try {
        process.kill(pid, 0);
        alive = pid !== process.pid;
      } catch {}
      if (alive && Date.now() - beat < 30_000) {
        throw new Error(
          `Another Yakusoku process (pid ${pid}) is using ${dataDir}. The embedded database allows one process; stop the other one first.`,
        );
      }
    } catch (e) {
      if (e instanceof Error && e.message.startsWith("Another Yakusoku")) throw e;
    }
  }
  const beat = () => writeFileSync(lockFile, JSON.stringify({ pid: process.pid, beat: Date.now() }));
  beat();
  setInterval(beat, 10_000).unref();
  const release = () => {
    try {
      const { pid } = JSON.parse(readFileSync(lockFile, "utf8")) as { pid: number };
      if (pid === process.pid) rmSync(lockFile);
    } catch {}
  };
  process.once("exit", release);
}

async function openPglite(dataDir: string): Promise<DbHandle> {
  // PGlite's NodeFS uses a non-recursive mkdir: create the parent first.
  mkdirSync(path.join(/*turbopackIgnore: true*/ dataDir, "pg"), { recursive: true });
  holdDataLock(dataDir);
  const { PGlite } = await import("@electric-sql/pglite");
  const { drizzle } = await import("drizzle-orm/pglite");
  const { migrate } = await import("drizzle-orm/pglite/migrator");
  const pg = new PGlite(path.join(/*turbopackIgnore: true*/ dataDir, "pg"));
  await pg.waitReady;
  const db = drizzle(pg, { schema }) as unknown as Db;
  await migrate(drizzle(pg, { schema }), { migrationsFolder: MIGRATIONS() });
  return {
    driver: "pglite",
    db,
    async listen(channel, onPayload) {
      return pg.listen(channel, onPayload);
    },
    async withLock(_name, fn) {
      return fn();
    },
    async tryHoldLock() {
      return true;
    },
    async close() {
      await pg.close();
    },
  };
}

// ---- Postgres (hosted) ------------------------------------------------------------------------

async function openPostgres(url: string): Promise<DbHandle> {
  const { default: postgres } = await import("postgres");
  const { drizzle } = await import("drizzle-orm/postgres-js");
  const { migrate } = await import("drizzle-orm/postgres-js/migrator");
  const client = postgres(url, { max: 10, onnotice: () => {} });
  const db = drizzle(client, { schema }) as unknown as Db;
  const held: Array<{ release: () => void }> = [];

  const handle: DbHandle = {
    driver: "postgres",
    db,
    async listen(channel, onPayload) {
      const sub = await client.listen(channel, onPayload);
      return async () => {
        await sub.unlisten();
      };
    },
    async withLock(name, fn) {
      // Two containers can overlap during a deploy; only one migrates at a time.
      const conn = await client.reserve();
      try {
        await conn`select pg_advisory_lock(hashtext(${name}))`;
        return await fn();
      } finally {
        await conn`select pg_advisory_unlock(hashtext(${name}))`.catch(() => {});
        conn.release();
      }
    },
    async tryHoldLock(name) {
      const conn = await client.reserve();
      const [row] = await conn<{ ok: boolean }[]>`select pg_try_advisory_lock(hashtext(${name})) as ok`;
      if (row?.ok) {
        // Keep the session (and so the lock) for the life of the process.
        held.push(conn);
        return true;
      }
      conn.release();
      return false;
    },
    async close() {
      for (const c of held) c.release();
      await client.end({ timeout: 5 });
    },
  };
  await handle.withLock("yk_migrate", () => migrate(db as never, { migrationsFolder: MIGRATIONS() }));
  return handle;
}

/** `select pg_notify(channel, payload)`, inside whatever transaction `db` is. */
export function notifySql(channel: string, payload: unknown): SQL {
  return sql`select pg_notify(${channel}, ${JSON.stringify(payload)})`;
}
