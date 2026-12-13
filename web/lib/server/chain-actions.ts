// Everything one wallet signs and pays for itself: a claim, a push, a move, a card's first steps,
// a card payment, a revoke, applying a change and swapping the rules, the token's seed, opening the
// vote and publishing its scripts, staking, proposing, accepting, voting, ending a vote, counting it and closing it. The server builds; the browser signs; the server merges and submits. What a submit should
// record afterwards (a card's step landed, the vote's ref) is kept here, keyed by the transaction's
// hash, so the browser never carries it.

import "server-only";
import type { Network } from "../networks";
import { loadProject, projectRow } from "./accounts";
import { prepareOperation, submitOperation, type Effect } from "./operations";

import type { PayerInput } from "./opening";

import { refusal, type Refusal } from "./payments";

import { getDb } from "../db";
import { actionFees } from "../db/schema";
import { log } from "./log";

export type ChainAction =
  | {kind:"reward-deposit";amount:string}
  | {kind:"member";id:string;step:import("yakusoku-off-chain").MembershipAction|"store"}
  | { kind: "campaign-store" }
  | { kind: "campaign-claim"; ids:string[]; address:string }
  | { kind: "schedule"; id: string; action: "claim" | "push" | "move" | "recover"; to?: string }
  | { kind: "change-apply" }
  | { kind: "change-swap"; publish?:boolean }
  | { kind: "card-step"; card: string; step: "seeds" | "records" }
  | { kind: "card-pay"; card: string; payouts: { address: string; lovelace: string }[] }
  | { kind: "card-revoke"; card: string }
  | { kind: "launch-seed" }
  | { kind: "dao-open"; terms: import("./govern").DaoInput }
  | { kind: "dao-store" }
  | { kind: "stake"; amount: string }
  | { kind: "unstake"; ref: string }
  | { kind: "propose"; pays: { address: string; unit: string; amount: string; label: string }[]; title: string; body?:string; link: string }
  | { kind: "cosign"; id: string }
  | { kind: "accept"; id: string }
  | { kind: "vote"; id: string; option: 0 | 1 }
  | { kind: "end-voting"; id: string }
  | { kind: "tally"; id: string; own?: boolean }
  | { kind: "close"; id: string }
  | { kind: "swap"; unit: string; side: "buy" | "sell"; amount: string; min: string }
  | { kind: "swap-cancel"; order: string };

export type Built = { incoming?:{source:string;name:string;amount:string}; payouts?:{address:string;lovelace:string}[]; stakeReserve?:string; release?:import("./vesting").ScheduleEffect; scheduleChange?:import("./vesting").ScheduleChange; tx: string; txHash: string; fee: string; ruleChange?:import("./changes").RuleReview; scriptDeposit?:string;seedDeposit?:string; member?:{title:string;kind:import("yakusoku-off-chain").MembershipAction["kind"];amount:string;certificate?:string}; rewards?: {name:string; title:string; unit:string; paid:string}[] };


const g = globalThis as unknown as { __ykLastFee?: Map<string, string> };

/** The fee the last action of this kind was built with on this network: "About ₳ 0.35 network fee" before anyone builds one. */
const actionKey = (network: Network, a: ChainAction) => `${network}:${a.kind}:${a.kind==="change-swap"&&a.publish?"publish":"action" in a ? String((a as { action?: unknown }).action) : ""}`;
export function lastFeeOf(network: Network, kind: string, action: string): string | null {
  return g.__ykLastFee?.get(`${network}:${kind}:${action}`) ?? null;
}
/** At boot: the fees kept from before the restart, so the first box after a deploy still has a figure. */
export async function loadLastFees() {
  const { db } = await getDb();
  const m = (g.__ykLastFee ??= new Map());
  for (const r of await db.select().from(actionFees)) if (!m.has(`${r.network}:${r.key}`)) m.set(`${r.network}:${r.key}`, r.fee.toString());
}
function keepFee(network: Network, a: ChainAction, fee: bigint) {
  const key = actionKey(network, a);
  (g.__ykLastFee ??= new Map()).set(key, String(fee));
  const sub = key.slice(network.length + 1);
  void getDb()
    .then(({ db }) => db.insert(actionFees).values({ network, key: sub, fee }).onConflictDoUpdate({ target: [actionFees.network, actionFees.key], set: { fee, at: new Date() } }))
    .catch((e) => log.warn(`[fees] not kept: ${e instanceof Error ? e.message : String(e)}`));
}
type Me = { keyHash: string; address: string } | null;

