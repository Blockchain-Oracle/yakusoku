import { afterEach, describe, expect, it } from "vitest";
import { asc, eq } from "drizzle-orm";
import { ChainError, type BlockHeader } from "yakusoku-off-chain/provider";
import { followOnce, pruneBlocks, type FollowClient, type FollowMemo } from "./index";
import { blocks, chainCursor } from "../db/schema";
import { testDb } from "../db/test-db";
import type { Db } from "../db";

// A chain we can grow and fork. Hashes name their branch, so a fork is easy to see in a failure.
class FakeChain implements FollowClient {
  list: BlockHeader[] = [];
  constructor(length: number, branch = "a") {
    for (let h = 1; h <= length; h++) this.push(branch);
  }
  push(branch = "a") {
    const height = this.list.length + 1;
    const prev = this.list[this.list.length - 1];
    this.list.push({ hash: `${branch}${height}`, height, slot: height * 20, time: 1_700_000_000 + height * 20, epoch: 1, tx_count: 0, previous_block: prev?.hash ?? null });
  }
  /** Drop the last `depth` blocks and grow `grow` blocks on a new branch. */
  fork(depth: number, grow: number, branch: string) {
    this.list = this.list.slice(0, this.list.length - depth);
    for (let i = 0; i < grow; i++) this.push(branch);
  }
  async latestBlock() {
    return this.list[this.list.length - 1];
  }
  async block(hashOrHeight: string | number) {
    const b = typeof hashOrHeight === "number" ? this.list[hashOrHeight - 1] : this.list.find((x) => x.hash === hashOrHeight);
    if (!b) throw new ChainError("404 on GET /blocks", 404, "/blocks", false);
    return b;
  }
  async nextBlocks(hash: string, count = 100) {
    const i = this.list.findIndex((x) => x.hash === hash);
    if (i < 0) throw new ChainError("404 on GET /blocks/next", 404, "/blocks/next", false);
    return this.list.slice(i + 1, i + 1 + count);
  }
}

let close: (() => Promise<void>) | undefined;
afterEach(async () => {
  await close?.();
});

async function setup() {
  const t = await testDb();
  close = t.close;
  return t.db;
}
const memo = (): FollowMemo => ({ chainTip: null, tipCheckedAt: 0 });
const cursorOf = async (db: Db) => (await db.select().from(chainCursor).where(eq(chainCursor.network, "preprod")))[0];
const hashes = async (db: Db) => (await db.select().from(blocks).orderBy(asc(blocks.height))).map((b) => b.hash);

describe("followOnce", () => {
  it("starts a fresh database at the chain's tip, then follows new blocks", async () => {
    const db = await setup();
    const chain = new FakeChain(10);
    const m = memo();
    await followOnce(db, "preprod", chain, m);
    expect((await cursorOf(db)).hash).toBe("a10");
    chain.push();
    chain.push();
    expect(await followOnce(db, "preprod", chain, m)).toBe(2);
    expect((await cursorOf(db)).height).toBe(12);
    expect(await hashes(db)).toEqual(["a10", "a11", "a12"]);
  });

  it("rolls back to the last shared block when our tip leaves the chain, then follows the new branch", async () => {
    const db = await setup();
    const chain = new FakeChain(5);
    const m = memo();
    await followOnce(db, "preprod", chain, m); // a5
    chain.push();
    chain.push();
    chain.push();
    await followOnce(db, "preprod", chain, m); // a6..a8
    chain.fork(2, 3, "b"); // a7, a8 gone; b7, b8, b9
    expect(await followOnce(db, "preprod", chain, m)).toBe(0); // rollback step
    expect((await cursorOf(db)).hash).toBe("a6");
    expect(await hashes(db)).toEqual(["a5", "a6"]);
    await followOnce(db, "preprod", chain, m);
    expect((await cursorOf(db)).hash).toBe("b9");
    expect(await hashes(db)).toEqual(["a5", "a6", "b7", "b8", "b9"]);
  });

  it("rolls back when the next block does not build on our tip", async () => {
    const db = await setup();
    const chain = new FakeChain(5);
    const m = memo();
    await followOnce(db, "preprod", chain, m); // a5
    chain.push();
    await followOnce(db, "preprod", chain, m); // a6
    // A provider that answers "next" by height even for a hash it has dropped.
    chain.fork(1, 2, "c"); // c6, c7
    const byHeight: FollowClient = {
      latestBlock: () => chain.latestBlock(),
      block: (x) => chain.block(x),
      nextBlocks: async (hash) => (hash === "a6" ? chain.list.slice(6) : chain.nextBlocks(hash)),
    };
    await followOnce(db, "preprod", byHeight, m);
    expect((await cursorOf(db)).hash).toBe("a5");
    await followOnce(db, "preprod", byHeight, m);
    expect(await hashes(db)).toEqual(["a5", "c6", "c7"]);
  });

  it("starts again from the tip when the fork is deeper than anything stored", async () => {
    const db = await setup();
    const chain = new FakeChain(5);
    const m = memo();
    await followOnce(db, "preprod", chain, m); // a5 only
    chain.fork(3, 4, "d"); // a3 shared, d3..d6... (a3 itself is replaced too)
    await followOnce(db, "preprod", chain, m);
    expect((await cursorOf(db)).hash).toBe(chain.list[chain.list.length - 1].hash);
    expect(await hashes(db)).toEqual([chain.list[chain.list.length - 1].hash]);
  });

  it("marks itself catching up while far behind, and live once caught up", async () => {
    const db = await setup();
    const chain = new FakeChain(1);
    const m = memo();
    await followOnce(db, "preprod", chain, m);
    for (let i = 0; i < 250; i++) chain.push();
    m.tipCheckedAt = 0; // force a fresh look at the tip
    expect(await followOnce(db, "preprod", chain, m)).toBe(100);
    expect((await cursorOf(db)).status).toBe("catching_up");
    await followOnce(db, "preprod", chain, m);
    await followOnce(db, "preprod", chain, m);
    expect((await cursorOf(db)).status).toBe("live");
    expect((await cursorOf(db)).height).toBe(251);
  });
});

describe("pruneBlocks", () => {
  it("keeps the last 2160 blocks, which can still roll back", async () => {
    const db = await setup();
    const chain = new FakeChain(1);
    const m = memo();
    await followOnce(db, "preprod", chain, m);
    for (let i = 0; i < 2300; i++) chain.push();
    while ((await followOnce(db, "preprod", chain, m)) === 100);
    expect(await pruneBlocks(db)).toBe(2301 - 2160);
    expect((await hashes(db)).length).toBe(2160);
  });
});
