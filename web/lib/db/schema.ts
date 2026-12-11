// One Drizzle schema for both drivers. S00 holds the rails: the chain cursor per network, the
// recent blocks behind it (for rollbacks), and the job queue. Later stages add account tables,
// each row keyed by the block it came from so a rollback can undo it.

import { sql } from "drizzle-orm";
import {
  bigint,
  bigserial,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

export const blocks = pgTable(
  "blocks",
  {
    network: text("network").notNull(),
    hash: text("hash").notNull(),
    height: bigint("height", { mode: "number" }).notNull(),
    slot: bigint("slot", { mode: "number" }).notNull(),
    time: bigint("time", { mode: "number" }).notNull(),
    previousHash: text("previous_hash"),
    txCount: integer("tx_count").notNull(),
    seenAt: timestamp("seen_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.network, t.hash] }), index("blocks_network_height").on(t.network, t.height)],
);

/** Where each network's follower is, and how it is doing. */
export const chainCursor = pgTable("chain_cursor", {
  network: text("network").primaryKey(),
  hash: text("hash").notNull(),
  height: bigint("height", { mode: "number" }).notNull(),
  slot: bigint("slot", { mode: "number" }).notNull(),
  time: bigint("time", { mode: "number" }).notNull(),
  /** The chain's own tip as last seen, to show "catching up: N blocks behind". */
  chainTip: bigint("chain_tip", { mode: "number" }),
  status: text("status").notNull().default("starting"), // starting | catching_up | live | degraded
  lastError: text("last_error"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const jobs = pgTable(
  "jobs",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    kind: text("kind").notNull(),
    /** Idempotency key: enqueuing the same key twice is a no-op. */
    key: text("key"),
    payload: jsonb("payload").notNull().default(sql`'{}'::jsonb`),
    runAt: timestamp("run_at", { withTimezone: true }).notNull().defaultNow(),
    attempts: integer("attempts").notNull().default(0),
    maxAttempts: integer("max_attempts").notNull().default(5),
    lockedUntil: timestamp("locked_until", { withTimezone: true }),
    lockedBy: text("locked_by"),
    lastError: text("last_error"),
    doneAt: timestamp("done_at", { withTimezone: true }),
    failedAt: timestamp("failed_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("jobs_key").on(t.key), index("jobs_due").on(t.runAt)],
);
