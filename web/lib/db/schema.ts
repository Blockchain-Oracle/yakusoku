// One Drizzle schema for both drivers. S00 holds the rails: the chain cursor per network, the
// recent blocks behind it (for rollbacks), and the job queue. Later stages add account tables,
// each row keyed by the block it came from so a rollback can undo it.

import { sql } from "drizzle-orm";
import {
  bigint,
  boolean,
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

// ---- S02: sign-in (Better Auth's core tables), projects, openings, payments, people, the bell ----
// Better Auth keeps its own field names (user, session, account, verification). A wallet is an
// `account` row: providerId "cardano", accountId = the payment key hash.

export const user = pgTable("user", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  email: text("email").notNull().unique(),
  emailVerified: boolean("email_verified").notNull().default(false),
  image: text("image"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const session = pgTable("session", {
  id: text("id").primaryKey(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  token: text("token").notNull().unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  ipAddress: text("ip_address"),
  userAgent: text("user_agent"),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
});

export const account = pgTable("account", {
  id: text("id").primaryKey(),
  accountId: text("account_id").notNull(),
  providerId: text("provider_id").notNull(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  accessToken: text("access_token"),
  refreshToken: text("refresh_token"),
  idToken: text("id_token"),
  accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
  refreshTokenExpiresAt: timestamp("refresh_token_expires_at", { withTimezone: true }),
  scope: text("scope"),
  password: text("password"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

export const verification = pgTable("verification", {
  id: text("id").primaryKey(),
  identifier: text("identifier").notNull(),
  value: text("value").notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
});

/** Who a signed-in person is on chain: their payment key, address and wallet, per network. */
export const profiles = pgTable("profiles", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  /** Payment key hash of the address they signed in with. */
  keyHash: text("key_hash").notNull(),
  address: text("address").notNull(),
  network: text("network").notNull(),
  wallet: text("wallet"),
  handle:text("handle"),
  telegram:text("telegram"),
  avatar:text("avatar"),
  mutedEmail:jsonb("muted_email").$type<string[]>().notNull().default([]),
  /** Optional email used for delivery of notification categories selected in Settings. */
  notifyEmail: text("notify_email"),
  updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
},t=>[uniqueIndex("profile_handle").on(t.network,t.handle)]);

/** A project's account: what re-derives it (seeds and settings) and the words people gave it. */
export const projects = pgTable(
  "projects",
  {
    network: text("network").notNull(),
    slug: text("slug").notNull(),
    name: text("name").notNull(),
    template: text("template").notNull(),
    /** AccountRef with bigints as strings: the seeds and the script settings. */
    ref: jsonb("ref").notNull(),
    /** Labels by address or key hash: { [who]: { label, role } }. */
    people: jsonb("people").notNull().default(sql`'{}'::jsonb`),
    /** The wizard's answers, for the review in words and the proof page. */
    setup: jsonb("setup").notNull().default(sql`'{}'::jsonb`),
    /** Key hashes on the account (signers, overseers) and payee keys, for Home's list. */
    keys: jsonb("keys").notNull().default(sql`'[]'::jsonb`),
    color: text("color"),
    logo: text("logo"),
    brandOf: text("brand_of"),
    brand: jsonb("brand").$type<{name:string; description:string; links:Record<string,string>}>(),
    accountLabel: text("account_label"),
    archived: boolean("archived").notNull().default(false),
    leadKey: text("lead_key").notNull(),
    state: text("state").notNull().default("opening"), // opening | open | abandoned
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    openedAt: timestamp("opened_at", { withTimezone: true }),
  },
  (t) => [primaryKey({ columns: [t.network, t.slug] })],
);

/** The create wizard's draft and its deploy: one row from the first answer to the last step on chain. */
export const openings = pgTable(
  "openings",
  {
    id: text("id").primaryKey(),
    network: text("network").notNull(),
    userId: text("user_id").notNull(),
    leadAddress: text("lead_address").notNull(),
    /** draft | deploying | done | failed | lapsed | abandoned */
    state: text("state").notNull().default("draft"),
    draft: jsonb("draft").notNull().default(sql`'{}'::jsonb`),
    slug: text("slug"),
    /** [{ name, txHash, tx, fee, landedAt }] once built. */
    steps: jsonb("steps"),
    ref: jsonb("ref"),
    validUntil: bigint("valid_until", { mode: "number" }),
    error: text("error"),
    version: integer("version").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("openings_user").on(t.userId)],
);

/** A payment from draft to confirmed (flows/payment.md). The transaction and its witnesses live here until sent. */
export const payments = pgTable(
  "payments",
  {
    id: text("id").primaryKey(),
    network: text("network").notNull(),
    project: text("project").notNull(),
    number: integer("number").notNull(),
    /** collecting | ready | sending | confirmed | stale | expired | failed | discarded */
    state: text("state").notNull(),
    /** [{ address, label, unit, amount }] with amounts as strings. */
    payouts: jsonb("payouts").notNull(),
    reason: text("reason").notNull(),
    link: text("link"),
    drafterKey: text("drafter_key").notNull(),
    drafterAddress: text("drafter_address").notNull(),
    /** Key hashes the body names as required signers. */
    signers: jsonb("signers").notNull(),
    /** Key hashes whose witness is in `tx`. */
    signed: jsonb("signed").notNull().default(sql`'[]'::jsonb`),
    tx: text("tx").notNull(),
    txHash: text("tx_hash").notNull(),
    /** The account wallet output this payment spends ("txHash#index"): gone means stale. */
    spends: text("spends").notNull(),
    fee: bigint("fee", { mode: "number" }).notNull(),
    validFrom: bigint("valid_from", { mode: "number" }).notNull(),
    validUntil: bigint("valid_until", { mode: "number" }).notNull(),
    error: text("error"),
    version: integer("version").notNull().default(0),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    closedBy: text("closed_by"),
    /**
     * What the signers approve together: payment | vesting | stop | change | card-wallet | card-fund |
     * launch | execute. Every kind is collected, merged and sent the same way.
     */
    kind: text("kind").notNull().default("payment"),
    /** The kind's own data: a schedule's terms, a change's next settings, a card's ref, a proposal's id. */
    detail: jsonb("detail").notNull().default(sql`'{}'::jsonb`),
  },
  (t) => [index("payments_project").on(t.network, t.project), uniqueIndex("payments_number").on(t.network, t.project, t.number)],
);

/**
 * A card (CARD-01–07): its own small wallet for one holder. The ref (seeds and terms) re-derives its
 * scripts; the chain holds the rest. Issued in steps: seeds and records, the wallet, the payee change, funding.
 */
export const cards = pgTable(
  "cards",
  {
    id: text("id").primaryKey(),
    network: text("network").notNull(),
    project: text("project").notNull(),
    number: integer("number").notNull(),
    holderAddress: text("holder_address").notNull(),
    holderKey: text("holder_key").notNull(),
    label: text("label").notNull(),
    /** { seeds, terms } with bigints as strings. */
    ref: jsonb("ref").notNull(),
    /** The issue plan's steps (seeds, records, wallet) as built: name, txHash, tx, needs, sentAt, landedAt. */
    steps: jsonb("steps").notNull().default(sql`'[]'::jsonb`),
    /** What the card itself sent: the holder's payments and the revoke, newest last (txHash, at, payouts, fee, kind). */
    history: jsonb("history").notNull().default(sql`'[]'::jsonb`),
    /** planned | issued | revoked | abandoned */
    state: text("state").notNull().default("planned"),
    issuedBy: text("issued_by").notNull(),
    revokedBy: text("revoked_by"),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("cards_project").on(t.network, t.project), uniqueIndex("cards_number").on(t.network, t.project, t.number)],
);

/** Who voted from which address (the vote's record holds only the key): the count refunds their ada there. */
export const voters = pgTable(
  "voters",
  {
    network: text("network").notNull(),
    keyHash: text("key_hash").notNull(),
    address: text("address").notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [uniqueIndex("voters_key").on(t.network, t.keyHash)],
);

/** Invites to signers and overseers (PPL-04): a link to accept by connecting the wallet whose key is on the account. */
export const invites = pgTable(
  "invites",
  {
    id: text("id").primaryKey(),
    network: text("network").notNull(),
    project: text("project").notNull(),
    role: text("role").notNull(), // signer | overseer
    keyHash: text("key_hash").notNull(),
    label: text("label").notNull(),
    email: text("email"),
    createdBy: text("created_by").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    sentAt: timestamp("sent_at", { withTimezone: true }),
    /** When Resend accepted the invite email; null when no email was given or it wasn't sent. */
    emailedAt: timestamp("emailed_at", { withTimezone: true }),
    /** Why the invite email didn't go out, in words for the signer who made it. */
    emailError: text("email_error"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
  },
  (t) => [index("invites_project").on(t.network, t.project)],
);

/** The bell (NOTE-01): one row per person per event, read or not. */
export const notifications = pgTable(
  "notifications",
  {
    id: bigserial("id", { mode: "number" }).primaryKey(),
    network: text("network").notNull(),
    recipientKey: text("recipient_key").notNull(),
    kind: text("kind").notNull(),
    project: text("project"),
    item: text("item"),
    title: text("title").notNull(),
    body: text("body"),
    href: text("href"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (t) => [index("notifications_recipient").on(t.recipientKey, t.createdAt), uniqueIndex("notifications_once").on(t.recipientKey, t.kind, t.item)],
);

/** Transactions read from the chain, kept because a transaction never changes (history, proof). */
export const chainTxs = pgTable(
  "chain_txs",
  {
    network: text("network").notNull(),
    hash: text("hash").notNull(),
    blockTime: bigint("block_time", { mode: "number" }).notNull(),
    blockHeight: bigint("block_height", { mode: "number" }),
    /** { inputs: [{address, amount}], outputs: [{address, amount}], fee, metadata } */
    body: jsonb("body").notNull(),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.network, t.hash] })],
);

/** Test funds the preprod drip sent (NET-04): one send a wallet a day. */
export const drips = pgTable(
  "drips",
  {
    id: text("id").primaryKey(),
    network: text("network").notNull(),
    keyHash: text("key_hash").notNull(),
    address: text("address").notNull(),
    /** Null while the send is being built; the row is removed if it fails. */
    txHash: text("tx_hash"),
    sentAt: timestamp("sent_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("drips_by_key").on(t.network, t.keyHash, t.sentAt)],
);

/** The fee each kind of one-wallet action was last built with, per network: "About ₳ 0.35 network fee" before anyone builds one, kept across restarts. */
export const actionFees = pgTable(
  "action_fees",
  {
    network: text("network").notNull(),
    /** "claim:", "dao-store:", "change-apply:": the action's kind and its sub-action. */
    key: text("key").notNull(),
    fee: bigint("fee", { mode: "bigint" }).notNull(),
    at: timestamp("at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [primaryKey({ columns: [t.network, t.key] })],
);

/** Single-wallet operations. A build may be abandoned. Only a witnessed operation
 * can advance from prepared to pending, and only chain evidence can confirm it. */
export const operations = pgTable("operations", {
  network: text("network").notNull(),
  hash: text("hash").notNull(),
  project: text("project").notNull(),
  kind: text("kind").notNull(),
  state: text("state").notNull().default("prepared"),
  effect: jsonb("effect"),
  signedTx: text("signed_tx"),
  submittedAt: timestamp("submitted_at", {withTimezone:true}),
  confirmedAt: timestamp("confirmed_at", {withTimezone:true}),
  appliedAt: timestamp("applied_at", {withTimezone:true}),
  createdAt: timestamp("created_at", {withTimezone:true}).notNull().defaultNow(),
},t=>[primaryKey({columns:[t.network,t.hash]}),index("operations_pending").on(t.network,t.state,t.submittedAt)]);

// Business records are never sent with a public payment view. Changes to the
// review and the payment that resolves it share a database transaction.
export const requests = pgTable("work_requests", {
  id: text("id").primaryKey(),
  network: text("network").notNull(),
  project: text("project").notNull(),
  kind: text("kind").notNull(),
  owner: text("owner").notNull(),
  parent: text("parent"),
  subject: text("subject").notNull(),
  revision: integer("revision").notNull().default(0),
  phase: text("phase").notNull().default("sent"),
  payment: text("payment"),
  payload: jsonb("payload").notNull(),
  fingerprint: text("fingerprint").notNull(),
  decision: text("decision"),
  decidedBy: text("decided_by"),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}, t=>[index("work_by_project").on(t.network,t.project,t.kind),index("work_by_owner").on(t.network,t.owner),
  uniqueIndex("work_successor").on(t.parent),uniqueIndex("work_payment").on(t.payment),
  uniqueIndex("work_active_subject").on(t.network,t.project,t.kind,t.subject).where(sql`phase <> 'declined'`)]);
export const workFiles = pgTable("work_files", {
  id: text("id").primaryKey().references(()=>requests.id,{onDelete:"cascade"}),
  encrypted: text("encrypted").notNull(),
});

// The release plan is keyed by the funding output, not a replaceable payout
// address. A pending submission blocks later runs until its hash is confirmed.
export const schedulePlans = pgTable("schedule_plans", {
  network: text("network").notNull(),
  project: text("project").notNull(),
  schedule: text("schedule").notNull(),
  recipient: text("recipient").notNull(),
  cadence: text("cadence").notNull(),
  mode: text("mode").notNull(),
  revision: text("revision").notNull(),
  nextAt: timestamp("next_at", { withTimezone: true }).notNull(),
  state: text("state").notNull(),
  hash: text("hash"),
  lastAt: timestamp("last_at", { withTimezone: true }),
  problem: text("problem"),
}, t=>[primaryKey({columns:[t.network,t.project,t.schedule]}),index("schedule_plan_due").on(t.state,t.nextAt)]);

// Private payroll terms. The invitation secret is independent of the agreement
// ID that appears in tasks. A signed version is immutable.
export const payAgreements=pgTable("pay_agreements",{
  id:text("id").primaryKey(),
  network:text("network").notNull(), project:text("project").notNull(),
  terms:jsonb("terms").$type<import("../pay-cycle").PayTerms>().notNull(),
  author:text("author").notNull(), lead:text("lead").notNull(),
  email:text("email"), invite:text("invite").unique(),
  stage:text("stage").notNull().default("invited"),
  createdAt:timestamp("created_at",{withTimezone:true}).defaultNow().notNull(),
  sentAt:timestamp("sent_at",{withTimezone:true}).notNull(),
  expiresAt:timestamp("expires_at",{withTimezone:true}).notNull(),
  emailedAt:timestamp("emailed_at",{withTimezone:true}),emailError:text("email_error"),
  payee:text("payee"),address:text("address"),signedName:text("signed_name"),
  acceptedAt:timestamp("accepted_at",{withTimezone:true}),
  proof:jsonb("proof").$type<{key:string;signature:string;message:string}>(),
  changeId:text("change_id"),approvedBy:jsonb("approved_by").$type<string[]>().notNull().default([]),
  decision:text("decision"),revision:integer("revision").notNull().default(0),
},t=>[index("pay_agreements_project").on(t.network,t.project),index("pay_agreements_payee").on(t.network,t.payee),
  uniqueIndex("pay_current_wallet").on(t.network,t.project,t.payee).where(sql`${t.stage} in ('accepted','pending','active')`)]);
export const payCycles=pgTable("pay_cycles",{
  agreement:text("agreement").notNull().references(()=>payAgreements.id,{onDelete:"cascade"}),
  due:text("due").notNull(),
  payment:text("payment").notNull().references(()=>payments.id,{onDelete:"cascade"}),
  rate:jsonb("rate").$type<{adaUsd:number;source:string;at:number}>(),
},t=>[primaryKey({columns:[t.agreement,t.due]}),index("pay_cycles_payment").on(t.payment)]);

// App access is separate from the account's on-chain signer and recipient lists.
export const projectAccess = pgTable("project_access", {
  id: text("id").primaryKey(),
  network: text("network").notNull(),
  project: text("project").notNull(),
  keyHash: text("key_hash").notNull(),
  label: text("label").notNull(),
  role: text("role").notNull(),
  createdBy: text("created_by").notNull(),
  invite: text("invite").unique(),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  joinedAt: timestamp("joined_at", { withTimezone: true }),
  endedAt: timestamp("ended_at", { withTimezone: true }),
  delivery: text("delivery"),
}, t => [
  uniqueIndex("active_project_access").on(t.network,t.project,t.keyHash).where(sql`${t.endedAt} is null`),
  index("access_by_wallet").on(t.network,t.keyHash)
]);

// Agents bind a single payment key to a project. A client grant never doubles as a wallet key.
export const projectAgents=pgTable("project_agents",{
 id:text("id").primaryKey(),network:text("network").notNull(),project:text("project").notNull(),
 name:text("name").notNull(),address:text("address").notNull(),keyHash:text("key_hash").notNull(),
 sealed:text("sealed"),createdBy:text("created_by").notNull(),createdAt:timestamp("created_at",{withTimezone:true}).defaultNow().notNull(),
 revokedAt:timestamp("revoked_at",{withTimezone:true}),
},t=>[uniqueIndex("agent_identity").on(t.network,t.keyHash)]);
export const agentClients=pgTable("agent_clients",{
 id:text("id").primaryKey(),agent:text("agent").notNull().references(()=>projectAgents.id),
 label:text("label").notNull(),scope:text("scope").notNull(),
 card:text("card"), approvedBy:text("approved_by").notNull(),createdAt:timestamp("created_at",{withTimezone:true}).defaultNow().notNull(),
 lastUse:timestamp("last_use",{withTimezone:true}),expires:timestamp("expires",{withTimezone:true}).notNull(),revokedAt:timestamp("revoked_at",{withTimezone:true}),
 clientId:text("client_id").notNull(),redirect:text("redirect").notNull(),challenge:text("challenge").notNull(),codeHash:text("code_hash").unique(),tokenHash:text("token_hash").unique(),
});
export const agentEvents=pgTable("agent_events",{
 id:text("id").primaryKey(),client:text("client").notNull().references(()=>agentClients.id),
 agent:text("agent").notNull().references(()=>projectAgents.id),operation:text("operation").notNull(),input:jsonb("input").notNull(),
 request:text("request"),state:text("state").notNull(),detail:text("detail").notNull(),txHash:text("tx_hash"),
 createdAt:timestamp("created_at",{withTimezone:true}).defaultNow().notNull(),
},t=>[uniqueIndex("agent_request").on(t.agent,t.request)]);

// Test-only. Each practice key can co-sign only with its owner on preprod.
export const practiceSigners=pgTable("practice_signers",{
 owner:text("owner").primaryKey(),keyHash:text("key_hash").notNull().unique(),
 address:text("address").notNull(),sealed:text("sealed").notNull()
});
// Preprod only. A visitor's wallet with no extension: its words sealed here, its holder known by a cookie.
export const guestWallets=pgTable("guest_wallets",{
 id:text("id").primaryKey(),keyHash:text("key_hash").notNull().unique(),address:text("address").notNull(),
 sealed:text("sealed").notNull(),ipHash:text("ip_hash").notNull(),
 createdAt:timestamp("created_at",{withTimezone:true}).defaultNow().notNull(),fundedTx:text("funded_tx")
});
export const departures=pgTable("signer_departures",{
 id:text("id").primaryKey(),network:text("network").notNull(),project:text("project").notNull(),
 keyHash:text("key_hash").notNull(), requestedAt:timestamp("requested_at",{withTimezone:true}).defaultNow().notNull(),
 endedAt:timestamp("ended_at",{withTimezone:true})
});
