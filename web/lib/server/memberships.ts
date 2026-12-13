import "server-only";
import { cache } from "react";
import {membershipMetrics} from "../membership-metrics";
import {shortAddress} from "../address";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { and, desc, eq, sql } from "drizzle-orm";
import type { BondRef, MembershipAction } from "yakusoku-off-chain";
import { readTx } from "../tx-read";
import { getDb } from "../db";
import { operations, payments } from "../db/schema";
import { clean, memberInterval, money, parseAmount } from "../format";
import type { Network } from "../networks";
import { projectRow, loadProject } from "./accounts";
import { buildFrom, chainNow, getChain } from "./chain";
import { asItem, draftChange, signingWindow } from "./changes";
import { getConfig } from "./config";
import { offchain } from "./offchain";
import { payerFor, type PayerInput } from "./opening";
import { listPayments, storeItem } from "./payments";

type Actor = { keyHash: string; address: string };
export type Issue = { title: string; principal: string; reward: string; steps: number; intervalMinutes: number };
export type MemberDraft = { signers: string[] } & (
  { stage: "open"; terms: Issue } | { stage: "register" | "allow"; id: string } | { stage: "fund"; id: string; budget: string }
);
export type MembershipEffect = { area: "membership"; id: string; address: string; action: MembershipAction; amount: string };
export type Terms = {
  name: string;
  seed: BondRef["seed"];
  principal: number;
  amounts: number[];
  interval: number;
  reserve: string;
  policy: string;
  voucherPolicy?: string;
};
async function context(network: Network, slug: string) {
  const row = await projectRow(network, slug);
  if (row?.state !== "open") throw new Error("Choose an open account.");
  const [{ loaded, view }, chain, off] = await Promise.all([loadProject(row, { fresh: true }), getChain(network), offchain()]);
  const deployment = await registry(network, chain, off);
  return { loaded, view, chain, off, deployment };
}
async function registry(
  network: Network,
  chain: Awaited<ReturnType<typeof getChain>>,
  off: Awaited<ReturnType<typeof offchain>>,
): ReturnType<typeof off.officialCore> {
  return network === "devnet"
    ? JSON.parse(await readFile(join(/*turbopackIgnore: true*/ getConfig().dataDir, "devnet-membership.json"), "utf8"))
    : await off.officialCore(chain.provider, network);
}

export async function publishedSeasons(network: Network) {
  const { db } = await getDb();
  return db
    .select({
      id: payments.id,
      slug: payments.project,
      name: sql<string>`${payments.detail}->'membership'->>'name'`,
      policy: sql<string>`${payments.detail}->'membership'->>'policy'`,
      voucherPolicy: sql<string | null>`${payments.detail}->'membership'->>'voucherPolicy'`,
    })
    .from(payments)
    .where(
      and(
        eq(payments.network, network),
        eq(payments.kind, "membership"),
        eq(payments.state, "confirmed"),
        sql`${payments.detail}->'membership'->>'policy' is not null`,
      ),
    )
    .orderBy(desc(payments.confirmedAt));
}

export async function mySeasons(network: Network, address: string) {
  const seasons = await publishedSeasons(network);
  if (!seasons.length) return [];
  const [{ db }, chain, off] = await Promise.all([getDb(), getChain(network), offchain()]);
  const deployment = await registry(network, chain, off);
  const [policies, history] = await Promise.all([
    off.membershipPolicies(chain.provider, deployment, address),
    db
      .select({ id: sql<string>`${operations.effect}->>'id'` })
      .from(operations)
      .where(
        and(
          eq(operations.network, network),
          eq(operations.kind, "member"),
          eq(operations.state, "confirmed"),
          // This wallet's own joins only: without it every visitor read every season's vault.
          sql`${operations.effect}->>'address' = ${address}`,
        ),
      ),
  ]);
  const ids = new Set(history.map((x) => x.id));
  return seasons.filter((s) => ids.has(s.id) || policies.has(s.policy) || (s.voucherPolicy && policies.has(s.voucherPolicy)));
}

