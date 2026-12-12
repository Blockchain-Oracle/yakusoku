import "server-only";
import { randomUUID } from "node:crypto";
import { and, eq, inArray, lte, asc } from "drizzle-orm";
import { getDb } from "../db";
import { schedulePlans as plans } from "../db/schema";
import { schedulePattern } from "../schedule-path";
import { firstRun, followingRun, frequency, type PlanView } from "../schedule-plan";
import { stopLines } from "../stream-stop";
import { isNetwork, type Network } from "../networks";
import { defineJob, enqueue } from "../jobs";
import { getChain, buildFrom, availability } from "./chain";
import { scheduleById, checkPendingSchedule, withRelease, scheduleEnd } from "./vesting";
import { devnetTopUp } from "./devnet-wallets";
import { listPayments, refreshPayment } from "./payments";
import { offchain, offchainServer } from "./offchain";
import { notify } from "./notifications";
import { publishApp } from "./app-events";
import { prepareOperation, reconcile, submitOperation } from "./operations";
import { log } from "./log";

type Plan = typeof plans.$inferSelect;
const key = (n: string, p: string, s: string) => and(eq(plans.network, n), eq(plans.project, p), eq(plans.schedule, s));
const unchanged = (r: Plan) => and(key(r.network, r.project, r.schedule), eq(plans.revision, r.revision), eq(plans.state, r.state));
const shape = (r: Plan): PlanView => ({
  revision: r.revision,
  cadence: r.cadence,
  state: r.state,
  next: r.nextAt.getTime(),
  last: r.lastAt?.getTime() ?? null,
  hash: r.hash,
  problem: r.problem,
});

export async function deliveryPlan(network: Network, project: string, schedule: string) {
  const { db } = await getDb();
  const [plan] = await db
    .select()
    .from(plans)
    .where(key(network, project, schedule));
  return plan ? shape(plan) : null;
}
export async function changePlan(
  network: Network,
  project: string,
  id: string,
  viewer: string,
  recipient: string,
  cadence: string,
  revision: string | null,
) {
  if (!schedulePattern.test(id)) throw Error("Open the current schedule.");
  const r = await scheduleById(network, project, id);
  const s = r?.schedule?.view;
  if (!s || !r || s.recipient.key !== recipient) throw Error("The recipient or schedule changed. Refresh before continuing.");
  const isPayee = viewer === s.recipient.key;
  if (!isPayee && !(s.stoppable && r.loaded.signers.members.includes(viewer)))
    throw Error("Use the receiving wallet or a current stream signer.");
  if (s.stoppable && network !== "devnet") throw Error("The fee sponsor is available on local Devnet only.");
  if (!frequency(cadence) && cadence !== "off") throw Error("Choose a release frequency.");
  if (s.state === "recoverable" && cadence !== "off") throw Error("The claim window has closed.");
  const { db } = await getDb();
  const data = {
    recipient,
    revision: randomUUID(),
    cadence,
    mode: s.stoppable ? "push" : "remind",
    state: cadence === "off" ? "off" : "active",
    nextAt: new Date(frequency(cadence) ? firstRun(s, Date.now(), cadence) : Date.now()),
    problem: null,
  };
  const [saved] = revision
    ? await db
        .update(plans)
        .set(data)
        .where(and(key(network, project, id), eq(plans.revision, revision), inArray(plans.state, ["active", "off", "finished", "changed"])))
        .returning()
    : await db
        .insert(plans)
        .values({ ...data, network, project, schedule: id })
        .onConflictDoNothing()
        .returning();
  if (!saved) throw Error("This plan changed or a release is confirming. Refresh for its current status.");
  await publishApp({ kind: "project", network, project });
  return shape(saved);
}

// The sponsor is ephemeral and owns only local faucet ADA. It has no account
// approval authority and never opens a participant's wallet.
async function createSponsor() {
  if (!availability("devnet").open) throw Error("Devnet is closed.");
  const lib = await offchainServer();
  return lib.mnemonicWallet(await getChain("devnet"), lib.newMnemonic());
}
let sponsor: ReturnType<typeof createSponsor> | undefined;
async function feeWallet() {
  const wallet = await (sponsor ??= createSponsor().catch((e) => {
    sponsor = undefined;
    throw e;
  }));
  const address = await wallet.getChangeAddress();
  const chain = await getChain("devnet");
  const coins = await chain.provider.fetchAddressUTxOs(address);
  const n = coins.filter((u) => u.output.amount.length === 1 && BigInt(u.output.amount[0].quantity) >= 5000000n).length;
  if (!n) await devnetTopUp(address, "100");
  if (n < 2) await devnetTopUp(address, "12");
  return wallet;
}

