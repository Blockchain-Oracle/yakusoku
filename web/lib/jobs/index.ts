// The job queue: a table, claimed with FOR UPDATE SKIP LOCKED, run in this process.
//
// A claim is a lease: if the process dies mid-job, the lease runs out and another claim picks the
// job up again, so a handler must be safe to run twice (each job has an idempotency key, and
// handlers write with "on conflict do nothing" or check before acting). Each run has a time limit.
// The loop is separate from the follower, so a slow job never holds up blocks or live updates.

import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { execRows, getDb, type Db } from "../db";
import { jobs } from "../db/schema";
import { log } from "../server/log";

export type JobContext = { db: Db; jobId: number; attempt: number; signal: AbortSignal };
export type JobHandler = {
  run: (payload: Record<string, unknown>, ctx: JobContext) => Promise<void>;
  timeoutMs?: number; // default 60 s
};

type JobRow = {
  id: number;
  kind: string;
  key: string | null;
  payload: Record<string, unknown>;
  attempts: number;
  max_attempts: number;
};

const g = globalThis as unknown as {
  __ykJobs?: { handlers: Map<string, JobHandler>; running: boolean; worker: string; ran: number; failed: number };
};
function registry() {
  if (!g.__ykJobs) g.__ykJobs = { handlers: new Map(), running: false, worker: randomUUID().slice(0, 8), ran: 0, failed: 0 };
  return g.__ykJobs;
}

export function defineJob(kind: string, handler: JobHandler) {
  registry().handlers.set(kind, handler);
}

/** Enqueue a job. With a key, enqueuing it again (even after it ran) does nothing. */
export async function enqueue(
  kind: string,
  payload: Record<string, unknown> = {},
  opts: { key?: string; runAt?: Date; maxAttempts?: number } = {},
) {
  const { db } = await getDb();
  await db
    .insert(jobs)
    .values({ kind, payload, key: opts.key ?? null, runAt: opts.runAt ?? new Date(), maxAttempts: opts.maxAttempts ?? 5 })
    .onConflictDoNothing();
}

export function jobStats() {
  const r = registry();
  return { worker: r.worker, ran: r.ran, failed: r.failed, kinds: [...r.handlers.keys()] };
}

const LEASE_SECONDS = 120;

export async function claimJob(db: Db, worker: string): Promise<JobRow | null> {
  const rows = await execRows<JobRow>(
    db,
    sql`update jobs set locked_until = now() + make_interval(secs => ${LEASE_SECONDS}), locked_by = ${worker}, attempts = attempts + 1
        where id = (
          select id from jobs
          where done_at is null and failed_at is null and run_at <= now()
            and (locked_until is null or locked_until < now())
          order by run_at, id
          for update skip locked
          limit 1)
        returning id, kind, key, payload, attempts, max_attempts`,
  );
  return rows[0] ?? null;
}

function backoffSeconds(attempt: number) {
  return Math.min(3600, 10 * 2 ** (attempt - 1));
}

export function startJobLoop(): void {
  const r = registry();
  if (r.running) return;
  r.running = true;
  void (async () => {
    const { db } = await getDb();
    for (;;) {
      let job: JobRow | null = null;
      try {
        job = await claimJob(db, r.worker);
      } catch (e) {
        log.warn("[jobs] claim failed", e);
      }
      if (!job) {
        await new Promise((res) => setTimeout(res, 2000));
        continue;
      }
      const handler = r.handlers.get(job.kind);
      const id = job.id;
      if (!handler) {
        await db.execute(sql`update jobs set failed_at = now(), last_error = ${`no handler for ${job.kind}`} where id = ${id}`);
        continue;
      }
      const limit = Math.min(handler.timeoutMs ?? 60_000, (LEASE_SECONDS - 10) * 1000);
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(new Error(`timed out after ${limit / 1000}s`)), limit);
      try {
        await Promise.race([
          handler.run(job.payload ?? {}, { db, jobId: id, attempt: job.attempts, signal: ctrl.signal }),
          new Promise((_, reject) => ctrl.signal.addEventListener("abort", () => reject(ctrl.signal.reason))),
        ]);
        await db.execute(sql`update jobs set done_at = now(), locked_until = null, last_error = null where id = ${id}`);
        r.ran++;
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        r.failed++;
        if (job.attempts >= job.max_attempts) {
          await db.execute(sql`update jobs set failed_at = now(), locked_until = null, last_error = ${msg} where id = ${id}`);
          log.error(`[jobs] ${job.kind} #${id} failed for good: ${msg}`);
        } else {
          await db.execute(
            sql`update jobs set run_at = now() + make_interval(secs => ${backoffSeconds(job.attempts)}), locked_until = null, last_error = ${msg} where id = ${id}`,
          );
          log.warn(`[jobs] ${job.kind} #${id} attempt ${job.attempts} failed: ${msg}`);
        }
      } finally {
        clearTimeout(timer);
      }
    }
  })().catch((e) => log.error("[jobs] loop stopped", e));
}
