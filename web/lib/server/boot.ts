// Start-up, called once from instrumentation.ts in the Node runtime (PLAN, Web > Start-up):
//   1. ./.data   2. the database (PGlite or Postgres)   3. migrations   4. one follower per network
//   5. the job loop.   (6. Telegram polling arrives in S05.)
// The database and migrations are fatal: say why in one line and exit, so a judge sees the reason
// and Coolify restarts the container. The follower and jobs are not: they report through health.

import { mkdirSync } from "node:fs";
import { getConfig } from "./config";
import { getSecrets } from "./secrets";
import { log } from "./log";
import { getDb } from "../db";
import { startFollowers, pruneBlocks } from "../follower";
import { defineJob, enqueue, startJobLoop } from "../jobs";

const g = globalThis as unknown as { __ykBoot?: { startedAt: number; ready: boolean; fatal: string | null } };

export function bootState() {
  return g.__ykBoot ?? { startedAt: 0, ready: false, fatal: null };
}

function pruneKey(at: Date) {
  return `blocks.prune:${Math.floor(at.getTime() / 600_000)}`;
}

export async function boot(): Promise<void> {
  if (g.__ykBoot) return;
  g.__ykBoot = { startedAt: Date.now(), ready: false, fatal: null };
  try {
    const cfg = getConfig();
    mkdirSync(cfg.dataDir, { recursive: true });
    getSecrets();
    const h = await getDb();
    log.info(`[yakusoku] database ready (${h.driver}${h.driver === "pglite" ? ` in ${cfg.dataDir}` : ""})`);
    const { loadLastFees } = await import("./chain-actions");
    await loadLastFees().catch((e) => log.warn(`[fees] none loaded: ${e instanceof Error ? e.message : String(e)}`));

    // S00's one job proves the queue: every 10 minutes, drop blocks that can no longer roll back.
    defineJob("blocks.prune", {
      timeoutMs: 30_000,
      async run(_payload, ctx) {
        const removed = await pruneBlocks(ctx.db);
        if (removed) log.info(`[jobs] pruned ${removed} old blocks`);
        const next = new Date(Date.now() + 600_000);
        await enqueue("blocks.prune", {}, { key: pruneKey(next), runAt: next });
      },
    });
    await enqueue("blocks.prune", {}, { key: pruneKey(new Date()) });

    startFollowers();
    const { startDevnetTips } = await import("./app-events");
    startDevnetTips();
    const {startSchedulePlans}=await import("./schedule-plans");
    startSchedulePlans();
    startJobLoop();
    const {reconcilePending}=await import("./operations");
    const follow = async () => {
      try { await reconcilePending(); }
      catch { log.warn("[operations] reconciliation unavailable, retrying"); }
      finally { setTimeout(()=>void follow(), 20_000).unref(); }
    };
    void follow();
    for (const n of Object.values(cfg.networks)) {
      if (!n.enabled) log.info(`[yakusoku] ${n.name}: ${n.reason}`);
    }
    g.__ykBoot.ready = true;
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    g.__ykBoot.fatal = msg;
    log.error(`[yakusoku] could not start: ${msg}`);
    // Let the log line flush, then stop loudly (never serve 500s forever).
    setTimeout(() => process.exit(1), 200);
  }
}
