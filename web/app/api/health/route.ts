// Health for people and for Coolify's check. 200 when the database answers and start-up finished;
// 503 otherwise. A degraded follower (provider refusing, key wrong) is reported but stays 200: the
// app still serves everything it has.

import { sql } from "drizzle-orm";
import { getDb } from "@/lib/db";
import { readTips } from "@/lib/live/tips";
import { followerStates } from "@/lib/follower";
import { jobStats } from "@/lib/jobs";
import { bootState } from "@/lib/server/boot";

export const dynamic = "force-dynamic";

export async function GET() {
  const boot = bootState();
  let database: { ok: boolean; driver?: string; error?: string } = { ok: false };
  let tips: Awaited<ReturnType<typeof readTips>> = [];
  try {
    const h = await getDb();
    await h.db.execute(sql`select 1`);
    database = { ok: true, driver: h.driver };
    tips = await readTips();
  } catch (e) {
    database = { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  const followers = Object.fromEntries(
    [...followerStates()].map(([k, v]) => [k, { status: v.status, leader: v.leader, refusals: v.refusals }]),
  );
  const ok = database.ok && boot.ready && !boot.fatal;
  const body = {
    ok,
    startedAt: boot.startedAt ? new Date(boot.startedAt).toISOString() : null,
    fatal: boot.fatal,
    database,
    networks: tips,
    followers,
    jobs: jobStats(),
  };
  return Response.json(body, { status: ok ? 200 : 503, headers: { "Cache-Control": "no-store" } });
}
