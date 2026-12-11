// The block follower: one per configured network, inside the `next start` process.
//
// It follows blocks, not addresses: `/blocks/{tip}/next?count=100` is one call whatever the number of
// accounts, so it fits Demeter's free port (research: about 7,500 calls a day). S00 stores block
// headers only, to drive the live counter and to detect rollbacks; S01 adds `/blocks/{hash}/txs/cbor`
// for blocks with transactions, decoded locally and matched against our scripts.
//
// Each block is written in one transaction with the cursor and a NOTIFY, so the database, the cursor
// and the live event never disagree. On Postgres only the process holding the follower's advisory
// lock follows (two containers overlap during a deploy).

import { and, desc, eq, gt, lte } from "drizzle-orm";
import { ChainClient, ChainError, type BlockHeader } from "yakusoku-off-chain/provider";
import { getDb, notifySql, type Db, type Lease } from "../db";
import { blocks, chainCursor } from "../db/schema";
import { CHANNEL, type LiveEvent } from "../live/bus";
import { getConfig, secretValues, type NetworkName } from "../server/config";
import { log } from "../server/log";

const K = 2160; // Cardano's security parameter: blocks deeper than this never roll back.

type State = { status: string; lastError: string | null; refusals: number; leader: boolean };
const g = globalThis as unknown as { __ykFollowers?: Map<NetworkName, State> };
export function followerStates(): Map<NetworkName, State> {
  if (!g.__ykFollowers) g.__ykFollowers = new Map();
  return g.__ykFollowers;
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export function startFollowers(): void {
  const cfg = getConfig();
  for (const n of Object.values(cfg.networks)) {
    if (!n.enabled) continue;
    if (followerStates().has(n.name)) continue; // already running in this process
    const client = ChainClient.demeter(n.name, n.key, { ratePerSecond: 1, burst: 5 });
    followerStates().set(n.name, { status: "starting", lastError: null, refusals: 0, leader: false });
    void run(n.name, client).catch((e) => log.error(`[follower ${n.name}] stopped`, e));
  }
}

/** The part of a chain client the follower uses (a fake in tests). */
export type FollowClient = Pick<ChainClient, "latestBlock" | "block" | "nextBlocks">;

export type FollowMemo = { chainTip: number | null; tipCheckedAt: number };

/**
 * One step: read up to 100 blocks after our cursor and store them, or roll back if our cursor left
 * the chain. Returns how many blocks it stored (100 means more are waiting).
 */
export async function followOnce(db: Db, network: string, client: FollowClient, memo: FollowMemo): Promise<number> {
  const cursor = (await db.select().from(chainCursor).where(eq(chainCursor.network, network)))[0];
  if (!cursor) {
    // A fresh database starts at the chain's tip (S00 has no accounts to rebuild).
    const tip = await client.latestBlock();
    memo.chainTip = tip.height;
    memo.tipCheckedAt = Date.now();
    await writeBlocks(db, network, [tip], tip.height, "live");
    return 1;
  }
  // Know the chain's tip now and then, to say how far behind we are.
  if (memo.chainTip === null || Date.now() - memo.tipCheckedAt > 60_000) {
    memo.chainTip = (await client.latestBlock()).height;
    memo.tipCheckedAt = Date.now();
  }
  let next: BlockHeader[];
  try {
    next = await client.nextBlocks(cursor.hash, 100);
  } catch (e) {
    if (e instanceof ChainError && (e.status === 404 || e.status === 400)) {
      // Our tip is no longer on the chain: roll back to where we agree.
      await rollback(db, network, client);
      return 0;
    }
    throw e;
  }
  if (next.length && next[0].previous_block !== cursor.hash) {
    await rollback(db, network, client);
    return 0;
  }
  if (!next.length) {
    if (cursor.status !== "live" && (memo.chainTip ?? 0) <= cursor.height) {
      await db.update(chainCursor).set({ status: "live", chainTip: cursor.height, updatedAt: new Date() }).where(eq(chainCursor.network, network));
    }
    return 0;
  }
  const last = next[next.length - 1];
  memo.chainTip = Math.max(memo.chainTip ?? 0, last.height);
  const status = memo.chainTip - last.height > 2 ? "catching_up" : "live";
  await writeBlocks(db, network, next, memo.chainTip, status);
  return next.length;
}

async function run(network: NetworkName, client: ChainClient) {
  const state = followerStates().get(network)!;
  const h = await getDb();
  for (;;) {
    // Leadership: wait until this process may follow this network.
    let lease: Lease | null = null;
    while (!lease) {
      try {
        lease = await h.holdLock(`yk_follower_${network}`);
        if (!lease) state.status = "standby";
      } catch (e) {
        state.status = "degraded";
        state.lastError = describeFailure(e);
      }
      if (!lease) await sleep(10_000);
    }
    state.leader = true;
    state.status = "starting"; // until the first page lands; the stored cursor's status shows meanwhile
    state.lastError = null;
    log.info(`[follower ${network}] following (this process holds the follower lock)`);
    await lead(network, client, lease, state, h.db);
    // Lost the lock: another process may be following now. Stand by and try again.
    state.leader = false;
    state.status = "standby";
    await lease.release();
    log.warn(`[follower ${network}] lost the follower lock; standing by`);
  }
}

/** Follow while the lease is ours; returns as soon as it isn't. */
async function lead(network: NetworkName, client: ChainClient, lease: Lease, state: State, db: Db) {
  const memo: FollowMemo = { chainTip: null, tipCheckedAt: 0 };
  for (;;) {
    if (!(await lease.held())) return;
    try {
      const stored = await followOnce(db, network, client, memo);
      const cursor = (await db.select().from(chainCursor).where(eq(chainCursor.network, network)))[0];
      state.status = cursor?.status ?? "starting";
      state.lastError = null;
      state.refusals = client.http.refusals;
      // A full page means more are waiting: go again at once (the token bucket paces it).
      if (stored < 100) await sleep(getConfig().pollMs);
    } catch (e) {
      const msg = describeFailure(e);
      state.status = "degraded";
      state.lastError = msg;
      state.refusals = client.http.refusals;
      log.warn(`[follower ${network}] ${msg} (${scrubAll(e instanceof Error ? e.message : String(e))})`);
      await db
        .update(chainCursor)
        .set({ status: "degraded", lastError: msg, updatedAt: new Date() })
        .where(eq(chainCursor.network, network))
        .catch(() => {});
      const ev: LiveEvent = { type: "status", network, status: "degraded", error: msg };
      await db.execute(notifySql(CHANNEL, ev)).catch(() => {});
      await sleep(30_000);
    }
  }
}

/** One plain sentence for the page and health; the raw error goes to the log. */
function describeFailure(e: unknown): string {
  if (e instanceof ChainError) {
    if (e.status === 401 || e.status === 403) return `Demeter refused the key (HTTP ${e.status}). Check DEMETER_API_KEY: it must be the network's port key.`;
    if (e.status === 429) return "Demeter is rate-limiting this key. Retrying shortly.";
    if (e.status === 0) return "Can't reach Demeter right now. Retrying shortly.";
    if (e.status >= 500) return `Demeter answered ${e.status}. Retrying shortly.`;
  }
  // Drizzle wraps a failed query as "Failed query: <sql>"; the reason is in its cause.
  if (e instanceof Error && e.message.startsWith("Failed query")) return "Can't reach the database right now. Retrying shortly.";
  return scrubAll(e instanceof Error ? e.message : String(e));
}

function scrubAll(text: string) {
  let out = text;
  for (const s of secretValues()) if (s.length >= 6) out = out.split(s).join("•••");
  return out;
}

async function writeBlocks(db: Db, network: string, list: BlockHeader[], chainTip: number, status: string) {
  const last = list[list.length - 1];
  await db.transaction(async (tx) => {
    await tx
      .insert(blocks)
      .values(
        list.map((b) => ({
          network,
          hash: b.hash,
          height: b.height,
          slot: b.slot,
          time: b.time,
          previousHash: b.previous_block,
          txCount: b.tx_count,
        })),
      )
      .onConflictDoNothing();
    const row = {
      hash: last.hash,
      height: last.height,
      slot: last.slot,
      time: last.time,
      chainTip,
      status,
      lastError: null,
      updatedAt: new Date(),
    };
    await tx
      .insert(chainCursor)
      .values({ network, ...row })
      .onConflictDoUpdate({ target: chainCursor.network, set: row });
    const ev: LiveEvent = {
      type: "tip",
      network,
      height: last.height,
      hash: last.hash,
      time: last.time,
      status,
      behind: Math.max(0, chainTip - last.height),
    };
    await tx.execute(notifySql(CHANNEL, ev));
  });
}

/** Walk back through our stored blocks until the chain agrees, then move the cursor there. */
async function rollback(db: Db, network: string, client: FollowClient) {
  const ours = await db
    .select()
    .from(blocks)
    .where(eq(blocks.network, network))
    .orderBy(desc(blocks.height))
    .limit(K);
  let agree: (typeof ours)[number] | undefined;
  for (const b of ours) {
    const onChain = await client.block(b.height).catch((e) => {
      if (e instanceof ChainError && e.status === 404) return null;
      throw e;
    });
    if (onChain && onChain.hash === b.hash) {
      agree = b;
      break;
    }
  }
  if (!agree) {
    // Deeper than we keep: start again from the chain's tip.
    const tip = await client.latestBlock();
    await db.transaction(async (tx) => {
      await tx.delete(blocks).where(eq(blocks.network, network));
      await tx.delete(chainCursor).where(eq(chainCursor.network, network));
    });
    await writeBlocks(db, network, [tip], tip.height, "live");
    log.warn(`[follower ${network}] rollback deeper than stored blocks; restarted at ${tip.height}`);
    return;
  }
  await db.transaction(async (tx) => {
    await tx.delete(blocks).where(and(eq(blocks.network, network), gt(blocks.height, agree.height)));
    await tx
      .update(chainCursor)
      .set({ hash: agree.hash, height: agree.height, slot: agree.slot, time: agree.time, updatedAt: new Date() })
      .where(eq(chainCursor.network, network));
    const ev: LiveEvent = { type: "rollback", network, toHeight: agree.height };
    await tx.execute(notifySql(CHANNEL, ev));
  });
  log.warn(`[follower ${network}] rolled back to ${agree.height}`);
}

/** Drop blocks deeper than K below the cursor: they can never roll back. Used by the prune job. */
export async function pruneBlocks(db: Db): Promise<number> {
  const cursors = await db.select().from(chainCursor);
  let removed = 0;
  for (const c of cursors) {
    const res = await db
      .delete(blocks)
      .where(and(eq(blocks.network, c.network), lte(blocks.height, c.height - K)))
      .returning({ hash: blocks.hash });
    removed += res.length;
  }
  return removed;
}