export async function buildChainAction(
  network: Network,
  slug: string,
  a: ChainAction,
  payer: PayerInput,
  me: Me,
): Promise<{ ok: true; built: Built } | { ok: false; refusal: Refusal }> {
  const row = await projectRow(network, slug);
  if (!row) throw new Error("No such account.");
  try {
    const tx = await dispatch(network, slug, a, payer, me);
    let scriptDeposit: string | undefined;
    let seedDeposit:string|undefined;
    if(a.kind==="launch-seed"){
      const {readTx}=await import("../tx-read");
      const {loaded}=await loadProject(row);
      const output=tx.effect?.area==="govern"&&tx.effect.type==="seed"?readTx(tx.tx).outputs[tx.effect.index]:undefined;
      if(!output||output.address!==loaded.scripts.addresses.store||output.value.lovelace!==2000000n)
        throw new Error("The reservation deposit could not be verified. Refresh the token plan.");
      seedDeposit=String(output.value.lovelace);
    }
    if((a.kind==="change-swap"&&a.publish)||a.kind==="campaign-store" || (a.kind==="member" && a.step==="store")){
      const {readTx}=await import("../tx-read");
      const body=readTx(tx.tx);
      const scripts=body.outputs.filter(o=>o.script);
      if(!scripts.length)throw new Error("No scripts found in this transaction. Refresh and review it again.");
      scriptDeposit=String(scripts.reduce((n,o)=>n+o.value.lovelace,0n));
    }
    await prepareOperation(network,slug,tx.txHash,a.kind,tx.effect);
    keepFee(network, a, BigInt(tx.fee));
    return { ok: true, built: { incoming:tx.incoming,stakeReserve:tx.stakeReserve,tx: tx.tx, txHash: tx.txHash, fee: String(tx.fee),
      release:tx.effect?.area==="schedule"?tx.effect:undefined,
      scheduleChange:tx.effect?.area==="schedule-change"?tx.effect:undefined, ruleChange:tx.ruleChange,rewards: tx.rewards,member:tx.member,scriptDeposit,seedDeposit,
      payouts:tx.effect?.area==="card"&&tx.effect.type==="history"&&tx.effect.entry.kind==="pay"?tx.effect.entry.payouts:undefined } };
  } catch (e) {
    const { view } = await loadProject(row);
    const r = refusal(e, view);
    if (r) return { ok: false, refusal: r };
    const m = e instanceof Error ? e.message : String(e);
    if (/INSUFFICIENT|insufficient|not enough ada|UTxO Balance/i.test(m))
      return { ok: false, refusal: { label: "wallet too low", message: "Your wallet holds too little for this and its fee.", fix: network === "preprod" ? "Get test ada from the faucet, then try again." : null } };
    throw e;
  }
}

type Tx = { incoming?:Built["incoming"]; stakeReserve?:string;tx: string; txHash: string; fee: bigint; ruleChange?:Built["ruleChange"]; effect?:Effect; member?:Built["member"]; rewards?:Built["rewards"] };

async function dispatch(network: Network, slug: string, a: ChainAction, payer: PayerInput, me: Me): Promise<Tx> {
  switch (a.kind) {
    case "swap": {
      const { buildSwap } = await import("./swap");
      return buildSwap(network, slug, a, payer);
    }
    case "swap-cancel": {
      const { buildSwapCancel } = await import("./swap");
      return buildSwapCancel(network, a, payer);
    }
    case "reward-deposit": {
      const {buildIncoming}=await import("./reward-account");
      return buildIncoming(network,slug,payer,a.amount);
    }
    case "member": {
      const {memberTx}=await import("./memberships");
      return memberTx(network,slug,a.id,a.step,me,payer);
    }
    case "campaign-store": {
      const {publishCampaignScript}=await import("./campaigns");
      return publishCampaignScript(network,slug,payer,me?.keyHash);
    }
    case "campaign-claim": {
      if(!me||me.address!==a.address)throw new Error("Sign in with the receiving wallet before claiming.");
      const {claimCampaigns}=await import("./campaigns");
      return claimCampaigns(network,slug,a.ids,a.address,payer);
    }
    case "schedule": {
      const { buildScheduleTx } = await import("./vesting");
      return (await buildScheduleTx(network, slug, a.id, a.action, payer, me?.keyHash ?? null, a.to)) as Tx;
    }
    case "change-apply": {
      const { buildApplyTx } = await import("./changes");
      return (await buildApplyTx(network, slug, payer, me?.keyHash ?? null)) as Tx;
    }
    case "change-swap": {
      const { buildSwapTx } = await import("./changes");
      return (await buildSwapTx(network, slug, payer,a.publish)) as Tx;
    }
    case "card-step":
    case "card-pay":
    case "card-revoke": {
      const { buildCardAction } = await import("./cards");
      return buildCardAction(network, slug, a, payer, me);
    }
    default: {
      const { buildGovernAction } = await import("./govern");
      return buildGovernAction(network, slug, a, payer, me);
    }
  }
}

export async function submitChainAction(network: Network, slug: string, tx: string, witnesses: string): Promise<{ txHash: string }> {
  return submitOperation(network,slug,tx,witnesses);
}