async function season(network: Network, slug: string, id: string) {
  const [ctx, items] = await Promise.all([context(network, slug), listPayments(network, slug)]);
  const item = items.find((x) => x.id === id && x.kind === "membership" && x.state === "confirmed");
  const terms = (item?.detail as { membership?: Terms } | undefined)?.membership;
  if (!terms) throw new Error("This season’s opening has not been confirmed.");
  const { loaded, chain, deployment, off } = ctx;
  const { principal, interval, amounts, reserve, seed } = terms;
  const b = off.deriveBond(loaded.scripts, deployment, { seed, terms: { principal, amounts, interval, reserve: BigInt(reserve) } });
  if (terms.policy !== b.bond.cipPolicy) throw new Error("The membership policy doesn't match the issuer.");
  const [record, bond] = await Promise.all([off.bondRecord(chain.provider, b), off.withBondScripts(chain.provider, loaded, b)]);
  return { ...ctx, terms, record, bond };
}

export async function membershipIndex(network: Network, slug: string) {
  const items = await listPayments(network, slug);
  return items.flatMap((x) => {
    const terms = (x.detail as { membership?: Terms })?.membership;
    if (x.kind !== "membership" || !terms || x.state !== "confirmed") return [];
    return [{ id: x.id, name: terms.name, principal: String(terms.principal), steps: terms.amounts.length }];
  });
}

export const membershipView = cache(readMembershipView);
async function readMembershipView(network: Network, slug: string, id: string, address: string) {
  const { terms, bond, off, view, chain, deployment } = await season(network, slug, id);
  const { db } = await getDb();
  const [state, now, { params }, ops] = await Promise.all([
    off.readMembership(chain.provider, deployment, bond, address),
    chainNow(network),
    chain.builder.chain(),
    db
      .select({ hash: operations.hash, effect: operations.effect, at: operations.confirmedAt })
      .from(operations)
      .where(
        and(
          eq(operations.network, network),
          eq(operations.project, slug),
          eq(operations.kind, "member"),
          eq(operations.state, "confirmed"),
          sql`${operations.effect}->>'id' = ${id}`,

        ),
      ),
  ]);
  const available=state.vaults.reduce((sum,v)=>sum+off.vaultAvailable(v.utxo,bond,params),0n);
  const metrics=membershipMetrics(terms.principal,terms.amounts,available,ops.flatMap(({effect})=>{
    const e=effect as MembershipEffect|null;
    return e?.area==="membership"&&e.id===id?[e]:[];
  }));
  const receipts = ops
    .flatMap((x) => {
      const e = x.effect as MembershipEffect | null;
      return e?.id === id && e.address === address
        ? [{ hash: x.hash, kind: e.action.kind, amount: e.amount, at: x.at?.getTime() ?? 0 }]
        : [];
    })
    .sort((a, b) => b.at - a.at);
  const allowed = !view.ref.settings.payees || view.ref.settings.payees.includes(bond.vaultAddress);
  const stage = off.bondStoredScripts(bond).some((s) => !bond.stored.has(s.hash))
    ? "store"
    : !state.node
      ? "register"
      : state.vaults.length
        ? "live"
        : allowed
          ? "fund"
          : "allow";
  return {
    id,
    terms,
    stage,
    receipts,
    metrics:{...metrics,leaders:metrics.leaders.map(({address:wallet,value})=>({label:shortAddress(wallet),value}))},
    vaultAddress: bond.vaultAddress,
    vaults: state.vaults.map((v) => ({
      ref: v.ref,
      balance: String(v.balance),
      available: String(off.vaultAvailable(v.utxo, bond, params)),
      id: v.id,
    })),
    certificates: state.certificates.map((c) => ({
      ref: c.ref,
      step: c.step,
      start: c.datum.start,
      ready: now >= c.due,
      due: c.due,
      mature: c.mature,
      amount: String(c.amount),
    })),
    coupons: state.coupons.map((c) => ({ ref: c.ref, amount: String(c.amount) })),
  };
}

// Opening only spends the issuer's coins. Registration also replaces a funded
// registry node. Deduct that original value from the new registry outputs.
function issuerCost(tx: string, change: string, replaced = 0n) {
  const body = readTx(tx);
  const held = body.outputs.filter((o) => o.address !== change).reduce((sum, o) => sum + o.value.lovelace, 0n) - replaced;
  return {
    held: String(held),
    deposits: String(body.certificateDeposits),
    total: String(held + body.certificateDeposits + body.fee),
    change,
  };
}

