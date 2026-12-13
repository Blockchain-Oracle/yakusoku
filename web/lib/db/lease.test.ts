// Leader election on a real Postgres: the follower lock must stop counting the moment its session dies,
// or two containers follow and write at once. Runs only with TEST_DATABASE_URL (a throwaway database).
import { afterAll, describe, expect, it } from "vitest";

const url = process.env.TEST_DATABASE_URL;

if (!url) console.info("skipped: the Postgres lock test needs TEST_DATABASE_URL, a throwaway Postgres database it may write to.");
describe.skipIf(!url)("holdLock on Postgres", () => {
  const handles: Array<{ close(): Promise<void> }> = [];
  afterAll(async () => {
    for (const h of handles) await h.close();
  });

  it("gives the lock to one process, notices when its session dies, then lets the other take it", async () => {
    const { openPostgres } = await import("./index");
    const a = await openPostgres(url!);
    const b = await openPostgres(url!);
    handles.push(a, b);
    const name = `yk_lease_test_${Date.now()}`;

    const leaseA = await a.holdLock(name);
    expect(leaseA).not.toBeNull();
    expect(await b.holdLock(name)).toBeNull();
    expect(await leaseA!.held()).toBe(true);

    // What a database restart does to the leader: its session is gone, and its lock with it.
    await b.db.execute(
      (await import("drizzle-orm")).sql`select pg_terminate_backend(pid) from pg_locks where locktype = 'advisory' and granted and pid <> pg_backend_pid()`,
    );
    expect(await leaseA!.held()).toBe(false);

    const leaseB = await b.holdLock(name);
    expect(leaseB).not.toBeNull();
    expect(await leaseB!.held()).toBe(true);
    await leaseB!.release();
    await leaseA!.release();
  }, 30_000);
});
