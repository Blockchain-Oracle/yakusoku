// App events on the same bus as the chain's: a payment signed, a project opened, a bell rung. They
// go out with NOTIFY, so every process and every open tab hears them; a screen that shows the thing
// refreshes. The devnet has no follower (its blocks come every second from a local indexer), so a
// small poller here publishes its tips, which is what refreshes account reads there.

import "server-only";
import { eq } from "drizzle-orm";
import { getDb, notifySql, type Db } from "../db";
import { projectAccess, payAgreements, schedulePlans, cards, voters, operations, actionFees, chainCursor, chainTxs, drips, invites, notifications, openings, payments, projects } from "../db/schema";
import { CHANNEL, type LiveEvent } from "../live/bus";
import { ChainError } from "yakusoku-off-chain/provider";
import { availability, forgetChain, getChain } from "./chain";
import { log } from "./log";

export async function publishApp(e: Omit<Extract<LiveEvent, { type: "app" }>, "type">): Promise<void> {
  try {
    const { db } = await getDb();
    await db.execute(notifySql(CHANNEL, { type: "app", ...e }));
  } catch (err) {
    log.warn(`[events] could not publish ${e.kind}: ${err instanceof Error ? err.message : err}`);
  }
}

const g = globalThis as unknown as { __ykDevnetTips?: boolean };

export function startDevnetTips(): void {
  if (g.__ykDevnetTips || !availability("devnet").open) return;
  g.__ykDevnetTips = true;
  let last = -1;
  let known = false;
  const tick = async () => {
    try {
      const chain = await getChain("devnet");
      const b = (await chain.provider.get("blocks/latest")) as { height: number; hash: string; time: number };
      if (b.height !== last) {
        const { db } = await getDb();
        // On start, and whenever the height goes back, check this is still the same chain.
        if (!known || b.height < last) {
          const first = (await chain.provider.get("blocks/1")) as { hash: string };
          const onChain = (hash: string) =>
            chain.provider.get(`txs/${hash}`).then(
              () => true,
              (e: unknown) => !(e instanceof ChainError && e.status === 404) && !/404|not found/i.test(String((e as Error)?.message ?? e)),
            );
          await sameDevnet(db, first.hash, b, onChain);
          known = true;
        }
        last = b.height;
        await db.execute(notifySql(CHANNEL, { type: "tip", network: "devnet", height: b.height, hash: b.hash, time: b.time * 1000, status: "live", behind: 0 }));
      }
    } catch {
      // The devnet may be down or restarting; the next tick tries again.
    }
  };
  setInterval(() => void tick(), 2_000).unref();
  void tick();
}

/**
 * Yaci's `up` starts a new devnet chain each time. The first block's hash names the chain: when it
 * changes, the accounts, payments and openings recorded for the old one point at nothing, so they go.
 */
async function sameDevnet(
  db: Db,
  firstHash: string,
  tip: { height: number; hash: string; time: number },
  onChain: (txHash: string) => Promise<boolean>,
): Promise<void> {
  const row = (await db.select().from(chainCursor).where(eq(chainCursor.network, "devnet")))[0];
  if (row?.hash === firstHash) return;
  // A new chain: the open session's slot clock and cached reads belong to the old one.
  if (row) forgetChain("devnet");
  // With no name kept yet (a database from before this check), ask the chain about one recorded seed.
  let stale = !!row;
  if (!row) {
    const one = (await db.select({ ref: projects.ref }).from(projects).where(eq(projects.network, "devnet")).limit(1))[0];
    const seed = one && JSON.stringify(one.ref).match(/[0-9a-f]{64}/)?.[0];
    stale = !!seed && !(await onChain(seed));
  }
  await db.transaction(async (tx) => {
    if (stale) for (const t of [projectAccess, payAgreements, schedulePlans, notifications, invites, payments, chainTxs, openings, projects, drips, actionFees, operations, cards, voters]) await tx.delete(t).where(eq(t.network, "devnet"));
    await tx
      .insert(chainCursor)
      .values({ network: "devnet", hash: firstHash, height: tip.height, slot: 0, time: tip.time, status: "live" })
      .onConflictDoUpdate({ target: chainCursor.network, set: { hash: firstHash, height: tip.height, time: tip.time, updatedAt: new Date() } });
  });
  if (stale) {
    log.warn("[devnet] a new devnet chain: cleared the accounts recorded for the old one");
    await db.execute(notifySql(CHANNEL, { type: "app", kind: "project", network: "devnet" }));
  }
}