function positive(text: string) {
  const q = /^\d+(?:\.\d{1,6})?$/.test(text) ? parseAmount(text, 6) : null;
  if (!q || q > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error("Enter a positive ADA amount with up to six decimal places.");
  return q;
}
export async function draftMembership(network: Network, slug: string, me: Actor, input: MemberDraft, payerInput: PayerInput) {
  const existing = input.stage === "open" ? null : await season(network, slug, input.id);
  const { view, loaded, chain, off, deployment } = existing ?? (await context(network, slug));
  const signers = [...new Set([me.keyHash, ...input.signers])];
  if (signers.length < view.threshold || signers.some((k) => !loaded.signers.members.includes(k)))
    throw new Error("Choose the required account signers.");
  const payer = await payerFor(network, payerInput);
  if ((await payer.getChangeAddress()) !== me.address) throw new Error("Reconnect the account signer before reviewing.");
  const from = await buildFrom(network);
  const until = chain.builder.timeAt(chain.builder.slotAt(from + signingWindow(view.threshold, chain.horizonMs)));
  if (input.stage === "open") {
    const { principal, reward, steps, intervalMinutes } = input.terms;
    const name = clean(input.terms.title.trim(), 64);
    const interval = intervalMinutes * 60_000;
    if (
      !name ||
      !Number.isSafeInteger(steps) ||
      steps < 1 ||
      steps > 255 ||
      !Number.isSafeInteger(intervalMinutes) ||
      intervalMinutes < 1 ||
      !Number.isSafeInteger(from + interval * steps) ||
      from + interval * steps > 8.64e15
    )
      throw new Error("Give your season a name and choose 1 to 255 reward periods of at least a minute each.");
    const amounts = Array(steps).fill(Number(positive(reward))) as number[];
    const terms = { principal: Number(positive(principal)), amounts, interval, reserve: 5_000_000n };
    const coins = (await payer.getUtxos()).filter(
      (u): u is Parameters<typeof off.buildBondOpen>[3] => typeof u === "object" && "output" in u && "input" in u,
    );
    const seed = coins
      .filter((u) => u.output.amount.length === 1 && u.output.amount[0].unit === "lovelace" && !u.output.scriptRef)
      .sort((a, b) => Number(BigInt(b.output.amount[0].quantity) - BigInt(a.output.amount[0].quantity)))[0];
    if (!seed) throw new Error("Choose a wallet that holds an ADA-only output.");
    const { tx, bond } = await off.buildBondOpen(chain.builder, loaded, deployment, seed, terms, signers, payer, { from, until }, {get:path=>chain.provider.get(path),devnet:network==="devnet"});
    const membership: Terms = {
      ...terms,
      name,
      seed: bond.ref.seed,
      reserve: String(terms.reserve),
      policy: bond.bond.cipPolicy,
      voucherPolicy: bond.bond.cntPolicy,
    };
    const prior = await listPayments(network, slug);
    if (
      prior.some(
        (x) =>
          x.kind === "membership" &&
          ["confirmed", "sending", "ready", "collecting"].includes(x.state) &&
          (x.detail as { membership?: Terms }).membership?.policy === membership.policy,
      )
    )
      throw new Error("These terms already have a membership policy. Resume the existing season or change the schedule.");
    return storeItem(
      network,
      slug,
      me,
      {
        kind: "membership",
        detail: { membership, stage: "open", setup: issuerCost(tx.tx, me.address) },
        payouts: [],
        reads: ["control", "signers"],
        reason: `Open ${name} with a ${money("lovelace", terms.principal).text} deposit and ${steps} ${steps === 1 ? "reward" : "rewards"} of ${money("lovelace", amounts[0]).text} ${steps === 1 ? "after" : "every"} ${memberInterval(intervalMinutes)}`,
        ask: "opening " + name,
      },
      asItem(tx, from),
      loaded,
      view,
    );
  }
  if (!existing) throw new Error("Choose a membership season.");
  const { bond, record, terms } = existing;
  const detail = { seasonId: input.id, stage: input.stage, seasonName: terms.name };
  if (input.stage === "register") {
    const covering = await off.membershipCovering(chain.provider, deployment, bond.bond.cipPolicy);
    const tx = await off.buildBondRegister(chain.builder, loaded, deployment, bond, record, covering, signers, payer, { from, until });
    return storeItem(
      network,
      slug,
      me,
      {
        kind: "membership",
        detail: {
          ...detail,
          setup: issuerCost(tx.tx, me.address, BigInt(covering.utxo.output.amount.find((a) => a.unit === "lovelace")!.quantity)),
        },
        payouts: [],
        reads: ["control", "signers"],
        reason: "Register the membership policy for " + terms.name,
        ask: "registering " + terms.name,
      },
      asItem(tx, from),
      loaded,
      view,
    );
  }
  if (input.stage === "allow") {
    const listed = view.ref.settings.payees;
    if (!listed || listed.includes(bond.vaultAddress)) throw new Error("The reward fund can already receive payments.");
    return draftChange(
      network,
      slug,
      me,
      {
        what: "Allow the account to fund the " + terms.name + " membership fund",
        purpose: { kind: "membership", season: input.id, name: terms.name },
        settings: { payees: [...listed, bond.vaultAddress], deposits: view.ref.settings.deposits as never },
        people: { [bond.vaultAddress]: { role: "payee", label: terms.name + " reward fund" } },
      },
      signers,
      payerInput,
    );
  }
  if (input.stage !== "fund") throw new Error("Choose a funding action.");
  const budget = positive(input.budget);
  if (budget < bond.ref.terms.reserve + terms.amounts.reduce((s, n) => s + BigInt(n), 0n))
    throw new Error("Fund at least the opening reserve and one member’s full reward schedule.");
  const vault = off.vaultParts(loaded, deployment, bond, record, budget);
  const built = await off.buildPayment({
    builder: chain.builder,
    loaded,
    payouts: [vault.payout],
    parts: vault.parts,
    signers,
    payer,
    from,
    until,
  });
  return storeItem(
    network,
    slug,
    me,
    {
      kind: "membership",
      detail,
      reads: ["control", "signers", "terms", "wallet"],
      payouts: [{ unit: "lovelace", amount: String(budget), label: terms.name + " reward fund", address: bond.vaultAddress }],
      reason: "Fund the " + terms.name + " membership fund",
      ask: "funding " + terms.name,
    },
    asItem(built.tx, from),
    loaded,
    view,
  );
}

export async function memberTx(
  network: Network,
  slug: string,
  id: string,
  action: MembershipAction | "store",
  me: Actor | null,
  payerInput: PayerInput,
) {
  if (!me) throw new Error("Connect and sign in with the wallet you use for this membership.");
  const { loaded, bond, chain, deployment, off, terms } = await season(network, slug, id);
  const payer = await payerFor(network, payerInput);
  if ((await payer.getChangeAddress()) !== me.address) throw new Error("Wallet changed. Reconnect and review the transaction again.");
  const from = await buildFrom(network);
  if (action === "store") {
    if (!loaded.signers.members.includes(me.keyHash)) throw new Error("Only an account signer can publish this season.");
    const missing = off.bondStoredScripts(bond).filter((s) => !bond.stored.has(s.hash));
    if (!missing.length) throw new Error("The scripts are already available.");
    return off.buildStoreScripts(chain.builder, loaded.scripts.addresses.store, off.batches(missing)[0], payer);
  }
  const { tx, amount } = await off.buildMembership(chain.builder, chain.provider, deployment, bond, me.address, payer, action, from);
  const certificate =
    action.kind === "join"
      ? readTx(tx.tx).outputs.find((o) => o.value.assets.some((a) => a.unit.startsWith(terms.policy) && a.quantity === 1n))?.value.lovelace
      : undefined;
  if (action.kind === "join" && !certificate) throw new Error("This transaction has no membership certificate. Refresh the season.");
  const effect: MembershipEffect = { area: "membership", id, action, address: me.address, amount: String(amount) };
  return {
    tx: tx.tx,
    fee: tx.fee,
    txHash: tx.txHash,
    effect,
    member: { title: terms.name, kind: action.kind, amount: String(amount), certificate: certificate?.toString() },
  };
}
