// App events on the same bus as the chain's: a payment signed, a project opened, a bell rung. They
// go out with NOTIFY, so every process and every open tab hears them; a screen that shows the thing
// refreshes. The devnet has no follower (its blocks come every second from a local indexer), so a
// small poller here publishes its tips, which is what refreshes account reads there.

import "server-only";
import { getDb, notifySql } from "../db";
import { CHANNEL, type LiveEvent } from "../live/bus";
import { availability, getChain } from "./chain";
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
  const tick = async () => {
    try {
      const chain = await getChain("devnet");
      const b = (await chain.provider.get("blocks/latest")) as { height: number; hash: string; time: number };
      if (b.height !== last) {
        last = b.height;
        const { db } = await getDb();
        await db.execute(notifySql(CHANNEL, { type: "tip", network: "devnet", height: b.height, hash: b.hash, time: b.time * 1000, status: "live", behind: 0 }));
      }
    } catch {
      // The devnet may be down or restarting; the next tick tries again.
    }
  };
  setInterval(() => void tick(), 2_000).unref();
  void tick();
}
