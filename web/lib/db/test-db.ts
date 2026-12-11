// An in-memory database with the real migrations, for focused tests of core logic.
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema";
import type { Db } from "./index";

export async function testDb(): Promise<{ db: Db; close: () => Promise<void> }> {
  const pg = new PGlite();
  const db = drizzle(pg, { schema });
  await migrate(db, { migrationsFolder: path.join(import.meta.dirname, "..", "..", "drizzle") });
  return { db: db as unknown as Db, close: () => pg.close() };
}