async function processPlan(r: Plan, signal: AbortSignal) {
  const { network, project, schedule: id, cadence } = r;
  if (!isNetwork(network) || !availability(network).open || !frequency(cadence)) throw Error("Delivery unavailable.");
  const { db } = await getDb();
  const save = async (changes: Partial<Plan>) => {
    await db
      .update(plans)
      .set({ ...changes, revision: randomUUID() })
      .where(unchanged(r));
    await publishApp({ network, project, kind: "project" });
  };
  if (r.state === "pending") {
    if (!r.hash || !(await reconcile(network, r.hash))) {
      await db
        .update(plans)
        .set({ nextAt: new Date(Date.now() + 20000), problem: "Checking the original transaction. No new payment will be sent." })
        .where(unchanged(r));
      return;
    }
  }
  const current = await scheduleById(network, project, id);
  if (!current) throw Error("Account unavailable");
  const item = current.schedule;
  if (!item) {
    // A temporary missing output is not proof of a final payout.
    const { projectRow } = await import("./accounts");
    const row = await projectRow(network, project);
    if (!row || !(await scheduleEnd(row, id))) throw Error("Waiting for ledger evidence");
    return save({ state: "finished", problem: null, lastAt: r.state === "pending" ? new Date() : r.lastAt });
  }
  const s = item.view;
  if (s.recipient.key !== r.recipient || s.stoppable !== (r.mode === "push"))
    return save({ state: "changed", problem: "Recipient changed. Review the new wallet to restart." });
  const from = await buildFrom(network);
  const advance = async (sent: boolean) => {
    const next = followingRun(from, s.end, cadence);
    return save({
      state: next ? "active" : "finished",
      lastAt: sent ? new Date() : r.lastAt,
      nextAt: new Date(next ?? from),
      problem: null,
    });
  };
  if (r.state === "pending") {
    // The final slot might have passed between a partial release and its
    // confirmation. A live remainder still needs its final check.
    if (from >= s.end) return save({ state: "active", lastAt: new Date(), nextAt: new Date(from), problem: null });
    return advance(true);
  }
  if (from < r.nextAt.getTime()) return;
  if (s.state === "recoverable") return save({ state: "finished", problem: null });
  if (BigInt(s.claimable) <= 0n) {
    if (from >= s.end) return save({ state: "finished", problem: null });
    if (from <= (s.cliff ?? s.start)) return save({ nextAt: new Date(Math.min(s.end, (s.cliff ?? s.start) + 60000)) });
    return advance(false);
  }
  signal.throwIfAborted();
  if (r.mode === "remind") {
    const [active] = await db.select().from(plans).where(unchanged(r));
    if (!active) return;
    await notify({
      network,
      project,
      recipientKey: r.recipient,
      kind: "schedule-reminder",
      item: network + "/" + id + "/" + r.revision,
      title: "Your next release is ready",
      body: current.view.name + " · Open your schedule to check the amount and claim with your wallet.",
      href: "/" + network + "/" + project + "/vesting/" + id,
    });
    return advance(true);
  }
  if (network !== "devnet" || !item.stream) throw Error("No sponsor on this network.");
  await checkPendingSchedule(network, project, id);
  for (const stop of await listPayments(network, project)) {
    const waiting = ["collecting", "ready", "sending"];
    if (stop.kind !== "stop" || !waiting.includes(stop.state) || !stopLines(stop.detail).some((line) => line.schedule === id)) continue;
    // An expired draft must not block a release until a signer next visits.
    const currentStop = await refreshPayment(network, stop.id);
    if (currentStop && waiting.includes(currentStop.state))
      return save({ nextAt: new Date(Date.now() + 60000), problem: "Paused while the stop awaits approval." });
  }
  const wallet = await feeWallet();
  const { buildStreamClaim } = await offchain();
  const chain = await getChain(network);
  const tx = await withRelease(await buildStreamClaim(chain.builder, current.loaded, item.stream, wallet, from), item, "push");
  if (
    tx.effect.recipient !== r.recipient ||
    tx.effect.destination !== item.stream.record.recipientAddress ||
    BigInt(tx.fee) > 3000000n ||
    BigInt(tx.effect.streamTopUp ?? 0) > 3000000n
  )
    throw Error("Cannot sponsor this release.");
  const { resolveTxHash } = await offchainServer();
  const hash = resolveTxHash(tx.tx);
  await prepareOperation(network, project, hash, "schedule", { ...tx.effect, automatic: true });
  const witnesses = await wallet.signTx(tx.tx, true, false);
  await submitOperation(network, project, tx.tx, witnesses, false, async (conn, h) => {
    signal.throwIfAborted();
    const [reserved] = await conn
      .update(plans)
      .set({ state: "pending", hash: h, nextAt: new Date(Date.now() + 5000), problem: null, revision: randomUUID() })
      .where(unchanged(r))
      .returning();
    if (!reserved) throw Error("Cancelled or already reserved.");
  });
}

// The database remains the source of due work across restarts. A single job
// per tick serializes use of the fee payer. No task depends on an open page.
export function startSchedulePlans() {
  const job = "schedule.delivery";
  defineJob(job, {
    timeoutMs: 90000,
    async run(_, ctx) {
      const h = await getDb();
      await h.withLock(job, async () => {
        const rows = await h.db
          .select()
          .from(plans)
          .where(and(inArray(plans.state, ["active", "pending"]), lte(plans.nextAt, new Date())))
          .orderBy(asc(plans.nextAt))
          .limit(10);
        for (const r of rows) {
          ctx.signal.throwIfAborted();
          try {
            await processPlan(r, ctx.signal);
          } catch {
            await h.db
              .update(plans)
              .set({
                nextAt: new Date(Date.now() + 60000),
                problem:
                  r.state === "pending"
                    ? "Waiting for the original transaction. No duplicate will be sent."
                    : "Release unavailable. Checking again in one minute.",
              })
              .where(unchanged(r));
            log.warn("[schedules] deferred " + r.schedule.slice(0, 10));
          }
        }
      });
    },
  });
  const tick = async () => {
    try {
      const { db } = await getDb();
      const [due] = await db
        .select({ id: plans.schedule })
        .from(plans)
        .where(and(inArray(plans.state, ["active", "pending"]), lte(plans.nextAt, new Date())))
        .limit(1);
      if (due) await enqueue(job, {}, { key: job + ":" + Math.floor(Date.now() / 10000) });
    } catch {
      log.warn("[schedules] delivery queue unavailable");
    } finally {
      setTimeout(() => void tick(), 10000).unref();
    }
  };
  void tick();
}
