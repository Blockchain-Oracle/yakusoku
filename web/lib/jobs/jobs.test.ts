import { afterEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { claimJob } from "./index";
import { jobs } from "../db/schema";
import { testDb } from "../db/test-db";

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
});

describe("claimJob", () => {
  it("claims a due job once, and again only after its lease runs out (the worker died)", async () => {
    const t = await testDb();
    close = t.close;
    await t.db.insert(jobs).values({ kind: "x", key: "k1" });
    const first = await claimJob(t.db, "w1");
    expect(first?.attempts).toBe(1);
    expect(await claimJob(t.db, "w2")).toBeNull(); // leased to w1
    await t.db.execute(sql`update jobs set locked_until = now() - interval '1 second'`);
    const again = await claimJob(t.db, "w2");
    expect(again?.id).toBe(first?.id);
    expect(again?.attempts).toBe(2);
  });

  it("never claims a job that is not due, done, or failed for good", async () => {
    const t = await testDb();
    close = t.close;
    await t.db.insert(jobs).values([
      { kind: "later", runAt: new Date(Date.now() + 60_000) },
      { kind: "done", doneAt: new Date() },
      { kind: "failed", failedAt: new Date() },
    ]);
    expect(await claimJob(t.db, "w1")).toBeNull();
  });

  it("enqueuing the same key twice makes one job", async () => {
    const t = await testDb();
    close = t.close;
    await t.db.insert(jobs).values({ kind: "x", key: "same" }).onConflictDoNothing();
    await t.db.insert(jobs).values({ kind: "x", key: "same" }).onConflictDoNothing();
    expect((await t.db.select().from(jobs)).length).toBe(1);
  });
});
